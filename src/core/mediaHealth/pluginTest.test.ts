import { probeHttpSourceMeta } from '@/infra/httpProbe';
import { withTimeout } from '@/infra/timer';

import { runPluginTest, shouldKeepPlugin } from './pluginTest';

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
    withTimeout: jest.fn((promise: Promise<unknown>) => promise),
}));

const mockWithTimeout = withTimeout as jest.Mock;
const mockProbe = probeHttpSourceMeta as jest.Mock;

function music(platform: string, id: string): MusicItem {
    return {
        platform,
        id,
        title: id,
        artist: 'artist',
        album: '',
        artwork: '',
        duration: 100,
    };
}

function plugin(platform: string, getSource: jest.Mock): Plugin {
    return {
        platform,
        supportedMethods: new Set(['getMediaSource']),
        methods: { getMediaSource: getSource },
    } as unknown as Plugin;
}

function deps(
    plugins: readonly Plugin[],
    musicList: readonly MusicItem[],
): MediaHealthDeps & { setEnabled: jest.Mock } {
    const setEnabled = jest.fn();
    return {
        playlist: {
            getLocalPlaylists: () => [{ id: 'p1' }] as never,
            loadLocalPlaylist: async () => ({ musicList } as never),
            replaceMusicEverywhere: async () => 0,
        },
        plugins: {
            getAll: () => [...plugins],
            isEnabled: () => true,
            setEnabled,
            pickSourcePlugin: () => undefined,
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
        mediaMeta: { getLocalFiles: () => [], clearLocalFile: () => undefined },
        config: { get: () => 'standard' as never },
        setEnabled,
    };
}

beforeEach(() => {
    mockWithTimeout.mockImplementation((promise: Promise<unknown>) => promise);
    mockProbe.mockReset();
    mockProbe.mockResolvedValue({ reachable: true });
});

describe('shouldKeepPlugin', () => {
    it('成功率必须严格高于 2/3', () => {
        expect(shouldKeepPlugin(2, 3)).toBe(false);
        expect(shouldKeepPlugin(3, 4)).toBe(true);
        expect(shouldKeepPlugin(1, 2)).toBe(false);
        expect(shouldKeepPlugin(0, 0)).toBe(false);
        expect(shouldKeepPlugin(1, 1)).toBe(true);
    });
});

describe('runPluginTest', () => {
    it('成功与无样本插件保留，低成功率插件关闭，每插件最多抽 5 首', async () => {
        const goodSource = jest.fn(async () => ({
            url: 'https://good.example/a.mp3',
        }));
        const badSource = jest.fn(async () => null);
        const good = plugin('good', goodSource);
        const bad = plugin('bad', badSource);
        const noSample = plugin('empty', jest.fn());
        const playlist: MusicItem[] = [];
        for (let i = 0; i < 8; i += 1) {
            playlist.push(music('good', `g${i}`));
        }
        playlist.push(music('bad', 'b0'), music('bad', 'b1'));
        const d = deps([good, bad, noSample], playlist);
        const onProgress = jest.fn();

        const result = await runPluginTest(d, { onProgress });

        expect(result).toEqual({
            tested: 3,
            kept: 2,
            closed: 1,
            noSamples: 1,
            aborted: false,
        });
        expect(goodSource).toHaveBeenCalledTimes(5);
        expect(d.setEnabled).toHaveBeenCalledWith('bad', false);
        expect(d.setEnabled).not.toHaveBeenCalledWith('empty', false);
        expect(d.setEnabled).not.toHaveBeenCalledWith('good', false);
        expect(onProgress).toHaveBeenLastCalledWith({
            processed: 3,
            total: 3,
        });
    });

    it('取源超时按失败计，并在严格阈值下关闭', async () => {
        mockWithTimeout.mockImplementation(() =>
            Promise.reject(new Error('timeout')),
        );
        const p = plugin(
            'slow',
            jest.fn(async () => null),
        );
        const d = deps([p], [music('slow', 's0')]);

        const result = await runPluginTest(d);

        expect(result.tested).toBe(1);
        expect(result.kept).toBe(0);
        expect(result.closed).toBe(1);
        expect(d.setEnabled).toHaveBeenCalledWith('slow', false);
    });

    it('取消后立即停止，不再关闭后续插件', async () => {
        const a = plugin(
            'a',
            jest.fn(async () => null),
        );
        const b = plugin(
            'b',
            jest.fn(async () => null),
        );
        const d = deps([a, b], [music('a', '1'), music('b', '2')]);
        const controller = new AbortController();
        controller.abort();

        const result = await runPluginTest(d, { signal: controller.signal });

        expect(result.tested).toBe(0);
        expect(result.aborted).toBe(true);
        expect(d.setEnabled).not.toHaveBeenCalled();
    });

    it('没有可测试的已启用插件时直接返回 0', async () => {
        const d = deps([], []);
        const result = await runPluginTest(d);
        expect(result).toEqual({
            tested: 0,
            kept: 0,
            closed: 0,
            noSamples: 0,
            aborted: false,
        });
    });
});
