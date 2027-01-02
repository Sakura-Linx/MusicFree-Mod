import { isSameMedia } from '@common/mediaKey';
import { songRowKey } from '../../components/business/SongTable/rowKey';

/** 根据 SongTable 的选中键从当前歌单列表解析选中项（顺序与列表一致） */
export function resolveSelectedSongs<T extends IMedia.IMediaBase>(
    musicList: readonly T[],
    selectedIds: ReadonlySet<string>,
): T[] {
    if (selectedIds.size === 0) return [];
    return musicList.filter((item) => selectedIds.has(songRowKey(item)));
}

/** 判断当前列表是否已全部选中 */
export function isAllSelected<T extends IMedia.IMediaBase>(
    musicList: readonly T[],
    selectedIds: ReadonlySet<string>,
): boolean {
    return musicList.length > 0 && musicList.every((item) => selectedIds.has(songRowKey(item)));
}

/** 全选或取消全选当前列表，返回新的选中集合 */
export function toggleSelectAll<T extends IMedia.IMediaBase>(
    musicList: readonly T[],
    selectedIds: ReadonlySet<string>,
): Set<string> {
    if (musicList.length === 0) return new Set();
    if (isAllSelected(musicList, selectedIds)) return new Set();
    return new Set(musicList.map((item) => songRowKey(item)));
}

export interface IPendingSelection {
    targets: IMedia.IMediaBase[];
    skippedCurrent: number;
}

/** 过滤当前播放曲，把其余选中项转成批量设为待匹配所需的最小标识 */
export function splitPendingTargets(
    items: readonly IMedia.IMediaBase[],
    currentMusic: IMedia.IMediaBase | null | undefined,
): IPendingSelection {
    const targets: IMedia.IMediaBase[] = [];
    let skippedCurrent = 0;
    for (const item of items) {
        if (isSameMedia(item, currentMusic)) {
            skippedCurrent++;
            continue;
        }
        targets.push({ platform: item.platform, id: String(item.id) });
    }
    return { targets, skippedCurrent };
}
