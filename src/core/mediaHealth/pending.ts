import { isLocalPlatform, isSameMediaRef, PENDING_MEDIA_PLATFORM } from '@/utils/media';

import { hasValidLocalFile } from './playability';

import type {
    MediaHealthDeps,
    PendingConversionResult,
    PendingReplacement,
} from './types';
import type { MusicItem } from '@/types';

let pendingSeq = 0;

function nextPendingId(): string {
    pendingSeq += 1;
    return `pending-${Date.now()}-${pendingSeq}`;
}

/** 生成占位身份：保留展示元数据，清空失效音源与歌词等来源相关字段 */
export function buildPendingItem(item: MusicItem): MusicItem {
    const next: MusicItem = {
        ...item,
        platform: PENDING_MEDIA_PLATFORM,
        id: nextPendingId(),
    };
    delete next.url;
    delete next.source;
    delete next.qualities;
    delete next.lyric;
    delete next.lrc;
    delete next.rawLrc;
    return next;
}

function replaceInHistory(
    deps: Pick<MediaHealthDeps, 'history'>,
    from: MusicItem,
    item: MusicItem,
): void {
    const current = deps.history.getHistory();
    let changed = false;
    const next = current.map(entry => {
        if (!isSameMediaRef(entry, from)) {
            return entry;
        }
        changed = true;
        return item;
    });
    if (changed) {
        deps.history.replace(next);
    }
}

async function clearOldAssociations(
    deps: MediaHealthDeps,
    item: MusicItem,
): Promise<void> {
    for (const local of deps.mediaMeta.getLocalFiles(item)) {
        try {
            deps.mediaMeta.clearLocalFile(item, local.path);
        } catch {
            // 记录清理失败不影响转换本身
        }
    }
    try {
        deps.downloads.forgetDownload(item);
    } catch {
        // best-effort
    }
    try {
        await deps.player.clearMediaCache(item);
    } catch {
        // 缓存清理失败不影响转换本身
    }
}

export async function setItemsPending(
    items: readonly MusicItem[],
    deps: MediaHealthDeps,
): Promise<PendingConversionResult> {
    let converted = 0;
    let skippedLocal = 0;
    let skippedCurrent = 0;
    let skippedOther = 0;
    let failed = 0;
    const replacements: PendingReplacement[] = [];

    for (const item of items) {
        if (isLocalPlatform(item.platform)) {
            skippedLocal += 1;
            continue;
        }
        if (await hasValidLocalFile(item, deps)) {
            skippedLocal += 1;
            continue;
        }
        if (deps.player.isCurrent(item)) {
            skippedCurrent += 1;
            continue;
        }
        if (item.platform === PENDING_MEDIA_PLATFORM) {
            skippedOther += 1;
            continue;
        }

        const next = buildPendingItem(item);
        await clearOldAssociations(deps, item);
        let anyError = false;
        try {
            await deps.player.replaceQueueItem(item, next);
        } catch {
            anyError = true;
        }
        try {
            await deps.playlist.replaceMusicEverywhere(item, next);
        } catch {
            anyError = true;
        }
        try {
            replaceInHistory(deps, item, next);
        } catch {
            anyError = true;
        }
        if (anyError) {
            failed += 1;
            continue;
        }
        converted += 1;
        replacements.push({ from: item, item: next });
    }

    return {
        converted,
        skippedLocal,
        skippedCurrent,
        skippedOther,
        failed,
        replacements,
    };
}
