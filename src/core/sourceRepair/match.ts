/**
 * 修复歌曲源的匹配规则（纯计算）
 *
 * 歌名：剥离括号内容后完全相等。括号内容多为版本说明（Live 版、弹唱版、Remix），
 * 不剥离会让同一首歌的两个版本匹配不上；剥离后仍要求其余文字完全一致，不做编辑距离放宽。
 * 歌手：归一化（小写、去空白）后完全相等，不做包含匹配。
 * 时长：双方都必须是有效正数，误差不超过 ±5 秒；缺时长无法验证，按不匹配处理（宁可不修）。
 */
import { normalizeMatchText } from '@/utils/media';

import type { MusicItem } from '@/types';

/** 时长容差（秒） */
export const REPAIR_DURATION_TOLERANCE_SEC = 5;

/** 括号对：半角 / 全角圆括号、方括号、中文书名号式方头括号 */
const BRACKET_PATTERN = /[(（[［【][^)）\]］】]*[)）\]］】]/g;

/** 去掉标题里所有括号段（可重复剥离嵌套残留），压缩空白 */
export function stripTitleBrackets(title: string): string {
    let next = title;
    for (let i = 0; i < 3; i += 1) {
        const stripped = next.replace(BRACKET_PATTERN, ' ');
        if (stripped === next) {
            break;
        }
        next = stripped;
    }
    return next.replace(/\s+/g, ' ').trim();
}

/** 修复匹配用的标题归一：先剥离括号，再小写去空白 */
export function normalizeRepairTitle(title: unknown): string {
    return normalizeMatchText(
        stripTitleBrackets(typeof title === 'string' ? title : ''),
    );
}

/** 时长是否在容差内；任一无效（非有限正数）都判不匹配 */
function durationMatches(a: number, b: number): boolean {
    if (
        !Number.isFinite(a) ||
        !Number.isFinite(b) ||
        a <= 0 ||
        b <= 0
    ) {
        return false;
    }
    return Math.abs(a - b) <= REPAIR_DURATION_TOLERANCE_SEC;
}

/**
 * 候选是否严格匹配目标：歌名（剥离括号后）与歌手都完全一致，时长在 ±5 秒内
 * 目标缺歌手 / 歌名 / 时长时一律不匹配——没有足够身份信息就不敢换源
 */
export function matchesRepairTarget(
    target: MusicItem,
    candidate: MusicItem,
): boolean {
    const targetTitle = normalizeRepairTitle(target.title);
    const targetArtist = normalizeMatchText(target.artist);
    if (!targetTitle || !targetArtist) {
        return false;
    }
    if (normalizeRepairTitle(candidate.title) !== targetTitle) {
        return false;
    }
    if (normalizeMatchText(candidate.artist) !== targetArtist) {
        return false;
    }
    return durationMatches(target.duration, candidate.duration);
}

/** 时长是否在容差内；任一方缺失 / 异常（非有限正数）时忽略时长比较 */
function optionalDurationMatches(a: number, b: number): boolean {
    const validA = Number.isFinite(a) && a > 0;
    const validB = Number.isFinite(b) && b > 0;
    if (!validA || !validB) {
        return true;
    }
    return Math.abs(a - b) <= REPAIR_DURATION_TOLERANCE_SEC;
}

/**
 * 自动换源的匹配规则：标题剥离括号后归一、歌手归一后全等；
 * 双方时长都有效时允许 ±5 秒，缺失 / 异常时长忽略时长比较
 */
export function matchesAutoSourceTarget(
    target: MusicItem,
    candidate: MusicItem,
): boolean {
    const targetTitle = normalizeRepairTitle(target.title);
    const targetArtist = normalizeMatchText(target.artist);
    if (!targetTitle || !targetArtist) {
        return false;
    }
    if (normalizeRepairTitle(candidate.title) !== targetTitle) {
        return false;
    }
    if (normalizeMatchText(candidate.artist) !== targetArtist) {
        return false;
    }
    return optionalDurationMatches(target.duration, candidate.duration);
}

/** 两首歌的时长差（无效时长给无穷大，供候选排序用） */
export function durationDistance(a: MusicItem, b: MusicItem): number {
    return Number.isFinite(a.duration) &&
        Number.isFinite(b.duration) &&
        a.duration > 0 &&
        b.duration > 0
        ? Math.abs(a.duration - b.duration)
        : Number.POSITIVE_INFINITY;
}
