/**
 * 禁用 / 待匹配来源自动换源查询：本地优先、优先来源顺序、插件过滤、严格匹配、HTTP 探测与写回
 */
import { probeHttpSourceMeta } from '@/infra/httpProbe';

import { SourceRepair } from '.';

import type { SourceRepairDeps } from '.';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, SearchResult } from '@/types';

const mockPrefs: Record<string, unknown> = {};

jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(),
    probeHttpSourceMeta: jest.fn(),
}));
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: (_store: unknown, key: string) => mockPrefs[key],
    setObject: () => true,
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));

const probe = probeHttpSourceMeta as jest.MockedFunction<typeof probeHttpSourceMeta>;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: '__pending__',
        id: 'pending-1',
        title: '夜曲 (Live版)',
        artist: '周杰伦',
        album: '旧专辑',
        artwork: 'https://old/a.jpg',
        duration: 227,
        ...extra,
    };
}

interface PluginOptions {
    search?: MusicItem[] | (() => Promise<SearchResult<'music'>>);
    sourceUrl?: string | null;
    supportedMethods?: string[];
}

function pluginWith(
    platform: string,
    candidates: MusicItem[] | (() => Promise<SearchResult<'music'>>),
    options: PluginOptions = {},
): Plugin {
    const search =
        typeof candidates === 'function'
            ? candidates
            : async () =>
                  ({ data: candidates, isEnd: true }) as SearchResult<'music'>;
    return {
        platform,
        supportedMethods: new Set(
            options.supportedMethods ?? ['search', 'getMediaSource'],
        ),
        methods: {
            search: jest.fn(search),
            getMediaSource: jest.fn(async () =>
                options.sourceUrl === null
                    ? null
                    : { url: options.sourceUrl ?? 'https://cdn/hit.mp3' },
            ),
        },
    } as unknown as Plugin;
}

interface SetupOptions {
    target: MusicItem;
    locals?: MusicItem[];
    plugins?: Plugin[];
    enabled?: (platform: string) => boolean;
    queue?: MusicItem[];
    history?: MusicItem[];
    playlistCount?: number;
    normalize?: (platform: string) => string;
}

function setup(options: SetupOptions) {
    const queue = [...(options.queue ?? [])];
    const historyItems = [...(options.history ?? [])];
    const replaceMusicEverywhere = jest.fn(
        async () => options.playlistCount ?? 1,
    );
    const replaceHistory = jest.fn((items: MusicItem[]) => {
        historyItems.splice(0, historyItems.length, ...items);
    });
    const deps = {
        playlist: {
            loadLocalPlaylist: async () => null,
            replaceLocalPlaylistMusic: async () => 0,
            replaceMusicEverywhere,
        },
        plugins: {
            getSearchablePlugins: () => options.plugins ?? [],
            pickSourcePlugin: () => undefined,
            isEnabled: (platform: string) =>
                options.enabled ? options.enabled(platform) : true,
            normalizePlatform: options.normalize,
        },
        localMusic: {
            getMusicList: () => options.locals ?? [],
        },
        downloads: {
            listDownloaded: () => [],
        },
        config: {
            get: () => 'standard',
        },
        player: {
            getQueue: () => queue,
            replaceQueueItem: async () => 'absent' as const,
            play: async () => undefined,
        },
        history: {
            getHistory: () => historyItems,
            replace: replaceHistory,
        },
    } as unknown as SourceRepairDeps;
    return {
        repair: new SourceRepair(deps),
        replaceMusicEverywhere,
        replaceHistory,
        queue,
        historyItems,
    };
}

beforeEach(() => {
    probe.mockReset();
    for (const key of Object.keys(mockPrefs)) {
        delete mockPrefs[key];
    }
});

describe('自动换源查询', () => {
    it('本地匹配优先：不搜插件、不经 HTTP 探测，保留歌名 / 歌手并写回歌单与历史', async () => {
        const target = music();
        const local = music({
            platform: '本地',
            id: 'local-1',
            title: '夜曲',
            album: '本地专辑',
            artwork: 'file:///music/夜曲.jpg',
            duration: 230,
            url: 'file:///music/夜曲.mp3',
        });
        const remote = pluginWith('remote', [
            music({ platform: 'remote', id: 'r1', title: '夜曲' }),
        ]);
        const { repair, replaceMusicEverywhere, replaceHistory, historyItems } =
            setup({
                target,
                locals: [local],
                plugins: [remote],
                history: [target],
            });

        const match = await repair.findAutoSource(target);

        expect(match).toMatchObject({
            item: {
                platform: '本地',
                id: 'local-1',
                title: '夜曲 (Live版)',
                artist: '周杰伦',
                album: '本地专辑',
                artwork: 'file:///music/夜曲.jpg',
                duration: 230,
                url: 'file:///music/夜曲.mp3',
            },
            source: { url: 'file:///music/夜曲.mp3' },
            quality: 'standard',
        });
        expect(remote.methods.search).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
        expect(replaceMusicEverywhere).toHaveBeenCalledWith(target, match?.item);
        expect(historyItems).toEqual([match?.item]);
        expect(replaceHistory).toHaveBeenCalledTimes(1);
    });

    it('本地匹配在缺失时长时仍命中', async () => {
        const target = music({ duration: 0 });
        const local = music({
            platform: '本地',
            id: 'local-1',
            title: '夜曲',
            duration: 230,
            url: 'file:///music/夜曲.mp3',
        });
        const { repair } = setup({ target, locals: [local] });

        const match = await repair.findAutoSource(target);

        expect(match?.item.platform).toBe('本地');
        expect(match?.source.url).toBe('file:///music/夜曲.mp3');
    });

    it('按 sourceSearchPlatforms → preferredPlatforms → 插件顺序搜索，过滤禁用与能力不足的插件', async () => {
        const target = music();
        mockPrefs.sourceSearchPlatforms = ['d'];
        mockPrefs.preferredPlatforms = ['e'];
        const searchOnly = pluginWith('a', [], {
            supportedMethods: ['search'],
        });
        const disabled = pluginWith('b', [
            music({ platform: 'b', id: 'b1', title: '夜曲' }),
        ]);
        const fallback = pluginWith('c', [
            music({ platform: 'c', id: 'c1', title: '夜曲' }),
        ]);
        const sourceFirst = pluginWith(
            'd',
            [music({ platform: 'd', id: 'd1', title: '夜曲' })],
            { sourceUrl: 'https://cdn/d.mp3' },
        );
        const preferred = pluginWith(
            'e',
            [music({ platform: 'e', id: 'e1', title: '夜曲' })],
            { sourceUrl: 'https://cdn/e.mp3' },
        );
        probe.mockImplementation(async url => ({ reachable: url === 'https://cdn/e.mp3' }));
        const { repair } = setup({
            target,
            plugins: [searchOnly, disabled, fallback, sourceFirst, preferred],
            enabled: platform => platform !== 'b',
        });

        const match = await repair.findAutoSource(target);

        // d 首候选探测失败 → 试 e 命中，c 没轮到
        expect(match?.item.platform).toBe('e');
        expect(match?.item.id).toBe('e1');
        expect(sourceFirst.methods.search).toHaveBeenCalledTimes(1);
        expect(preferred.methods.search).toHaveBeenCalledTimes(1);
        expect(fallback.methods.search).not.toHaveBeenCalled();
        expect(searchOnly.methods.search).not.toHaveBeenCalled();
        expect(disabled.methods.search).not.toHaveBeenCalled();
        expect([...new Set(probe.mock.calls.map(call => call[0]))]).toEqual([
            'https://cdn/d.mp3',
            'https://cdn/e.mp3',
        ]);
    });

    it('优先来源都没有结果或缺能力时，按已启用插件顺序兜底', async () => {
        const target = music();
        mockPrefs.sourceSearchPlatforms = ['unsupported'];
        const unsupported = pluginWith('unsupported', [], {
            supportedMethods: ['search'],
        });
        const first = pluginWith('first', []);
        const second = pluginWith(
            'second',
            [music({ platform: 'second', id: 's1', title: '夜曲' })],
            { sourceUrl: 'https://cdn/second.mp3' },
        );
        probe.mockResolvedValue({ reachable: true });
        const { repair } = setup({
            target,
            plugins: [unsupported, first, second],
        });

        const match = await repair.findAutoSource(target);

        expect(first.methods.search).toHaveBeenCalledTimes(1);
        expect(second.methods.search).toHaveBeenCalledTimes(1);
        expect(unsupported.methods.search).not.toHaveBeenCalled();
        expect(match?.item).toMatchObject({
            platform: 'second',
            id: 's1',
            title: '夜曲 (Live版)',
            artist: '周杰伦',
            duration: 227,
        });
    });

    it('网络候选须匹配规则且 HTTP 探测可播，并同步命中曲元数据', async () => {
        const target = music({ duration: undefined as unknown as number });
        const remote = pluginWith('remote', [
            music({
                platform: 'remote',
                id: 'bad-duration',
                title: '夜曲',
                duration: 250,
            }),
            music({
                platform: 'remote',
                id: 'hit',
                title: '夜曲 [Remix]',
                album: '命中专辑',
                artwork: 'https://cdn/art.jpg',
                duration: 228,
            }),
        ]);
        (remote.methods.getMediaSource as jest.Mock).mockImplementation(
            async (candidate: MusicItem) => ({
                url:
                    candidate.id === 'hit'
                        ? 'https://cdn/hit.mp3'
                        : 'https://cdn/first-dead.mp3',
            }),
        );
        // 缺失目标时长：忽略时长比较，第一个候选匹配但探测失败后换下一个
        probe.mockImplementation(async url => ({ reachable: url === 'https://cdn/hit.mp3' }));
        const { repair } = setup({ target, plugins: [remote] });

        const match = await repair.findAutoSource(target);

        expect(match?.item).toMatchObject({
            platform: 'remote',
            id: 'hit',
            album: '命中专辑',
            artwork: 'https://cdn/art.jpg',
            duration: 228,
            title: '夜曲 (Live版)',
            artist: '周杰伦',
        });
        const requestedIds = (
            remote.methods.getMediaSource as jest.Mock
        ).mock.calls.map(([candidate]) => (candidate as MusicItem).id);
        expect(new Set(requestedIds)).toEqual(
            new Set(['bad-duration', 'hit']),
        );
    });

    it('双方时长差超过 5 秒不匹配，探测失败也不返回', async () => {
        const target = music({ duration: 227 });
        const remote = pluginWith(
            'remote',
            [
                music({
                    platform: 'remote',
                    id: 'far',
                    title: '夜曲',
                    duration: 240,
                }),
            ],
            { sourceUrl: 'https://cdn/far.mp3' },
        );
        probe.mockResolvedValue({ reachable: true });
        const { repair, replaceMusicEverywhere } = setup({
            target,
            plugins: [remote],
        });

        const match = await repair.findAutoSource(target);

        expect(match).toBeNull();
        expect(remote.methods.search).toHaveBeenCalledTimes(1);
        expect(remote.methods.getMediaSource).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
        expect(replaceMusicEverywhere).not.toHaveBeenCalled();
    });

    it('有可用候选但队列已有新身份时返回 null，不写歌单与历史', async () => {
        const target = music();
        const hit = music({ platform: 'remote', id: 'r1', title: '夜曲' });
        const remote = pluginWith('remote', [hit]);
        probe.mockResolvedValue({ reachable: true });
        const { repair, replaceMusicEverywhere, replaceHistory } = setup({
            target,
            plugins: [remote],
            queue: [
                target,
                music({ platform: 'remote', id: 'r1', title: '别的' }),
            ],
            history: [target],
        });

        const match = await repair.findAutoSource(target);

        expect(match).toBeNull();
        expect(replaceMusicEverywhere).not.toHaveBeenCalled();
        expect(replaceHistory).not.toHaveBeenCalled();
    });

    it('同归一平台组的其他可用插件仍可参与自动换源', async () => {
        const target = music({ platform: 'netease', id: 'old-1' });
        const sameGroup = pluginWith(
            'wy',
            [music({ platform: 'wy', id: 'w1', title: '夜曲' })],
            { sourceUrl: 'https://cdn/wy.mp3' },
        );
        probe.mockResolvedValue({ reachable: true });
        const { repair } = setup({
            target,
            plugins: [sameGroup],
            normalize: platform =>
                platform === 'wy' || platform === 'netease'
                    ? 'netease'
                    : platform,
        });

        const match = await repair.findAutoSource(target);

        expect(sameGroup.methods.search).toHaveBeenCalled();
        expect(match?.item.platform).toBe('wy');
        expect(match?.item.id).toBe('w1');
    });

    it('没有匹配到可播源时返回 null 且不写回', async () => {
        const target = music();
        const remote = pluginWith('remote', []);
        const { repair, replaceMusicEverywhere, replaceHistory } = setup({
            target,
            plugins: [remote],
            history: [target],
        });

        const match = await repair.findAutoSource(target);

        expect(match).toBeNull();
        expect(replaceMusicEverywhere).not.toHaveBeenCalled();
        expect(replaceHistory).not.toHaveBeenCalled();
    });
});
