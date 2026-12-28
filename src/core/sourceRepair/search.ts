/**
 * 修复源 / 自动换源的插件搜索编排：搜索候选、逐个取源探测、跳过 VIP / 试听受限候选
 * 纯异步编排，不写盘；写回留在 index.ts 与 autoSource.ts
 */
import { withTimeout } from '@/infra/timer';

import { durationDistance } from './match';
import { findPlayableSource } from './sourceAccess';

import type { NetworkMatch } from './replacement';
import type { SourceAttemptResult } from './sourceAccess';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, QualityKey } from '@/types';

/** 单次插件搜索超时（毫秒） */
const SEARCH_TIMEOUT_MS = 8000;

/** 每个插件最多尝试的匹配候选数（严格匹配后通常只有一两条） */
const MAX_CANDIDATES = 3;

export interface SearchOptions {
    qualityOrder: readonly QualityKey[];
    trialObserved(platform: string): boolean;
}

/** 在单个插件上搜索匹配候选，逐个取源，跳过受限候选并继续下一个 */
export async function searchPlayableOnPlugin(
    plugin: Plugin,
    target: MusicItem,
    query: string,
    signal: AbortSignal | undefined,
    matches: (target: MusicItem, candidate: MusicItem) => boolean,
    options: SearchOptions,
): Promise<SourceAttemptResult> {
    if (signal?.aborted) {
        return { match: null, restricted: false };
    }
    const result = await withTimeout(
        plugin.methods.search(query, 1, 'music'),
        SEARCH_TIMEOUT_MS,
        { signal },
    ).catch(() => null);
    if (signal?.aborted) {
        return { match: null, restricted: false };
    }
    const candidates = (result?.data ?? [])
        .filter(candidate => matches(target, candidate))
        .sort(
            (a, b) =>
                durationDistance(target, a) - durationDistance(target, b),
        )
        .slice(0, MAX_CANDIDATES);
    let restricted = false;
    for (const candidate of candidates) {
        if (signal?.aborted) {
            return { match: null, restricted };
        }
        const attempt = await findPlayableSource(
            plugin,
            candidate,
            options.qualityOrder,
            signal,
            options.trialObserved(plugin.platform),
        );
        if (attempt.match) {
            return { match: attempt.match, restricted };
        }
        restricted ||= attempt.restricted;
    }
    return { match: null, restricted };
}

/** 优先阶段并行搜索：谁先给出有效可播结果就用谁，全部无果时保留受限标记 */
export function searchPlayableConcurrently(
    plugins: readonly Plugin[],
    target: MusicItem,
    query: string,
    signal: AbortSignal,
    matches: (target: MusicItem, candidate: MusicItem) => boolean,
    options: SearchOptions,
): Promise<SourceAttemptResult> {
    if (plugins.length === 0 || signal.aborted) {
        return Promise.resolve({ match: null, restricted: false });
    }
    return new Promise(resolve => {
        let settled = false;
        let remaining = plugins.length;
        let restricted = false;
        const settle = (result: SourceAttemptResult): void => {
            if (settled) {
                return;
            }
            settled = true;
            signal.removeEventListener('abort', onAbort);
            resolve(result);
        };
        const onAbort = (): void =>
            settle({ match: null, restricted });
        signal.addEventListener('abort', onAbort, { once: true });
        for (const plugin of plugins) {
            const done = (attempt: SourceAttemptResult): void => {
                if (settled) {
                    return;
                }
                if (attempt.match) {
                    settle({ match: attempt.match, restricted: false });
                    return;
                }
                restricted ||= attempt.restricted;
                remaining -= 1;
                if (remaining === 0) {
                    settle({ match: null, restricted });
                }
            };
            searchPlayableOnPlugin(
                plugin,
                target,
                query,
                signal,
                matches,
                options,
            ).then(done, () =>
                done({ match: null, restricted: false }),
            );
        }
    });
}

export type { NetworkMatch };
