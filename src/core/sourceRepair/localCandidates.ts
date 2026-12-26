/**
 * 本地修复候选的收集、索引与搜索（纯计算）
 *
 * 批量修复按标题建索引严格匹配；手动换源按关键词在本地库 / 下载记录里筛候选，
 * 两条路径共用同一份候选去重规则：同一个本地 URL 只算一条。
 */
import {
    localPathToUri,
    normalizeMatchText,
    uriToLocalPath,
} from '@/utils/media';

import { normalizeRepairTitle } from './match';

import type { LocalCandidate } from './replacement';
import type { DownloadedEntry } from '@/core/download';
import type { MusicItem } from '@/types';

/** 本机扫描库 + 下载记录 → 去重后的本地候选（保持先本地库后下载的顺序） */
export function collectLocalCandidates(
    localItems: readonly MusicItem[],
    downloads: readonly DownloadedEntry[],
): LocalCandidate[] {
    const candidates: LocalCandidate[] = [];
    const seenUrls = new Set<string>();
    const add = (item: MusicItem, url: string): void => {
        if (!url || seenUrls.has(url)) {
            return;
        }
        seenUrls.add(url);
        candidates.push({ item, url });
    };
    for (const item of localItems) {
        const url =
            typeof item.url === 'string' && item.url.trim()
                ? item.url
                : uriToLocalPath(item.url ?? '');
        add(item, url);
    }
    for (const entry of downloads) {
        add(entry.item as MusicItem, localPathToUri(entry.file.path));
    }
    return candidates;
}

/** 按修复标题归一建索引；批量修复只有命中标题列表才继续比歌手与时长 */
export function indexLocalCandidates(
    candidates: readonly LocalCandidate[],
): Map<string, LocalCandidate[]> {
    const byTitle = new Map<string, LocalCandidate[]>();
    for (const candidate of candidates) {
        const title = normalizeRepairTitle(candidate.item.title);
        if (!title) {
            continue;
        }
        const list = byTitle.get(title);
        if (list) {
            list.push(candidate);
        } else {
            byTitle.set(title, [candidate]);
        }
    }
    return byTitle;
}

function localCandidateMatchText(item: MusicItem): string {
    return [item.title, item.alias, item.artist]
        .filter((value): value is string => typeof value === 'string')
        .map(normalizeMatchText)
        .filter(Boolean)
        .join('\u0000');
}

function localCandidateMusicItem(candidate: LocalCandidate): MusicItem {
    return {
        ...candidate.item,
        url: candidate.url,
        source: undefined,
        qualities: undefined,
    };
}

/** 手动换源的本地搜索：关键词按空白拆词，逐个在歌名 / 别名 / 歌手里包含匹配 */
export function searchLocalCandidates(
    candidates: readonly LocalCandidate[],
    query: string,
): MusicItem[] {
    const tokens = query
        .trim()
        .split(/\s+/)
        .map(normalizeMatchText)
        .filter(Boolean);
    if (tokens.length === 0) {
        return [];
    }
    return candidates
        .filter(candidate => {
            const text = localCandidateMatchText(candidate.item);
            return tokens.every(token => text.includes(token));
        })
        .map(localCandidateMusicItem);
}
