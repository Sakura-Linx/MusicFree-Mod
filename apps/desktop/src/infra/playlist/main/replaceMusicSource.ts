/**
 * playlist — 统一写回接口（主进程部分）
 *
 * 把一首歌写成有效音源状态：可在原标识上补齐音源，也可迁移到新来源标识。
 * - 先校验原行/目标行并做幂等短路，再在事务外探测新音源可播放（网络请求不能放进同步事务）
 * - 事务内二次校验后合并展示列与 raw（保留扩展字段、清理 pending），迁移全部歌单关系（含播放队列）
 * - 不同标识且目标已存在时合并到目标，避免重复行和主键冲突
 * - 批量写回共用同一核心，一条事务写整批，失败回滚并向上抛错；一批只广播一次
 * - 探测单首接口保持不变；新增探测 IPC 供批量匹配前使用
 */
import { ipcMain } from 'electron';
import type { IReplaceMusicSourceBatchResultItem } from '@appTypes/infra/playlist';
import { IPC, type IPlaylistEvent } from '../common/constant';
import { probePlayableUrl } from './probePlayableUrl';
import type { IPlaylistQueries } from './queries';
import {
    applyReplaceInTransaction,
    getReplaceQueries,
    normalizeReplaceParams,
    precheckReplace,
    toReplaceResult,
    type INormalizedReplaceParams,
    type ReplaceSourceQueries,
} from './replaceMusicSourceCore';

const MAX_BATCH_SIZE = 100;
const PROBE_CONCURRENCY = 4;

async function mapLimited<T, R>(
    items: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const run = async () => {
        while (true) {
            const index = next++;
            if (index >= items.length) return;
            results[index] = await worker(items[index], index);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function registerReplaceMusicSource(
    database: { getDatabase(): import('better-sqlite3').Database },
    queries: IPlaylistQueries,
    broadcast: (event: IPlaylistEvent) => void,
): void {
    let replaceQueries: ReplaceSourceQueries | null = null;

    ipcMain.handle(IPC.REPLACE_MUSIC_SOURCE, async (_evt, rawParams: unknown) => {
        const params = normalizeReplaceParams(rawParams);
        const db = database.getDatabase();
        replaceQueries = getReplaceQueries(db, replaceQueries);
        const q = replaceQueries;

        const precheck = precheckReplace(params, queries);
        if (precheck.idempotentResult) return precheck.idempotentResult;

        // 网络/文件探测放在事务外；better-sqlite3 的事务回调必须同步
        await probePlayableUrl(params.sourceUrl);

        let outcome: ReturnType<typeof applyReplaceInTransaction> | undefined;
        db.transaction(() => {
            outcome = applyReplaceInTransaction(params, queries, q);
        })();

        if (!outcome) throw new Error('Failed to replace music source');
        if (outcome.wrote) {
            queries.cleanOrphanMusic.run();
            broadcast({ origin: 'internal' });
        }
        return toReplaceResult(params, outcome);
    });

    ipcMain.handle(IPC.PROBE_MUSIC_SOURCE, async (_evt, rawUrl: unknown) => {
        if (typeof rawUrl !== 'string') throw new Error('Invalid media url');
        await probePlayableUrl(rawUrl);
    });

    ipcMain.handle(
        IPC.REPLACE_MUSIC_SOURCE_BATCH,
        async (_evt, rawItems: unknown): Promise<IReplaceMusicSourceBatchResultItem[]> => {
            if (!Array.isArray(rawItems)) throw new Error('Invalid batch params');
            if (rawItems.length > MAX_BATCH_SIZE) throw new Error('Batch size exceeded');
            if (rawItems.length === 0) return [];

            const paramsList: INormalizedReplaceParams[] = rawItems.map(normalizeReplaceParams);
            const db = database.getDatabase();
            replaceQueries = getReplaceQueries(db, replaceQueries);
            const q = replaceQueries;

            // 先做与单首相同的幂等预检，找出确实需要探测的项
            type Prepared =
                | { kind: 'result'; result: IReplaceMusicSourceBatchResultItem }
                | { kind: 'ready'; params: INormalizedReplaceParams; index: number };
            const prepared: Prepared[] = paramsList.map((params, index) => {
                const precheck = precheckReplace(params, queries);
                if (precheck.idempotentResult) {
                    return {
                        kind: 'result',
                        result: { success: true, result: precheck.idempotentResult },
                    };
                }
                return { kind: 'ready', params, index };
            });

            const ready = prepared.filter(
                (item): item is Extract<Prepared, { kind: 'ready' }> => item.kind === 'ready',
            );

            // 探测失败只淘汰这一条；不把网络探测错误当写库失败
            const probeResults = await mapLimited(ready, PROBE_CONCURRENCY, async (item) => {
                try {
                    await probePlayableUrl(item.params.sourceUrl);
                    return { ok: true as const };
                } catch (error) {
                    return { ok: false as const, error: errorMessage(error) };
                }
            });

            const outcomeAt = new Map<number, IReplaceMusicSourceBatchResultItem>();
            for (let i = 0; i < prepared.length; i++) {
                const entry = prepared[i];
                if (entry.kind === 'result') outcomeAt.set(i, entry.result);
            }
            const writable: Array<{ index: number; params: INormalizedReplaceParams }> = [];
            for (let i = 0; i < ready.length; i++) {
                const item = ready[i];
                const probe = probeResults[i];
                if (!probe.ok) {
                    outcomeAt.set(item.index, { success: false, error: probe.error });
                } else {
                    writable.push({ index: item.index, params: item.params });
                }
            }

            let anyWrote = false;
            if (writable.length > 0) {
                // 整批写库：任何数据库/状态错误抛出，事务回滚，向上抛错
                db.transaction(() => {
                    for (const { index, params } of writable) {
                        const outcome = applyReplaceInTransaction(params, queries, q);
                        if (outcome.wrote) anyWrote = true;
                        outcomeAt.set(index, {
                            success: true,
                            result: toReplaceResult(params, outcome),
                        });
                    }
                })();
            }

            if (anyWrote) {
                queries.cleanOrphanMusic.run();
                broadcast({ origin: 'internal' });
            }

            return paramsList.map((_, index) => {
                const result = outcomeAt.get(index);
                if (!result) throw new Error('Failed to replace music source');
                return result;
            });
        },
    );
}
