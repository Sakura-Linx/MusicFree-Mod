/**
 * 全局歌曲任务编排：单任务运行 + 等待队列 + 冲突三选一 + 取消 / 隐藏 / 结果确认
 * 任务脱离页面生命周期执行；进度与结果写入全局 atom，页面卸载不影响任务
 */
import { showToast } from '@/components/overlay';
import { mediaHealth } from '@/core/mediaHealth';
import { sourceRepair } from '@/core/sourceRepair';
import { t } from '@/i18n';
import { atomStore } from '@/utils/atomStore';
import { showTaskConflictDialog } from '@/widgets/overlays/TaskConflictDialog';

import {
    runningSongTaskAtom,
    songTaskPanelVisibleAtom,
    songTaskPendingBusyAtom,
    songTaskProgressAtom,
    songTaskQueueCountAtom,
    songTaskResultAtom,
} from './store';

import type {
    SongTaskKind,
    SongTaskProgress,
    SongTaskRequest,
} from './types';
import type { PendingConversionResult } from '@/core/mediaHealth';
import type { SourceRepairResult } from '@/core/sourceRepair';

interface ActiveTask {
    readonly id: number;
    readonly request: SongTaskRequest;
    readonly controller: AbortController;
}

let seq = 0;
let active: ActiveTask | null = null;
const queue: SongTaskRequest[] = [];

function taskName(kind: SongTaskKind): string {
    switch (kind) {
        case 'repair':
            return t('songTask.kind.repair');
        case 'detect':
            return t('songTask.kind.detect');
        case 'pluginTest':
            return t('songTask.kind.pluginTest');
    }
}

function sameRequest(a: SongTaskRequest, b: SongTaskRequest): boolean {
    if (a.kind !== b.kind) {
        return false;
    }
    if (a.kind === 'repair' && b.kind === 'repair') {
        return a.playlistId === b.playlistId;
    }
    if (a.kind === 'detect' && b.kind === 'detect') {
        return a.playlistId === b.playlistId;
    }
    return true;
}

function reportProgress(id: number, progress: SongTaskProgress): void {
    if (active?.id !== id) {
        return;
    }
    atomStore.set(songTaskProgressAtom, {
        processed: progress.processed,
        total: progress.total,
    });
}

function showRepairToast(result: SourceRepairResult): void {
    if (result.repaired === 0 && result.failed === 0) {
        showToast(t('playlistDetail.repairSource.noop'));
        return;
    }
    if (result.failed > 0) {
        showToast(
            result.restricted > 0
                ? t('playlistDetail.repairSource.partialRestricted', {
                      repaired: result.repaired,
                      failed: result.failed,
                      restricted: result.restricted,
                  })
                : t('playlistDetail.repairSource.partial', {
                      repaired: result.repaired,
                      failed: result.failed,
                  }),
            { type: 'warning' },
        );
        return;
    }
    showToast(
        t('playlistDetail.repairSource.done', { count: result.repaired }),
        { type: 'success' },
    );
}

/** 设为待匹配结果 Toast：成功 / 部分跳过 / 全部跳过 / 失败 */
export function showPendingToast(result: PendingConversionResult): void {
    const skipped =
        result.skippedLocal + result.skippedCurrent + result.skippedOther;
    if (result.converted > 0) {
        if (result.failed > 0) {
            showToast(
                t('songTask.pending.partialFailed', {
                    converted: result.converted,
                    failed: result.failed,
                }),
                { type: 'warning' },
            );
        } else if (skipped > 0) {
            showToast(
                t('songTask.pending.partial', {
                    converted: result.converted,
                    skipped,
                }),
                { type: 'warning' },
            );
        } else {
            showToast(
                t('songTask.pending.success', { count: result.converted }),
                { type: 'success' },
            );
        }
        return;
    }
    if (result.failed > 0) {
        showToast(t('songTask.pending.failed'), { type: 'error' });
        return;
    }
    showToast(t('songTask.pending.allSkipped', { skipped }), {
        type: 'info',
    });
}

async function runTask(
    id: number,
    request: SongTaskRequest,
    signal: AbortSignal,
): Promise<void> {
    if (request.kind === 'repair') {
        const result = await sourceRepair.repairLocalPlaylist(
            request.playlistId,
            request.preferredPlatforms,
            { onProgress: progress => reportProgress(id, progress) },
        );
        if (result.aborted) {
            showToast(
                t('playlistDetail.repairSource.stopped', {
                    count: result.repaired,
                }),
                { type: 'info' },
            );
            atomStore.set(songTaskPanelVisibleAtom, false);
            return;
        }
        showRepairToast(result);
        atomStore.set(songTaskResultAtom, {
            id,
            kind: 'repair',
            playlistId: request.playlistId,
            result,
        });
        return;
    }

    if (request.kind === 'detect') {
        const result = await mediaHealth.detectPlaylist(request.playlistId, {
            signal,
            onProgress: progress => reportProgress(id, progress),
        });
        if (result.aborted) {
            showToast(t('songTask.detect.cancelled'), { type: 'info' });
            atomStore.set(songTaskPanelVisibleAtom, false);
            return;
        }
        showToast(
            t('songTask.detect.doneToast', {
                playable: result.playable,
                failed: result.failed,
            }),
            { type: result.failed > 0 ? 'warning' : 'success' },
        );
        atomStore.set(songTaskResultAtom, {
            id,
            kind: 'detect',
            playlistId: request.playlistId,
            result,
        });
        return;
    }

    const result = await mediaHealth.testPlugins({
        signal,
        onProgress: progress => reportProgress(id, progress),
    });
    if (result.aborted) {
        showToast(
            t('songTask.pluginTest.stopped', { closed: result.closed }),
            { type: 'info' },
        );
        atomStore.set(songTaskPanelVisibleAtom, false);
        return;
    }
    if (result.tested === 0) {
        showToast(t('songTask.pluginTest.noEnabled'), { type: 'info' });
        atomStore.set(songTaskPanelVisibleAtom, false);
        return;
    }
    showToast(
        t('songTask.pluginTest.doneToast', {
            kept: result.kept,
            closed: result.closed,
        }),
        { type: result.closed > 0 ? 'warning' : 'success' },
    );
    atomStore.set(songTaskResultAtom, { id, kind: 'pluginTest', result });
}

function launch(request: SongTaskRequest): void {
    const id = ++seq;
    const controller = new AbortController();
    active = { id, request, controller };
    atomStore.set(runningSongTaskAtom, {
        id,
        kind: request.kind,
        ...(request.kind === 'pluginTest'
            ? {}
            : { playlistId: request.playlistId }),
    });
    atomStore.set(songTaskProgressAtom, { processed: 0, total: null });
    atomStore.set(songTaskResultAtom, null);
    atomStore.set(songTaskPendingBusyAtom, false);
    atomStore.set(songTaskPanelVisibleAtom, true);

    runTask(id, request, controller.signal)
        .catch(() => {
            showToast(
                t('songTask.failed', { name: taskName(request.kind) }),
                { type: 'error' },
            );
            atomStore.set(songTaskPanelVisibleAtom, false);
        })
        .finally(() => {
            if (active?.id === id) {
                active = null;
                atomStore.set(runningSongTaskAtom, null);
                atomStore.set(songTaskProgressAtom, null);
            }
            const next = queue.shift();
            atomStore.set(songTaskQueueCountAtom, queue.length);
            if (next) {
                launch(next);
            }
        });
}

async function handleStart(request: SongTaskRequest): Promise<void> {
    if (active) {
        if (sameRequest(active.request, request)) {
            atomStore.set(songTaskPanelVisibleAtom, true);
            return;
        }
        if (queue.some(item => sameRequest(item, request))) {
            atomStore.set(songTaskPanelVisibleAtom, true);
            showToast(t('songTask.alreadyQueued'), { type: 'info' });
            return;
        }
        const choice = await showTaskConflictDialog({
            title: t('songTask.conflict.title'),
            message: t('songTask.conflict.message', {
                running: taskName(active.request.kind),
                next: taskName(request.kind),
            }),
            confirmText: t('songTask.action.confirm'),
            cancelText: t('songTask.action.cancel'),
            waitText: t('songTask.action.wait'),
        });
        if (!choice || choice === 'cancel') {
            return;
        }
        // 弹窗期间当前任务可能已自然结束：直接启动新任务
        if (!active) {
            launch(request);
            return;
        }
        if (choice === 'wait') {
            queue.push(request);
            atomStore.set(songTaskQueueCountAtom, queue.length);
            showToast(
                t('songTask.queued', { name: taskName(request.kind) }),
                { type: 'info' },
            );
            return;
        }
        // 确认：新任务插到队首，中断当前任务；当前任务收尾（含写回）后立即启动新任务
        queue.unshift(request);
        atomStore.set(songTaskQueueCountAtom, queue.length);
        cancelRunningTask();
        return;
    }
    launch(request);
}

/** 启动一个全局任务；已有任务时弹冲突确认 */
export function startSongTask(request: SongTaskRequest): void {
    handleStart(request).catch(() => {});
}

/** 取消当前运行中的任务（修复仍按原逻辑写回已匹配批次） */
export function cancelRunningTask(): void {
    if (!active) {
        return;
    }
    const { request, controller } = active;
    if (request.kind === 'repair') {
        sourceRepair.cancelRepair(request.playlistId);
    }
    controller.abort();
}

/** 隐藏浮层：任务继续在后台运行，结果也保留 */
export function hideSongTaskPanel(): void {
    atomStore.set(songTaskPanelVisibleAtom, false);
}

/** 重新展开浮层（全局入口 / 再次进入） */
export function showSongTaskPanel(): void {
    atomStore.set(songTaskPanelVisibleAtom, true);
}

/** 关闭结果态（不执行额外动作） */
export function dismissSongTaskResult(): void {
    if (atomStore.get(runningSongTaskAtom)) {
        return;
    }
    atomStore.set(songTaskResultAtom, null);
    atomStore.set(songTaskPanelVisibleAtom, false);
}

/** 检测结果「是」：把无法播放的曲目批量设为待匹配 */
export async function applyDetectPending(): Promise<void> {
    const result = atomStore.get(songTaskResultAtom);
    if (!result || result.kind !== 'detect') {
        return;
    }
    if (atomStore.get(songTaskPendingBusyAtom)) {
        return;
    }
    atomStore.set(songTaskPendingBusyAtom, true);
    try {
        const conversion = await mediaHealth.setPending(
            result.result.failedItems,
        );
        showPendingToast(conversion);
        atomStore.set(songTaskResultAtom, null);
        atomStore.set(songTaskPanelVisibleAtom, false);
    } catch {
        showToast(t('songTask.pending.failed'), { type: 'error' });
    } finally {
        atomStore.set(songTaskPendingBusyAtom, false);
    }
}
