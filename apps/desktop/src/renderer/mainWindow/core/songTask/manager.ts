/**
 * 歌曲任务底座：单任务运行 + FIFO 等待队列 + 冲突三选一 + 全局面板状态。
 * 任务本身通过 AbortSignal 协作式停止，并在结束前完成自己的收尾（如写回暂存小批）。
 */
import { atom, getDefaultStore } from 'jotai';
import type {
    ISongTaskConflict,
    ISongTaskContext,
    ISongTaskDefinition,
    ISongTaskFinishEvent,
    ISongTaskProgress,
    ISongTaskRunResult,
    ISongTaskSnapshot,
    SongTaskConflictAction,
} from './types';

type Store = ReturnType<typeof getDefaultStore>;

export const songTaskAtom = atom(null as ISongTaskSnapshot | null);
export const songTaskConflictAtom = atom(null as ISongTaskConflict | null);

interface IQueuedTask {
    id: string;
    definition: ISongTaskDefinition;
    openOnStart: boolean;
}

interface IActiveTask {
    task: IQueuedTask;
    abortController: AbortController;
}

export class SongTaskManager {
    private snapshot: ISongTaskSnapshot | null = null;
    private conflict: ISongTaskConflict | null = null;
    private pendingConflictTask: IQueuedTask | null = null;
    private queue: IQueuedTask[] = [];
    private active: IActiveTask | null = null;
    private listeners = new Set<(event: ISongTaskFinishEvent) => void>();
    private sequence = 0;

    constructor(private readonly store: Store = getDefaultStore()) {}

    getSnapshot(): ISongTaskSnapshot | null {
        return this.snapshot;
    }

    getConflict(): ISongTaskConflict | null {
        return this.conflict;
    }

    isPanelOpen(): boolean {
        return this.snapshot?.panelOpen ?? false;
    }

    onFinished(listener: (event: ISongTaskFinishEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** 启动任务；已有任务运行时进入冲突三选一 */
    start(definition: ISongTaskDefinition): 'started' | 'conflict' {
        const task = this.createTask(definition, true);
        if (this.active) {
            this.pendingConflictTask = task;
            this.conflict = {
                activeId: this.active.task.id,
                activeTitle: this.active.task.definition.title,
                nextTitle: definition.title,
            };
            this.store.set(songTaskConflictAtom, this.conflict);
            return 'conflict';
        }
        this.queue.push(task);
        this.updateQueuedCount();
        this.pump();
        return 'started';
    }

    resolveConflict(action: SongTaskConflictAction): void {
        const task = this.pendingConflictTask;
        if (!task) return;
        this.pendingConflictTask = null;
        this.conflict = null;
        this.store.set(songTaskConflictAtom, null);

        if (action === 'cancel') return;

        task.openOnStart = true;
        if (action === 'confirm') {
            if (this.active) {
                this.queue.unshift(task);
                this.updateQueuedCount();
                this.requestStopCurrent();
            } else {
                this.queue.push(task);
                this.updateQueuedCount();
                this.pump();
            }
            return;
        }

        // 等待执行：排到队尾，当前自然结束后由 pump 自动开始
        this.queue.push(task);
        this.updateQueuedCount();
        if (!this.active) this.pump();
    }

    /** 请求停止当前任务；任务会在收尾完成后以 stopped 结束 */
    requestStopCurrent(): boolean {
        const active = this.active;
        if (!active) return false;
        if (!active.abortController.signal.aborted) {
            if (this.snapshot && this.snapshot.status === 'running') {
                this.setSnapshot({ ...this.snapshot, status: 'stopping' });
            }
            active.abortController.abort();
        }
        return true;
    }

    minimizePanel(): void {
        if (!this.snapshot || !this.snapshot.panelOpen) return;
        this.setSnapshot({ ...this.snapshot, panelOpen: false });
    }

    openPanel(): void {
        if (!this.snapshot || this.snapshot.panelOpen) return;
        this.setSnapshot({ ...this.snapshot, panelOpen: true });
    }

    /** 关闭已完成任务的结果面板；有任务运行时不能关闭当前状态 */
    dismissResult(): void {
        if (this.active) return;
        this.snapshot = null;
        this.store.set(songTaskAtom, null);
    }

    private createTask(definition: ISongTaskDefinition, openOnStart: boolean): IQueuedTask {
        return {
            id: `song-task-${++this.sequence}`,
            definition,
            openOnStart,
        };
    }

    private updateQueuedCount(): void {
        if (!this.snapshot) return;
        if (this.snapshot.queuedCount === this.queue.length) return;
        this.setSnapshot({ ...this.snapshot, queuedCount: this.queue.length });
    }

    private setSnapshot(snapshot: ISongTaskSnapshot): void {
        this.snapshot = snapshot;
        this.store.set(songTaskAtom, snapshot);
    }

    private pump(): void {
        if (this.active) return;
        const task = this.queue.shift();
        if (!task) return;

        const abortController = new AbortController();
        this.active = { task, abortController };
        const initial: ISongTaskSnapshot = {
            id: task.id,
            kind: task.definition.kind,
            title: task.definition.title,
            status: 'running',
            indeterminate: true,
            current: 0,
            total: 0,
            succeeded: 0,
            failed: 0,
            queuedCount: this.queue.length,
            panelOpen: task.openOnStart ? true : (this.snapshot?.panelOpen ?? true),
        };
        this.setSnapshot(initial);

        const ctx: ISongTaskContext = {
            signal: abortController.signal,
            report: (progress) => this.report(task.id, progress),
        };

        task.definition
            .run(ctx)
            .then(
                (result) => this.finish(task, result),
                (error) => this.finishWithError(task, error),
            )
            .finally(() => {
                if (this.active?.task.id === task.id) this.active = null;
                this.pump();
            });
    }

    private report(taskId: string, progress: ISongTaskProgress): void {
        if (!this.active || this.active.task.id !== taskId || !this.snapshot) return;
        const next: ISongTaskSnapshot = {
            ...this.snapshot,
            indeterminate: progress.indeterminate ?? this.snapshot.indeterminate,
            current: progress.current ?? this.snapshot.current,
            total: progress.total ?? this.snapshot.total,
            succeeded: progress.succeeded ?? this.snapshot.succeeded,
            failed: progress.failed ?? this.snapshot.failed,
        };
        this.setSnapshot(next);
    }

    private finish(task: IQueuedTask, result: ISongTaskRunResult): void {
        if (this.active?.task.id !== task.id) return;
        const current = this.snapshot;
        const finished: ISongTaskSnapshot = {
            ...(current ?? {
                id: task.id,
                kind: task.definition.kind,
                title: task.definition.title,
                indeterminate: false,
                current: 0,
                total: 0,
                queuedCount: 0,
                panelOpen: true,
                status: 'completed',
                succeeded: 0,
                failed: 0,
            }),
            id: task.id,
            kind: task.definition.kind,
            title: task.definition.title,
            status: result.outcome === 'stopped' ? 'stopped' : 'completed',
            indeterminate: false,
            succeeded: result.succeeded,
            failed: result.failed,
            queuedCount: this.queue.length,
            resultText: result.resultText,
            errorText: undefined,
        };
        this.setSnapshot(finished);
        this.active = null;
        this.emitFinished(finished);
    }

    private finishWithError(task: IQueuedTask, error: unknown): void {
        if (this.active?.task.id !== task.id) return;
        const current = this.snapshot;
        const finished: ISongTaskSnapshot = {
            ...(current ?? {
                id: task.id,
                kind: task.definition.kind,
                title: task.definition.title,
                indeterminate: false,
                current: 0,
                total: 0,
                queuedCount: 0,
                panelOpen: true,
                status: 'failed',
                succeeded: 0,
                failed: 0,
            }),
            id: task.id,
            kind: task.definition.kind,
            title: task.definition.title,
            status: 'failed',
            indeterminate: false,
            queuedCount: this.queue.length,
            errorText: error instanceof Error ? error.message : String(error),
        };
        this.setSnapshot(finished);
        this.active = null;
        this.emitFinished(finished);
    }

    private emitFinished(snapshot: ISongTaskSnapshot): void {
        for (const listener of this.listeners) {
            try {
                listener({ snapshot });
            } catch (error) {
                console.error('[songTask] finish listener error:', error);
            }
        }
    }
}

const songTaskManager = new SongTaskManager();
export default songTaskManager;
