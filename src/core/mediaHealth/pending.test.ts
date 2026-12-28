import { exists } from '@dr.pogodin/react-native-fs';

import {
    LOCAL_MEDIA_PLATFORM,
    PENDING_MEDIA_PLATFORM,
} from '@/utils/media';

import { buildPendingItem, setItemsPending } from './pending';

import type { MediaHealthDeps, PendingConversionResult } from './types';
import type { MusicItem } from '@/types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(async () => false),
}));
jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(async () => true),
    probeHttpSourceMeta: jest.fn(async () => ({ reachable: true })),
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));

const mockExists = exists as jest.Mock;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'old',
        id: '1',
        title: '歌曲',
        artist: '歌手',
        album: '专辑',
        artwork: 'cover',
        duration: 180,
        url: 'https://old.example/a.mp3',
        source: { standard: { url: 'https://old.example/standard.mp3' } },
        qualities: { high: { url: 'https://old.example/high.mp3' } },
        lyric: { rawLrc: '[00:00]old' } as never,
        lrc: 'old lrc',
        rawLrc: 'old raw',
        ...extra,
    };
}

function makeDeps(options: {
    localFiles?: Record<string, { path: string }[]>;
    current?: MusicItem;
    history?: MusicItem[];
    replaceQueueItem?: jest.Mock;
    replaceMusicEverywhere?: jest.Mock;
} = {}) {
    const localFiles = options.localFiles ?? {};
    const historyItems = options.history ? [...options.history] : [];
    const replaceQueueItem: MediaHealthDeps['player']['replaceQueueItem'] =
        options.replaceQueueItem ?? jest.fn(async () => 'replaced' as const);
    const player = {
        getQueue: () => [],
        isCurrent: (ref: { platform: string; id: string }) =>
            Boolean(
                options.current &&
                    ref.platform === options.current.platform &&
                    ref.id === options.current.id,
            ),
        replaceQueueItem,
        clearMediaCache: jest.fn(async () => undefined),
    };
    const playlist = {
        getLocalPlaylists: () => [],
        loadLocalPlaylist: async () => null,
        replaceMusicEverywhere:
            options.replaceMusicEverywhere ??
            jest.fn(async () => 1),
    };
    const mediaMeta = {
        getLocalFiles: (ref: { platform: string; id: string }) =>
            localFiles[`${ref.platform}:${ref.id}`] ?? [],
        clearLocalFile: jest.fn(),
    };
    const downloads = {
        listDownloaded: () => [],
        forgetDownload: jest.fn(() => true),
    };
    const history = {
        getHistory: () => historyItems,
        replace: jest.fn((next: MusicItem[]) => {
            historyItems.splice(0, historyItems.length, ...next);
        }),
    };
    const deps: MediaHealthDeps = {
        playlist,
        plugins: {
            getAll: () => [],
            isEnabled: () => true,
            setEnabled: () => undefined,
            pickSourcePlugin: () => undefined,
        },
        localMusic: { getMusicList: () => [] },
        downloads,
        history,
        player,
        mediaMeta,
        config: { get: () => 'standard' as never },
    };
    return { deps, player, playlist, mediaMeta, downloads, history };
}

beforeEach(() => {
    mockExists.mockReset();
    mockExists.mockResolvedValue(false);
});

describe('buildPendingItem', () => {
    it('保留展示元数据，换成占位身份并清空音源与歌词', () => {
        const item = music();
        const next = buildPendingItem(item);

        expect(next.platform).toBe(PENDING_MEDIA_PLATFORM);
        expect(next.id).not.toBe(item.id);
        expect(next.id.length).toBeGreaterThan(0);
        expect(next.title).toBe(item.title);
        expect(next.artist).toBe(item.artist);
        expect(next.album).toBe(item.album);
        expect(next.artwork).toBe(item.artwork);
        expect(next.duration).toBe(item.duration);
        expect('url' in next).toBe(false);
        expect('source' in next).toBe(false);
        expect('qualities' in next).toBe(false);
        expect('lyric' in next).toBe(false);
        expect('lrc' in next).toBe(false);
        expect('rawLrc' in next).toBe(false);
    });
});

describe('setItemsPending', () => {
    it('跳过本地曲目、有有效本地文件的曲目、当前曲目和已是待匹配的曲目', async () => {
        const local = music({ platform: LOCAL_MEDIA_PLATFORM, id: 'l1' });
        const localFile = music({ platform: 'old', id: 'l2' });
        const current = music({ platform: 'old', id: 'c1' });
        const pending = music({
            platform: PENDING_MEDIA_PLATFORM,
            id: 'pending-1',
        });
        mockExists.mockResolvedValue(true);
        const ctx = makeDeps({
            localFiles: {
                'old:l2': [{ path: '/music/l2.flac' }],
            },
            current,
        });

        const result = await setItemsPending(
            [local, localFile, current, pending],
            ctx.deps,
        );

        expect(result).toEqual({
            converted: 0,
            skippedLocal: 2,
            skippedCurrent: 1,
            skippedOther: 1,
            failed: 0,
            replacements: [],
        });
        expect(ctx.player.replaceQueueItem).not.toHaveBeenCalled();
        expect(ctx.playlist.replaceMusicEverywhere).not.toHaveBeenCalled();
    });

    it('转换后写回队列、歌单与历史，并清理失效本地记录、下载记录与缓存', async () => {
        const item = music();
        mockExists.mockResolvedValue(false);
        const ctx = makeDeps({
            localFiles: { 'old:1': [{ path: '/gone/file.mp3' }] },
            history: [item],
        });

        const result: PendingConversionResult = await setItemsPending(
            [item],
            ctx.deps,
        );

        expect(result.converted).toBe(1);
        expect(result.failed).toBe(0);
        expect(result.replacements).toHaveLength(1);
        const next = result.replacements[0]!.item;
        expect(next.platform).toBe(PENDING_MEDIA_PLATFORM);
        expect(ctx.mediaMeta.clearLocalFile).toHaveBeenCalledWith(
            item,
            '/gone/file.mp3',
        );
        expect(ctx.downloads.forgetDownload).toHaveBeenCalledWith(item);
        expect(ctx.player.clearMediaCache).toHaveBeenCalledWith(item);
        expect(ctx.player.replaceQueueItem).toHaveBeenCalledWith(item, next);
        expect(ctx.playlist.replaceMusicEverywhere).toHaveBeenCalledWith(
            item,
            next,
        );
        expect(ctx.history.replace).toHaveBeenCalledWith([next]);
    });

    it('写回失败计入失败且不产出替换项', async () => {
        const item = music();
        const ctx = makeDeps({
            replaceQueueItem: jest.fn(async () => {
                throw new Error('queue failed');
            }),
            replaceMusicEverywhere: jest.fn(async () => {
                throw new Error('playlist failed');
            }),
        });

        const result = await setItemsPending([item], ctx.deps);

        expect(result.converted).toBe(0);
        expect(result.failed).toBe(1);
        expect(result.replacements).toEqual([]);
    });
});
