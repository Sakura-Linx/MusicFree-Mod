/**
 * 歌单与备份去重规则（纯计算）
 *
 * 歌单去重标题：trim → 小写 → 压缩空白，保留括号内容；歌手用同一规则归一后全等。
 * 时长：双方都是有效正数且差值超过 5 秒才判为不同版本；缺失 / 异常时长忽略。
 * 保留策略：同一版本内优先保留具备来源身份的条目，否则保留最早一条。
 *
 * 是否属于待匹配等平台特定语义不在本模块内：需要时由调用方注入判定谓词。
 */
import { mediaKey } from './mediaIdentity';

import type { MediaRef } from './mediaIdentity';

/** 时长容差（秒）；差值超过它才算不同版本 */
const DUPLICATE_DURATION_TOLERANCE_SEC = 5;

/** 歌单去重用的最小条目形状 */
export interface DuplicateMusicItem {
    title?: unknown;
    artist?: unknown;
    duration?: unknown;
    platform?: unknown;
    id?: unknown;
}

/** 歌单去重用的文本归一：trim → 小写 → 压缩连续空白 */
export function normalizeDuplicateText(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value.trim().toLowerCase().replace(/\s+/g, ' ').trim();
}

interface VersionBucket {
    /** 当前保留的条目下标 */
    keeperIndex: number;
    /** 该版本桶的首个有效时长；没有有效时长时后续有效时长补进来 */
    duration: number | undefined;
}

interface DuplicateGroup {
    /** 同标题 + 歌手的版本桶，按出现顺序排列 */
    buckets: VersionBucket[];
}

function validDuration(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : undefined;
}

function durationsDiffer(
    a: number | undefined,
    b: number | undefined,
): boolean {
    if (a === undefined || b === undefined) {
        return false;
    }
    return Math.abs(a - b) > DUPLICATE_DURATION_TOLERANCE_SEC;
}

/** 默认来源身份：platform / id 均为非空字符串 */
function hasSourceIdentity(item: DuplicateMusicItem): boolean {
    return (
        typeof item.platform === 'string' &&
        item.platform.length > 0 &&
        typeof item.id === 'string' &&
        item.id.length > 0
    );
}

export interface FindDuplicateOptions<
    T extends DuplicateMusicItem = DuplicateMusicItem,
> {
    /**
     * 判定条目是否具备优先保留的来源身份
     * 默认只看 platform / id 非空；pending 等平台约定由调用方传入
     */
    isPreferredSource?: (item: T) => boolean;
}

/**
 * 返回应删除的重复项下标（升序，对应输入数组）
 * 标题归一后为空的条目不参与去重，避免把无名曲目互相合并
 */
export function findDuplicateMusicIndices<
    T extends DuplicateMusicItem = DuplicateMusicItem,
>(items: readonly T[], options: FindDuplicateOptions<T> = {}): number[] {
    const isPreferredSource = options.isPreferredSource ?? hasSourceIdentity;
    const groups = new Map<string, DuplicateGroup>();
    const removed: number[] = [];

    for (let index = 0; index < items.length; index += 1) {
        const item = items[index]!;
        // 重复组内按出现顺序比较版本桶；标题为空无法识别同一首，直接跳过
        const title = normalizeDuplicateText(item.title);
        if (!title) {
            continue;
        }
        const artist = normalizeDuplicateText(item.artist);
        const groupKey = `${title}\u0000${artist}`;
        let group = groups.get(groupKey);
        if (!group) {
            group = { buckets: [] };
            groups.set(groupKey, group);
        }
        const duration = validDuration(item.duration);
        const bucket = group.buckets.find(
            existing => !durationsDiffer(existing.duration, duration),
        );
        if (!bucket) {
            group.buckets.push({ keeperIndex: index, duration });
            continue;
        }
        if (bucket.duration === undefined && duration !== undefined) {
            bucket.duration = duration;
        }
        const keeper = items[bucket.keeperIndex]!;
        if (!isPreferredSource(keeper) && isPreferredSource(item)) {
            removed.push(bucket.keeperIndex);
            bucket.keeperIndex = index;
        } else {
            removed.push(index);
        }
    }

    return removed.sort((a, b) => a - b);
}

export interface TitleArtistItem {
    title?: unknown;
    artist?: unknown;
}

export interface DedupeMusicListResult<T> {
    musicList: readonly T[];
    duplicates: number;
}

/**
 * 备份导入用的歌单内去重：按归一 title + artist 去重，保留首次出现的条目
 * 标题归一后为空的条目不参与去重，原样保留
 */
export function dedupeMusicByTitleArtist<T extends TitleArtistItem>(
    musicList: readonly T[],
): DedupeMusicListResult<T> {
    const seen = new Set<string>();
    const kept: T[] = [];
    let duplicates = 0;
    for (const item of musicList) {
        const title = normalizeDuplicateText(item.title);
        if (title.length === 0) {
            kept.push(item);
            continue;
        }
        const key = JSON.stringify([
            title,
            normalizeDuplicateText(item.artist),
        ]);
        if (seen.has(key)) {
            duplicates += 1;
            continue;
        }
        seen.add(key);
        kept.push(item);
    }
    return {
        musicList: duplicates > 0 ? kept : musicList,
        duplicates,
    };
}

/**
 * 备份导入用的歌单内去重：按 platform + id 去重，保留首次出现的条目
 */
export function dedupeMusicByMediaKey<T extends MediaRef>(
    musicList: readonly T[],
): DedupeMusicListResult<T> {
    const seen = new Set<string>();
    const kept: T[] = [];
    let duplicates = 0;
    for (const item of musicList) {
        const key = mediaKey(item);
        if (seen.has(key)) {
            duplicates += 1;
            continue;
        }
        seen.add(key);
        kept.push(item);
    }
    return {
        musicList: duplicates > 0 ? kept : musicList,
        duplicates,
    };
}
