/**
 * 修复歌曲源的优先来源偏好：用户上次在弹窗里勾选的平台 ID
 * 独立 MMKV store，不参与备份；插件可能被禁用 / 删除，读出时只保留当前仍可用的 ID
 */
import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';

const PREFERENCES_STORE_ID = 'SourceRepair.preferences';
const PREFERRED_PLATFORMS_KEY = 'preferredPlatforms';

function preferencesStore() {
    return getOrCreateMMKV(PREFERENCES_STORE_ID);
}

/**
 * 读优先来源；从未保存过返回 undefined（调用方据此决定首次默认）
 * 已不在 availablePlatforms 里的 ID 一律丢弃，避免后续把已删除插件当成来源
 */
export function getPreferredRepairSources(
    availablePlatforms: readonly string[],
): string[] | undefined {
    const available = new Set(availablePlatforms);
    try {
        const raw = getObject<unknown>(
            preferencesStore(),
            PREFERRED_PLATFORMS_KEY,
        );
        if (raw === undefined) {
            return undefined;
        }
        if (!Array.isArray(raw)) {
            return [];
        }
        const selected = new Set<string>();
        for (const value of raw) {
            if (typeof value === 'string' && available.has(value)) {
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
export function setPreferredRepairSources(
    platforms: readonly string[],
): void {
    const unique = [...new Set(platforms.filter(platform => platform !== ''))];
    try {
        setObject(preferencesStore(), PREFERRED_PLATFORMS_KEY, unique);
    } catch {
        // 偏好是可再生数据，保存失败不阻断修复
    }
}
