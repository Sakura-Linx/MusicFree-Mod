/**
 * 精简备份（v3）的组装、序列化与曲目统计
 * 逐字段手写 wire，确保歌曲只写出 title / artist / interval，任何插件扩展字段都不会漏出
 * 分块粒度到单曲，峰值内存由「最大单曲」决定
 */
import { appVersion, os } from '@/infra/device';
import { getInstallationId } from '@/infra/installationId';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import type { BackupChunkSink } from './serialize';
import type {
    BackupDeps,
    CompactBackupEnvelope,
    CompactMusicItem,
    CompactPlaylist,
} from './types';
import type { LocalPlaylistTransferItem } from '@/core/playlist';
import type { DeepReadonly } from '@/types';

type LocalPlaylistSnapshot = DeepReadonly<LocalPlaylistTransferItem>;

/** 完整歌单快照 → 精简 wire：只保留标题、平台、曲目三件套 */
function toCompactPlaylist(playlist: LocalPlaylistSnapshot): CompactPlaylist {
    return {
        title: typeof playlist.title === 'string' ? playlist.title : '',
        platform: LOCAL_MEDIA_PLATFORM,
        musicList: playlist.musicList.map(item => ({
            title: typeof item.title === 'string' ? item.title : '',
            artist: typeof item.artist === 'string' ? item.artist : '',
            interval:
                typeof item.duration === 'number' &&
                Number.isFinite(item.duration) &&
                item.duration >= 0
                    ? item.duration
                    : 0,
        })),
    };
}

/** 组装 v3 精简信封：只取本地歌单快照，投影成 title / platform / 曲目三件套 */
export async function createCompactEnvelope(
    playlist: Pick<BackupDeps['playlist'], 'snapshotLocalPlaylists'>,
): Promise<CompactBackupEnvelope> {
    const musicSheets = await playlist.snapshotLocalPlaylists();
    return {
        format: 'musicfree-backup',
        version: 3,
        createdAt: Date.now(),
        origin: {
            platform: os,
            appVersion,
            installationId: getInstallationId(),
        },
        sections: {
            musicSheets: musicSheets.map(toCompactPlaylist),
        },
    };
}

/** 统计精简信封内的曲目数 */
export function countCompactMusicItems(
    envelope: CompactBackupEnvelope,
): number {
    return envelope.sections.musicSheets.reduce(
        (count, playlist) => count + playlist.musicList.length,
        0,
    );
}

function toWireSong(song: CompactMusicItem): string {
    return JSON.stringify({
        title: typeof song.title === 'string' ? song.title : '',
        artist: typeof song.artist === 'string' ? song.artist : '',
        interval:
            typeof song.interval === 'number' &&
            Number.isFinite(song.interval) &&
            song.interval >= 0
                ? song.interval
                : 0,
    });
}

async function writeSongs(
    sink: BackupChunkSink,
    songs: readonly CompactMusicItem[],
): Promise<void> {
    await sink.write('[');
    for (let i = 0; i < songs.length; i += 1) {
        if (i > 0) {
            await sink.write(',');
        }
        await sink.write(toWireSong(songs[i] as CompactMusicItem));
    }
    await sink.write(']');
}

/** 分块写出精简信封；段结构固定只有 musicSheets */
export async function serializeCompactEnvelope(
    envelope: CompactBackupEnvelope,
    sink: BackupChunkSink,
): Promise<void> {
    await sink.write(
        `{"format":${JSON.stringify(envelope.format)},"version":${
            envelope.version
        },` +
            `"createdAt":${envelope.createdAt},"origin":${JSON.stringify(
                envelope.origin,
            )},"sections":{"musicSheets":`,
    );

    const playlists = envelope.sections.musicSheets;
    await sink.write('[');
    for (let i = 0; i < playlists.length; i += 1) {
        if (i > 0) {
            await sink.write(',');
        }
        const playlist = playlists[i] as CompactPlaylist;
        await sink.write(
            `{"title":${JSON.stringify(
                typeof playlist.title === 'string' ? playlist.title : '',
            )},"platform":${JSON.stringify(
                typeof playlist.platform === 'string'
                    ? playlist.platform
                    : LOCAL_MEDIA_PLATFORM,
            )},"musicList":`,
        );
        await writeSongs(sink, playlist.musicList);
        await sink.write('}');
    }
    await sink.write(']}}');
}
