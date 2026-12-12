import { isRecord } from '@/utils/guards';

import type { BackupInvalidEntries, BackupOrigin } from './types';
import type { LocalPlaylistTransferItem } from '@/core/playlist';
import type { DeepReadonly } from '@/types';

/** 内建「我喜欢」歌单 id（复制 core/playlist FAVORITE_PLAYLIST_ID 的冻结 wire 值） */
export const FAVORITE_PLAYLIST_ID = 'favorite';

/** 归一后的歌单段及其中因结构无效而丢弃的条目数 */
export interface NormalizedMusicSheets {
    sheets: readonly DeepReadonly<LocalPlaylistTransferItem>[];
    invalidPlaylists: number;
    invalidMusic: number;
}

export function noInvalidEntries(): BackupInvalidEntries {
    return { playlists: 0, music: 0, starredPlaylists: 0, starredMusic: 0 };
}

/** 归一 origin：platform 须为已知平台，否则作废；缺 appVersion / installationId 回落空串 */
export function normalizeOrigin(raw: unknown): BackupOrigin | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    const { platform } = raw;
    if (
        platform !== 'android' &&
        platform !== 'ios' &&
        platform !== 'desktop'
    ) {
        return undefined;
    }
    return {
        platform,
        appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
        installationId:
            typeof raw.installationId === 'string' ? raw.installationId : '',
    };
}
