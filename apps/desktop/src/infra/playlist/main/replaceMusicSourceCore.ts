/**
 * 音源写回共享核心：参数校验、合并规则与事务内写入。
 * 单首与批量 IPC 共用，批量只负责探测调度和把多条写入包进同一事务。
 */
import type Database from 'better-sqlite3';
import { safeParse, safeStringify } from '@common/safeSerialize';
import type { IMusicItemSlim, IReplaceMusicSourceResult } from '@appTypes/infra/playlist';
import { createReplaceSourceQueries, type IPlaylistQueries } from './queries';

export interface IStoredMusicRow {
    platform: string;
    id: string;
    title: string | null;
    artist: string | null;
    album: string | null;
    duration: number | null;
    artwork: string | null;
    raw: string | null;
}

export interface INormalizedReplaceParams {
    oldPlatform: string;
    oldId: string;
    newPlatform: string;
    newId: string;
    source: Record<string, unknown>;
    sourceUrl: string;
}

export type ReplaceSourceQueries = ReturnType<typeof createReplaceSourceQueries>;

export interface IApplyReplaceOutcome {
    finalRow: IStoredMusicRow;
    wrote: boolean;
    merged: boolean;
}

function toPlatform(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function toId(value: unknown): string | null {
    if (typeof value === 'string') return value.trim() !== '' ? value : null;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

function toText(value: unknown): string | null {
    if (typeof value === 'string') return value.trim() !== '' ? value : null;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

function toDuration(value: unknown, requirePositive = false): number | null {
    const duration =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : NaN;
    if (!Number.isFinite(duration)) return null;
    if (requirePositive && duration <= 0) return null;
    return duration;
}

function pickSourceUrl(source: Record<string, unknown>): string | null {
    const direct = typeof source.url === 'string' ? source.url.trim() : '';
    if (direct) return direct;
    const sourceMap = source.source;
    if (!sourceMap || typeof sourceMap !== 'object' || Array.isArray(sourceMap)) return null;
    for (const entry of Object.values(sourceMap as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object') continue;
        const url = (entry as Record<string, unknown>).url;
        if (typeof url === 'string' && url.trim() !== '') return url.trim();
    }
    return null;
}

export function normalizeReplaceParams(input: unknown): INormalizedReplaceParams {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new Error('Invalid replace music source params');
    }
    const params = input as Record<string, unknown>;
    const oldPlatform = toPlatform(params.platform);
    const oldId = toId(params.id);
    if (!oldPlatform || !oldId) throw new Error('Invalid original music identity');

    const rawSource = params.source;
    if (!rawSource || typeof rawSource !== 'object' || Array.isArray(rawSource)) {
        throw new Error('Invalid new music source');
    }
    const source = { ...(rawSource as Record<string, unknown>) };
    const newPlatform = toPlatform(source.platform);
    const newId = toId(source.id);
    if (!newPlatform || !newId) throw new Error('Invalid new music identity');
    const sourceUrl = pickSourceUrl(source);
    if (!sourceUrl) throw new Error('Missing playable media url');

    return { oldPlatform, oldId, newPlatform, newId, source, sourceUrl };
}

function parseRaw(raw: string | null): Record<string, unknown> {
    const parsed = raw ? safeParse<unknown>(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
}

function isPendingRow(row: IStoredMusicRow): boolean {
    return parseRaw(row.raw).pending === true;
}

function artworkOf(row: IStoredMusicRow | undefined, raw: Record<string, unknown>): string | null {
    if (row && typeof row.artwork === 'string') return row.artwork;
    return typeof raw.artwork === 'string' ? raw.artwork : null;
}

/**
 * 合并原歌曲、新来源（以及已存在的目标歌曲）为最终写库行：
 * - 原 title / artist 保留，仅原值为空时用新来源补
 * - album / duration / artwork 新来源非空值优先，缺失时保留原值（目标已有也作兜底）
 * - url / source 与待匹配标记随新来源同步，扩展字段保留
 */
export function mergeReplacedRow(
    oldRow: IStoredMusicRow,
    params: INormalizedReplaceParams,
    targetRow?: IStoredMusicRow,
): IStoredMusicRow {
    const oldRaw = parseRaw(oldRow.raw);
    const targetRaw = targetRow ? parseRaw(targetRow.raw) : {};
    const newRaw = params.source;
    const mergedRaw: Record<string, unknown> = { ...targetRaw, ...oldRaw, ...newRaw };

    const oldTitle = toText(oldRow.title) ?? toText(oldRaw.title);
    const newTitle = toText(newRaw.title);
    const targetTitle = targetRow ? (toText(targetRow.title) ?? toText(targetRaw.title)) : null;
    const title = oldTitle ?? newTitle ?? targetTitle ?? '';

    const oldArtist = toText(oldRow.artist) ?? toText(oldRaw.artist);
    const newArtist = toText(newRaw.artist);
    const targetArtist = targetRow ? (toText(targetRow.artist) ?? toText(targetRaw.artist)) : null;
    const artist = oldArtist ?? newArtist ?? targetArtist ?? '';

    const oldAlbum = toText(oldRow.album) ?? toText(oldRaw.album);
    const newAlbum = toText(newRaw.album);
    const targetAlbum = targetRow ? (toText(targetRow.album) ?? toText(targetRaw.album)) : null;
    const album = newAlbum ?? oldAlbum ?? targetAlbum ?? '';

    const oldDuration = toDuration(oldRow.duration ?? oldRaw.duration);
    const newDuration = toDuration(newRaw.duration, true);
    const targetDuration = targetRow ? toDuration(targetRow.duration ?? targetRaw.duration) : null;
    const duration = newDuration ?? oldDuration ?? targetDuration;

    const oldArtwork = artworkOf(oldRow, oldRaw);
    const newArtwork =
        typeof newRaw.artwork === 'string' && newRaw.artwork.trim() !== '' ? newRaw.artwork : null;
    const targetArtwork = targetRow
        ? artworkOf(
              targetRow,
              typeof targetRaw.artwork === 'string' ? { artwork: targetRaw.artwork } : {},
          )
        : null;
    const artwork = newArtwork ?? oldArtwork ?? targetArtwork;

    mergedRaw.platform = params.newPlatform;
    mergedRaw.id = params.newId;
    mergedRaw.title = title;
    if (artist) mergedRaw.artist = artist;
    else delete mergedRaw.artist;
    if (album) mergedRaw.album = album;
    else delete mergedRaw.album;
    if (duration !== null) mergedRaw.duration = duration;
    else delete mergedRaw.duration;
    if (artwork !== null) mergedRaw.artwork = artwork;
    else delete mergedRaw.artwork;
    mergedRaw.url = params.sourceUrl;
    if (
        newRaw.source &&
        typeof newRaw.source === 'object' &&
        !Array.isArray(newRaw.source) &&
        Object.keys(newRaw.source as Record<string, unknown>).length > 0
    ) {
        mergedRaw.source = newRaw.source;
    } else if (oldRow.platform !== params.newPlatform || String(oldRow.id) !== params.newId) {
        // 换到新身份时旧来源的内嵌音源不再适用；同身份只清 pending 时保留
        delete mergedRaw.source;
    }
    delete mergedRaw.pending;

    return {
        platform: params.newPlatform,
        id: params.newId,
        title,
        artist,
        album,
        duration,
        artwork,
        raw: safeStringify(mergedRaw),
    };
}

export function toSlimRow(row: IStoredMusicRow): IMusicItemSlim {
    return {
        platform: row.platform,
        id: row.id,
        title: row.title ?? '',
        artist: row.artist ?? '',
        album: row.album ?? '',
        duration: row.duration ?? null,
        artwork: row.artwork ?? null,
    };
}

/**
 * 探测前预检：原行已不在但目标已有可用音源时直接幂等返回，不重复探测。
 * 返回 idempotentResult 时无需探测/写入。
 */
export function precheckReplace(
    params: INormalizedReplaceParams,
    queries: IPlaylistQueries,
): { idempotentResult?: IReplaceMusicSourceResult } {
    const originalRow = queries.getMusicItemRow.get(params.oldPlatform, params.oldId) as
        IStoredMusicRow | undefined;
    if (originalRow) return {};
    const targetRow = queries.getMusicItemRow.get(params.newPlatform, params.newId) as
        IStoredMusicRow | undefined;
    if (!targetRow) throw new Error('Original music item not found');
    if (!isPendingRow(targetRow)) {
        return {
            idempotentResult: {
                item: toSlimRow(targetRow),
                from: { platform: params.oldPlatform, id: params.oldId },
                to: { platform: params.newPlatform, id: params.newId },
                merged: true,
            },
        };
    }
    return {};
}

/** 事务内二次校验并写入单个写回项；调用方负责事务与广播 */
export function applyReplaceInTransaction(
    params: INormalizedReplaceParams,
    queries: IPlaylistQueries,
    replaceQueries: ReplaceSourceQueries,
): IApplyReplaceOutcome {
    const oldRow = queries.getMusicItemRow.get(params.oldPlatform, params.oldId) as
        IStoredMusicRow | undefined;
    const targetRow = queries.getMusicItemRow.get(params.newPlatform, params.newId) as
        IStoredMusicRow | undefined;
    const sameKey = params.oldPlatform === params.newPlatform && params.oldId === params.newId;

    if (!oldRow) {
        if (!targetRow) throw new Error('Original music item not found');
        if (!isPendingRow(targetRow)) {
            return { finalRow: targetRow, wrote: false, merged: true };
        }
        const mergedRow = mergeReplacedRow(targetRow, params);
        replaceQueries.upsertReplacedMusicItem.run(mergedRow);
        return { finalRow: mergedRow, wrote: true, merged: true };
    }

    const extraTarget = sameKey ? undefined : targetRow;
    const mergedRow = mergeReplacedRow(oldRow, params, extraTarget);
    replaceQueries.upsertReplacedMusicItem.run(mergedRow);
    if (!sameKey) {
        replaceQueries.moveRelations.run({
            oldPlatform: params.oldPlatform,
            oldId: params.oldId,
            newPlatform: params.newPlatform,
            newId: params.newId,
        });
        replaceQueries.deleteRelations.run({
            oldPlatform: params.oldPlatform,
            oldId: params.oldId,
        });
        replaceQueries.deleteMusicItem.run({ platform: params.oldPlatform, id: params.oldId });
    }
    return { finalRow: mergedRow, wrote: true, merged: !sameKey && !!targetRow };
}

export function toReplaceResult(
    params: INormalizedReplaceParams,
    outcome: IApplyReplaceOutcome,
): IReplaceMusicSourceResult {
    return {
        item: toSlimRow(outcome.finalRow),
        from: { platform: params.oldPlatform, id: params.oldId },
        to: { platform: params.newPlatform, id: params.newId },
        merged: outcome.merged,
    };
}

export function getReplaceQueries(
    db: Database.Database,
    cache: ReplaceSourceQueries | null,
): ReplaceSourceQueries {
    return cache ?? createReplaceSourceQueries(db);
}
