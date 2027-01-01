/**
 * SongTable 的列排序状态：点列标题切换，传入 sortStorageKey 时持久化（key 变化时换成对应的状态，
 * 如同一个表格切换歌单）。
 *
 * # 列（index）按歌单里的顺序：升序就是原有顺序，只在「倒序」和「不排序」之间切换；
 * 按 # 倒序时序号从大到小，仍是歌在歌单里的位置。
 *
 * 歌单的未匹配分区偏好也存在同一个排序状态里，与列排序互不影响。
 */
import { useCallback, useEffect, useState } from 'react';
import { syncKV, type SongTablePendingGroup } from '@renderer/common/kvStore';

/** 可排序的列 key（index 按歌单里的顺序） */
export type SortableColumn = 'index' | 'title' | 'artist' | 'album' | 'duration';

/** 排序方向 */
export type SortDirection = 'asc' | 'desc';

export type PendingGroupPosition = SongTablePendingGroup;

/** 持久化排序状态用的 syncKV key */
export type SongTableSortStorageKey =
    'localMusic.sort' | 'downloads.sort' | `playlist.sort.${string}`;

const SORTABLE_COLUMNS: readonly SortableColumn[] = [
    'index',
    'title',
    'artist',
    'album',
    'duration',
];

const sortChangeListeners = new Map<string, Set<() => void>>();

function subscribeSortChange(key: string, listener: () => void): () => void {
    let listeners = sortChangeListeners.get(key);
    if (!listeners) {
        listeners = new Set();
        sortChangeListeners.set(key, listeners);
    }
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) sortChangeListeners.delete(key);
    };
}

function notifySortChange(key: string): void {
    sortChangeListeners.get(key)?.forEach((listener) => listener());
}

/** 读取持久化的排序状态，列名不合法时视为未排序 */
function readSortState(key?: SongTableSortStorageKey): {
    column: SortableColumn | null;
    direction: SortDirection;
    pendingGroup: PendingGroupPosition | undefined;
} {
    const saved = key ? syncKV.get(key) : null;
    const direction = saved?.direction === 'desc' ? 'desc' : 'asc';
    const column = SORTABLE_COLUMNS.find((c) => c === saved?.column) ?? null;
    const pendingGroup =
        saved?.pendingGroup === 'top' || saved?.pendingGroup === 'bottom'
            ? saved.pendingGroup
            : undefined;
    // # 列只有倒序一种排序状态
    if (column === 'index' && direction !== 'desc') {
        return { column: null, direction: 'asc', pendingGroup };
    }
    return { column, direction, pendingGroup };
}

/** 读取歌单未匹配歌曲的展示分区偏好 */
export function getPendingGroupSortPreference(
    key: SongTableSortStorageKey | undefined,
): PendingGroupPosition | undefined {
    if (!key) return undefined;
    return readSortState(key).pendingGroup;
}

/** 设置歌单未匹配歌曲的展示分区（只更新展示层偏好，不改歌单持久化顺序） */
export function setPendingGroupSortPreference(
    key: SongTableSortStorageKey | undefined,
    pendingGroup: PendingGroupPosition | undefined,
): void {
    if (!key) return;
    const state = readSortState(key);
    syncKV.set(key, {
        column: state.column,
        direction: state.direction,
        ...(pendingGroup ? { pendingGroup } : {}),
    });
    notifySortChange(key);
}

export function useSongTableSort(
    sortStorageKey: SongTableSortStorageKey | undefined,
    enableSort: boolean,
    dataLength: number,
) {
    // 记下所属的 key：同一个表格切换歌单时换成对应歌单的状态
    const [sortState, setSortState] = useState<{
        key: SongTableSortStorageKey | undefined;
        column: SortableColumn | null;
        direction: SortDirection;
        pendingGroup: PendingGroupPosition | undefined;
    }>(() => ({ key: sortStorageKey, ...readSortState(sortStorageKey) }));
    if (sortState.key !== sortStorageKey) {
        setSortState({ key: sortStorageKey, ...readSortState(sortStorageKey) });
    }
    useEffect(() => {
        if (!sortStorageKey) return;
        return subscribeSortChange(sortStorageKey, () => {
            setSortState((prev) =>
                prev.key === sortStorageKey
                    ? { key: sortStorageKey, ...readSortState(sortStorageKey) }
                    : prev,
            );
        });
    }, [sortStorageKey]);
    useEffect(() => {
        if (sortStorageKey && sortState.key === sortStorageKey) {
            syncKV.set(sortStorageKey, {
                column: sortState.column,
                direction: sortState.direction,
                ...(sortState.pendingGroup ? { pendingGroup: sortState.pendingGroup } : {}),
            });
        }
    }, [sortStorageKey, sortState]);

    const handleHeaderClick = useCallback((colId: string) => {
        const col = colId as SortableColumn;
        setSortState((prev) => {
            // # 列：升序就是原有顺序，只在「倒序」和「不排序」之间切换
            if (col === 'index') {
                return prev.column === 'index' && prev.direction === 'desc'
                    ? { ...prev, column: null, direction: 'asc' }
                    : { ...prev, column: col, direction: 'desc' };
            }
            if (prev.column !== col) {
                return { ...prev, column: col, direction: 'asc' };
            }
            if (prev.direction === 'asc') {
                return { ...prev, column: col, direction: 'desc' };
            }
            // desc → 无排序
            return { ...prev, column: null, direction: 'asc' };
        });
    }, []);

    const sortColumn = sortState.column;
    const sortDirection = sortState.direction;
    const pendingGroup = sortState.pendingGroup;
    // # 列显示歌在歌单里的序号：按 # 降序时从大到小
    const indexDescending = enableSort && sortColumn === 'index' && sortDirection === 'desc';
    const indexLabel = indexDescending
        ? (index: number) => dataLength - index
        : (index: number) => index + 1;

    return { sortColumn, sortDirection, pendingGroup, handleHeaderClick, indexLabel };
}
