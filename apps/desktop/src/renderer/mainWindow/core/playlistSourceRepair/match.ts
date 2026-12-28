/**
 * 歌单批量修复的严格匹配规则（纯函数）：
 * - 歌名剥离括号内容（Live版/弹唱版等）再归一化，必须完全相等
 * - 歌手归一化后必须完全相等，不做相似度、不拆分工序
 * - 时长双方都必须为正数，误差不超过 5 秒
 */
const DURATION_TOLERANCE_SECONDS = 5;

function normalizeText(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 去掉歌名中的括号及括号内内容，保留原大小写供搜索使用；支持嵌套括号 */
export function stripTitleBrackets(value: unknown): string {
    if (typeof value !== 'string') return '';
    let text = value.normalize('NFKC').trim();
    let previous = '';
    while (text !== previous) {
        previous = text;
        text = text.replace(/\([^()]*\)|\[[^[\]]*\]|【[^【】]*】/g, ' ');
    }
    return text.replace(/\s+/g, ' ').trim();
}

export function normalizeTitleForMatch(value: unknown): string {
    return normalizeText(stripTitleBrackets(value));
}

export function normalizeArtistForMatch(value: unknown): string {
    return normalizeText(value);
}

function parseDuration(value: unknown): number | null {
    const duration =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : NaN;
    return Number.isFinite(duration) && duration > 0 ? duration : null;
}

/** 歌名、歌手与时长全部通过才命中 */
export function matchesStrictTarget(
    target: Pick<IMusic.IMusicItem, 'title' | 'artist' | 'duration'>,
    candidate: Pick<IMusic.IMusicItem, 'title' | 'artist' | 'duration'>,
): boolean {
    const targetTitle = normalizeTitleForMatch(target.title);
    const targetArtist = normalizeArtistForMatch(target.artist);
    if (!targetTitle || !targetArtist) return false;
    if (normalizeTitleForMatch(candidate.title) !== targetTitle) return false;
    if (normalizeArtistForMatch(candidate.artist) !== targetArtist) return false;

    const targetDuration = parseDuration(target.duration);
    const candidateDuration = parseDuration(candidate.duration);
    if (targetDuration === null || candidateDuration === null) return false;
    return Math.abs(targetDuration - candidateDuration) <= DURATION_TOLERANCE_SECONDS;
}

/** 插件搜索关键词：去掉括号内容的歌名 + 歌手 */
export function searchQueryForTarget(target: Pick<IMusic.IMusicItem, 'title' | 'artist'>): string {
    const title = stripTitleBrackets(target.title);
    const artist = typeof target.artist === 'string' ? target.artist.trim() : '';
    return [title, artist].filter(Boolean).join(' ').trim();
}
