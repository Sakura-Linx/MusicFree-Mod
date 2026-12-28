/**
 * 媒体匹配与候选排序规则（纯计算）
 *
 * 歌名：剥离括号内容后完全相等。括号内容多为版本说明（Live 版、弹唱版、Remix），
 * 不剥离会让同一首歌的两个版本匹配不上；剥离后仍要求其余文字完全一致，不做编辑距离放宽。
 * 歌手：归一化（小写、去空白）后完全相等，不做包含匹配。
 * 时长：严格匹配要求双方都是有效正数且误差不超过 ±5 秒；宽松匹配在任一方缺失 / 异常时忽略时长。
 */

/** 时长容差（秒） */
export const REPAIR_DURATION_TOLERANCE_SEC = 5;

/** 相似曲目匹配：标题归一化编辑距离比例超过此值即拒绝，宁缺毋滥 */
const SIMILAR_MATCH_DISTANCE_RATIO = 0.5;

/** 编辑距离是 O(mn)，超过此长度的文本仅接受完整相等，避免不可信字段阻塞 JS */
const MATCH_TEXT_MAX_LENGTH = 256;

/** 匹配规则的宽松输入：字段可能来自不可信来源 */
export interface MatchableMusicItem {
    title?: unknown;
    artist?: unknown;
    duration?: unknown;
    alias?: unknown;
}

/** 去空白并转小写，用于模糊匹配；插件返回的畸形字段按空串处理 */
export function normalizeMatchText(value: unknown): string {
    return (typeof value === 'string' ? value : '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, '');
}

/** 去掉标题里所有括号段（可重复剥离嵌套残留），压缩空白；保留文字给搜索使用 */
export function stripTitleBrackets(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    let text = value.normalize('NFKC').trim();
    let previous = '';
    while (text !== previous) {
        previous = text;
        text = text.replace(/\([^()]*\)|\[[^[\]]*\]|【[^【】]*】/g, ' ');
    }
    return text.replace(/\s+/g, ' ').trim();
}

/** 修复匹配用的标题归一：先剥离括号，再小写去空白 */
export function normalizeRepairTitle(value: unknown): string {
    return normalizeMatchText(stripTitleBrackets(value));
}

/** 桌面端命名的标题归一别名 */
export function normalizeTitleForMatch(value: unknown): string {
    return normalizeRepairTitle(value);
}

/** 歌手归一：小写去空白 */
export function normalizeArtistForMatch(value: unknown): string {
    return normalizeMatchText(value);
}

/** 解析有效时长（秒）；支持数字与非空数字字符串，非法值返回 null */
function parseDurationSeconds(value: unknown): number | null {
    const duration =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : Number.NaN;
    return Number.isFinite(duration) && duration > 0 ? duration : null;
}

function durationMatchesStrict(a: unknown, b: unknown): boolean {
    const durationA = parseDurationSeconds(a);
    const durationB = parseDurationSeconds(b);
    if (durationA === null || durationB === null) {
        return false;
    }
    return Math.abs(durationA - durationB) <= REPAIR_DURATION_TOLERANCE_SEC;
}

function durationMatchesOptional(a: unknown, b: unknown): boolean {
    const durationA = parseDurationSeconds(a);
    const durationB = parseDurationSeconds(b);
    if (durationA === null || durationB === null) {
        return true;
    }
    return Math.abs(durationA - durationB) <= REPAIR_DURATION_TOLERANCE_SEC;
}

/**
 * 候选是否严格匹配目标：歌名（剥离括号后）与歌手都完全一致，时长在 ±5 秒内
 * 目标缺歌手 / 歌名 / 时长时一律不匹配——没有足够身份信息就不敢换源
 */
export function matchesRepairTarget(
    target: MatchableMusicItem,
    candidate: MatchableMusicItem,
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
    return durationMatchesStrict(target.duration, candidate.duration);
}

/** 桌面端命名的严格匹配别名 */
export function matchesStrictTarget(
    target: MatchableMusicItem,
    candidate: MatchableMusicItem,
): boolean {
    return matchesRepairTarget(target, candidate);
}

/**
 * 自动换源的匹配规则：标题剥离括号后归一、歌手归一后全等；
 * 双方时长都有效时允许 ±5 秒，缺失 / 异常时长忽略时长比较
 */
export function matchesAutoSourceTarget(
    target: MatchableMusicItem,
    candidate: MatchableMusicItem,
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
    return durationMatchesOptional(target.duration, candidate.duration);
}

/** 两首歌的时长差（无效时长给无穷大，供候选排序用） */
export function durationDistance(
    a: MatchableMusicItem,
    b: MatchableMusicItem,
): number {
    const durationA = parseDurationSeconds(a.duration);
    const durationB = parseDurationSeconds(b.duration);
    return durationA !== null && durationB !== null
        ? Math.abs(durationA - durationB)
        : Number.POSITIVE_INFINITY;
}

/** 插件搜索关键词：去掉括号内容的歌名 + 歌手 */
export function searchQueryForTarget(
    target: Pick<MatchableMusicItem, 'title' | 'artist'>,
): string {
    const title = stripTitleBrackets(target.title);
    const artist =
        typeof target.artist === 'string' ? target.artist.trim() : '';
    return [title, artist].filter(Boolean).join(' ').trim();
}

/** 带来源序号的候选：sourceIndex 用于同档打平 */
export interface RankedCandidate<
    T extends MatchableMusicItem = MatchableMusicItem,
> {
    item: T;
    sourceIndex: number;
}

/** 0 = 同名同歌手，1 = 仅同名，2 = 其他 */
export function candidateRank(
    target: MatchableMusicItem,
    candidate: MatchableMusicItem,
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

/**
 * 聚合结果排序的比较器：先按匹配档位，再按时长接近，最后按来源顺序与标题
 * 时长无效按无穷远处理，不与其它无效值互相抵消
 */
export function compareCandidates<T extends MatchableMusicItem>(
    target: MatchableMusicItem,
    a: RankedCandidate<T>,
    b: RankedCandidate<T>,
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

/** 跨插件搜同一首歌时用的标题：非空 alias 优先，否则回落 title */
export function similarSearchTitle(item: MatchableMusicItem): string {
    const alias = typeof item.alias === 'string' ? item.alias.trim() : '';
    if (alias) {
        return alias;
    }
    return typeof item.title === 'string' ? item.title.trim() : '';
}

/** 编辑距离（Levenshtein）：滚动数组实现 */
function minDistance(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    if (m === 0) {
        return n;
    }
    if (n === 0) {
        return m;
    }
    let prev: number[] = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i += 1) {
        const cur: number[] = [i];
        for (let j = 1; j <= n; j += 1) {
            const del = (prev[j] ?? 0) + 1;
            const ins = (cur[j - 1] ?? 0) + 1;
            const sub = (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
            cur[j] = Math.min(del, ins, sub);
        }
        prev = cur;
    }
    return prev[n] ?? 0;
}

/** 归一化编辑距离比例：0=相同、1=完全不同；两边都空按最差处理，超长文本只认完整相等 */
function matchDistanceRatio(a: string, b: string): number {
    const maxLength = Math.max(a.length, b.length);
    if (maxLength === 0) {
        return 1;
    }
    if (a === b) {
        return 0;
    }
    if (maxLength > MATCH_TEXT_MAX_LENGTH) {
        return 1;
    }
    return minDistance(a, b) / maxLength;
}

/**
 * 从别的插件的搜索候选里挑与目标最像的一首：标题（按 similarSearchTitle）是门槛，歌手只负责择优
 * 分档（档内按标题 + 歌手距离择优）：
 * 0 标题（含 alias）精确且歌手一致；1 原标题与歌手都完全一致（双方歌手非空，目标带 alias 时的回退）；
 * 2 标题精确但歌手不同（如撞名的翻唱）；3 模糊命中。回退不放宽模糊阈值
 */
export function pickSimilarMusic<T extends MatchableMusicItem>(
    target: MatchableMusicItem,
    candidates: readonly T[],
): T | null {
    const targetTitle = normalizeMatchText(similarSearchTitle(target));
    if (!targetTitle) {
        return null;
    }
    const targetArtist = normalizeMatchText(target.artist);
    const targetOriginalTitle = normalizeMatchText(target.title);
    /** 档位越小越优先 */
    let best: T | null = null;
    let bestTier = Infinity;
    let bestScore = Infinity;
    for (const candidate of candidates) {
        const candidateTitle = normalizeMatchText(candidate.title);
        const candidateArtist = normalizeMatchText(candidate.artist);
        const titleRatio = matchDistanceRatio(candidateTitle, targetTitle);
        const artistRatio = matchDistanceRatio(candidateArtist, targetArtist);
        let tier: number;
        if (titleRatio === 0 && candidateArtist === targetArtist) {
            tier = 0;
        } else if (
            targetOriginalTitle &&
            targetArtist &&
            candidateTitle === targetOriginalTitle &&
            candidateArtist === targetArtist
        ) {
            tier = 1;
        } else if (titleRatio === 0) {
            tier = 2;
        } else if (titleRatio <= SIMILAR_MATCH_DISTANCE_RATIO) {
            tier = 3;
        } else {
            continue;
        }
        const score = titleRatio + artistRatio;
        if (tier < bestTier || (tier === bestTier && score < bestScore)) {
            best = candidate;
            bestTier = tier;
            bestScore = score;
        }
    }
    return best;
}
