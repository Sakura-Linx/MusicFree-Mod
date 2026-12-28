/**
 * 解析音源（播放、下载共用）用哪个插件：
 * 1. 沿替代源链重定向（防环 + 最大跳数），只接受已启用且能取源的插件
 * 2. 平台主源；主源失效时按插件顺序兜底同别名组里其它已启用插件
 * 3. 最后回退条目自己的插件（保持旧兼容）
 * 喂的仍是原条目（身份不变）。
 */
import type { IPluginManager, Plugin } from './types';
import type { MediaBase } from '@/types';

/** 替代源链最大跳数（防循环 / 异常长链） */
export const MAX_REDIRECT_HOPS = 5;

export interface SourcePluginLookup
    extends Pick<
        IPluginManager,
        'getAlternative' | 'getByPlatform' | 'getByMediaItem'
    > {
    isEnabled?(platform: string): boolean;
    getAll?(): Plugin[];
    getOrder?(): string[];
    normalizePlatform?(platform: string): string;
    getMainSource?(canonical: string): string | null;
}

function isUsable(
    plugins: SourcePluginLookup,
    plugin: Plugin | undefined,
): plugin is Plugin {
    return (
        plugin !== undefined &&
        plugin.supportedMethods.has('getMediaSource') &&
        (plugins.isEnabled === undefined ||
            plugins.isEnabled(plugin.platform))
    );
}

function orderedGroupPlugins(
    plugins: SourcePluginLookup,
    canonical: string,
): Plugin[] {
    const normalize = plugins.normalizePlatform;
    if (!normalize || !plugins.getAll) {
        return [];
    }
    const order = plugins.getOrder?.();
    const all = plugins.getAll();
    const ordered =
        order !== undefined
            ? order
                  .map(platform => all.find(plugin => plugin.platform === platform))
                  .filter((plugin): plugin is Plugin => plugin !== undefined)
            : all;
    return ordered.filter(
        plugin =>
            normalize(plugin.platform) === canonical &&
            isUsable(plugins, plugin),
    );
}

export function sourcePluginOf(
    plugins: SourcePluginLookup,
    item: MediaBase,
): Plugin | undefined {
    // 1. 替代源链：逐跳验证目标是否存在、已启用、能取源；visited 防环、MAX 防长链
    const visited = new Set<string>([item.platform]);
    let currentPlatform = item.platform;
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop += 1) {
        const altPlatform = plugins.getAlternative(currentPlatform);
        if (!altPlatform || visited.has(altPlatform)) {
            break;
        }
        visited.add(altPlatform);
        const altPlugin = plugins.getByPlatform(altPlatform);
        if (isUsable(plugins, altPlugin)) {
            return altPlugin;
        }
        currentPlatform = altPlatform;
    }

    const own = plugins.getByMediaItem(item);
    const normalize = plugins.normalizePlatform;
    if (normalize && plugins.getAll) {
        const canonical = normalize(item.platform);
        const mainPlatform = plugins.getMainSource?.(canonical);
        if (mainPlatform) {
            // 2. 平台主源优先；失效时按插件顺序兜底同组其它已启用插件
            const main = plugins.getByPlatform(mainPlatform);
            if (isUsable(plugins, main)) {
                return main;
            }
            const fallback = orderedGroupPlugins(plugins, canonical)[0];
            if (fallback) {
                return fallback;
            }
        } else {
            // 3. 未设主源：条目自己的插件仍优先，失效时再用同组其它已启用插件兜底
            if (isUsable(plugins, own)) {
                return own;
            }
            const fallback = orderedGroupPlugins(plugins, canonical)[0];
            if (fallback) {
                return fallback;
            }
        }
    } else if (isUsable(plugins, own)) {
        return own;
    }

    // 4. 都不堪用时保留原 lookup 结果
    return own;
}
