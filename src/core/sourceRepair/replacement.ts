/**
 * 修复歌曲源的候选与落点：本地索引查找、命中元数据合并、内嵌音源判定、探测 headers
 * 纯计算，不触网也不写盘；写回与搜索编排留在 index.ts
 */
import {
    durationDistance,
    matchesAutoSourceTarget,
    matchesRepairTarget,
    normalizeRepairTitle,
} from './match';

import type { MediaSource, MusicItem, QualityKey } from '@/types';

/** 本地文件候选：文件对应的曲目快照 + 可直接播放的 url */
export interface LocalCandidate {
    item: MusicItem;
    url: string;
}

/** 网络匹配结果：命中曲目 + 已探测可播的音源 */
export interface NetworkMatch {
    item: MusicItem;
    source: MediaSource;
    quality: QualityKey;
}

/** 在本地索引里找严格匹配；同时命中多条时取时长最接近的 */
export function findLocalMatch(
    target: MusicItem,
    index: Map<string, LocalCandidate[]>,
    matches: (target: MusicItem, candidate: MusicItem) => boolean =
        matchesRepairTarget,
): LocalCandidate | undefined {
    const list = index.get(normalizeRepairTitle(target.title));
    if (!list) {
        return undefined;
    }
    let best: LocalCandidate | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of list) {
        if (!matches(target, candidate.item)) {
            continue;
        }
        const distance = durationDistance(target, candidate.item);
        // 缺失时长时 distance 为 Infinity，首个合法候选也要能选中
        if (!best || distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

/** 自动换源的本地匹配：沿用本地索引与时长最接近排序，仅放宽缺失时长的比较 */
export function findLocalAutoMatch(
    target: MusicItem,
    index: Map<string, LocalCandidate[]>,
): LocalCandidate | undefined {
    return findLocalMatch(target, index, matchesAutoSourceTarget);
}

/** 命中曲字段有值就用它，空串 / 缺省回退目标曲 */
function textOrFallback(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim() !== ''
        ? value
        : fallback;
}

/** 命中曲时长有效才采用，缺失 / 非正数回退目标曲 */
function durationOrFallback(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : fallback;
}

/**
 * 把命中曲的完整元数据并回原曲：platform / id、专辑、封面、时长等以命中曲为准；
 * 歌名 / 歌手 / 别名保留原曲——批量匹配会剥离括号，命中可能只是同名的另一个版本。
 * 命中曲缺字段时回退原值，避免插件返回空串把已有信息清掉。
 */
function withMatchedMetadata(target: MusicItem, matched: MusicItem): MusicItem {
    return {
        ...target,
        ...matched,
        title: target.title,
        artist: target.artist,
        alias: target.alias,
        album: textOrFallback(matched.album, target.album),
        artwork: textOrFallback(matched.artwork, target.artwork),
        duration: durationOrFallback(matched.duration, target.duration),
        lyric: matched.lyric ?? target.lyric,
        lrc: matched.lrc ?? target.lrc,
        rawLrc: matched.rawLrc ?? target.rawLrc,
    };
}

/** 本地命中：换成命中文件的身份、本地 url 与元数据，歌名 / 歌手仍用目标曲的 */
export function withLocalSource(
    target: MusicItem,
    local: LocalCandidate,
): MusicItem {
    return {
        ...withMatchedMetadata(target, local.item),
        url: local.url,
        source: undefined,
        qualities: undefined,
    };
}

/** 网络命中：换成命中曲的身份、已验证的音源与元数据，歌名 / 歌手仍用目标曲的 */
export function withNetworkSource(
    target: MusicItem,
    match: NetworkMatch,
): MusicItem {
    return {
        ...withMatchedMetadata(target, match.item),
        url: match.source.url,
        source: { [match.quality]: match.source },
        qualities: undefined,
    };
}

/** 本地文件候选直链：只认 file:// 或 content://（用于手动换源跳过插件取源） */
export function localSourceUrl(item: MusicItem): string | null {
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    return /^(?:file|content):\/\//i.test(url) ? url : null;
}

/** 条目自带的内嵌音源 / 静态直链（无需插件也能播） */
export function hasEmbeddedSource(item: MusicItem): boolean {
    const urls = [
        item.url,
        ...Object.values(item.source ?? {}).map(source => source?.url),
        ...Object.values(item.qualities ?? {}).map(quality => quality?.url),
    ];
    return urls.some(url => typeof url === 'string' && url.trim() !== '');
}

/** MediaSource → 探测用 headers：插件 headers 原样带，userAgent 并入 UA */
export function sourceHeaders(
    source: MediaSource,
): Record<string, string> | undefined {
    const headers: Record<string, string> = { ...(source.headers ?? {}) };
    if (
        typeof source.userAgent === 'string' &&
        source.userAgent &&
        !Object.keys(headers).some(key => key.toLowerCase() === 'user-agent')
    ) {
        headers['User-Agent'] = source.userAgent;
    }
    return Object.keys(headers).length > 0 ? headers : undefined;
}
