import pluginManager from '@infra/pluginManager/renderer';
import { syncKV, type ISourceRepairPreferences } from '@renderer/common/kvStore';

export interface ISourceRepairPluginOption {
    hash: string;
    platform: string;
}

/** 当前可用来源插件：已启用、支持音乐搜索且能取音源，按用户配置顺序 */
export function getSourceRepairPluginOptions(): ISourceRepairPluginOption[] {
    return pluginManager
        .getSortedSearchablePlugins('music')
        .filter((plugin) => plugin.supportedMethod.includes('getMediaSource'))
        .map((plugin) => ({ hash: plugin.hash, platform: plugin.platform }));
}

/** 过滤已删除/禁用/不再支持能力的插件；过滤后为空则回退为只勾本地 */
export function filterSourcePreferences(
    stored: Partial<ISourceRepairPreferences> | null | undefined,
    availablePluginHashes: ReadonlySet<string>,
): ISourceRepairPreferences {
    const includeLocal = typeof stored?.includeLocal === 'boolean' ? stored.includeLocal : true;
    const hashes = Array.isArray(stored?.pluginHashes)
        ? stored.pluginHashes.filter(
              (hash): hash is string => typeof hash === 'string' && availablePluginHashes.has(hash),
          )
        : [];
    if (!includeLocal && hashes.length === 0) {
        return { includeLocal: true, pluginHashes: [] };
    }
    return { includeLocal, pluginHashes: [...new Set(hashes)] };
}

export function loadSourceRepairPreferences(
    availablePluginHashes: ReadonlySet<string>,
): ISourceRepairPreferences {
    const raw = syncKV.get('playlistSourceRepair.preferredSources');
    return filterSourcePreferences(raw, availablePluginHashes);
}

export function saveSourceRepairPreferences(preferences: ISourceRepairPreferences): void {
    syncKV.set('playlistSourceRepair.preferredSources', preferences);
}
