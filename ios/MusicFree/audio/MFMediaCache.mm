//
//  MFMediaCache.mm
//  MusicFree —— range-aware 磁盘缓存实现
//

#import "MFMediaCache.h"
#import <CommonCrypto/CommonCrypto.h>
#include <float.h>
#include <stdio.h>

#pragma mark - 条目

@interface MFCacheEntry : NSObject
@property(nonatomic, copy) NSString *key;
@property(nonatomic, assign) long long contentLength;
@property(nonatomic, copy, nullable) NSString *contentType;
@property(nonatomic, strong) NSMutableArray<NSValue *> *ranges;  // NSRange（location=start, length）非重叠已排序
@property(nonatomic, assign) NSTimeInterval lastAccess;
@property(nonatomic, assign) long long cachedBytes;  // range 长度之和（供 LRU/总量）
@end

@implementation MFCacheEntry
- (instancetype)init { if (self = [super init]) { _ranges = [NSMutableArray array]; } return self; }
@end

/// 完整文件 index 条目（按 cacheKey sha 记，回落盘文件；供 LRU / 总量 / 查询刷新）
@interface MFCompleteEntry : NSObject
@property(nonatomic, copy) NSString *sha;
@property(nonatomic, assign) long long size;
@property(nonatomic, assign) NSTimeInterval lastAccess;
@end
@implementation MFCompleteEntry
@end

/// 正在录制的完整文件残片状态（按 cacheKey）；覆盖 [0,totalLength) 才转最终文件
@interface MFCompletePart : NSObject
@property(nonatomic, copy) NSString *cacheKey;
@property(nonatomic, copy) NSString *byteKey;
@property(nonatomic, assign) long long totalLength;
@property(nonatomic, strong) NSMutableArray<NSValue *> *ranges;  // 已写字节区间（真实 offset）
@property(nonatomic, assign) long long fileLength;  // 物理文件长度（写入最远端点）
@property(nonatomic, assign) NSTimeInterval lastAccess;
@end
@implementation MFCompletePart
- (instancetype)init { if (self = [super init]) { _ranges = [NSMutableArray array]; } return self; }
@end

#pragma mark - MFMediaCache

@interface MFMediaCache ()
@property(nonatomic, copy) NSString *dir;
@property(nonatomic, assign) long long maxBytes;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) NSMutableDictionary<NSString *, MFCacheEntry *> *entries;
@property(nonatomic, assign) long long runningTotal;
@property(nonatomic, strong) NSMutableDictionary<NSString *, MFCompleteEntry *> *completeEntries;
@property(nonatomic, assign) long long runningCompleteBytes;
@property(nonatomic, strong) NSMutableDictionary<NSString *, MFCompletePart *> *parts;
@property(nonatomic, assign) long long runningPartBytes;
@property(nonatomic, strong) NSMutableSet<NSString *> *dirtyKeys;  // 待持久化 meta 的 key（节流）
@property(nonatomic, assign) BOOL flushScheduled;
@end

@implementation MFMediaCache

- (instancetype)initWithMaxBytes:(long long)maxBytes {
    if (self = [super init]) {
        _maxBytes = maxBytes;
        _queue = dispatch_queue_create("fun.upup.musicfree.audio.cache", DISPATCH_QUEUE_SERIAL);
        _entries = [NSMutableDictionary dictionary];
        _runningTotal = 0;
        _completeEntries = [NSMutableDictionary dictionary];
        _runningCompleteBytes = 0;
        _parts = [NSMutableDictionary dictionary];
        _runningPartBytes = 0;
        _dirtyKeys = [NSMutableSet set];
        _flushScheduled = NO;
        NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject;
        _dir = [caches stringByAppendingPathComponent:@"audio"];
        [[NSFileManager defaultManager] createDirectoryAtPath:_dir withIntermediateDirectories:YES attributes:nil error:nil];
        [self cleanupStaleParts];
        [self loadIndex];
        [self loadCompleteIndex];
    }
    return self;
}

/// 启动清掉上次进程中断 / 取消留下的 `.part` 残片，永不参与查询
- (void)cleanupStaleParts {
    NSFileManager *fm = [NSFileManager defaultManager];
    for (NSString *name in [fm contentsOfDirectoryAtPath:self.dir error:nil]) {
        if ([name.pathExtension isEqualToString:@"part"]) {
            [fm removeItemAtPath:[self.dir stringByAppendingPathComponent:name] error:nil];
        }
    }
}

/// 载入已完成的完整文件索引（跨启动存活；只认 `.complete`，残片已先清理）
- (void)loadCompleteIndex {
    NSFileManager *fm = [NSFileManager defaultManager];
    for (NSString *name in [fm contentsOfDirectoryAtPath:self.dir error:nil]) {
        if (![name.pathExtension isEqualToString:@"complete"]) continue;
        NSString *path = [self.dir stringByAppendingPathComponent:name];
        NSDictionary *attrs = [fm attributesOfItemAtPath:path error:nil];
        long long size = [attrs[NSFileSize] longLongValue];
        if (!attrs || size <= 0) continue;
        MFCompleteEntry *e = [MFCompleteEntry new];
        e.sha = name.stringByDeletingPathExtension;
        e.size = size;
        NSDate *mod = attrs[NSFileModificationDate];
        e.lastAccess = mod ? [mod timeIntervalSinceReferenceDate] : 0;
        self.completeEntries[e.sha] = e;
        self.runningCompleteBytes += size;
    }
}

#pragma mark - 路径 / 索引

- (NSString *)sha:(NSString *)key {
    NSData *d = [key dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char out[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(d.bytes, (CC_LONG)d.length, out);
    NSMutableString *s = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) [s appendFormat:@"%02x", out[i]];
    return s;
}
- (NSString *)dataPathForSha:(NSString *)sha { return [self.dir stringByAppendingPathComponent:[sha stringByAppendingPathExtension:@"data"]]; }
- (NSString *)metaPathForSha:(NSString *)sha { return [self.dir stringByAppendingPathComponent:[sha stringByAppendingPathExtension:@"meta"]]; }
- (NSString *)completePathForSha:(NSString *)sha { return [self.dir stringByAppendingPathComponent:[sha stringByAppendingPathExtension:@"complete"]]; }
- (NSString *)partPathForSha:(NSString *)sha { return [self.dir stringByAppendingPathComponent:[sha stringByAppendingPathExtension:@"part"]]; }

/// 启动时扫 .meta 重建索引（缓存跨启动存活）
- (void)loadIndex {
    NSFileManager *fm = [NSFileManager defaultManager];
    for (NSString *name in [fm contentsOfDirectoryAtPath:self.dir error:nil]) {
        if (![name.pathExtension isEqualToString:@"meta"]) continue;
        NSString *metaPath = [self.dir stringByAppendingPathComponent:name];
        NSData *json = [NSData dataWithContentsOfFile:metaPath];
        id obj = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:nil] : nil;
        NSString *sha = name.stringByDeletingPathExtension;
        if (![obj isKindOfClass:[NSDictionary class]]) continue;  // 坏 meta（非对象）→跳过
        NSDictionary *m = obj;
        NSString *key = [m[@"key"] isKindOfClass:[NSString class]] ? m[@"key"] : nil;
        if (!key || ![fm fileExistsAtPath:[self dataPathForSha:sha]]) continue;  // 无 key/数据文件缺
        MFCacheEntry *e = [MFCacheEntry new];
        e.key = key;
        e.contentLength = [m[@"contentLength"] isKindOfClass:[NSNumber class]] ? [m[@"contentLength"] longLongValue] : 0;
        e.contentType = [m[@"contentType"] isKindOfClass:[NSString class]] ? m[@"contentType"] : nil;
        e.lastAccess = [m[@"lastAccess"] isKindOfClass:[NSNumber class]] ? [m[@"lastAccess"] doubleValue] : 0;
        NSArray *ranges = [m[@"ranges"] isKindOfClass:[NSArray class]] ? m[@"ranges"] : @[];
        for (id pair in ranges) {
            if ([pair isKindOfClass:[NSArray class]] && [(NSArray *)pair count] == 2 &&
                [pair[0] isKindOfClass:[NSNumber class]] && [pair[1] isKindOfClass:[NSNumber class]]) {
                NSRange r = NSMakeRange([pair[0] unsignedIntegerValue], [pair[1] unsignedIntegerValue]);
                [e.ranges addObject:[NSValue valueWithRange:r]];
                e.cachedBytes += r.length;
            }
        }
        self.entries[key] = e;
        self.runningTotal += e.cachedBytes;
    }
}

/// 节流持久化：内存即时更新，meta 写盘延迟合并（避免每个 chunk/命中都写小文件）
- (void)markDirty:(NSString *)key {
    [self.dirtyKeys addObject:key];
    if (self.flushScheduled) return;
    self.flushScheduled = YES;
    __weak __typeof__(self) ws = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), self.queue, ^{
        __strong __typeof__(self) self = ws; if (!self) return;
        self.flushScheduled = NO;
        for (NSString *k in [self.dirtyKeys copy]) {
            MFCacheEntry *e = self.entries[k];
            if (e) [self persistEntry:e];
        }
        [self.dirtyKeys removeAllObjects];
    });
}

- (void)persistEntry:(MFCacheEntry *)e {
    NSMutableArray *ranges = [NSMutableArray array];
    for (NSValue *v in e.ranges) { NSRange r = v.rangeValue; [ranges addObject:@[@(r.location), @(r.length)]]; }
    NSMutableDictionary *m = [@{@"key": e.key, @"contentLength": @(e.contentLength),
                                @"ranges": ranges, @"lastAccess": @(e.lastAccess)} mutableCopy];
    if (e.contentType) m[@"contentType"] = e.contentType;
    NSData *json = [NSJSONSerialization dataWithJSONObject:m options:0 error:nil];
    [json writeToFile:[self metaPathForSha:[self sha:e.key]] atomically:YES];
}

#pragma mark - range 合并 / 覆盖

- (void)insertRange:(NSRange)nr into:(MFCacheEntry *)e {
    NSMutableArray<NSValue *> *all = [e.ranges mutableCopy];
    [all addObject:[NSValue valueWithRange:nr]];
    [all sortUsingComparator:^NSComparisonResult(NSValue *a, NSValue *b) {
        NSUInteger la = a.rangeValue.location, lb = b.rangeValue.location;
        if (la == lb) return NSOrderedSame;
        return la < lb ? NSOrderedAscending : NSOrderedDescending;
    }];
    NSMutableArray<NSValue *> *merged = [NSMutableArray array];
    for (NSValue *v in all) {
        NSRange r = v.rangeValue;
        if (merged.count == 0) { [merged addObject:v]; continue; }
        NSRange last = merged.lastObject.rangeValue;
        if (r.location <= NSMaxRange(last)) {  // 相邻或重叠 → 并入
            NSUInteger end = MAX(NSMaxRange(last), NSMaxRange(r));
            merged[merged.count - 1] = [NSValue valueWithRange:NSMakeRange(last.location, end - last.location)];
        } else {
            [merged addObject:v];
        }
    }
    long long before = e.cachedBytes, after = 0;
    for (NSValue *v in merged) after += v.rangeValue.length;
    e.ranges = merged;
    e.cachedBytes = after;
    self.runningTotal += (after - before);
}

/// [offset, offset+length) 是否被某单一 range 完全覆盖
- (BOOL)entry:(MFCacheEntry *)e covers:(long long)offset length:(NSInteger)length {
    for (NSValue *v in e.ranges) {
        NSRange r = v.rangeValue;
        if ((long long)r.location <= offset && offset + length <= (long long)NSMaxRange(r)) return YES;
    }
    return NO;
}

#pragma mark - 读

- (NSData *)cachedDataForKey:(NSString *)key offset:(long long)offset length:(NSInteger)length {
    __block NSData *result = nil;
    dispatch_sync(self.queue, ^{
        MFCacheEntry *e = self.entries[key];
        if (!e || ![self entry:e covers:offset length:length]) return;
        NSFileHandle *fh = [NSFileHandle fileHandleForReadingAtPath:[self dataPathForSha:[self sha:key]]];
        if (!fh) return;
        NSError *err = nil;
        if (@available(iOS 13.0, *)) {
            [fh seekToOffset:(unsigned long long)offset error:&err];
            if (!err) result = [fh readDataUpToLength:length error:&err];
        }
        [fh closeFile];
        if (err || result.length != (NSUInteger)length) { result = nil; return; }  // 短读/出错=视为 miss
        e.lastAccess = [NSDate timeIntervalSinceReferenceDate];
        [self markDirty:key];
    });
    return result;
}

- (BOOL)contentInfoForKey:(NSString *)key length:(long long *)outLength type:(NSString *_Nullable *_Nullable)outType {
    __block BOOL has = NO;
    __block long long length = 0;
    __block NSString *type = nil;
    dispatch_sync(self.queue, ^{
        MFCacheEntry *e = self.entries[key];
        if (e && e.contentLength > 0) {
            has = YES;
            length = e.contentLength;
            type = e.contentType;
        }
    });
    if (has) {
        if (outLength) *outLength = length;
        if (outType) *outType = type;
    }
    return has;
}

#pragma mark - 写

- (void)storeContentInfoForKey:(NSString *)key length:(long long)length type:(nullable NSString *)type {
    dispatch_async(self.queue, ^{
        if (self.maxBytes <= 0) return;
        MFCacheEntry *e = [self ensureEntry:key];
        if (length > 0) e.contentLength = length;
        if (type) e.contentType = type;
        [self markDirty:key];
    });
}

#pragma mark - 完整音频文件缓存

- (nullable NSString *)completePathForCacheKey:(NSString *)cacheKey {
    __block NSString *result = nil;
    dispatch_sync(self.queue, ^{
        if (self.maxBytes <= 0) return;
        NSFileManager *fm = [NSFileManager defaultManager];
        NSString *sha = [self sha:cacheKey];
        NSString *path = [self completePathForSha:sha];
        if (![fm fileExistsAtPath:path]) {
            MFCompleteEntry *missing = self.completeEntries[sha];
            if (missing) {
                self.runningCompleteBytes = MAX(0, self.runningCompleteBytes - missing.size);
                [self.completeEntries removeObjectForKey:sha];
            }
            return;
        }
        MFCompleteEntry *e = self.completeEntries[sha];
        if (!e) {
            NSDictionary *attrs = [fm attributesOfItemAtPath:path error:nil];
            long long size = [attrs[NSFileSize] longLongValue];
            if (!attrs || size <= 0) return;
            e = [MFCompleteEntry new];
            e.sha = sha;
            e.size = size;
            self.completeEntries[sha] = e;
            self.runningCompleteBytes += size;
        }
        e.lastAccess = [NSDate timeIntervalSinceReferenceDate];
        [fm setAttributes:@{NSFileModificationDate: [NSDate date]} ofItemAtPath:path error:nil];
        result = path;
    });
    return result;
}

- (void)storeCompleteData:(NSData *)data
               forCacheKey:(NSString *)cacheKey
                  byteKey:(NSString *)byteKey
                 atOffset:(long long)offset
              totalLength:(long long)totalLength {
    if (data.length == 0 || offset < 0 || totalLength <= 0) return;
    dispatch_async(self.queue, ^{
        if (self.maxBytes <= 0) return;
        // 单文件超过总容量不录：避免残片永远写不完又被反复淘汰
        if (totalLength > self.maxBytes) {
            [self removePartLocked:self.parts[cacheKey] deleteFile:YES];
            return;
        }
        if (offset >= totalLength) return;
        NSData *chunk = data;
        if (offset + (long long)chunk.length > totalLength) {
            chunk = [data subdataWithRange:NSMakeRange(0, (NSUInteger)(totalLength - offset))];
        }
        if (chunk.length == 0) return;

        MFCompletePart *p = self.parts[cacheKey];
        if (p && (![p.byteKey isEqualToString:byteKey] || p.totalLength != totalLength)) {
            [self removePartLocked:p deleteFile:YES];
            p = nil;
        }
        NSString *path = [self partPathForSha:[self sha:cacheKey]];
        NSFileManager *fm = [NSFileManager defaultManager];
        if (!p) {
            [fm removeItemAtPath:path error:nil];
            [fm createFileAtPath:path contents:nil attributes:nil];
            p = [MFCompletePart new];
            p.cacheKey = cacheKey;
            p.byteKey = byteKey;
            p.totalLength = totalLength;
            self.parts[cacheKey] = p;
        } else if (![fm fileExistsAtPath:path]) {
            self.runningPartBytes = MAX(0, self.runningPartBytes - p.fileLength);
            p.fileLength = 0;
            [p.ranges removeAllObjects];
            [fm createFileAtPath:path contents:nil attributes:nil];
        }
        NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
        if (!fh) {
            [self removePartLocked:p deleteFile:YES];
            return;
        }
        NSError *err = nil;
        if (@available(iOS 13.0, *)) {
            [fh seekToOffset:(unsigned long long)offset error:&err];
            if (!err) [fh writeData:chunk error:&err];
        }
        [fh closeFile];
        if (err) {
            [self removePartLocked:p deleteFile:YES];
            return;
        }
        long long end = offset + (long long)chunk.length;
        if (end > p.fileLength) {
            self.runningPartBytes += end - p.fileLength;
            p.fileLength = end;
        }
        p.lastAccess = [NSDate timeIntervalSinceReferenceDate];
        [self insertPartRange:NSMakeRange((NSUInteger)offset, chunk.length) into:p];
        if ([self partCoversComplete:p]) {
            [self finalizePartLocked:p];
        } else {
            [self evictIfNeeded];
        }
    });
}

- (void)insertPartRange:(NSRange)nr into:(MFCompletePart *)p {
    NSMutableArray<NSValue *> *all = [p.ranges mutableCopy];
    [all addObject:[NSValue valueWithRange:nr]];
    [all sortUsingComparator:^NSComparisonResult(NSValue *a, NSValue *b) {
        NSUInteger la = a.rangeValue.location, lb = b.rangeValue.location;
        if (la == lb) return NSOrderedSame;
        return la < lb ? NSOrderedAscending : NSOrderedDescending;
    }];
    NSMutableArray<NSValue *> *merged = [NSMutableArray array];
    for (NSValue *v in all) {
        NSRange r = v.rangeValue;
        if (merged.count == 0) { [merged addObject:v]; continue; }
        NSRange last = merged.lastObject.rangeValue;
        if (r.location <= NSMaxRange(last)) {
            NSUInteger end = MAX(NSMaxRange(last), NSMaxRange(r));
            merged[merged.count - 1] = [NSValue valueWithRange:NSMakeRange(last.location, end - last.location)];
        } else {
            [merged addObject:v];
        }
    }
    p.ranges = merged;
}

- (BOOL)partCoversComplete:(MFCompletePart *)p {
    if (p.totalLength <= 0 || p.ranges.count == 0) return NO;
    NSRange first = p.ranges.firstObject.rangeValue;
    return first.location == 0 && (long long)NSMaxRange(first) >= p.totalLength;
}

- (void)finalizePartLocked:(MFCompletePart *)p {
    NSString *sha = [self sha:p.cacheKey];
    NSString *partPath = [self partPathForSha:sha];
    NSString *completePath = [self completePathForSha:sha];
    NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:partPath error:nil];
    if (!attrs || [attrs[NSFileSize] longLongValue] != p.totalLength) {
        [self removePartLocked:p deleteFile:YES];
        [self evictIfNeeded];
        return;
    }
    if (rename(partPath.fileSystemRepresentation, completePath.fileSystemRepresentation) != 0) {
        [self removePartLocked:p deleteFile:YES];
        [self evictIfNeeded];
        return;
    }
    self.runningPartBytes = MAX(0, self.runningPartBytes - p.fileLength);
    [self.parts removeObjectForKey:p.cacheKey];
    MFCompleteEntry *old = self.completeEntries[sha];
    if (old) {
        self.runningCompleteBytes = MAX(0, self.runningCompleteBytes - old.size);
        [self.completeEntries removeObjectForKey:sha];
    }
    MFCompleteEntry *ce = [MFCompleteEntry new];
    ce.sha = sha;
    ce.size = p.totalLength;
    ce.lastAccess = [NSDate timeIntervalSinceReferenceDate];
    self.completeEntries[sha] = ce;
    self.runningCompleteBytes += p.totalLength;
    [[NSFileManager defaultManager] setAttributes:@{NSFileModificationDate: [NSDate date]}
                                     ofItemAtPath:completePath error:nil];
    [self evictIfNeeded];
}

- (void)removePartLocked:(nullable MFCompletePart *)p deleteFile:(BOOL)deleteFile {
    if (!p) return;
    self.runningPartBytes = MAX(0, self.runningPartBytes - p.fileLength);
    [self.parts removeObjectForKey:p.cacheKey];
    if (deleteFile) {
        [[NSFileManager defaultManager] removeItemAtPath:[self partPathForSha:[self sha:p.cacheKey]] error:nil];
    }
}

- (void)removeCompleteShaLocked:(NSString *)sha {
    [[NSFileManager defaultManager] removeItemAtPath:[self completePathForSha:sha] error:nil];
    MFCompleteEntry *e = self.completeEntries[sha];
    if (e) {
        self.runningCompleteBytes = MAX(0, self.runningCompleteBytes - e.size);
        [self.completeEntries removeObjectForKey:sha];
    }
}

- (void)storeData:(NSData *)data forKey:(NSString *)key atOffset:(long long)offset {
    if (data.length == 0) return;
    dispatch_async(self.queue, ^{
        if (self.maxBytes <= 0) return;
        MFCacheEntry *e = [self ensureEntry:key];
        NSString *path = [self dataPathForSha:[self sha:key]];
        NSFileManager *fm = [NSFileManager defaultManager];
        if (![fm fileExistsAtPath:path]) [fm createFileAtPath:path contents:nil attributes:nil];
        NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
        if (!fh) return;
        NSError *err = nil;
        if (@available(iOS 13.0, *)) {
            [fh seekToOffset:(unsigned long long)offset error:&err];
            if (!err) [fh writeData:data error:&err];
        }
        [fh closeFile];
        if (err) return;
        [self insertRange:NSMakeRange((NSUInteger)offset, data.length) into:e];
        e.lastAccess = [NSDate timeIntervalSinceReferenceDate];
        [self markDirty:key];
        [self evictIfNeeded];
    });
}

- (MFCacheEntry *)ensureEntry:(NSString *)key {
    MFCacheEntry *e = self.entries[key];
    if (!e) { e = [MFCacheEntry new]; e.key = key; self.entries[key] = e; }
    return e;
}

- (void)evictIfNeeded {
    while (self.runningTotal + self.runningCompleteBytes + self.runningPartBytes > self.maxBytes) {
        NSTimeInterval oldest = DBL_MAX;
        NSInteger kind = 0;  // 1=range 2=complete 3=part
        MFCacheEntry *rangeEntry = nil;
        MFCompleteEntry *completeEntry = nil;
        MFCompletePart *part = nil;
        for (MFCacheEntry *e in self.entries.allValues) {
            if (e.cachedBytes <= 0) continue;
            if (e.lastAccess < oldest) { oldest = e.lastAccess; kind = 1; rangeEntry = e; }
        }
        for (MFCompleteEntry *e in self.completeEntries.allValues) {
            if (e.lastAccess < oldest) { oldest = e.lastAccess; kind = 2; completeEntry = e; }
        }
        for (MFCompletePart *p in self.parts.allValues) {
            if (p.fileLength <= 0) continue;
            if (p.lastAccess < oldest) { oldest = p.lastAccess; kind = 3; part = p; }
        }
        if (kind == 0) break;
        if (kind == 1) [self removeKeyLocked:rangeEntry.key];
        else if (kind == 2) [self removeCompleteShaLocked:completeEntry.sha];
        else [self removePartLocked:part deleteFile:YES];
    }
}

#pragma mark - 总量 / 清理

- (long long)totalBytes {
    __block long long t = 0;
    dispatch_sync(self.queue, ^{
        t = self.runningTotal + self.runningCompleteBytes + self.runningPartBytes;
    });
    return t;
}

- (void)clearWithCompletion:(nullable void (^)(void))completion {
    dispatch_async(self.queue, ^{
        NSFileManager *fm = [NSFileManager defaultManager];
        for (NSString *name in [fm contentsOfDirectoryAtPath:self.dir error:nil]) {
            [fm removeItemAtPath:[self.dir stringByAppendingPathComponent:name] error:nil];
        }
        [self.entries removeAllObjects];
        [self.dirtyKeys removeAllObjects];
        self.runningTotal = 0;
        [self.completeEntries removeAllObjects];
        self.runningCompleteBytes = 0;
        [self.parts removeAllObjects];
        self.runningPartBytes = 0;
        if (completion) completion();
    });
}

+ (NSString *)byteKeyForCacheKey:(NSString *)cacheKey url:(NSString *)url {
    NSData *d = [url dataUsingEncoding:NSUTF8StringEncoding] ?: [NSData data];
    unsigned char out[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(d.bytes, (CC_LONG)d.length, out);
    NSMutableString *s = [NSMutableString stringWithCapacity:cacheKey.length + 1 + CC_SHA256_DIGEST_LENGTH * 2];
    [s appendString:cacheKey];
    [s appendString:@"\n"];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) [s appendFormat:@"%02x", out[i]];
    return s;
}

- (void)removeCacheKey:(NSString *)cacheKey completion:(nullable void (^)(void))completion {
    dispatch_async(self.queue, ^{
        // cacheKey 是 JSON 编码、不含裸换行，按「cacheKey + 换行」前缀找回同一首的所有桶
        NSString *prefix = [cacheKey stringByAppendingString:@"\n"];
        for (NSString *k in self.entries.allKeys) {
            if ([k isEqualToString:cacheKey] || [k hasPrefix:prefix]) [self removeKeyLocked:k];
        }
        NSString *sha = [self sha:cacheKey];
        [self removeCompleteShaLocked:sha];
        [self removePartLocked:self.parts[cacheKey] deleteFile:YES];
        // 兜底清掉可能残留的残片文件（进程内半删等）
        [[NSFileManager defaultManager] removeItemAtPath:[self partPathForSha:sha] error:nil];
        if (completion) completion();
    });
}

- (void)removeKeyLocked:(NSString *)key {
    MFCacheEntry *e = self.entries[key];
    if (!e) return;
    NSString *sha = [self sha:key];
    NSFileManager *fm = [NSFileManager defaultManager];
    [fm removeItemAtPath:[self dataPathForSha:sha] error:nil];
    [fm removeItemAtPath:[self metaPathForSha:sha] error:nil];
    self.runningTotal -= e.cachedBytes;
    [self.dirtyKeys removeObject:key];
    [self.entries removeObjectForKey:key];
}

@end
