/**
 * playlist — 批量设为待匹配（主进程部分）
 *
 * 只更新 music_items.raw：保留真实 platform/id、展示元数据与歌单关系，
 * 清理失效的播放与歌词字段并写入 pending:true。
 * 跳过本地歌曲、已是待匹配的歌曲与不存在的条目。
 */
import { ipcMain } from 'electron';
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { safeParse, safeStringify } from '@common/safeSerialize';
import type { ISetMusicPendingResult } from '@appTypes/infra/playlist';
import { IPC, type IPlaylistEvent } from '../common/constant';
import type { IPlaylistQueries } from './queries';
import type { IStoredMusicRow } from './replaceMusicSourceCore';

const CLEARED_PLAYBACK_FIELDS = ['url', 'source', 'qualities', 'lyric', 'lrc', 'rawLrc'] as const;

interface IPendingTarget {
    platform: string;
    id: string;
}

function parseRaw(raw: string | null): Record<string, unknown> {
    const parsed = raw ? safeParse<unknown>(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
}

function normalizeTargets(rawItems: unknown): IPendingTarget[] {
    if (!Array.isArray(rawItems)) throw new Error('Invalid music items');
    const targets: IPendingTarget[] = [];
    for (const entry of rawItems) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const item = entry as Record<string, unknown>;
        if (typeof item.platform !== 'string' || item.platform.trim() === '') continue;
        let id: string | null = null;
        if (typeof item.id === 'string' && item.id.trim() !== '') id = item.id;
        else if (typeof item.id === 'number' && Number.isFinite(item.id)) id = String(item.id);
        if (!id) continue;
        targets.push({ platform: item.platform, id });
    }
    return targets;
}

function toPendingRaw(row: IStoredMusicRow): string {
    const base = parseRaw(row.raw);
    const next: Record<string, unknown> = {
        ...base,
        platform: row.platform,
        id: row.id,
        title: base.title ?? row.title ?? '',
        artist: base.artist ?? row.artist ?? '',
        album: base.album ?? row.album ?? '',
    };
    if (next.duration == null && row.duration != null) next.duration = row.duration;
    if (next.artwork == null && row.artwork != null) next.artwork = row.artwork;
    for (const field of CLEARED_PLAYBACK_FIELDS) delete next[field];
    next.pending = true;
    return safeStringify(next);
}

export function registerSetMusicPending(
    database: { getDatabase(): import('better-sqlite3').Database },
    queries: IPlaylistQueries,
    broadcast: (event: IPlaylistEvent) => void,
): void {
    ipcMain.handle(IPC.SET_MUSIC_PENDING, (_evt, rawItems: unknown): ISetMusicPendingResult => {
        const targets = normalizeTargets(rawItems);
        const db = database.getDatabase();
        let converted = 0;
        let skippedLocal = 0;
        let skippedOther = 0;

        db.transaction(() => {
            for (const target of targets) {
                if (target.platform === LOCAL_PLUGIN_NAME) {
                    skippedLocal++;
                    continue;
                }
                const row = queries.getMusicItemRow.get(target.platform, target.id) as
                    IStoredMusicRow | undefined;
                if (!row || parseRaw(row.raw).pending === true) {
                    skippedOther++;
                    continue;
                }
                queries.updateMusicItemRaw.run({
                    platform: target.platform,
                    id: target.id,
                    raw: toPendingRaw(row),
                });
                converted++;
            }
        })();

        if (converted > 0) {
            broadcast({ origin: 'internal' });
        }
        return { converted, skippedLocal, skippedOther };
    });
}
