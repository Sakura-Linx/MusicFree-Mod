/**
 * 候选音源的 VIP / 试听判定：插件元数据 + HTTP 探测（大小 / 类型）+ 播放期早结束观察
 * 命中任一限制即视为不可用候选，由调用方跳过继续下一候选；全部受限时保留原歌并提示。
 */
import { probeHttpSourceMeta } from '@/infra/httpProbe';
import { withTimeout } from '@/infra/timer';
import {
    detectMetadataAccess,
    detectProbeAccess,
    isBlockedAccess,
    mergeAccess,
} from '@/utils/mediaAccess';

import { sourceHeaders } from './replacement';

import type { NetworkMatch } from './replacement';
import type { Plugin } from '@/core/plugin';
import type { HttpProbeMeta } from '@/infra/httpProbe';
import type { MediaSource, MusicItem, QualityKey } from '@/types';

/** 单次 getMediaSource 超时（毫秒） */
export const GET_SOURCE_TIMEOUT_MS = 10000;

/** 一次候选搜索的结果：命中的可播源，或未命中但遇到过受限候选 */
export interface SourceAttemptResult {
    match: NetworkMatch | null;
    restricted: boolean;
}

/** 判断单条插件音源是否被 VIP / 试听限制拦截 */
export function isRestrictedSource(
    source: MediaSource,
    meta: HttpProbeMeta | undefined,
    item: MusicItem,
    trialObserved = false,
): boolean {
    const access = mergeAccess(
        detectMetadataAccess(source, item),
        detectProbeAccess(meta ?? {}, item.duration),
        trialObserved ? { vip: false, trial: true } : { vip: false, trial: false },
    );
    return isBlockedAccess(access);
}

/** 在插件上按音质顺序取源并探测；跳过受限候选，返回首个真实可用的源 */
export async function findPlayableSource(
    plugin: Plugin,
    item: MusicItem,
    qualities: readonly QualityKey[],
    signal?: AbortSignal,
    trialObserved = false,
): Promise<SourceAttemptResult> {
    if (trialObserved) {
        return { match: null, restricted: true };
    }
    let restricted = false;
    for (const quality of qualities) {
        if (signal?.aborted) {
            return { match: null, restricted };
        }
        const source = await withTimeout(
            plugin.methods.getMediaSource(item, quality),
            GET_SOURCE_TIMEOUT_MS,
            { signal },
        ).catch(() => null);
        if (signal?.aborted) {
            return { match: null, restricted };
        }
        if (!source) {
            continue;
        }
        const url = typeof source.url === 'string' ? source.url.trim() : '';
        if (!/^https?:\/\//i.test(url)) {
            continue;
        }
        const headers = sourceHeaders(source);
        const meta = await probeHttpSourceMeta(url, headers, { signal });
        if (signal?.aborted) {
            return { match: null, restricted };
        }
        if (!meta.reachable) {
            continue;
        }
        if (isRestrictedSource(source, meta, item, trialObserved)) {
            restricted = true;
            continue;
        }
        return {
            match: {
                item,
                source: { ...source, url },
                quality: source.quality ?? quality,
            },
            restricted,
        };
    }
    return { match: null, restricted };
}
