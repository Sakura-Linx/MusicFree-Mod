/**
 * 修复歌曲源的优先来源偏好：用户上次在弹窗里勾选的平台 ID
 * 独立 MMKV store，不参与备份；插件可能被禁用 / 删除，读出时只保留当前仍可用的 ID
 */
import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';

const PREFERENCES_STORE_ID = 'SourceRepair.preferences';
const PREFERRED_PLATFORMS_KEY = 'preferredPlatforms';
const SOURCE_SEARCH_PLATFORMS_KEY = 'sourceSearchPlatforms';

function preferencesStore() {
    return getOrCreateMMKV(PREFERENCES_STORE_ID);
}

/**
 * 读优先来源；从未保存过返回 undefined（调用方据此决定首次默认）
 * 已不在 availablePlatforms 里的 ID 一律丢弃，避免后续把已删除插件当成来源
 */
function readPreferredPlatforms(
    key: string,
    availablePlatforms: readonly string[],
    normalize?: (platform: string) => string,
): string[] | undefined {
    const normalizeKey = normalize ?? ((platform: string) => platform);
    const available = new Set(availablePlatforms.map(normalizeKey));
    try {
        const raw = getObject<unknown>(preferencesStore(), key);
        if (raw === undefined) {
            return undefined;
        }
        if (!Array.isArray(raw)) {
            return [];
        }
        const selected = new Set<string>();
        for (const value of raw) {
            if (
                typeof value === 'string' &&
                available.has(normalizeKey(value))
            ) {
                selected.add(value);
            }
        }
        return [...selected];
    } catch {
        // 偏好读失败按没有处理，修复仍可用默认来源
        return [];
    }
}

/** 保存优先来源；只接受字符串、去重，写失败不影响修复主流程 */
function writePreferredPlatforms(
    key: string,
    platforms: readonly string[],
): void {
    const unique = [...new Set(platforms.filter(platform => platform !== ''))];
    try {
        setObject(preferencesStore(), key, unique);
    } catch {
        // 偏好是可再生数据，保存失败不阻断修复
    }
}

export function getPreferredRepairSources(
    availablePlatforms: readonly string[],
    normalize?: (platform: string) => string,
): string[] | undefined {
    return readPreferredPlatforms(
        PREFERRED_PLATFORMS_KEY,
        availablePlatforms,
        normalize,
    );
}

export function setPreferredRepairSources(
    platforms: readonly string[],
): void {
    writePreferredPlatforms(PREFERRED_PLATFORMS_KEY, platforms);
}

/** 手动换源的来源筛选偏好（与批量修复分开保存，互不影响） */
export function getPreferredSourceSearchPlatforms(
    availablePlatforms: readonly string[],
    normalize?: (platform: string) => string,
): string[] | undefined {
    return readPreferredPlatforms(
        SOURCE_SEARCH_PLATFORMS_KEY,
        availablePlatforms,
        normalize,
    );
}

export function setPreferredSourceSearchPlatforms(
    platforms: readonly string[],
): void {
    writePreferredPlatforms(SOURCE_SEARCH_PLATFORMS_KEY, platforms);
}
