import { probeHttpSourceMeta } from '@/infra/httpProbe';
import { withTimeout } from '@/infra/timer';

import { runPluginTest } from './pluginTest';

import type { MediaHealthDeps } from './types';
import type { Plugin, PluginTestRecord } from '@/core/plugin';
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

const mockProbe = probeHttpSourceMeta as jest.Mock;
const mockWithTimeout = withTimeout as jest.Mock;

function music(platform: string, id: string): MusicItem {
    return {
        platform,
        id,
        title: id,
        artist: 'artist',
        album: '',
        artwork: '',
        duration: 240,
    };
}

function plugin(platform: string, getSource: () => unknown): Plugin {
    return {
        platform,
        supportedMethods: new Set(['getMediaSource']),
        methods: { getMediaSource: getSource },
    } as unknown as Plugin;
}

function setup(
    plugins: readonly Plugin[],
    musicList: readonly MusicItem[],
    options: {
        autoCloseVip?: boolean;
        autoCloseTrial?: boolean;
        trialObserved?: (platform: string) => boolean;
    } = {},
) {
    const setEnabled = jest.fn();
    const setPluginTestResult = jest.fn<void, [string, PluginTestRecord]>();
    const configValues: Record<string, unknown> = {
        'basic.autoCloseVipPlugin': options.autoCloseVip ?? false,
        'basic.autoCloseTrialPlugin': options.autoCloseTrial ?? false,
        'basic.defaultPlayQuality': 'standard',
    };
    const deps: MediaHealthDeps = {
        playlist: {
            getLocalPlaylists: () => [{ id: 'p1' }] as never,
            loadLocalPlaylist: async () => ({ musicList }) as never,
            replaceMusicEverywhere: async () => 0,
        },
        plugins: {
            getAll: () => [...plugins],
            isEnabled: (platform: string) =>
                !setEnabled.mock.calls.some(
                    ([p, enabled]) => p === platform && enabled === false,
                ),
            setEnabled,
            pickSourcePlugin: () => undefined,
            setPluginTestResult,
            isTrialObserved: options.trialObserved ?? (() => false),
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
        config: {
            get: (key: string) => configValues[key] as never,
        },
        setEnabled,
    } as unknown as MediaHealthDeps;
    return { deps, setEnabled, setPluginTestResult };
}

beforeEach(() => {
    mockWithTimeout.mockImplementation((promise: Promise<unknown>) => promise);
    mockProbe.mockReset();
    mockProbe.mockResolvedValue({ reachable: true });
});

describe('runPluginTest 检测持久化与受限判定', () => {
    it('成功时持久化可用状态、耗时和检测时间', async () => {
        const p = plugin('good', async () => ({
            url: 'https://cdn.example/a.mp3',
        }));
        const { deps, setEnabled, setPluginTestResult } = setup([p], [
            music('good', '1'),
        ]);

        const result = await runPluginTest(deps);

        expect(result).toEqual({
            tested: 1,
            kept: 1,
            closed: 0,
            noSamples: 0,
            aborted: false,
        });
        expect(setEnabled).not.toHaveBeenCalled();
        expect(setPluginTestResult).toHaveBeenCalledTimes(1);
        const [platform, record] = setPluginTestResult.mock.calls[0]!;
        expect(platform).toBe('good');
        expect(record).toMatchObject({
            status: 'available',
            vip: false,
            trial: false,
            allRestricted: false,
        });
        expect(record.elapsedMs).toBeGreaterThanOrEqual(0);
        expect(record.testedAt).toBeGreaterThan(0);
    });

    it('无样本直接关闭并持久化无结果状态', async () => {
        const p = plugin('empty', jest.fn());
        const { deps, setEnabled, setPluginTestResult } = setup([p], []);

        await runPluginTest(deps);

        expect(setEnabled).toHaveBeenCalledWith('empty', false);
        expect(setPluginTestResult.mock.calls[0]?.[1]).toMatchObject({
            status: 'noResults',
            vip: false,
            trial: false,
            allRestricted: false,
        });
    });

    it('VIP 默认只标记保留；开启自动关闭后多首样本全 VIP 才关闭插件', async () => {
        const vipSource = async () => ({
            url: 'https://cdn.example/vip.mp3',
            vip: true,
        });
        const items = [music('vip', '1'), music('vip', '2')];

        const defaultRun = setup([plugin('vip', vipSource)], items);
        const defaultResult = await runPluginTest(defaultRun.deps);
        expect(defaultResult.kept).toBe(1);
        expect(defaultRun.setEnabled).not.toHaveBeenCalled();
        expect(defaultRun.setPluginTestResult.mock.calls[0]?.[1]).toMatchObject(
            {
                status: 'available',
                vip: true,
                trial: false,
                allRestricted: true,
            },
        );

        const autoRun = setup([plugin('vip', vipSource)], items, {
            autoCloseVip: true,
        });
        const autoResult = await runPluginTest(autoRun.deps);
        expect(autoResult.closed).toBe(1);
        expect(autoRun.setEnabled).toHaveBeenCalledWith('vip', false);
    });

    it('单个试听样本即使开启自动关闭也不误杀插件', async () => {
        const p = plugin('trial', async () => ({
            url: 'https://cdn.example/trial.mp3',
            trial: true,
        }));
        const { deps, setEnabled, setPluginTestResult } = setup(
            [p],
            [music('trial', '1')],
            { autoCloseTrial: true },
        );

        const result = await runPluginTest(deps);

        expect(result).toMatchObject({ tested: 1, kept: 1, closed: 0 });
        expect(setEnabled).not.toHaveBeenCalled();
        expect(setPluginTestResult.mock.calls[0]?.[1]).toMatchObject({
            trial: true,
            allRestricted: true,
        });
    });

    it('多首样本均仅试听时按开关关闭；HTTP 短片段与播放观察都会标记试听', async () => {
        mockProbe.mockResolvedValue({
            reachable: true,
            contentLength: 300_000,
            contentType: 'audio/mpeg',
        });
        const p = plugin('trial', async () => ({
            url: 'https://cdn.example/short.mp3',
        }));
        const observed = setup([
            plugin('observed', async () => ({
                url: 'https://cdn.example/normal.mp3',
            })),
        ], [music('observed', 'o1'), music('observed', 'o2')], {
            autoCloseTrial: true,
            trialObserved: platform => platform === 'observed',
        });

        const observedResult = await runPluginTest(observed.deps);
        expect(observedResult.closed).toBe(1);
        expect(observed.setEnabled).toHaveBeenCalledWith('observed', false);
        expect(observed.setPluginTestResult.mock.calls[0]?.[1]).toMatchObject({
            status: 'available',
            trial: true,
            allRestricted: true,
        });

        mockProbe.mockResolvedValue({
            reachable: true,
            contentLength: 300_000,
            contentType: 'audio/mpeg',
        });
        const shortRun = setup([p], [music('trial', '1'), music('trial', '2')], {
            autoCloseTrial: true,
        });
        const shortResult = await runPluginTest(shortRun.deps);
        expect(shortResult.closed).toBe(1);
        expect(shortRun.setPluginTestResult.mock.calls[0]?.[1]).toMatchObject({
            trial: true,
            allRestricted: true,
        });
    });
});
