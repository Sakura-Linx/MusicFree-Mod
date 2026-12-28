import { exists } from '@dr.pogodin/react-native-fs';

import { probeHttpSourceMeta } from '@/infra/httpProbe';
import { mediaKey } from '@/utils/media';

import { detectLocalPlaylist } from './detect';

import type { MediaHealthDeps } from './types';
import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(async () => false),
}));
jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(),
    probeHttpSourceMeta: jest.fn(),
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));

const mockProbe = probeHttpSourceMeta as jest.Mock;
const mockExists = exists as jest.Mock;

function music(
    platform: string,
    id: string,
    extra: Partial<MusicItem> = {},
): MusicItem {
    return {
        platform,
        id,
        title: id,
        artist: 'artist',
        album: '',
        artwork: '',
        duration: 100,
        ...extra,
    };
}

function makeDeps(
    items: MusicItem[],
    options: {
        plugin?: Partial<Plugin>;
        localFiles?: Record<string, { path: string }[]>;
    } = {},
): MediaHealthDeps {
    return {
        playlist: {
            getLocalPlaylists: () => [],
            loadLocalPlaylist: async () => ({ musicList: items }) as never,
            replaceMusicEverywhere: async () => 0,
        },
        plugins: {
            getAll: () => [],
            isEnabled: () => true,
            setEnabled: () => undefined,
            pickSourcePlugin: () =>
                options.plugin ? (options.plugin as Plugin) : undefined,
        },
        localMusic: { getMusicList: () => [] },
        downloads: { listDownloaded: () => [], forgetDownload: () => false },
        history: { getHistory: () => [], replace: () => undefined },
        player: {
            getQueue: () => [],
            isCurrent: () => false,
            replaceQueueItem: async () => 'absent',
            clearMediaCache: async () => undefined,
        },
        mediaMeta: {
            getLocalFiles: ref =>
                options.localFiles?.[mediaKey(ref as never)] ?? [],
            clearLocalFile: () => undefined,
        },
        config: { get: () => 'standard' as never },
    };
}

beforeEach(() => {
    mockProbe.mockReset();
    mockExists.mockReset();
    mockExists.mockResolvedValue(false);
});

describe('detectLocalPlaylist', () => {
    it('区分本地文件、插件取源、内嵌直链与失败项，并上报进度', async () => {
        const localItem = music('本地', 'local');
        const pluginOk = music('p', 'ok');
        const pluginFail = music('p', 'fail');
        const embedded = music('other', 'embedded', {
            url: 'https://embedded.example/song.mp3',
        });
        mockExists.mockImplementation(
            async (path: string) => path === '/music/local.mp3',
        );
        mockProbe.mockImplementation(async (url: string) => ({
            reachable:
                url === 'https://plugin.example/ok.mp3' ||
                url === 'https://embedded.example/song.mp3',
        }));
        const sourcePlugin = {
            platform: 'p',
            supportedMethods: new Set(['getMediaSource']),
            methods: {
                getMediaSource: jest.fn(async (item: MusicItem) =>
                    item.id === 'ok'
                        ? { url: 'https://plugin.example/ok.mp3' }
                        : { url: 'https://plugin.example/fail.mp3' },
                ),
            },
        } as unknown as Partial<Plugin>;
        const d = makeDeps([localItem, pluginOk, pluginFail, embedded], {
            plugin: sourcePlugin,
            localFiles: {
                [mediaKey({ platform: '本地', id: 'local' })]: [
                    { path: '/music/local.mp3' },
                ],
            },
        });
        const progress: unknown[] = [];

        const result = await detectLocalPlaylist('p1', d, {
            onProgress: p => progress.push(p),
        });

        expect(result.checked).toBe(4);
        expect(result.playable).toBe(3);
        expect(result.failed).toBe(1);
        expect(result.failedItems.map(item => item.id)).toEqual(['fail']);
        expect(result.aborted).toBe(false);
        expect(progress[0]).toEqual({ processed: 0, total: null });
        expect(progress[progress.length - 1]).toEqual({
            processed: 4,
            total: 4,
        });
    });

    it('并发不超过 2', async () => {
        const items = Array.from({ length: 6 }, (_, i) =>
            music('p', `s${i}`),
        );
        let active = 0;
        let maxActive = 0;
        mockProbe.mockImplementation(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise(resolve => setTimeout(resolve, 5));
            active -= 1;
            return { reachable: true };
        });
        const sourcePlugin = {
            platform: 'p',
            supportedMethods: new Set(['getMediaSource']),
            methods: {
                getMediaSource: jest.fn(async (item: MusicItem) => ({
                    url: `https://plugin.example/${item.id}.mp3`,
                })),
            },
        } as unknown as Partial<Plugin>;
        const d = makeDeps(items, { plugin: sourcePlugin });

        const result = await detectLocalPlaylist('p1', d);

        expect(result.playable).toBe(6);
        expect(maxActive).toBeLessThanOrEqual(2);
        expect(maxActive).toBe(2);
    });

    it('取消后停止并返回 aborted，不把未检测项算失败', async () => {
        const items = [
            music('p', 's0'),
            music('p', 's1'),
            music('p', 's2'),
        ];
        const controller = new AbortController();
        mockProbe.mockImplementation(async () => ({ reachable: true }));
        const sourcePlugin = {
            platform: 'p',
            supportedMethods: new Set(['getMediaSource']),
            methods: {
                getMediaSource: jest.fn(async (item: MusicItem) => ({
                    url: `https://plugin.example/${item.id}.mp3`,
                })),
            },
        } as unknown as Partial<Plugin>;
        const d = makeDeps(items, { plugin: sourcePlugin });

        const result = await detectLocalPlaylist('p1', d, {
            signal: controller.signal,
            onProgress: p => {
                if (p.processed >= 1) {
                    controller.abort();
                }
            },
        });

        expect(result.aborted).toBe(true);
        expect(result.checked).toBeLessThan(items.length);
        expect(result.playable + result.failed).toBe(result.checked);
    });

    it('歌单不存在时返回空结果', async () => {
        const d = makeDeps([]);
        d.playlist.loadLocalPlaylist = async () => null;

        const result = await detectLocalPlaylist('missing', d);

        expect(result).toEqual({
            checked: 0,
            playable: 0,
            failed: 0,
            failedItems: [],
            aborted: false,
        });
    });
});
