/** 歌曲任务的运行状态 */
export type SongTaskStatus = 'running' | 'stopping' | 'completed' | 'stopped' | 'failed';

export interface ISongTaskProgress {
    indeterminate?: boolean;
    current?: number;
    total?: number;
    succeeded?: number;
    failed?: number;
}

export interface ISongTaskRunResult {
    outcome: 'completed' | 'stopped';
    succeeded: number;
    failed: number;
    /** 当前语言下的结果摘要，后台完成/停止时直接用于 Toast */
    resultText: string;
}

export interface ISongTaskContext {
    signal: AbortSignal;
    report(progress: ISongTaskProgress): void;
}

export interface ISongTaskDefinition {
    kind: string;
    title: string;
    run(ctx: ISongTaskContext): Promise<ISongTaskRunResult>;
}

export interface ISongTaskSnapshot {
    id: string;
    kind: string;
    title: string;
    status: SongTaskStatus;
    indeterminate: boolean;
    current: number;
    total: number;
    succeeded: number;
    failed: number;
    queuedCount: number;
    panelOpen: boolean;
    resultText?: string;
    errorText?: string;
}

export interface ISongTaskConflict {
    activeId: string;
    activeTitle: string;
    nextTitle: string;
}

export interface ISongTaskFinishEvent {
    snapshot: ISongTaskSnapshot;
}

export type SongTaskConflictAction = 'confirm' | 'cancel' | 'wait';
