import { probeHttpSource } from '@/infra/httpProbe';

import { SourceRepair } from '.';

import type { SourceRepairDeps } from '.';
import type { SourceReplacement } from './types';
import type { DownloadedEntry } from '@/core/download';
import type { LocalPlaylistDetail } from '@/core/playlist';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, SearchResult } from '@/types';

jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(),
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));

const probe = probeHttpSource as jest.MockedFunction<typeof probeHttpSource>;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'old',
        id: '1',
        title: '夜曲 (Live版)',
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 227,
        ...extra,
    };
}

function playlistDetail(items: readonly MusicItem[]): LocalPlaylistDetail {
    return {
        kind: 'user',
        id: 'pl',
        platform: '本地',
        title: '歌单',
        musicCount: items.length,
        createdAt: 0,
        hasCustomArtwork: false,
        musicList: items,
        sortMode: 'manual',
    } as unknown as LocalPlaylistDetail;
}

function pluginWith(
    platform: string,
    candidates: readonly MusicItem[],
    sourceUrl: string | null,
): Plugin {
    return {
        platform,
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn(
                async () =>
                    ({ data: candidates, isEnd: true }) as SearchResult<'music'>,
            ),
            getMediaSource: jest.fn(async () =>
                sourceUrl ? { url: sourceUrl } : null,
            ),
        },
    } as unknown as Plugin;
}

function setup(options: {
    items: readonly MusicItem[];
    locals?: readonly MusicItem[];
    downloads?: readonly DownloadedEntry[];
    plugins?: readonly Plugin[];
    sourcePlugin?: (item: MusicItem) => Plugin | undefined;
}) {
    const replaceLocalPlaylistMusic = jest.fn(
        async (_id: string, replacements: readonly SourceReplacement[]) =>
            replacements.length,
    );
    const deps: SourceRepairDeps = {
        playlist: {
            loadLocalPlaylist: async () => playlistDetail(options.items),
            replaceLocalPlaylistMusic,
        },
        plugins: {
            getSearchablePlugins: () => options.plugins ?? [],
            pickSourcePlugin: (item: MusicItem) =>
                options.sourcePlugin ? options.sourcePlugin(item) : undefined,
        },
        localMusic: {
            getMusicList: () => options.locals ?? [],
        },
        downloads: {
            listDownloaded: () => options.downloads ?? [],
        },
        config: {
            get: () => 'standard',
        },
    } as unknown as SourceRepairDeps;
    return {
        repair: new SourceRepair(deps),
        replaceLocalPlaylistMusic,
    };
}

beforeEach(() => {
    probe.mockReset();
});

describe('SourceRepair', () => {
    it('本地匹配优先：直接填本地文件，不搜插件', async () => {
        const local = music({
            platform: '本地',
            id: 'local-1',
            title: '夜曲',
            album: '本地专辑',
            artwork: 'file:///music/夜曲.jpg',
            duration: 230,
            url: 'file:///music/夜曲.mp3',
        });
        const remote = pluginWith('remote', [], 'https://example.com/a.mp3');
        const search = remote.methods.search as jest.Mock;
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [music()],
            locals: [local],
            plugins: [remote],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(search).not.toHaveBeenCalled();
        expect(result).toEqual({ checked: 1, repaired: 1, failed: 0 });
        const replacements =
            replaceLocalPlaylistMusic.mock.calls[0]?.[1] ?? [];
        expect(replacements).toHaveLength(1);
        expect(replacements[0]?.item).toMatchObject({
            platform: '本地',
            id: 'local-1',
            url: 'file:///music/夜曲.mp3',
            // 歌名 / 歌手保留原曲，专辑 / 封面 / 时长改用命中文件
            title: '夜曲 (Live版)',
            artist: '周杰伦',
            album: '本地专辑',
            artwork: 'file:///music/夜曲.jpg',
            duration: 230,
        });
    });

    it('本地没有时搜其它插件，探测可播后替换音源', async () => {
        probe.mockResolvedValue(true);
        const candidate = music({
            platform: 'remote',
            id: '2',
            title: '夜曲',
            album: '新专辑',
            artwork: 'https://e.com/new.jpg',
            duration: 228,
        });
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [music()],
            plugins: [pluginWith('remote', [candidate], 'https://e.com/a.mp3')],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 1, repaired: 1, failed: 0 });
        const replacements =
            replaceLocalPlaylistMusic.mock.calls[0]?.[1] ?? [];
        expect(replacements[0]?.item).toMatchObject({
            platform: 'remote',
            id: '2',
            url: 'https://e.com/a.mp3',
            // 歌名 / 歌手保留原曲，专辑 / 封面 / 时长改用命中曲
            title: '夜曲 (Live版)',
            artist: '周杰伦',
            album: '新专辑',
            artwork: 'https://e.com/new.jpg',
            duration: 228,
        });
    });

    it('网络候选探测失败时不替换', async () => {
        probe.mockResolvedValue(false);
        const candidate = music({ platform: 'remote', id: '2', title: '夜曲' });
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [music()],
            plugins: [pluginWith('remote', [candidate], 'https://e.com/a.mp3')],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 1, repaired: 0, failed: 1 });
        expect(replaceLocalPlaylistMusic).not.toHaveBeenCalled();
    });

    it('当前插件还能取到音源时跳过，不重复修复', async () => {
        const working = pluginWith('old', [], 'https://e.com/ok.mp3');
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [music()],
            sourcePlugin: () => working,
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 1, repaired: 0, failed: 0 });
        expect(replaceLocalPlaylistMusic).not.toHaveBeenCalled();
    });

    it('只检查在线歌曲，跳过本地歌曲', async () => {
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [
                music({ platform: '本地', id: 'local', url: 'file:///a.mp3' }),
            ],
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 0, repaired: 0, failed: 0 });
        expect(replaceLocalPlaylistMusic).not.toHaveBeenCalled();
    });

    it('替换按 100 首分批写回，不把整张歌单的替换快照同时留在内存', async () => {
        const items = Array.from({ length: 250 }, (_, i) =>
            music({ id: `t${i}`, title: `歌曲${i}` }),
        );
        const locals = items.map(item => ({
            ...item,
            platform: '本地',
            id: `local-${item.id}`,
            url: `file:///music/${item.id}.mp3`,
        }));
        const { repair, replaceLocalPlaylistMusic } = setup({ items, locals });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 250, repaired: 250, failed: 0 });
        expect(
            replaceLocalPlaylistMusic.mock.calls.map(
                ([, replacements]) => replacements.length,
            ),
        ).toEqual([100, 100, 50]);
    });

    it('单首匹配抛错只计该首失败，其余照常修复', async () => {
        const { repair, replaceLocalPlaylistMusic } = setup({
            items: [
                music({ id: 'ok', title: '夜曲' }),
                music({ id: 'bad', title: '晴天' }),
            ],
            locals: [
                music({
                    platform: '本地',
                    id: 'local-ok',
                    title: '夜曲',
                    url: 'file:///music/夜曲.mp3',
                }),
            ],
            sourcePlugin: item => {
                if (item.id === 'bad') {
                    throw new Error('plugin boom');
                }
                return undefined;
            },
        });

        const result = await repair.repairLocalPlaylist('pl');

        expect(result).toEqual({ checked: 2, repaired: 1, failed: 1 });
        expect(replaceLocalPlaylistMusic).toHaveBeenCalledTimes(1);
        expect(
            replaceLocalPlaylistMusic.mock.calls[0]?.[1],
        ).toHaveLength(1);
    });
});
