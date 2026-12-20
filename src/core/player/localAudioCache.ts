/**
 * 完整音频文件缓存（原生侧）薄端口：按歌曲 cacheKey 查完整文件路径 / 删除对应缓存。
 * 查找失败、超时或桥未实现一律当未命中，不阻断正常在线解析。
 */
import { withTimeout } from '@/infra/timer';
import { audioEngine } from '@/native/audioEngine';

import type { AudioItem } from '@/native/audioEngine';

/** 查询 / 删除超时（毫秒）：本地磁盘操作应瞬回，桥卡住不能拖垮整次解析 */
const LOCAL_CACHE_TIMEOUT_MS = 1500;

export interface LocalAudioFileCache {
    /** 完整缓存命中返本地绝对路径；未命中 / 失败返 null */
    findPath(cacheKey: string): Promise<string | null>;
    /** 删除该曲的完整文件与字节桶（失败静默） */
    remove(audioItem: AudioItem): Promise<void>;
}

class NativeLocalAudioFileCache implements LocalAudioFileCache {
    async findPath(cacheKey: string): Promise<string | null> {
        // 旧原生包 / 单测 mock 可能没有该方法：按未命中处理
        const bridge = audioEngine as Partial<typeof audioEngine> | undefined;
        if (!bridge || typeof bridge.getCachedAudioPath !== 'function') {
            return null;
        }
        try {
            const path = await withTimeout(
                bridge.getCachedAudioPath(cacheKey),
                LOCAL_CACHE_TIMEOUT_MS,
                { runInBackground: false },
            );
            return typeof path === 'string' && path.length > 0 ? path : null;
        } catch {
            return null;
        }
    }

    async remove(audioItem: AudioItem): Promise<void> {
        const bridge = audioEngine as Partial<typeof audioEngine> | undefined;
        if (!bridge || typeof bridge.removeCache !== 'function') {
            return;
        }
        try {
            await withTimeout(bridge.removeCache(audioItem), LOCAL_CACHE_TIMEOUT_MS, {
                runInBackground: false,
            });
        } catch {
            // best-effort：删除失败不阻断后续在线重解析
        }
    }
}

export const localAudioFileCache: LocalAudioFileCache =
    new NativeLocalAudioFileCache();
