import {
    matchSourceAlias,
    type SourceAliasTable,
    type SourceGroupRecommendation,
} from '@musicfree-mod/core';
import type { IPluginMetaAll } from '@appTypes/infra/pluginManager';

export type PluginStatusFilter = 'all' | 'enabled' | 'closed';

export const PLATFORM_GROUP_ALL = '__all__';
export const PLATFORM_GROUP_UNGROUPED = '__ungrouped__';

export function isPluginClosed(
    plugin: Pick<IPlugin.IPluginDelegate, 'hash' | 'unavailable'>,
    meta: IPluginMetaAll,
): boolean {
    return meta[plugin.hash]?.enabled === false || Boolean(plugin.unavailable);
}

/** platform 归一后的平台组名；未命中别名表返回 null（未分组） */
export function getPluginPlatformGroup(platform: string, table: SourceAliasTable): string | null {
    return matchSourceAlias(platform, table)?.canonical ?? null;
}

export function matchesPlatformGroup(
    platform: string,
    group: string,
    table: SourceAliasTable,
): boolean {
    if (!group || group === PLATFORM_GROUP_ALL) return true;
    const matched = getPluginPlatformGroup(platform, table);
    if (group === PLATFORM_GROUP_UNGROUPED) return matched === null;
    return matched === group;
}

export function filterPlugins<
    T extends Pick<IPlugin.IPluginDelegate, 'hash' | 'platform' | 'unavailable'>,
>(
    plugins: readonly T[],
    meta: IPluginMetaAll,
    filter: { status: PluginStatusFilter; platformGroup: string },
    aliasTable: SourceAliasTable,
): T[] {
    return plugins.filter((plugin) => {
        const closed = isPluginClosed(plugin, meta);
        if (filter.status === 'closed' && !closed) return false;
        if (filter.status === 'enabled' && closed) return false;
        return matchesPlatformGroup(plugin.platform, filter.platformGroup, aliasTable);
    });
}

export function isUsableSourceRedirectTarget(
    plugin: IPlugin.IPluginDelegate | null | undefined,
    meta: IPluginMetaAll,
): plugin is IPlugin.IPluginDelegate {
    return Boolean(
        plugin &&
        plugin.platform &&
        meta[plugin.hash]?.enabled !== false &&
        plugin.supportedMethod.includes('getMediaSource'),
    );
}

/** 组内可选主源：enabled !== false 且支持 getMediaSource，按 meta.order 升序 */
export function getSourceGroupPrimaryCandidates(
    plugins: readonly IPlugin.IPluginDelegate[],
    meta: IPluginMetaAll,
    platforms: readonly string[],
): IPlugin.IPluginDelegate[] {
    const platformSet = new Set(platforms);
    return plugins
        .map((plugin, index) => ({
            plugin,
            index,
            order: meta[plugin.hash]?.order ?? Number.POSITIVE_INFINITY,
        }))
        .filter(
            ({ plugin }) =>
                platformSet.has(plugin.platform) && isUsableSourceRedirectTarget(plugin, meta),
        )
        .sort((a, b) => (a.order === b.order ? a.index - b.index : a.order - b.order))
        .map(({ plugin }) => plugin);
}

export function pickSourceGroupPrimary(
    plugins: readonly IPlugin.IPluginDelegate[],
    meta: IPluginMetaAll,
    platforms: readonly string[],
    selectedHash?: string | null,
): IPlugin.IPluginDelegate | null {
    const candidates = getSourceGroupPrimaryCandidates(plugins, meta, platforms);
    if (selectedHash) {
        const selected = candidates.find((plugin) => plugin.hash === selectedHash);
        if (selected) return selected;
    }
    return candidates[0] ?? null;
}

export interface SourceRedirectPlanUpdate {
    hash: string;
    meta: Partial<IPlugin.IPluginMeta>;
}

export interface SourceRedirectPlanPrimary {
    hash: string;
    platform: string;
}

export interface SourceRedirectPlanGroup {
    canonical: string;
    platforms: string[];
    needsConfirm: string[];
    candidates: SourceRedirectPlanPrimary[];
    primary: SourceRedirectPlanPrimary | null;
    skipReason?: 'noPrimary';
    skippedExistingPlatforms: string[];
    updates: SourceRedirectPlanUpdate[];
}

export interface SourceRedirectPlanOptions {
    overwriteExisting?: boolean;
    /** canonical -> 手动选择的主源 hash；缺省或失效时回退到默认主源 */
    primaryByCanonical?: Readonly<Record<string, string | undefined>>;
}

export interface SourceRedirectPlan {
    groups: SourceRedirectPlanGroup[];
    updates: SourceRedirectPlanUpdate[];
}

export function buildSourceRedirectPlan(
    plugins: readonly IPlugin.IPluginDelegate[],
    meta: IPluginMetaAll,
    recommendations: readonly SourceGroupRecommendation[],
    options: SourceRedirectPlanOptions = {},
): SourceRedirectPlan {
    const overwriteExisting = options.overwriteExisting === true;
    const primaryByCanonical = options.primaryByCanonical ?? {};
    const groups: SourceRedirectPlanGroup[] = [];
    const updates: SourceRedirectPlanUpdate[] = [];

    for (const recommendation of recommendations) {
        const platformSet = new Set(recommendation.platforms);
        const groupPlugins = plugins.filter((plugin) => platformSet.has(plugin.platform));
        const candidates = getSourceGroupPrimaryCandidates(plugins, meta, recommendation.platforms);
        const primary = pickSourceGroupPrimary(
            plugins,
            meta,
            recommendation.platforms,
            primaryByCanonical[recommendation.canonical],
        );
        const candidateSummaries = candidates.map((plugin) => ({
            hash: plugin.hash,
            platform: plugin.platform,
        }));

        if (!primary || !isUsableSourceRedirectTarget(primary, meta)) {
            groups.push({
                canonical: recommendation.canonical,
                platforms: recommendation.platforms,
                needsConfirm: recommendation.needsConfirm,
                candidates: candidateSummaries,
                primary: null,
                skipReason: 'noPrimary',
                skippedExistingPlatforms: [],
                updates: [],
            });
            continue;
        }

        const groupUpdates: SourceRedirectPlanUpdate[] = [];
        const skippedExistingPlatforms: string[] = [];

        if (overwriteExisting && meta[primary.hash]?.sourceRedirectPlatform) {
            groupUpdates.push({
                hash: primary.hash,
                meta: { sourceRedirectPlatform: null },
            });
        }

        for (const plugin of groupPlugins) {
            // 主源自身不指向自己；其余组内插件（含原主源）按统一规则处理
            if (plugin.hash === primary.hash) continue;

            const existing = meta[plugin.hash]?.sourceRedirectPlatform ?? null;
            if (existing) {
                if (existing === primary.platform) continue;
                if (!overwriteExisting) {
                    skippedExistingPlatforms.push(plugin.platform);
                    continue;
                }
            }

            groupUpdates.push({
                hash: plugin.hash,
                meta: { sourceRedirectPlatform: primary.platform },
            });
        }

        updates.push(...groupUpdates);
        groups.push({
            canonical: recommendation.canonical,
            platforms: recommendation.platforms,
            needsConfirm: recommendation.needsConfirm,
            candidates: candidateSummaries,
            primary: { hash: primary.hash, platform: primary.platform },
            skippedExistingPlatforms,
            updates: groupUpdates,
        });
    }

    return { groups, updates };
}

/** 所有可推荐分组都已与主源一致时返回 true（没有主源的分组不算一致） */
export function isSourceRedirectPlanAlreadyConsistent(plan: SourceRedirectPlan): boolean {
    const primaryGroups = plan.groups.filter((group) => group.primary);
    return (
        primaryGroups.length > 0 &&
        primaryGroups.every(
            (group) => group.updates.length === 0 && group.skippedExistingPlatforms.length === 0,
        )
    );
}
