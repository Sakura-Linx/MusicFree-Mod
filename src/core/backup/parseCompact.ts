import { isFiniteNumber, isRecord } from '@/utils/guards';
import { PENDING_MEDIA_PLATFORM } from '@/utils/media';

import {
    FAVORITE_PLAYLIST_ID,
    noInvalidEntries,
    normalizeOrigin,
} from './parseShared';

import type { NormalizedMusicSheets } from './parseShared';
import type { BackupSections, ParseBackupResult } from './types';
import type { LocalPlaylistTransferItem } from '@/core/playlist';
import type { DeepReadonly, MusicItem } from '@/types';

/**
 * 缺 createdAt 时给占位 id 用的种子：固定值会让两次解析生成同一批身份，
 * append 恢复时不同备份的曲目 / 歌单会被误判为重复；同一进程内连续解析也要互不相同
 */
let fallbackSeedSeq = 0;
function compactSeed(createdAt: number | undefined): number | string {
    if (createdAt !== undefined) {
        return createdAt;
    }
    fallbackSeedSeq += 1;
    return `${Date.now()}-${fallbackSeedSeq}`;
}

/**
 * 归一精简备份里的单曲：只认 title / artist / interval（兼容旧称 duration）
 * 生成占位 platform + id 后交给歌单端口，等待后续匹配音源；缺标题的条目视为无效
 */
function normalizeCompactMusicItem(
    raw: unknown,
    id: string,
): MusicItem | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    const title = typeof raw.title === 'string' ? raw.title : '';
    if (title.trim() === '') {
        return undefined;
    }
    const artist = typeof raw.artist === 'string' ? raw.artist : '';
    const rawInterval = raw.interval !== undefined ? raw.interval : raw.duration;
    const interval =
        typeof rawInterval === 'number' &&
        Number.isFinite(rawInterval) &&
        rawInterval >= 0
            ? rawInterval
            : 0;
    return {
        platform: PENDING_MEDIA_PLATFORM,
        id,
        title,
        artist,
        album: '',
        artwork: '',
        duration: interval,
    };
}

/**
 * 归一精简 musicSheets：只认 title / platform / musicList，曲目逐项转占位身份
 * 空标题歌单视为内建「我喜欢」（标题不可修改，故可安全用作标记）；缺失时补一个空 favorite，
 * 保证恢复端口始终拿到「恰一个 favorite」的 canonical 形状
 */
function normalizeCompactMusicSheets(
    raw: unknown,
    createdAt: number | undefined,
): NormalizedMusicSheets | undefined {
    if (!Array.isArray(raw)) {
        return undefined;
    }
    const seed = compactSeed(createdAt);
    let invalidPlaylists = 0;
    let invalidMusic = 0;
    let favorite: LocalPlaylistTransferItem | undefined;
    const users: LocalPlaylistTransferItem[] = [];

    for (let sheetIndex = 0; sheetIndex < raw.length; sheetIndex += 1) {
        const item = raw[sheetIndex];
        if (!isRecord(item)) {
            invalidPlaylists += 1;
            continue;
        }
        if (typeof item.title !== 'string') {
            invalidPlaylists += 1;
            continue;
        }
        if (item.musicList !== undefined && !Array.isArray(item.musicList)) {
            invalidPlaylists += 1;
            continue;
        }
        const title = item.title;
        const isFavorite = title === '' && favorite === undefined;
        if (title === '' && favorite !== undefined) {
            // 多个空标题歌单会争抢 favorite 身份，后续条目按无效丢弃
            invalidPlaylists += 1;
            continue;
        }
        const rawMusic = Array.isArray(item.musicList) ? item.musicList : [];
        const musicList: MusicItem[] = [];
        for (let songIndex = 0; songIndex < rawMusic.length; songIndex += 1) {
            const normalized = normalizeCompactMusicItem(
                rawMusic[songIndex],
                `compact-${seed}-${sheetIndex}-${songIndex}`,
            );
            if (normalized) {
                musicList.push(normalized);
            } else {
                invalidMusic += 1;
            }
        }
        const sheet: LocalPlaylistTransferItem = {
            id: isFavorite
                ? FAVORITE_PLAYLIST_ID
                : `compact-${seed}-${sheetIndex}`,
            title,
            musicList,
        };
        if (isFavorite) {
            favorite = sheet;
        } else {
            users.push(sheet);
        }
    }

    const favoriteSheet: LocalPlaylistTransferItem = favorite ?? {
        id: FAVORITE_PLAYLIST_ID,
        title: '',
        musicList: [],
    };
    return {
        sheets: [favoriteSheet, ...users] as unknown as readonly DeepReadonly<
            LocalPlaylistTransferItem
        >[],
        invalidPlaylists,
        invalidMusic,
    };
}

/**
 * v3：精简备份，只读 musicSheets；歌曲字段按精简格式归一
 * 缺段 / 错型按 corrupt 处理，与 v2 的 sections 契约一致
 */
export function parseV3Compact(obj: Record<string, unknown>): ParseBackupResult {
    const rawSections = obj.sections;
    if (!isRecord(rawSections)) {
        return { ok: false, reason: 'corrupt' };
    }
    const origin = normalizeOrigin(obj.origin);
    const createdAt = isFiniteNumber(obj.createdAt) ? obj.createdAt : undefined;
    const sections: BackupSections = {};
    const invalidEntries = noInvalidEntries();

    const musicSheets = normalizeCompactMusicSheets(
        rawSections.musicSheets,
        createdAt,
    );
    if (musicSheets) {
        sections.musicSheets = musicSheets.sheets;
        invalidEntries.playlists = musicSheets.invalidPlaylists;
        invalidEntries.music = musicSheets.invalidMusic;
    }

    return {
        ok: true,
        formatVariant: 'v3Compact',
        origin,
        createdAt,
        sections,
        invalidEntries,
    };
}
