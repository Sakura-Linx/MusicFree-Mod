/**
 * 本地歌单修复歌曲源的页面态：在跑的歌单集合与各自进度
 *
 * 放模块级 atom 而非组件 state：修复可在返回后继续后台跑完，页面卸载 / 重进都不丢状态；
 * 进度单独成 atom，每处理完一首只重渲订阅它的进度条，不带动整张歌单列表
 */
import { atom, useAtomValue } from 'jotai';

import { atomStore } from '@/utils/atomStore';

import type { SourceRepairProgress } from '@/core/sourceRepair';

/** 当前有修复在跑的歌单 */
export const activeSourceRepairAtom = atom<ReadonlySet<string>>(
    new Set<string>(),
);

/** 各歌单最近一次上报的进度 */
export const sourceRepairProgressAtom = atom<
    ReadonlyMap<string, SourceRepairProgress>
>(new Map<string, SourceRepairProgress>());

/** 开始一轮修复：占位并立刻给出「读取歌单」态 */
export function beginSourceRepair(playlistId: string): void {
    atomStore.set(activeSourceRepairAtom, prev => {
        if (prev.has(playlistId)) {
            return prev;
        }
        const next = new Set(prev);
        next.add(playlistId);
        return next;
    });
    atomStore.set(sourceRepairProgressAtom, prev => {
        const next = new Map(prev);
        next.set(playlistId, { processed: 0, total: null });
        return next;
    });
}

/** 上报一轮修复的进度（core 每处理完一首调用一次） */
export function reportSourceRepairProgress(
    playlistId: string,
    progress: SourceRepairProgress,
): void {
    atomStore.set(sourceRepairProgressAtom, prev => {
        const next = new Map(prev);
        next.set(playlistId, progress);
        return next;
    });
}

/** 结束一轮修复：无论成功、失败还是取消都要清状态 */
export function endSourceRepair(playlistId: string): void {
    atomStore.set(activeSourceRepairAtom, prev => {
        if (!prev.has(playlistId)) {
            return prev;
        }
        const next = new Set(prev);
        next.delete(playlistId);
        return next;
    });
    atomStore.set(sourceRepairProgressAtom, prev => {
        if (!prev.has(playlistId)) {
            return prev;
        }
        const next = new Map(prev);
        next.delete(playlistId);
        return next;
    });
}

/** 该歌单当前是否有一轮修复在跑 */
export function useIsSourceRepairing(playlistId: string): boolean {
    return useAtomValue(activeSourceRepairAtom).has(playlistId);
}

/** 该歌单当前进度；不在修复时为 undefined */
export function useSourceRepairProgress(
    playlistId: string,
): SourceRepairProgress | undefined {
    return useAtomValue(sourceRepairProgressAtom).get(playlistId);
}
