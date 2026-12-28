import { showToast } from '@/components/overlay';
import { mediaHealth } from '@/core/mediaHealth';
import { sourceRepair } from '@/core/sourceRepair';
import { atomStore } from '@/utils/atomStore';
import { showTaskConflictDialog } from '@/widgets/overlays/TaskConflictDialog';

import {
    applyDetectPending,
    cancelRunningTask,
    dismissSongTaskResult,
    hideSongTaskPanel,
    showPendingToast,
    showSongTaskPanel,
    startSongTask,
} from './runner';
import {
    runningSongTaskAtom,
    songTaskPanelVisibleAtom,
    songTaskPendingBusyAtom,
    songTaskProgressAtom,
    songTaskQueueCountAtom,
    songTaskResultAtom,
} from './store';

import type {
    DetectPlaylistResult,
    PendingConversionResult,
    PluginTestResult,
} from '@/core/mediaHealth';
import type { SourceRepairResult } from '@/core/sourceRepair';
import type { MusicItem } from '@/types';

jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/i18n', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
}));
jest.mock('@/core/mediaHealth', () => ({
    mediaHealth: {
        detectPlaylist: jest.fn(),
        setPending: jest.fn(),
        testPlugins: jest.fn(),
    },
}));
jest.mock('@/core/sourceRepair', () => ({
    sourceRepair: {
        repairLocalPlaylist: jest.fn(),
        cancelRepair: jest.fn(),
    },
}));
jest.mock('@/widgets/overlays/TaskConflictDialog', () => ({
    showTaskConflictDialog: jest.fn(),
}));

const mockToast = showToast as jest.Mock;
const mockDetect = mediaHealth.detectPlaylist as jest.Mock;
const mockTestPlugins = mediaHealth.testPlugins as jest.Mock;
const mockSetPending = mediaHealth.setPending as jest.Mock;
const mockRepair = sourceRepair.repairLocalPlaylist as jest.Mock;
const mockCancelRepair = sourceRepair.cancelRepair as jest.Mock;
const mockConflict = showTaskConflictDialog as jest.Mock;

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return { promise, resolve };
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const detectDone: DetectPlaylistResult = {
    checked: 2,
    playable: 2,
    failed: 0,
    failedItems: [],
    aborted: false,
};
const repairDone: SourceRepairResult = {
    checked: 1,
    repaired: 1,
    failed: 0,
    restricted: 0,
    aborted: false,
};
const pendingDone: PendingConversionResult = {
    converted: 2,
    skippedLocal: 0,
    skippedCurrent: 0,
    skippedOther: 0,
    failed: 0,
    replacements: [],
};

beforeEach(() => {
    mockToast.mockReset();
    mockDetect.mockReset();
    mockTestPlugins.mockReset();
    mockSetPending.mockReset();
    mockRepair.mockReset();
    mockCancelRepair.mockReset();
    mockConflict.mockReset();
    mockConflict.mockResolvedValue(undefined);
    atomStore.set(runningSongTaskAtom, null);
    atomStore.set(songTaskProgressAtom, null);
    atomStore.set(songTaskResultAtom, null);
    atomStore.set(songTaskPanelVisibleAtom, false);
    atomStore.set(songTaskPendingBusyAtom, false);
    atomStore.set(songTaskQueueCountAtom, 0);
});

describe('songTask runner', () => {
    it('检测任务上报进度，支持隐藏与重新展开，完成后保留结果', async () => {
        const task = deferred<DetectPlaylistResult>();
        mockDetect.mockImplementation(
            async (_id: string, options: { onProgress?: Function }) => {
                options.onProgress?.({ processed: 1, total: 2 });
                return task.promise;
            },
        );

        startSongTask({ kind: 'detect', playlistId: 'p1' });
        await flush();

        expect(atomStore.get(runningSongTaskAtom)).toMatchObject({
            kind: 'detect',
            playlistId: 'p1',
        });
        expect(atomStore.get(songTaskProgressAtom)).toEqual({
            processed: 1,
            total: 2,
        });
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(true);

        hideSongTaskPanel();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(false);
        expect(atomStore.get(runningSongTaskAtom)).not.toBeNull();
        showSongTaskPanel();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(true);

        task.resolve(detectDone);
        await flush();

        expect(atomStore.get(runningSongTaskAtom)).toBeNull();
        expect(atomStore.get(songTaskProgressAtom)).toBeNull();
        expect(atomStore.get(songTaskResultAtom)).toMatchObject({
            kind: 'detect',
            playlistId: 'p1',
            result: detectDone,
        });
        expect(mockToast).toHaveBeenCalledWith(
            expect.stringContaining('songTask.detect.doneToast'),
            { type: 'success' },
        );

        dismissSongTaskResult();
        expect(atomStore.get(songTaskResultAtom)).toBeNull();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(false);
    });

    it('取消检测会中止信号且不产出结果', async () => {
        const task = deferred<DetectPlaylistResult>();
        let signal: AbortSignal | undefined;
        mockDetect.mockImplementation(
            async (_id: string, options: { signal?: AbortSignal }) => {
                signal = options.signal;
                return task.promise;
            },
        );

        startSongTask({ kind: 'detect', playlistId: 'p1' });
        await flush();
        cancelRunningTask();
        expect(signal?.aborted).toBe(true);

        task.resolve({
            checked: 0,
            playable: 0,
            failed: 0,
            failedItems: [],
            aborted: true,
        });
        await flush();

        expect(atomStore.get(songTaskResultAtom)).toBeNull();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(false);
        expect(atomStore.get(runningSongTaskAtom)).toBeNull();
        expect(mockToast).toHaveBeenCalledWith('songTask.detect.cancelled', {
            type: 'info',
        });
    });

    it('冲突时选择等待：新任务排队，当前任务自然结束后自动开始', async () => {
        const first = deferred<DetectPlaylistResult>();
        mockDetect.mockReturnValueOnce(first.promise);
        const repair = deferred<SourceRepairResult>();
        mockRepair.mockReturnValueOnce(repair.promise);
        mockConflict.mockResolvedValueOnce('wait');

        startSongTask({ kind: 'detect', playlistId: 'p1' });
        await flush();
        startSongTask({
            kind: 'repair',
            playlistId: 'p2',
            preferredPlatforms: ['本地'],
        });
        await flush();

        expect(mockConflict).toHaveBeenCalledTimes(1);
        expect(atomStore.get(songTaskQueueCountAtom)).toBe(1);
        expect(atomStore.get(runningSongTaskAtom)?.kind).toBe('detect');
        expect(mockRepair).not.toHaveBeenCalled();
        expect(mockToast).toHaveBeenCalledWith(
            expect.stringContaining('songTask.queued'),
            { type: 'info' },
        );

        first.resolve(detectDone);
        await flush();

        expect(mockRepair).toHaveBeenCalledWith('p2', ['本地'], {
            onProgress: expect.any(Function),
        });
        expect(atomStore.get(runningSongTaskAtom)?.kind).toBe('repair');
        expect(atomStore.get(songTaskQueueCountAtom)).toBe(0);

        repair.resolve(repairDone);
        await flush();

        expect(atomStore.get(songTaskResultAtom)).toMatchObject({
            kind: 'repair',
            playlistId: 'p2',
            result: repairDone,
        });
        expect(atomStore.get(runningSongTaskAtom)).toBeNull();
    });

    it('冲突时选择确认：中断当前任务并立即执行新任务', async () => {
        const repair = deferred<SourceRepairResult>();
        mockRepair.mockReturnValueOnce(repair.promise);
        const detect = deferred<DetectPlaylistResult>();
        mockDetect.mockReturnValueOnce(detect.promise);
        mockConflict.mockResolvedValueOnce('confirm');

        startSongTask({
            kind: 'repair',
            playlistId: 'p1',
            preferredPlatforms: [],
        });
        await flush();
        startSongTask({ kind: 'detect', playlistId: 'p2' });
        await flush();

        expect(mockCancelRepair).toHaveBeenCalledWith('p1');
        expect(mockDetect).not.toHaveBeenCalled();

        repair.resolve({
            checked: 1,
            repaired: 1,
            failed: 0,
            restricted: 0,
            aborted: true,
        });
        await flush();

        expect(mockDetect).toHaveBeenCalledWith('p2', {
            signal: expect.any(AbortSignal),
            onProgress: expect.any(Function),
        });
        expect(atomStore.get(runningSongTaskAtom)).toMatchObject({
            kind: 'detect',
            playlistId: 'p2',
        });

        detect.resolve(detectDone);
        await flush();

        expect(atomStore.get(songTaskResultAtom)).toMatchObject({
            kind: 'detect',
            playlistId: 'p2',
        });
        expect(atomStore.get(runningSongTaskAtom)).toBeNull();
    });

    it('冲突时取消不打断当前任务，同一任务再次触发只展开浮层', async () => {
        const task = deferred<DetectPlaylistResult>();
        mockDetect.mockReturnValueOnce(task.promise);
        mockConflict.mockResolvedValueOnce('cancel');

        startSongTask({ kind: 'detect', playlistId: 'p1' });
        await flush();
        startSongTask({ kind: 'pluginTest' });
        await flush();

        expect(mockConflict).toHaveBeenCalledTimes(1);
        expect(mockTestPlugins).not.toHaveBeenCalled();
        expect(atomStore.get(runningSongTaskAtom)?.kind).toBe('detect');

        hideSongTaskPanel();
        startSongTask({ kind: 'detect', playlistId: 'p1' });
        await flush();
        expect(mockConflict).toHaveBeenCalledTimes(1);
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(true);

        task.resolve(detectDone);
        await flush();
    });

    it('没有可测试插件时提示并关闭浮层', async () => {
        const result: PluginTestResult = {
            tested: 0,
            kept: 0,
            closed: 0,
            noSamples: 0,
            aborted: false,
        };
        mockTestPlugins.mockResolvedValue(result);

        startSongTask({ kind: 'pluginTest' });
        await flush();

        expect(atomStore.get(songTaskResultAtom)).toBeNull();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(false);
        expect(mockToast).toHaveBeenCalledWith('songTask.pluginTest.noEnabled', {
            type: 'info',
        });
    });

    it('检测结果选择「是」会批量设为待匹配并关闭结果', async () => {
        const item: MusicItem = {
            platform: 'p',
            id: '1',
            title: '歌',
            artist: '手',
            album: '',
            artwork: '',
            duration: 100,
        };
        atomStore.set(songTaskResultAtom, {
            id: 1,
            kind: 'detect',
            playlistId: 'p1',
            result: {
                checked: 1,
                playable: 0,
                failed: 1,
                failedItems: [item],
                aborted: false,
            },
        });
        atomStore.set(songTaskPanelVisibleAtom, true);
        mockSetPending.mockResolvedValue(pendingDone);

        await applyDetectPending();

        expect(mockSetPending).toHaveBeenCalledWith([item]);
        expect(mockToast).toHaveBeenCalledWith(
            expect.stringContaining('songTask.pending.success'),
            { type: 'success' },
        );
        expect(atomStore.get(songTaskResultAtom)).toBeNull();
        expect(atomStore.get(songTaskPanelVisibleAtom)).toBe(false);
        expect(atomStore.get(songTaskPendingBusyAtom)).toBe(false);
    });

    it('待匹配失败时给出错误提示并保留结果', async () => {
        atomStore.set(songTaskResultAtom, {
            id: 1,
            kind: 'detect',
            playlistId: 'p1',
            result: {
                checked: 1,
                playable: 0,
                failed: 1,
                failedItems: [],
                aborted: false,
            },
        });
        mockSetPending.mockRejectedValue(new Error('boom'));

        await applyDetectPending();

        expect(mockToast).toHaveBeenCalledWith('songTask.pending.failed', {
            type: 'error',
        });
        expect(atomStore.get(songTaskResultAtom)).not.toBeNull();
        expect(atomStore.get(songTaskPendingBusyAtom)).toBe(false);
    });
});

describe('showPendingToast', () => {
    beforeEach(() => {
        mockToast.mockReset();
    });

    it('按成功 / 部分跳过 / 部分失败 / 全部跳过 / 失败给出不同 Toast', () => {
        showPendingToast(pendingDone);
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringContaining('songTask.pending.success'),
            { type: 'success' },
        );

        showPendingToast({
            ...pendingDone,
            converted: 1,
            skippedLocal: 1,
            replacements: [],
        });
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringContaining('songTask.pending.partial'),
            { type: 'warning' },
        );

        showPendingToast({ ...pendingDone, converted: 1, failed: 1 });
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringContaining('songTask.pending.partialFailed'),
            { type: 'warning' },
        );

        showPendingToast({
            converted: 0,
            skippedLocal: 0,
            skippedCurrent: 0,
            skippedOther: 2,
            failed: 0,
            replacements: [],
        });
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringContaining('songTask.pending.allSkipped'),
            { type: 'info' },
        );

        showPendingToast({
            converted: 0,
            skippedLocal: 0,
            skippedCurrent: 0,
            skippedOther: 0,
            failed: 1,
            replacements: [],
        });
        expect(mockToast).toHaveBeenLastCalledWith('songTask.pending.failed', {
            type: 'error',
        });
    });
});
