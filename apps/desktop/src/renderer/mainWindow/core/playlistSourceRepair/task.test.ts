/**
 * 歌单批量修复任务：100 首分批、单首失败不中断、停止时写回暂存小批、写回失败终止
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
    IMusicItemSlim,
    IReplaceMusicSourceBatchResultItem,
    IReplaceMusicSourceParams,
} from '@appTypes/infra/playlist';
import { runSourceRepairTask, type ISourceRepairTaskDeps } from './task';

function makeRaw(index: number, pending = true): IMusic.IMusicItem {
    const raw: Record<string, unknown> = {
        platform: 'origin',
        id: `song-${index}`,
        title: `Song ${index}`,
        artist: `Artist ${index}`,
        duration: 200,
    };
    if (pending) raw.pending = true;
    return raw as IMusic.IMusicItem;
}

function makeSlim(index: number): IMusicItemSlim {
    return {
        platform: 'origin',
        id: `song-${index}`,
        title: `Song ${index}`,
        artist: `Artist ${index}`,
        album: '',
        duration: 200,
        artwork: null,
    };
}

function candidateFor(raw: IMusic.IMusicItem): IMusic.IMusicItem {
    return {
        platform: 'p1',
        id: `new-${raw.id}`,
        title: raw.title,
        artist: raw.artist,
        duration: raw.duration,
    } as IMusic.IMusicItem;
}

interface IFakeDepsOptions {
    items: IMusic.IMusicItem[];
    slims?: IMusicItemSlim[];
    batchSize?: number;
    songConcurrency?: number;
    checkedPlugins?: ISourceRepairTaskDeps['checkedPlugins'];
    fallbackPlugins?: ISourceRepairTaskDeps['fallbackPlugins'];
    includeLocal?: boolean;
    search?: ISourceRepairTaskDeps['search'];
    replaceBatch?: ISourceRepairTaskDeps['replaceMusicSourceBatch'];
}

function createDeps(options: IFakeDepsOptions) {
    const rawReads: number[] = [];
    const writebacks: IReplaceMusicSourceParams[][] = [];
    const rawMap = new Map(options.items.map((item) => [`${item.platform}:${item.id}`, item]));
    const slims = options.slims ?? options.items.map((item) => makeSlimFromRaw(item));

    const deps: ISourceRepairTaskDeps = {
        playlistId: 'playlist-1',
        includeLocal: options.includeLocal ?? false,
        checkedPlugins: options.checkedPlugins ?? [{ hash: 'h1', platform: 'p1' }],
        fallbackPlugins: options.fallbackPlugins ?? [],
        getPlaylistSlimList: async () => slims,
        getRawMusicItems: async (keys) => {
            rawReads.push(keys.length);
            const result: IMusic.IMusicItem[] = [];
            for (const key of keys) {
                const raw = rawMap.get(`${key.platform}:${key.id}`);
                if (raw) result.push(raw);
            }
            return result;
        },
        loadLocalCandidates: async () => [],
        search:
            options.search ??
            (async (_hash, query) => {
                const match = /^Song (\d+) Artist/.exec(query);
                const index = match ? Number(match[1]) : null;
                const raw = index !== null ? rawMap.get(`origin:song-${index}`) : undefined;
                return { data: raw ? [candidateFor(raw)] : [] };
            }),
        getMediaSource: async () => ({
            url: 'https://cdn.example.com/song.mp3',
            quality: 'standard',
        }),
        probe: async () => {},
        replaceMusicSourceBatch:
            options.replaceBatch ??
            (async (params) => {
                writebacks.push(params);
                return params.map(
                    () =>
                        ({
                            success: true,
                            result: {
                                item: makeSlim(0),
                                from: { platform: 'origin', id: 'old' },
                                to: { platform: 'p1', id: 'new' },
                                merged: false,
                            },
                        }) as IReplaceMusicSourceBatchResultItem,
                );
            }),
        batchSize: options.batchSize ?? 100,
        songConcurrency: options.songConcurrency ?? 3,
    };
    return { deps, rawReads, writebacks };
}

function makeSlimFromRaw(raw: IMusic.IMusicItem): IMusicItemSlim {
    return {
        platform: raw.platform,
        id: raw.id,
        title: raw.title,
        artist: raw.artist,
        album: raw.album ?? '',
        duration: raw.duration ?? null,
        artwork: raw.artwork ?? null,
    };
}

describe('runSourceRepairTask', () => {
    it('205 首按 100 首分批读取、匹配并整批写回', async () => {
        const items = Array.from({ length: 205 }, (_, i) => makeRaw(i + 1));
        const { deps, rawReads, writebacks } = createDeps({ items });
        const controller = new AbortController();
        const progress: Array<Record<string, unknown>> = [];
        const ctx = {
            signal: controller.signal,
            report: (p: Record<string, unknown>) => progress.push({ ...p }),
        };

        const result = await runSourceRepairTask(deps, ctx);

        assert.deepEqual(result, { outcome: 'completed', succeeded: 205, failed: 0 });
        // 阶段一与阶段二各按 100、100、5 读取
        assert.deepEqual(rawReads, [100, 100, 5, 100, 100, 5]);
        assert.deepEqual(
            writebacks.map((batch) => batch.length),
            [100, 100, 5],
        );
        assert.ok(progress[0]?.indeterminate === true);
        const progressReports = progress.filter((p) => p.indeterminate === false);
        assert.equal(progressReports[0]?.current, 1);
        assert.equal(progressReports[0]?.total, 205);
        assert.equal(progressReports[progressReports.length - 1]?.current, 205);
        assert.equal(progressReports[progressReports.length - 1]?.succeeded, 205);
    });

    it('跳过本地歌曲、重复键与已有有效音源的歌曲，只匹配待修复歌曲', async () => {
        const playable = {
            ...makeRaw(2, false),
            url: 'https://cdn/song-2.mp3',
        } as IMusic.IMusicItem;
        const raws = [makeRaw(1), playable];
        const slims = [
            makeSlim(1),
            makeSlim(1),
            makeSlim(2),
            {
                ...makeSlim(99),
                platform: '本地',
                id: 'local-99',
                title: 'Song 99',
                artist: 'Artist 99',
            },
        ];
        const { deps, writebacks } = createDeps({
            items: raws,
            slims,
            search: async (_hash, query) => {
                const match = /^Song (\d+) Artist/.exec(query);
                const index = match ? Number(match[1]) : null;
                const raw = raws.find((item) => item.id === `song-${index}`);
                return { data: raw ? [candidateFor(raw)] : [] };
            },
        });
        const controller = new AbortController();

        const result = await runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });

        assert.deepEqual(result, { outcome: 'completed', succeeded: 1, failed: 0 });
        assert.equal(writebacks.length, 1);
        assert.equal(writebacks[0].length, 1);
        assert.equal(writebacks[0][0].id, 'song-1');
    });

    it('未标记 pending 但缺少有效音源的在线歌曲也作为待修复歌曲', async () => {
        const items = [makeRaw(1, false)];
        const { deps, writebacks } = createDeps({ items });
        const controller = new AbortController();

        const result = await runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });

        assert.deepEqual(result, { outcome: 'completed', succeeded: 1, failed: 0 });
        assert.equal(writebacks[0].length, 1);
        assert.equal(writebacks[0][0].id, 'song-1');
    });

    it('单首匹配不到或单首异常只计失败，不中断整批', async () => {
        const items = [makeRaw(1), makeRaw(2), makeRaw(3)];
        const { deps, writebacks } = createDeps({
            items,
            search: async (_hash, query) => {
                if (query.startsWith('Song 2')) throw new Error('boom');
                const match = /^Song (\d+) Artist/.exec(query);
                const index = match ? Number(match[1]) : null;
                const raw = items.find((item) => item.id === `song-${index}`);
                return { data: raw ? [candidateFor(raw)] : [] };
            },
        });
        const controller = new AbortController();

        const result = await runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });

        assert.deepEqual(result, { outcome: 'completed', succeeded: 2, failed: 1 });
        assert.equal(writebacks[0].length, 2);
    });

    it('停止后不再开始新批次，已匹配未写回的小批仍写回', async () => {
        const items = [makeRaw(1), makeRaw(2)];
        const controller = new AbortController();
        const searched: string[] = [];
        const { deps, writebacks } = createDeps({
            items,
            batchSize: 1,
            songConcurrency: 1,
            search: async (_hash, query) => {
                searched.push(query);
                const match = /^Song (\d+) Artist/.exec(query);
                const index = match ? Number(match[1]) : null;
                const raw = items.find((item) => item.id === `song-${index}`);
                return { data: raw ? [candidateFor(raw)] : [] };
            },
            replaceBatch: async (params) => {
                writebacks.push(params);
                controller.abort();
                return params.map(
                    () =>
                        ({
                            success: true,
                            result: {
                                item: makeSlim(0),
                                from: { platform: 'origin', id: 'old' },
                                to: { platform: 'p1', id: 'new' },
                                merged: false,
                            },
                        }) as IReplaceMusicSourceBatchResultItem,
                );
            },
        });

        const result = await runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });

        // batchSize=1：第一批写回时请求停止，不再处理第二批
        assert.deepEqual(result, { outcome: 'stopped', succeeded: 1, failed: 0 });
        assert.equal(searched.length, 1);
        assert.equal(writebacks.length, 1);
        assert.equal(writebacks[0].length, 1);
    });

    it('匹配途中停止时忽略在途结果，但已匹配未写回的小批仍写回', async () => {
        const items = [makeRaw(1), makeRaw(2)];
        const controller = new AbortController();
        let releaseSecond!: () => void;
        const secondGate = new Promise<void>((resolve) => {
            releaseSecond = resolve;
        });
        const { deps, writebacks } = createDeps({
            items,
            batchSize: 100,
            songConcurrency: 2,
            search: async (_hash, query) => {
                const match = /^Song (\d+) Artist/.exec(query);
                const index = match ? Number(match[1]) : null;
                if (index === 2) {
                    await secondGate;
                }
                const raw = items.find((item) => item.id === `song-${index}`);
                return { data: raw ? [candidateFor(raw)] : [] };
            },
            replaceBatch: async (params) => {
                writebacks.push(params);
                return params.map(
                    () =>
                        ({
                            success: true,
                            result: {
                                item: makeSlim(0),
                                from: { platform: 'origin', id: 'old' },
                                to: { platform: 'p1', id: 'new' },
                                merged: false,
                            },
                        }) as IReplaceMusicSourceBatchResultItem,
                );
            },
        });

        const runPromise = runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });
        // 等第一首匹配完成并进入暂存区后停止，第二首还卡在搜索在途
        await new Promise((resolve) => setTimeout(resolve, 10));
        controller.abort();
        releaseSecond();

        const result = await runPromise;
        assert.deepEqual(result, { outcome: 'stopped', succeeded: 1, failed: 0 });
        assert.equal(writebacks.length, 1);
        assert.equal(writebacks[0].length, 1);
        assert.equal(writebacks[0][0].id, 'song-1');
    });

    it('批量写回失败向上抛错并终止任务', async () => {
        const items = [makeRaw(1), makeRaw(2), makeRaw(3)];
        let writebackCalls = 0;
        const { deps } = createDeps({
            items,
            batchSize: 2,
            replaceBatch: async () => {
                writebackCalls++;
                if (writebackCalls === 2) throw new Error('transaction rolled back');
                return [
                    {
                        success: true,
                        result: {
                            item: makeSlim(0),
                            from: { platform: 'origin', id: 'old' },
                            to: { platform: 'p1', id: 'new' },
                            merged: false,
                        },
                    },
                ];
            },
        });
        // 第一批判定成功两条，fake 只返回一条也能继续；重点在第二批抛错
        await assert.rejects(
            () =>
                runSourceRepairTask(deps, {
                    signal: new AbortController().signal,
                    report: () => {},
                }),
            /transaction rolled back/,
        );
        assert.equal(writebackCalls, 2);
    });

    it('开始前已停止时直接返回 stopped', async () => {
        const items = [makeRaw(1)];
        const { deps } = createDeps({ items });
        const controller = new AbortController();
        controller.abort();

        const result = await runSourceRepairTask(deps, {
            signal: controller.signal,
            report: () => {},
        });

        assert.deepEqual(result, { outcome: 'stopped', succeeded: 0, failed: 0 });
    });
});
