/**
 * 自动换源编排：本地优先，其次按优先来源顺序搜索已启用插件；
 * 命中后检查队列冲突并同步歌单 / 历史，队列写回由播放器完成
 */
import { isLocalPlatform, isSameMediaRef } from '@/utils/media';

import { stripTitleBrackets } from './match';
import {
    getPreferredRepairSources,
    getPreferredSourceSearchPlatforms,
} from './preferences';
import {
    findLocalAutoMatch,
    withLocalSource,
    withNetworkSource,
} from './replacement';

import type { LocalCandidate, NetworkMatch } from './replacement';
import type { SourceAttemptResult } from './sourceAccess';
import type { IHistory } from '@/core/history';
import type { AutoSourceMatch } from '@/core/player';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, QualityKey } from '@/types';

export interface AutoSourceDeps {
    localIndex: Map<string, LocalCandidate[]>;
    quality: QualityKey;
    /** 支持搜索的插件（可能含已禁用者，由这里再按启用态过滤） */
    plugins: readonly Plugin[];
    isEnabled(platform: string): boolean;
    /** 兼容旧调用：可直接返回匹配或返回带受限标记的结果 */
    searchOnPlugin(
        plugin: Plugin,
        target: MusicItem,
        query: string,
    ): Promise<NetworkMatch | SourceAttemptResult | null>;
    queue: readonly MusicItem[];
    replaceMusicEverywhere(from: MusicItem, to: MusicItem): Promise<unknown>;
    replaceHistory(from: MusicItem, to: MusicItem): void;
    /** 全部候选均受 VIP / 试听限制时的用户提示 */
    onRestricted?: () => void;
    /** 平台名归一 / 别名映射（缺省按小写去空白） */
    normalizePlatform?(platform: string): string;
}

function normalizeAttempt(
    result: NetworkMatch | SourceAttemptResult | null,
): SourceAttemptResult {
    if (result && 'match' in result) {
        return result;
    }
    return { match: result, restricted: false };
}

/** 本地命中直接作为自动换源结果 */
function localAutoSource(
    target: MusicItem,
    index: Map<string, LocalCandidate[]>,
    quality: QualityKey,
): AutoSourceMatch | null {
    const local = findLocalAutoMatch(target, index);
    if (!local) {
        return null;
    }
    return {
        item: withLocalSource(target, local),
        source: { url: local.url },
        quality,
    };
}

/** 网络命中（已探测可播）转为自动换源结果 */
function networkAutoSource(
    target: MusicItem,
    match: NetworkMatch,
): AutoSourceMatch {
    return {
        item: withNetworkSource(target, match),
        source: match.source,
        quality: match.quality,
    };
}

function defaultNormalize(platform: string): string {
    return platform.trim().toLowerCase();
}

/**
 * 自动换源插件顺序：sourceSearchPlatforms → preferredPlatforms → 已启用插件顺序；
 * 先按平台别名归一匹配偏好，只保留传入的可用插件，未知 / 已禁用 ID 忽略
 */
function orderAutoSourcePlugins(
    plugins: readonly Plugin[],
    normalize: (platform: string) => string,
): Plugin[] {
    const candidates = plugins.filter(
        plugin => !isLocalPlatform(plugin.platform),
    );
    const available = candidates.map(plugin => plugin.platform);
    const sourcePrefs =
        getPreferredSourceSearchPlatforms(available, normalize) ?? [];
    const repairPrefs = getPreferredRepairSources(available, normalize) ?? [];
    const ordered: Plugin[] = [];
    const seen = new Set<string>();
    const append = (platform: string): void => {
        // 优先精确平台，避免同归一组的另一个插件抢占偏好槽位
        const plugin =
            candidates.find(
                item => item.platform === platform && !seen.has(item.platform),
            ) ??
            candidates.find(
                item =>
                    !seen.has(item.platform) &&
                    normalize(item.platform) === normalize(platform),
            );
        if (!plugin) {
            return;
        }
        seen.add(plugin.platform);
        ordered.push(plugin);
    };
    for (const platform of [...sourcePrefs, ...repairPrefs, ...available]) {
        append(platform);
    }
    return ordered;
}

/**
 * 历史里若存在这条记录则原位换成新快照；历史按 platform+id 去重，最多命中一条
 * 返回是否改过，供「三处都没命中」判断
 */
export function replaceHistoryItem(
    history: Pick<IHistory, 'getHistory' | 'replace'>,
    target: MusicItem,
    item: MusicItem,
): boolean {
    const current = history.getHistory();
    let changed = false;
    const next = current.map(entry => {
        if (!isSameMediaRef(entry, target)) {
            return entry;
        }
        changed = true;
        return item;
    });
    if (changed) {
        history.replace(next);
    }
    return changed;
}

/** 目标在队列里且新身份已落在队列其它位置：写回会造成重复成员 */
export function hasAutoSourceConflict(
    queue: readonly MusicItem[],
    target: MusicItem,
    candidate: MusicItem,
): boolean {
    const sameRef = isSameMediaRef(target, candidate);
    const inQueue = queue.some(item => isSameMediaRef(item, target));
    return (
        inQueue &&
        queue.some(
            item =>
                isSameMediaRef(item, candidate) &&
                !(sameRef && isSameMediaRef(item, target)),
        )
    );
}

/** 自动换源主路径：本地优先 → 优先来源插件；命中后写歌单 / 历史，返回可播结果 */
export async function resolveAutoSource(
    target: MusicItem,
    deps: AutoSourceDeps,
): Promise<AutoSourceMatch | null> {
    const normalize = deps.normalizePlatform ?? defaultNormalize;
    let match = localAutoSource(target, deps.localIndex, deps.quality);
    let restricted = false;
    if (!match) {
        const query = stripTitleBrackets(target.title);
        if (query) {
            const eligible = deps.plugins.filter(
                plugin =>
                    plugin.platform !== target.platform &&
                    !isLocalPlatform(plugin.platform) &&
                    deps.isEnabled(plugin.platform) &&
                    plugin.supportedMethods.has('search') &&
                    plugin.supportedMethods.has('getMediaSource'),
            );
            for (const plugin of orderAutoSourcePlugins(eligible, normalize)) {
                const attempt = normalizeAttempt(
                    await deps.searchOnPlugin(plugin, target, query),
                );
                if (attempt.match) {
                    match = networkAutoSource(target, attempt.match);
                    break;
                }
                restricted ||= attempt.restricted;
            }
        }
    }
    if (!match) {
        if (restricted) {
            deps.onRestricted?.();
        }
        return null;
    }
    if (hasAutoSourceConflict(deps.queue, target, match.item)) {
        return null;
    }
    await deps.replaceMusicEverywhere(target, match.item);
    try {
        deps.replaceHistory(target, match.item);
    } catch {
        // 历史是可选同步，写失败不影响播放
    }
    return match;
}
