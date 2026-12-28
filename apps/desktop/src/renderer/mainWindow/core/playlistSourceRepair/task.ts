/**
 * 歌单批量修复歌曲源任务：
 * - 按 100 首分批读取 raw 判断待修复歌曲、分批匹配、分批暂存写回
 * - 不常驻整张歌单的替换快照；只保留去重后的待修 key 列表
 * - 单首匹配异常只计失败不中断整批；批量写回失败直接向上抛错终止任务（主进程已回滚本批）
 * - 协作式停止：不再开始新歌、忽略在途结果，已匹配未写回的小批仍写回
 */
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { compositeKey } from '@common/mediaKey';
import type {
    IMusicItemSlim,
    IReplaceMusicSourceBatchResultItem,
    IReplaceMusicSourceParams,
} from '@appTypes/infra/playlist';
import type { IRepairPluginRef, ISourceSearchDeps } from './sourceSearch';
import { findReplacementSource } from './sourceSearch';
import { isRepairCandidate } from './targets';

export const SOURCE_REPAIR_BATCH_SIZE = 100;
export const SOURCE_REPAIR_SONG_CONCURRENCY = 3;

export interface ISourceRepairTaskDeps {
    playlistId: string;
    includeLocal: boolean;
    checkedPlugins: readonly IRepairPluginRef[];
    fallbackPlugins: readonly IRepairPluginRef[];
    getPlaylistSlimList(playlistId: string): Promise<IMusicItemSlim[]>;
    getRawMusicItems(keys: IMedia.IMediaBase[]): Promise<IMusic.IMusicItem[]>;
    loadLocalCandidates(): Promise<readonly IMusic.IMusicItem[]>;
    search(hash: string, query: string): Promise<unknown>;
    getMediaSource(
        hash: string,
        musicItem: IMusic.IMusicItem,
    ): Promise<import('@appTypes/infra/pluginManager').IGetMediaSourceResult | null>;
    probe(url: string): Promise<void>;
    replaceMusicSourceBatch(
        params: IReplaceMusicSourceParams[],
    ): Promise<IReplaceMusicSourceBatchResultItem[]>;
    batchSize?: number;
    songConcurrency?: number;
}

export interface ISourceRepairReporter {
    report(progress: {
        indeterminate?: boolean;
        current?: number;
        total?: number;
        succeeded?: number;
        failed?: number;
    }): void;
}

export interface ISourceRepairRunResult {
    outcome: 'completed' | 'stopped';
    succeeded: number;
    failed: number;
}

interface ITargetKey {
    platform: string;
    id: string;
}

function keyOf(item: { platform: unknown; id: unknown }): string {
    return compositeKey(String(item.platform), String(item.id));
}

function toTargetKey(item: { platform: unknown; id: unknown }): ITargetKey | null {
    if (typeof item.platform !== 'string' || item.platform.trim() === '') return null;
    if (typeof item.id === 'string') {
        if (item.id.trim() === '') return null;
        return { platform: item.platform, id: item.id };
    }
    if (typeof item.id === 'number' && Number.isFinite(item.id)) {
        return { platform: item.platform, id: String(item.id) };
    }
    return null;
}

function mapRawByKey(items: IMusic.IMusicItem[]): Map<string, IMusic.IMusicItem> {
    const map = new Map<string, IMusic.IMusicItem>();
    for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const key = toTargetKey(item);
        if (key) map.set(keyOf(key), item);
    }
    return map;
}

function raceWithAbort<T>(
    promise: Promise<T>,
    signal: AbortSignal,
): Promise<{ aborted: true } | { aborted: false; value: T }> {
    if (signal.aborted) return Promise.resolve({ aborted: true });
    return new Promise((resolve, reject) => {
        const cleanup = () => signal.removeEventListener('abort', onAbort);
        const onAbort = () => {
            cleanup();
            resolve({ aborted: true });
        };
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (value) => {
                cleanup();
                if (signal.aborted) resolve({ aborted: true });
                else resolve({ aborted: false, value });
            },
            (error) => {
                cleanup();
                if (signal.aborted) resolve({ aborted: true });
                else reject(error);
            },
        );
    });
}

export async function runSourceRepairTask(
    deps: ISourceRepairTaskDeps,
    ctx: ISourceRepairReporter & { signal: AbortSignal },
): Promise<ISourceRepairRunResult> {
    const batchSize = deps.batchSize ?? SOURCE_REPAIR_BATCH_SIZE;
    const songConcurrency = deps.songConcurrency ?? SOURCE_REPAIR_SONG_CONCURRENCY;
    const signal = ctx.signal;

    ctx.report({ indeterminate: true, current: 0, total: 0, succeeded: 0, failed: 0 });

    // ── 阶段一：分批读取歌单 raw，收集去重后的待修复 key ──
    const slimList = await deps.getPlaylistSlimList(deps.playlistId);
    if (signal.aborted) return { outcome: 'stopped', succeeded: 0, failed: 0 };

    const seenKeys = new Set<string>();
    const targets: ITargetKey[] = [];
    for (let start = 0; start < slimList.length; start += batchSize) {
        if (signal.aborted) return { outcome: 'stopped', succeeded: 0, failed: 0 };
        const chunk = slimList.slice(start, start + batchSize);
        const keysToRead: ITargetKey[] = [];
        for (const item of chunk) {
            if (item.platform === LOCAL_PLUGIN_NAME) continue;
            const key = toTargetKey(item);
            if (!key) continue;
            const composite = keyOf(key);
            if (seenKeys.has(composite)) continue;
            seenKeys.add(composite);
            keysToRead.push(key);
        }
        if (keysToRead.length === 0) continue;
        const raws = await deps.getRawMusicItems(keysToRead);
        if (signal.aborted) return { outcome: 'stopped', succeeded: 0, failed: 0 };
        const rawByKey = mapRawByKey(raws);
        for (const key of keysToRead) {
            const raw = rawByKey.get(keyOf(key));
            if (!raw) continue;
            if (isRepairCandidate(raw as unknown as Record<string, unknown>)) {
                targets.push(key);
            }
        }
    }

    const total = targets.length;
    let succeeded = 0;
    let failed = 0;
    let processed = 0;
    let localCandidates: readonly IMusic.IMusicItem[] | null = null;

    const reportProgress = () => {
        ctx.report({
            indeterminate: false,
            current: total === 0 ? 0 : Math.min(total, processed < total ? processed + 1 : total),
            total,
            succeeded,
            failed,
        });
    };

    if (total === 0) {
        return { outcome: 'completed', succeeded: 0, failed: 0 };
    }
    reportProgress();

    // ── 阶段二：每批 100 首读取 raw、匹配、暂存并整批写回 ──
    for (let start = 0; start < total; start += batchSize) {
        if (signal.aborted) {
            return { outcome: 'stopped', succeeded, failed };
        }
        const batchKeys = targets.slice(start, start + batchSize);
        const rawItems = await deps.getRawMusicItems(batchKeys);
        if (signal.aborted) {
            return { outcome: 'stopped', succeeded, failed };
        }
        const rawByKey = mapRawByKey(rawItems);

        if (!localCandidates) {
            try {
                localCandidates = await deps.loadLocalCandidates();
            } catch {
                localCandidates = [];
            }
        }
        if (signal.aborted) {
            return { outcome: 'stopped', succeeded, failed };
        }

        const staged: Array<{ index: number; params: IReplaceMusicSourceParams }> = [];
        let cursor = 0;

        const advanceProcessed = (failedDelta: number) => {
            processed++;
            if (failedDelta) failed += failedDelta;
            reportProgress();
        };

        const worker = async () => {
            while (true) {
                if (signal.aborted) return;
                const index = cursor++;
                if (index >= batchKeys.length) return;
                const key = batchKeys[index];
                const raw = rawByKey.get(keyOf(key));
                if (!raw) {
                    advanceProcessed(1);
                    continue;
                }
                if (!isRepairCandidate(raw as unknown as Record<string, unknown>)) {
                    advanceProcessed(0);
                    continue;
                }

                const searchDeps: ISourceSearchDeps = {
                    includeLocal: deps.includeLocal,
                    localCandidates: localCandidates ?? [],
                    checkedPlugins: deps.checkedPlugins,
                    fallbackPlugins: deps.fallbackPlugins,
                    search: deps.search,
                    getMediaSource: deps.getMediaSource,
                    probe: deps.probe,
                    isStale: () => signal.aborted,
                };

                try {
                    const outcome = await raceWithAbort(
                        findReplacementSource(raw, searchDeps),
                        signal,
                    );
                    if (outcome.aborted) return;
                    if (signal.aborted) return;
                    if ('value' in outcome && outcome.value) {
                        staged.push({
                            index,
                            params: {
                                platform: raw.platform,
                                id: raw.id,
                                source: outcome.value.replacement,
                            },
                        });
                        advanceProcessed(0);
                    } else {
                        advanceProcessed(1);
                    }
                } catch {
                    if (signal.aborted) return;
                    advanceProcessed(1);
                }
            }
        };

        await Promise.all(
            Array.from({ length: Math.min(songConcurrency, batchKeys.length) }, () => worker()),
        );

        // 已匹配但还没写回的小批：即使已停止也照常提交；写回失败向上抛错终止
        if (staged.length > 0) {
            staged.sort((a, b) => a.index - b.index);
            const params = staged.map((entry) => entry.params);
            const results = await deps.replaceMusicSourceBatch(params);
            for (const entry of results) {
                if (entry.success) succeeded++;
                else failed++;
            }
            ctx.report({ succeeded, failed });
        }

        if (signal.aborted) {
            return { outcome: 'stopped', succeeded, failed };
        }
    }

    ctx.report({
        indeterminate: false,
        current: total,
        total,
        succeeded,
        failed,
    });
    return { outcome: 'completed', succeeded, failed };
}
