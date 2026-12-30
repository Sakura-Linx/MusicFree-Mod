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

const probe = probeHttpSourceMeta as jest.MockedFunction<
    typeof probeHttpSourceMeta
>;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'old',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 227,
        ...extra,
    };
}

function pluginWith(
    platform: string,
    candidates: readonly MusicItem[],
    source: Record<string, unknown> | null = {
        url: 'https://cdn.example/a.mp3',
    },
): Plugin {
    return {
        platform,
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn(
                async () =>
                    ({
                        data: candidates,
                        isEnd: true,
                    }) as SearchResult<'music'>,
            ),
            getMediaSource: jest.fn(async () => source),
        },
    } as unknown as Plugin;
}

function setup(options: {
    items?: readonly MusicItem[];
    plugins?: readonly Plugin[];
    normalize?: (platform: string) => string;
    enabled?: (platform: string) => boolean;
}) {
    const queue: MusicItem[] = [];
    const notifyRestricted = jest.fn();
    const replaceLocalPlaylistMusic = jest.fn(
        async (_id: string, replacements: readonly unknown[]) =>
            replacements.length,
    );
    const deps: SourceRepairDeps = {
        playlist: {
            loadLocalPlaylist: async () =>
                ({
                    kind: 'user',
                    id: 'pl',
                    platform: '本地',
                    title: '歌单',
                    musicCount: 1,
                    createdAt: 0,
                    hasCustomArtwork: false,
                    musicList: options.items ?? [music()],
                    sortMode: 'manual',
                }) as never,
            replaceLocalPlaylistMusic,
            replaceMusicEverywhere: async () => 0,
        },
        plugins: {
            getSearchablePlugins: () => options.plugins ?? [],
            pickSourcePlugin: () => undefined,
            isEnabled: options.enabled ?? (() => true),
            normalizePlatform: options.normalize,
        },
        localMusic: { getMusicList: () => [] },
        downloads: { listDownloaded: () => [] },
        config: { get: () => 'standard' as never },
        player: {
            getQueue: () => queue,
            replaceQueueItem: async () => 'absent',
            play: async () => undefined,
        },
        history: { getHistory: () => [], replace: () => undefined },
        notifyRestricted,
    } as unknown as SourceRepairDeps;
    return {
        repair: new SourceRepair(deps),
        notifyRestricted,
        replaceLocalPlaylistMusic,
    };
}

beforeEach(() => {
    probe.mockReset();
    probe.mockResolvedValue({ reachable: true });
    for (const key of Object.keys(mockPrefs)) {
        delete mockPrefs[key];
    }
});

describe('试听 / VIP 候选拦截', () => {
    it('修复源遇到 VIP 候选跳过，继续下一来源成功替换', async () => {
        const restricted = pluginWith(
            'a',
            [music({ platform: 'a', id: 'a1', title: '夜曲' })],
            { url: 'https://cdn.example/vip.mp3', vip: true },
        );
        const good = pluginWith(
            'b',
            [music({ platform: 'b', id: 'b1', title: '夜曲' })],
            { url: 'https://cdn.example/good.mp3' },
        );
        const { repair, replaceLocalPlaylistMusic, notifyRestricted } = setup({
            plugins: [restricted, good],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({
            checked: 1,
            repaired: 1,
            failed: 0,
            restricted: 0,
            aborted: false,
        });
        expect(restricted.methods.getMediaSource).toHaveBeenCalled();
        expect(good.methods.getMediaSource).toHaveBeenCalled();
        const written = replaceLocalPlaylistMusic.mock.calls[0]?.[1] ?? [];
        expect((written[0] as { item: MusicItem }).item).toMatchObject({
            platform: 'b',
            url: 'https://cdn.example/good.mp3',
        });
        expect(notifyRestricted).not.toHaveBeenCalled();
    });

    it('全部候选仅试听时不替换原歌并提示用户', async () => {
        const trial = pluginWith(
            'a',
            [music({ platform: 'a', id: 'a1', title: '夜曲' })],
            { url: 'https://cdn.example/trial.mp3', trial: true },
        );
        const { repair, replaceLocalPlaylistMusic, notifyRestricted } = setup({
            plugins: [trial],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({
            checked: 1,
            repaired: 0,
            failed: 1,
            restricted: 1,
            aborted: false,
        });
        expect(replaceLocalPlaylistMusic).not.toHaveBeenCalled();
        expect(notifyRestricted).toHaveBeenCalledTimes(1);
    });

    it('HTTP 探测到明显短于全曲的小文件候选按试听跳过', async () => {
        probe.mockResolvedValue({
            reachable: true,
            contentLength: 300_000,
            contentType: 'audio/mpeg',
        });
        const short = pluginWith('a', [
            music({ platform: 'a', id: 'a1', title: '夜曲' }),
        ]);
        const { repair, replaceLocalPlaylistMusic } = setup({ plugins: [short] });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result.restricted).toBe(1);
        expect(replaceLocalPlaylistMusic).not.toHaveBeenCalled();
    });

    it('手动换源命中 VIP / 试听候选时返回 restricted 且不写回原歌', async () => {
        const candidate = music({ platform: 'new', id: 'n1' });
        const plugin = pluginWith('new', [], {
            url: 'https://cdn.example/trial.mp3',
            trial: true,
        });
        const deps = {
            playlist: {
                loadLocalPlaylist: async () => null,
                replaceLocalPlaylistMusic: jest.fn(),
                replaceMusicEverywhere: jest.fn(),
            },
            plugins: {
                getSearchablePlugins: () => [],
                pickSourcePlugin: () => plugin,
                isEnabled: () => true,
            },
            localMusic: { getMusicList: () => [] },
            downloads: { listDownloaded: () => [] },
            config: { get: () => 'standard' },
            player: {
                getQueue: () => [],
                replaceQueueItem: jest.fn(async () => 'absent'),
                play: jest.fn(),
            },
            history: { getHistory: () => [], replace: jest.fn() },
        } as unknown as SourceRepairDeps;
        const repair = new SourceRepair(deps);

        const outcome = await repair.replaceWithCandidate(music(), candidate);

        expect(outcome).toEqual({ status: 'restricted' });
        expect(deps.player.play).not.toHaveBeenCalled();
        expect(deps.playlist.replaceMusicEverywhere).not.toHaveBeenCalled();
    });

    it('自动换源跳过受限候选，全部受限时提示并返回 null', async () => {
        const target = music({ platform: '__pending__', id: 'pending-1' });
        const goodCandidate = music({ platform: 'b', id: 'b1', title: '夜曲' });
        const restricted = pluginWith(
            'a',
            [music({ platform: 'a', id: 'a1', title: '夜曲' })],
            { url: 'https://cdn.example/vip.mp3', vip: true },
        );
        const good = pluginWith('b', [goodCandidate], {
            url: 'https://cdn.example/good.mp3',
        });
        const partial = setup({ plugins: [restricted, good] });

        const match = await partial.repair.findAutoSource(target);
        expect(match?.item.platform).toBe('b');
        expect(partial.notifyRestricted).not.toHaveBeenCalled();

        const onlyRestricted = pluginWith(
            'a',
            [music({ platform: 'a', id: 'a1', title: '夜曲' })],
            { url: 'https://cdn.example/vip.mp3', vip: true },
        );
        const all = setup({ plugins: [onlyRestricted] });
        const none = await all.repair.findAutoSource(target);
        expect(none).toBeNull();
        expect(all.notifyRestricted).toHaveBeenCalledTimes(1);
    });

    it('某插件候选全部受限时继续尝试下一个插件', async () => {
        const restricted = pluginWith(
            'a',
            [
                music({ platform: 'a', id: 'a1', title: '夜曲' }),
                music({ platform: 'a', id: 'a2', title: '夜曲' }),
            ],
            { url: 'https://cdn.example/vip.mp3', vip: true },
        );
        const good = pluginWith(
            'b',
            [music({ platform: 'b', id: 'b1', title: '夜曲' })],
            { url: 'https://cdn.example/good.mp3' },
        );
        const { repair, replaceLocalPlaylistMusic, notifyRestricted } = setup({
            plugins: [restricted, good],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result.repaired).toBe(1);
        expect(restricted.methods.search).toHaveBeenCalled();
        expect(good.methods.search).toHaveBeenCalled();
        const written = replaceLocalPlaylistMusic.mock.calls[0]?.[1] ?? [];
        expect((written[0] as { item: MusicItem }).item).toMatchObject({
            platform: 'b',
            url: 'https://cdn.example/good.mp3',
        });
        expect(notifyRestricted).not.toHaveBeenCalled();
    });

    it('明确标注不限制的候选正常采用，不因探针元数据误判受限', async () => {
        const normal = pluginWith(
            'a',
            [music({ platform: 'a', id: 'a1', title: '夜曲' })],
            {
                url: 'https://cdn.example/normal.mp3',
                vip: false,
                trial: false,
                fee: 0,
            },
        );
        const { repair, replaceLocalPlaylistMusic, notifyRestricted } = setup({
            plugins: [normal],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toMatchObject({
            checked: 1,
            repaired: 1,
            failed: 0,
            restricted: 0,
        });
        expect(replaceLocalPlaylistMusic).toHaveBeenCalledTimes(1);
        expect(notifyRestricted).not.toHaveBeenCalled();
    });

    it('优先来源按平台别名归一匹配同平台插件', async () => {
        mockPrefs.sourceSearchPlatforms = ['wy'];
        const target = music({ platform: '__pending__', id: 'pending-1' });
        const fallback = pluginWith(
            'other',
            [music({ platform: 'other', id: 'o1', title: '夜曲' })],
            { url: 'https://cdn.example/other.mp3' },
        );
        const preferred = pluginWith(
            'netease',
            [music({ platform: 'netease', id: 'n1', title: '夜曲' })],
            { url: 'https://cdn.example/netease.mp3' },
        );
        const { repair } = setup({
            plugins: [fallback, preferred],
            normalize: platform =>
                ['wy', 'netease'].includes(platform) ? 'netease' : platform,
        });

        const match = await repair.findAutoSource(target);

        expect(preferred.methods.search).toHaveBeenCalled();
        expect(match?.item.platform).toBe('netease');
    });
});
