/**
 * 单首替换来源查找：本地优先、勾选插件并行按返回顺序、未勾选插件串行兜底
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import type { IReplaceMusicSourceInput } from '@appTypes/infra/playlist';
import { findReplacementSource, type ISourceSearchDeps } from './sourceSearch';

const TARGET = {
    platform: 'origin',
    id: 'o1',
    title: '晴天 (Live)',
    artist: '周杰伦',
    duration: 269,
} as IMusic.IMusicItem;

interface IFakeCandidate {
    id: string;
    platform?: string;
    title?: string;
    artist?: string;
    duration?: number;
}

function candidate(raw: IFakeCandidate): IMusic.IMusicItem {
    return {
        platform: raw.platform ?? 'p1',
        id: raw.id,
        title: raw.title ?? '晴天',
        artist: raw.artist ?? '周杰伦',
        duration: raw.duration ?? 270,
    } as IMusic.IMusicItem;
}

function source(url: string, extra: Partial<IGetMediaSourceResult> = {}): IGetMediaSourceResult {
    return { url, quality: 'standard', origin: 'plugin', ...extra };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

function baseDeps(overrides: Partial<ISourceSearchDeps> = {}): ISourceSearchDeps {
    return {
        includeLocal: true,
        localCandidates: [],
        checkedPlugins: [],
        fallbackPlugins: [],
        search: async () => ({ data: [] }),
        getMediaSource: async () => null,
        probe: async () => {},
        ...overrides,
    };
}

describe('findReplacementSource', () => {
    it('勾选本地时先匹配本地并探测，命中后不再调用插件', async () => {
        const calls: string[] = [];
        const deps = baseDeps({
            localCandidates: [
                {
                    ...candidate({ id: 'local-1' }),
                    platform: '本地',
                    url: 'file:///music/qingtian.mp3',
                    localPath: '/music/qingtian.mp3',
                } as IMusic.IMusicItem,
            ],
            checkedPlugins: [{ hash: 'h1', platform: 'p1' }],
            search: async () => {
                calls.push('search');
                return { data: [] };
            },
            probe: async (url) => {
                calls.push(`probe:${url}`);
            },
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.equal(result?.kind, 'local');
        assert.equal(result?.platform, '本地');
        assert.equal(result?.id, 'local-1');
        assert.equal(result?.replacement.url, 'file:///music/qingtian.mp3');
        assert.equal(result?.replacement.localPath, '/music/qingtian.mp3');
        assert.deepEqual(calls, ['probe:file:///music/qingtian.mp3']);
    });

    it('本地探测失败后继续搜索勾选插件', async () => {
        const calls: string[] = [];
        const deps = baseDeps({
            localCandidates: [
                {
                    ...candidate({ id: 'local-1' }),
                    platform: '本地',
                    url: 'file:///bad.mp3',
                } as IMusic.IMusicItem,
            ],
            checkedPlugins: [{ hash: 'h1', platform: 'p1' }],
            search: async (hash) => {
                calls.push(`search:${hash}`);
                return { data: [candidate({ id: 'p1-1' })] };
            },
            getMediaSource: async (hash) => {
                calls.push(`source:${hash}`);
                return source('https://cdn/1.mp3');
            },
            probe: async (url) => {
                calls.push(`probe:${url}`);
                if (url.startsWith('file:')) throw new Error('missing');
            },
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.equal(result?.kind, 'plugin');
        assert.equal(result?.id, 'p1-1');
        assert.deepEqual(calls, [
            'probe:file:///bad.mp3',
            'search:h1',
            'source:h1',
            'probe:https://cdn/1.mp3',
        ]);
    });

    it('勾选的多个插件并行搜索，按搜索返回顺序取到首个有效来源', async () => {
        const slow = deferred<unknown>();
        const searched: string[] = [];
        const deps = baseDeps({
            checkedPlugins: [
                { hash: 'h-slow', platform: 'p-slow' },
                { hash: 'h-fast', platform: 'p-fast' },
            ],
            search: async (hash) => {
                searched.push(hash);
                if (hash === 'h-slow') return slow.promise;
                return {
                    data: [candidate({ id: 'fast-1', platform: 'p-fast' })],
                };
            },
            getMediaSource: async (hash) => source(`https://cdn/${hash}.mp3`),
        });

        const resultPromise = findReplacementSource(TARGET, deps);
        const result = await resultPromise;
        assert.deepEqual(searched, ['h-slow', 'h-fast']);
        assert.equal(result?.id, 'fast-1');
        assert.equal(result?.platform, 'p-fast');
        assert.equal(result?.replacement.url, 'https://cdn/h-fast.mp3');

        // 慢插件稍后返回，不能影响已经采用的结果
        slow.resolve({ data: [candidate({ id: 'slow-1', platform: 'p-slow' })] });
        await Promise.resolve();
    });

    it('先返回的插件候选都无效时，再处理下一个返回的插件', async () => {
        const probes: string[] = [];
        const deps = baseDeps({
            checkedPlugins: [
                { hash: 'h1', platform: 'p1' },
                { hash: 'h2', platform: 'p2' },
            ],
            search: async (hash) =>
                hash === 'h1'
                    ? { data: [candidate({ id: 'first-1', platform: 'p1' })] }
                    : { data: [candidate({ id: 'second-1', platform: 'p2' })] },
            getMediaSource: async (hash) => source(`https://cdn/${hash}.mp3`),
            probe: async (url) => {
                probes.push(url);
                if (url.includes('h1')) throw new Error('unplayable');
            },
        });

        const result = await findReplacementSource(TARGET, deps);

        assert.equal(result?.platform, 'p2');
        assert.equal(result?.replacement.url, 'https://cdn/h2.mp3');
        assert.deepEqual(probes, ['https://cdn/h1.mp3', 'https://cdn/h2.mp3']);
    });

    it('勾选插件都失败后，未勾选本地在兜底里仍排第一', async () => {
        const calls: string[] = [];
        const deps = baseDeps({
            includeLocal: false,
            localCandidates: [
                {
                    ...candidate({ id: 'local-1' }),
                    platform: '本地',
                    url: 'file:///music/qingtian.mp3',
                } as IMusic.IMusicItem,
            ],
            checkedPlugins: [{ hash: 'h1', platform: 'p1' }],
            fallbackPlugins: [{ hash: 'h2', platform: 'p2' }],
            search: async (hash) => {
                calls.push(`search:${hash}`);
                return { data: [] };
            },
            probe: async (url) => {
                calls.push(`probe:${url}`);
            },
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.equal(result?.kind, 'local');
        assert.equal(result?.id, 'local-1');
        assert.deepEqual(calls, ['search:h1', 'probe:file:///music/qingtian.mp3']);
    });

    it('未勾选插件按配置顺序串行搜索，错误视为无结果', async () => {
        const calls: string[] = [];
        const deps = baseDeps({
            includeLocal: false,
            checkedPlugins: [{ hash: 'h-checked', platform: 'p-checked' }],
            fallbackPlugins: [
                { hash: 'h-2', platform: 'p2' },
                { hash: 'h-3', platform: 'p3' },
            ],
            search: async (hash) => {
                calls.push(hash);
                if (hash === 'h-checked') throw new Error('search failed');
                if (hash === 'h-2')
                    return { data: [candidate({ id: 'wrong', platform: 'p2', title: '七里香' })] };
                return { data: [candidate({ id: 'right', platform: 'p3' })] };
            },
            getMediaSource: async (hash) => source(`https://cdn/${hash}.mp3`),
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.deepEqual(calls, ['h-checked', 'h-2', 'h-3']);
        assert.equal(result?.id, 'right');
        assert.equal(result?.platform, 'p3');
        assert.equal(result?.replacement.url, 'https://cdn/h-3.mp3');
    });

    it('插件返回的严格匹配候选都取不到源或探测失败时视为无结果', async () => {
        const probes: string[] = [];
        const deps = baseDeps({
            checkedPlugins: [{ hash: 'h1', platform: 'p1' }],
            search: async () => ({
                data: [candidate({ id: 'c1' }), candidate({ id: 'c2' }), candidate({ id: 'c3' })],
            }),
            getMediaSource: async (_hash, item) => {
                if (item.id === 'c1') throw new Error('plugin error');
                if (item.id === 'c2') return null;
                return source('https://cdn/c3.mp3');
            },
            probe: async (url) => {
                probes.push(url);
                throw new Error('probe failed');
            },
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.equal(result, null);
        assert.deepEqual(probes, ['https://cdn/c3.mp3']);
    });

    it('写回替换来源带上新来源元数据与内嵌音源', async () => {
        const deps = baseDeps({
            checkedPlugins: [{ hash: 'h1', platform: 'p1' }],
            search: async () => ({
                data: [
                    candidate({
                        id: 'c1',
                        title: '晴天',
                        artist: '周杰伦',
                        duration: 270,
                    }),
                ],
            }),
            getMediaSource: async () =>
                source('https://cdn/c1.mp3', {
                    quality: 'high',
                    headers: { Referer: 'https://example.com' },
                    userAgent: 'UA',
                    size: 123,
                    maxAge: 600,
                    loudness: -12,
                    peak: 0,
                }),
        });

        const result = await findReplacementSource(TARGET, deps);
        assert.ok(result);
        const replacement = result.replacement as IReplaceMusicSourceInput;
        assert.equal(replacement.platform, 'p1');
        assert.equal(replacement.id, 'c1');
        assert.equal(replacement.title, '晴天');
        assert.equal(replacement.artist, '周杰伦');
        assert.equal(replacement.duration, 270);
        assert.equal(replacement.url, 'https://cdn/c1.mp3');
        assert.deepEqual((replacement as Record<string, unknown>).source, {
            high: {
                url: 'https://cdn/c1.mp3',
                headers: { Referer: 'https://example.com' },
                userAgent: 'UA',
                quality: 'high',
                size: 123,
                maxAge: 600,
                loudness: -12,
                peak: 0,
            },
        });
    });
});
