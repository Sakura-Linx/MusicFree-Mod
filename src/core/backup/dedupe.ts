/**
 * 备份导入前的歌单内去重（纯计算）
 * 只在每个导入歌单内部去重，不跨歌单、不与现有歌单合并：
 * - v3 精简备份按归一 title + artist（trim → 小写 → 压缩空白）去重；
 * - 其余格式按 platform + id 去重。
 * 保留首次出现的条目（连同其占位 id / duration / 其它元数据）。
 */
import { mediaKey } from '@/utils/media';

import type { BackupFormatVariant } from './types';
import type {
    LocalPlaylistTransferItem,
    StarredPlaylist,
} from '@/core/playlist';
import type { DeepReadonly, MusicItem } from '@/types';

type ImportedSheet = DeepReadonly<LocalPlaylistTransferItem>;
type ImportedMusic = DeepReadonly<MusicItem>;

function normalizeCompactText(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value.trim().toLowerCase().replace(/\s+/g, ' ').trim();
}

function dedupeMusicList(
    musicList: readonly ImportedMusic[],
    variant: BackupFormatVariant,
): { musicList: readonly ImportedMusic[]; duplicates: number } {
    const seen = new Set<string>();
    const kept: ImportedMusic[] = [];
    let duplicates = 0;
    for (const item of musicList) {
        let key: string | undefined;
        if (variant === 'v3Compact') {
            const title = normalizeCompactText(item.title);
            if (title.length > 0) {
                key = JSON.stringify([title, normalizeCompactText(item.artist)]);
            }
        } else {
            key = mediaKey(item);
        }
        if (key !== undefined) {
            if (seen.has(key)) {
                duplicates += 1;
                continue;
            }
            seen.add(key);
        }
        kept.push(item);
    }
    return {
        musicList: duplicates > 0 ? kept : musicList,
        duplicates,
    };
}

/** 对导入的 musicSheets 各歌单内部去重，返回新段（无重复时复用原数组）与总去重数 */
export function dedupeImportedMusicSheets(
    sheets: readonly ImportedSheet[],
    variant: BackupFormatVariant,
): { sheets: readonly ImportedSheet[]; duplicates: number } {
    let duplicates = 0;
    let changed = false;
    const next = sheets.map(sheet => {
        const result = dedupeMusicList(sheet.musicList, variant);
        if (result.duplicates === 0) {
            return sheet;
        }
        changed = true;
        duplicates += result.duplicates;
        return {
            ...sheet,
            musicList: result.musicList as ImportedSheet['musicList'],
        };
    });
    return {
        sheets: changed ? next : sheets,
        duplicates,
    };
}

/** 对导入的 starredPlaylists 内嵌 musicList 各自内部去重，返回新段与总去重数 */
export function dedupeImportedStarredPlaylists(
    playlists: readonly StarredPlaylist[],
    variant: BackupFormatVariant,
): { playlists: readonly StarredPlaylist[]; duplicates: number } {
    let duplicates = 0;
    let changed = false;
    const next = playlists.map(playlist => {
        if (!playlist.musicList) {
            return playlist;
        }
        const result = dedupeMusicList(playlist.musicList, variant);
        if (result.duplicates === 0) {
            return playlist;
        }
        changed = true;
        duplicates += result.duplicates;
        return {
            ...playlist,
            musicList: result.musicList as NonNullable<
                StarredPlaylist['musicList']
            >,
        };
    });
    return {
        playlists: changed ? next : playlists,
        duplicates,
    };
}
