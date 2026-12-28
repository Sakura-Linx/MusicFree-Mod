import { useAtomValue } from 'jotai/react';
import { songTaskAtom, songTaskConflictAtom } from './manager';

/** 订阅当前任务进度/结果；只影响读取它的任务界面组件 */
export function useSongTaskSnapshot() {
    return useAtomValue(songTaskAtom);
}

export function useSongTaskConflict() {
    return useAtomValue(songTaskConflictAtom);
}
