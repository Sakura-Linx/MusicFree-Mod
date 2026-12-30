/**
 * 平台别名与自动分组（纯计算）
 * 别名表内置且可由用户在别名面板里编辑；自动匹配只给推荐，不直接改插件重定向。
 */

export type SourceAliasTable = Record<string, string[]>;

/** 内置平台别名：键是归一后的平台组名 */
export const BUILTIN_SOURCE_ALIASES: SourceAliasTable = {
    netease: ['wy', 'netease', '163', 'wangyi', 'wyy', '网易云'],
    qq: ['tx', 'qq', 'qqmusic', 'qy', 'qq音乐'],
    kugou: ['kg', 'kugou', '酷狗'],
    kuwo: ['kw', 'kuwo', '酷我'],
    migu: ['mg', 'migu', '咪咕'],
    soda: ['qs', 'soda', '汽水'],
    bilibili: ['bili', 'bilibili', '哔哩哔哩', 'b站'],
    joox: ['joox'],
};

/** 自动匹配时只作推荐、需要用户确认的模糊别名 */
export const FUZZY_ALIAS_TOKENS: ReadonlySet<string> = new Set(['qy']);

/** 听书、新闻、播客类插件不参与自动分组 */
const EXCLUDED_PLUGIN_WORDS = [
    '听书',
    '有声书',
    '新闻',
    '播客',
    '电台',
    'audiobook',
    'podcast',
    'news',
    'radio',
];

export function normalizeAliasToken(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, '');
}

function uniqueTokens(tokens: readonly string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const token of tokens) {
        const normalized = normalizeAliasToken(token);
        if (!normalized || seen.has(normalized)) {
            continue;
        }
        seen.add(normalized);
        out.push(normalized);
    }
    return out;
}

/** 允许外部存的表覆盖内置组；未覆盖的内置组保留 */
export function mergeSourceAliases(
    stored: unknown,
): SourceAliasTable {
    const merged: SourceAliasTable = {};
    for (const [group, aliases] of Object.entries(BUILTIN_SOURCE_ALIASES)) {
        merged[group] = [...aliases];
    }
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
        return merged;
    }
    for (const [rawGroup, rawAliases] of Object.entries(
        stored as Record<string, unknown>,
    )) {
        const group = normalizeAliasToken(rawGroup);
        if (!group || !Array.isArray(rawAliases)) {
            continue;
        }
        const aliases = uniqueTokens(
            rawAliases.filter(
                (token): token is string => typeof token === 'string',
            ),
        );
        merged[group] = aliases;
    }
    return merged;
}

/** platform 是否命中某平台组（返回组名与是否模糊命中） */
export function matchSourceAlias(
    platform: string,
    table: SourceAliasTable = BUILTIN_SOURCE_ALIASES,
): { canonical: string; fuzzy: boolean } | undefined {
    const token = normalizeAliasToken(platform);
    if (!token) {
        return undefined;
    }
    // 精确命中优先：平台组名本身或别名全等
    for (const [group, aliases] of Object.entries(table)) {
        const normalizedGroup = normalizeAliasToken(group);
        if (normalizedGroup === token) {
            return { canonical: normalizedGroup, fuzzy: false };
        }
        for (const alias of aliases) {
            const normalized = normalizeAliasToken(alias);
            if (normalized && normalized === token) {
                return {
                    canonical: normalizedGroup,
                    fuzzy: FUZZY_ALIAS_TOKENS.has(token),
                };
            }
        }
    }
    // 平台名带前缀 / 后缀（如「网易云音乐」）：只认 token 长度 >= 2 且包含长度 >= 2 的别名，
    // 不做反向包含（避免「music」命中「qqmusic」或单字令牌误伤）
    if (token.length >= 2) {
        for (const [group, aliases] of Object.entries(table)) {
            const normalizedGroup = normalizeAliasToken(group);
            if (
                normalizedGroup.length >= 2 &&
                token.includes(normalizedGroup)
            ) {
                return { canonical: normalizedGroup, fuzzy: false };
            }
            for (const alias of aliases) {
                const normalized = normalizeAliasToken(alias);
                if (
                    normalized.length >= 2 &&
                    FUZZY_ALIAS_TOKENS.has(normalized) === false &&
                    token.includes(normalized)
                ) {
                    return { canonical: normalizedGroup, fuzzy: false };
                }
            }
        }
    }
    return undefined;
}

/** 平台名归一：命中别名表返回平台组名，否则返回小写去空白令牌 */
export function normalizePlatformName(
    platform: string,
    table: SourceAliasTable = BUILTIN_SOURCE_ALIASES,
): string {
    return matchSourceAlias(platform, table)?.canonical ?? normalizeAliasToken(platform);
}

function isExcludedPlugin(plugin: {
    platform: string;
    description?: string;
}): boolean {
    const text = `${plugin.platform} ${plugin.description ?? ''}`.toLowerCase();
    return EXCLUDED_PLUGIN_WORDS.some(word => text.includes(word));
}

/** 自动分组推荐：按别名表把已装插件归到平台组；听书 / 新闻 / 播客类插件排除 */
export interface SourceGroupRecommendation {
    canonical: string;
    platforms: string[];
    /** 仅模糊匹配、需要用户确认的插件 */
    needsConfirm: string[];
}

export function recommendSourceGroups(
    plugins: readonly { platform: string; description?: string }[],
    table: SourceAliasTable = BUILTIN_SOURCE_ALIASES,
): SourceGroupRecommendation[] {
    const groups = new Map<
        string,
        { platforms: string[]; needsConfirm: string[] }
    >();
    for (const plugin of plugins) {
        if (isExcludedPlugin(plugin)) {
            continue;
        }
        const matched = matchSourceAlias(plugin.platform, table);
        if (!matched) {
            continue;
        }
        const entry = groups.get(matched.canonical) ?? {
            platforms: [],
            needsConfirm: [],
        };
        entry.platforms.push(plugin.platform);
        if (matched.fuzzy) {
            entry.needsConfirm.push(plugin.platform);
        }
        groups.set(matched.canonical, entry);
    }
    return [...groups.entries()].map(([canonical, entry]) => ({
        canonical,
        platforms: entry.platforms,
        needsConfirm: entry.needsConfirm,
    }));
}

/** 把别名表序列化成可编辑文本：每行 `组名: 别名1, 别名2` */
export function serializeSourceAliasTable(table: SourceAliasTable): string {
    return Object.entries(table)
        .map(([group, aliases]) => `${group}: ${aliases.join(', ')}`)
        .join('\n');
}

/** 解析别名编辑文本；空行忽略，没有有效条目返回 null */
export function parseSourceAliasTable(text: string): SourceAliasTable | null {
    const parsed: SourceAliasTable = {};
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) {
            continue;
        }
        const colon = line.search(/[:：]/);
        if (colon <= 0) {
            return null;
        }
        const group = normalizeAliasToken(line.slice(0, colon));
        if (!group) {
            return null;
        }
        const aliases = uniqueTokens(
            line
                .slice(colon + 1)
                .split(/[,，]/)
                .map(token => token.trim())
                .filter(Boolean),
        );
        parsed[group] = aliases;
    }
    return Object.keys(parsed).length > 0 ? parsed : null;
}
