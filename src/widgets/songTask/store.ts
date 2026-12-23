/**
 * 全局歌曲任务状态：同一时间只跑一个任务（修复 / 检测 / 插件测试互斥）
 * 运行元信息、进度、结果、浮层显隐各自独立 atom：进度每首更新只重渲订阅它的浮层组件，不带动页面列表
 */
import { atom, useAtomValue } from 'jotai';

import type {
    RunningSongTask,
    SongTaskProgress,
    SongTaskResult,
} from './types';

/** 当前运行中的任务；null 表示空闲 */
export const runningSongTaskAtom = atom<RunningSongTask | null>(null);

/** 当前任务进度；独立 atom 隔离高频更新 */
export const songTaskProgressAtom = atom<SongTaskProgress | null>(null);

/** 最近一次完成的结果（等待用户确认 / 隐藏后仍保留） */
export const songTaskResultAtom = atom<SongTaskResult | null>(null);

/** 全局浮层是否展开；隐藏后由全局入口胶囊恢复 */
export const songTaskPanelVisibleAtom = atom(false);

/** 检测结果「设为待匹配」执行中 */
export const songTaskPendingBusyAtom = atom(false);

/** 等待自动执行的任务数 */
export const songTaskQueueCountAtom = atom(0);

export function useRunningSongTask(): RunningSongTask | null {
    return useAtomValue(runningSongTaskAtom);
}

export function useSongTaskProgress(): SongTaskProgress | null {
    return useAtomValue(songTaskProgressAtom);
}

export function useSongTaskResult(): SongTaskResult | null {
    return useAtomValue(songTaskResultAtom);
}

export function useSongTaskPanelVisible(): boolean {
    return useAtomValue(songTaskPanelVisibleAtom);
}

export function useSongTaskPendingBusy(): boolean {
    return useAtomValue(songTaskPendingBusyAtom);
}

export function useSongTaskQueueCount(): number {
    return useAtomValue(songTaskQueueCountAtom);
}
