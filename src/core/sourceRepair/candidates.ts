/**
 * 手动换源候选排序（纯计算）
 *
 * 与修复匹配同一套归一规则：标题剥掉括号版本说明后比较，歌手小写去空白。
 * 同名同歌手排最前，仅同名次之，其余最后；同档再按时长接近、来源顺序、标题稳定排序。
 * 这里只排序、不筛除：手工选源由用户拍板，不套用批量修复的 ±5 秒硬条件。
 */
import { normalizeMatchText } from '@/utils/media';

import { durationDistance, normalizeRepairTitle } from './match';

import type { MusicItem } from '@/types';

/** 带来源序号的候选：sourceIndex 是插件在启用列表中的顺序，用于同档打平 */
export interface RankedCandidate {
    item: MusicItem;
    sourceIndex: number;
}

/** 0 = 同名同歌手，1 = 仅同名，2 = 其他 */
export function candidateRank(
    target: MusicItem,
    candidate: MusicItem,
): number {
    if (
        normalizeRepairTitle(candidate.title) !==
        normalizeRepairTitle(target.title)
    ) {
        return 2;
    }
    return normalizeMatchText(candidate.artist) ===
        normalizeMatchText(target.artist)
        ? 0
        : 1;
}

/** 聚合结果排序的比较器；时长无效按无穷远处理，不与其它无效值互相抵消 */
export function compareCandidates(
    target: MusicItem,
    a: RankedCandidate,
    b: RankedCandidate,
): number {
    const rank = candidateRank(target, a.item) - candidateRank(target, b.item);
    if (rank !== 0) {
        return rank;
    }
    const distanceA = durationDistance(target, a.item);
    const distanceB = durationDistance(target, b.item);
    if (distanceA !== distanceB) {
        return distanceA < distanceB ? -1 : 1;
    }
    if (a.sourceIndex !== b.sourceIndex) {
        return a.sourceIndex - b.sourceIndex;
    }
    const titleA = typeof a.item.title === 'string' ? a.item.title : '';
    const titleB = typeof b.item.title === 'string' ? b.item.title : '';
    return titleA.localeCompare(titleB);
}
