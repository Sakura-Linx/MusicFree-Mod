/**
 * 手动换源编排单测：取源 → 探测 → 写回队列 / 歌单 / 历史
 * 播放器、歌单、历史都用最小 stub，只留 SourceRepair 自身的判定与落点选择
 */
import { probeHttpSourceMeta } from '@/infra/httpProbe';

import { SourceRepair } from '.';

import type { SourceRepairDeps } from '.';
import type { IHistory } from '@/core/history';
import type { IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(),
    probeHttpSourceMeta: jest.fn(),
}));
// index 的 barrel 会带出 preferences → infra/storage；本文件不关心偏好读写
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: () => undefined,
    setObject: () => true,
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));

const probe = probeHttpSourceMeta as jest.MockedFunction<typeof probeHttpSourceMeta>;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'old',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        album: '十一月的萧邦',
        artwork: 'https://example.com/old.jpg',
        duration: 227,
        ...extra,
    };
}

function sourcePlugin(url: string | null = 'https://example.com/new.mp3') {
    return {
        platform: 'new',
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn(),
            getMediaSource: jest.fn(async () =>
                url ? { url, quality: 'standard' } : null,
            ),
        },
    } as unknown as Plugin;
}

interface SetupOptions {
    queue?: readonly MusicItem[];
    history?: readonly MusicItem[];
    playlistCount?: number;
    sourcePlugin?: Plugin;
}

function setup(options: SetupOptions = {}) {
    const queue = [...(options.queue ?? [])];
    const historyItems = [...(options.history ?? [])];
    const replaceQueueItem = jest.fn(
        async (from: MusicItem, to: MusicItem) => {
            const at = queue.findIndex(
                item => item.platform === from.platform && item.id === from.id,
            );
            if (at < 0) {
                return 'absent' as const;
            }
            const conflict = queue.some(
                item =>
                    !(item.platform === from.platform && item.id === from.id) &&
                    item.platform === to.platform &&
                    item.id === to.id,
            );
            if (conflict) {
                return 'conflict' as const;
            }
            queue[at] = to;
            return 'replaced' as const;
        },
    );
    const play = jest.fn(async () => undefined);
    const replaceMusicEverywhere = jest.fn(
        async () => options.playlistCount ?? 0,
    );
    const replaceHistory = jest.fn((items: MusicItem[]) => {
        historyItems.splice(0, historyItems.length, ...items);
    });

    const deps = {
        playlist: {
            loadLocalPlaylist: async () => null,
            replaceLocalPlaylistMusic: jest.fn(async () => 0),
            replaceMusicEverywhere,
        } as unknown as Pick<IPlaylist, 'loadLocalPlaylist' | 'replaceLocalPlaylistMusic' | 'replaceMusicEverywhere'>,
        plugins: {
            getSearchablePlugins: () => [],
            pickSourcePlugin: () => options.sourcePlugin,
            isEnabled: () => true,
        },
        localMusic: {
            getMusicList: () => [],
        },
        downloads: {
            listDownloaded: () => [],
        },
        config: {
            get: () => 'standard',
        } as unknown as SourceRepairDeps['config'],
        player: {
            getQueue: () => queue,
            replaceQueueItem,
            play,
        } as unknown as Pick<IPlayer, 'getQueue' | 'replaceQueueItem' | 'play'>,
        history: {
            getHistory: () => historyItems,
            replace: replaceHistory,
        } as unknown as Pick<IHistory, 'getHistory' | 'replace'>,
    } satisfies SourceRepairDeps;

    return {
        repair: new SourceRepair(deps),
        queue,
        replaceQueueItem,
        play,
        replaceMusicEverywhere,
        replaceHistory,
    };
}

beforeEach(() => {
    probe.mockReset();
    probe.mockResolvedValue({ reachable: true });
});

describe('SourceRepair.replaceWithCandidate', () => {
    it('取源成功后同步命中曲元数据，并写回队列 / 歌单 / 历史', async () => {
        const target = music();
        const candidate = music({
            platform: 'new',
            id: 'n1',
            title: '夜曲 (live)',
            artist: '周杰伦',
            album: '其他专辑',
            artwork: 'https://example.com/new.jpg',
            duration: 230,
        });
        const plugin = sourcePlugin();
        const { repair, queue, replaceMusicEverywhere, replaceHistory } = setup({
            queue: [target],
            history: [target],
            playlistCount: 2,
            sourcePlugin: plugin,
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({
            status: 'ok',
            result: { queue: 'replaced', playlists: 2, history: true, started: false },
        });
        expect(queue[0]).toMatchObject({
            platform: 'new',
            id: 'n1',
            // 歌名 / 歌手保留原曲，专辑 / 封面 / 时长改用命中曲
            title: '夜曲',
            artist: '周杰伦',
            album: '其他专辑',
            artwork: 'https://example.com/new.jpg',
            duration: 230,
            url: 'https://example.com/new.mp3',
        });
        expect(replaceMusicEverywhere).toHaveBeenCalledWith(
            target,
            expect.objectContaining({ platform: 'new', id: 'n1' }),
        );
        expect(replaceHistory).toHaveBeenCalled();
    });

    it('命中曲缺少专辑 / 封面 / 时长时回退原曲，不用空值覆盖', async () => {
        const target = music();
        const candidate = music({
            platform: 'new',
            id: 'n1',
            album: '',
            artwork: '',
            duration: 0,
        });
        const { repair, queue } = setup({
            queue: [target],
            sourcePlugin: sourcePlugin(),
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome.status).toBe('ok');
        expect(queue[0]).toMatchObject({
            platform: 'new',
            id: 'n1',
            album: '十一月的萧邦',
            artwork: 'https://example.com/old.jpg',
            duration: 227,
        });
    });

    it('探测不到可访问的 URL 时不改任何数据', async () => {
        const target = music();
        const candidate = music({ platform: 'new', id: 'n1' });
        const { repair, replaceQueueItem, play, replaceMusicEverywhere } =
            setup({
                queue: [target],
                history: [target],
                sourcePlugin: sourcePlugin('https://example.com/dead.mp3'),
            });
        probe.mockResolvedValue({ reachable: false });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({ status: 'noSource' });
        expect(replaceQueueItem).not.toHaveBeenCalled();
        expect(replaceMusicEverywhere).not.toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
    });

    it('新身份已在队列其它位置时整体不写，也不再取源', async () => {
        const target = music();
        const candidate = music({ platform: 'new', id: 'n1' });
        const plugin = sourcePlugin();
        const { repair, replaceQueueItem } = setup({
            queue: [target, candidate],
            sourcePlugin: plugin,
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({ status: 'conflict' });
        expect(plugin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(replaceQueueItem).not.toHaveBeenCalled();
    });

    it('目标不在队列时，即使新身份已在队列里也不阻断歌单换源', async () => {
        const target = music();
        const candidate = music({ platform: 'new', id: 'n1' });
        const { repair, play, replaceMusicEverywhere } = setup({
            queue: [candidate],
            history: [],
            playlistCount: 1,
            sourcePlugin: sourcePlugin(),
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({
            status: 'ok',
            result: { queue: 'absent', playlists: 1, history: false, started: false },
        });
        expect(replaceMusicEverywhere).toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
    });

    it('选中的就是当前音源时直接返回', async () => {
        const target = music();
        const { repair, replaceQueueItem } = setup({
            queue: [target],
            sourcePlugin: sourcePlugin(),
        });

        const outcome = await repair.replaceWithCandidate(target, target);

        expect(outcome).toEqual({ status: 'sameSource' });
        expect(replaceQueueItem).not.toHaveBeenCalled();
    });

    it('队列 / 歌单 / 历史都没有这首歌时直接播放新音源', async () => {
        const target = music();
        const candidate = music({ platform: 'new', id: 'n1' });
        const { repair, play, replaceMusicEverywhere } = setup({
            queue: [],
            history: [],
            playlistCount: 0,
            sourcePlugin: sourcePlugin(),
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({
            status: 'ok',
            result: { queue: 'absent', playlists: 0, history: false, started: true },
        });
        expect(replaceMusicEverywhere).toHaveBeenCalled();
        expect(play).toHaveBeenCalledWith(
            expect.objectContaining({ platform: 'new', id: 'n1' }),
        );
    });

    it('本地文件候选直接写本地地址，不走插件取源与 HTTP 探测', async () => {
        const target = music();
        const candidate = music({
            platform: '本地',
            id: 'local-1',
            title: '夜曲 (Live)',
            artist: '另外的歌手',
            album: '本地专辑',
            artwork: 'file:///music/cover.jpg',
            duration: 230,
            url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
            source: { standard: { url: 'https://example.com/stale.mp3' } },
            qualities: { standard: { url: 'https://example.com/stale.mp3' } },
        });
        const plugin = sourcePlugin();
        const { repair, queue } = setup({
            queue: [target],
            sourcePlugin: plugin,
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({
            status: 'ok',
            result: { queue: 'replaced', playlists: 0, history: false, started: false },
        });
        expect(plugin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
        expect(queue[0]).toMatchObject({
            platform: '本地',
            id: 'local-1',
            // 保留原曲展示，元数据改用本地命中
            title: '夜曲',
            artist: '周杰伦',
            album: '本地专辑',
            artwork: 'file:///music/cover.jpg',
            duration: 230,
            url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
            source: undefined,
            qualities: undefined,
        });
    });

    it('下载曲与目标同身份时也能切到本地文件，并替换原队列条目', async () => {
        const target = music({
            url: 'https://example.com/old.mp3',
            source: { standard: { url: 'https://example.com/old.mp3' } },
        });
        const candidate = music({
            url: 'file:///downloads/%E5%A4%9C%E6%9B%B2.mp3',
            title: '夜曲 (下载版)',
        });
        const plugin = sourcePlugin();
        const { repair, queue, replaceQueueItem } = setup({
            queue: [target],
            sourcePlugin: plugin,
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({
            status: 'ok',
            result: { queue: 'replaced', playlists: 0, history: false, started: false },
        });
        expect(replaceQueueItem).toHaveBeenCalledWith(
            target,
            expect.objectContaining({
                platform: 'old',
                id: '1',
                title: '夜曲',
                artist: '周杰伦',
                url: 'file:///downloads/%E5%A4%9C%E6%9B%B2.mp3',
            }),
        );
        expect(queue[0]?.url).toBe(
            'file:///downloads/%E5%A4%9C%E6%9B%B2.mp3',
        );
        expect(plugin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(probe).not.toHaveBeenCalled();
    });

    it('同一身份已经指向同一本地文件时按已是当前音源返回', async () => {
        const target = music({ url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3' });
        const candidate = music({
            title: '别的标题',
            url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
        });
        const { repair, replaceQueueItem } = setup({
            queue: [target],
            sourcePlugin: sourcePlugin(),
        });

        const outcome = await repair.replaceWithCandidate(target, candidate);

        expect(outcome).toEqual({ status: 'sameSource' });
        expect(replaceQueueItem).not.toHaveBeenCalled();
    });
});
