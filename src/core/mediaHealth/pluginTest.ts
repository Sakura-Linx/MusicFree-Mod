import {
    checkPluginItem,
    collectSamplesByPlatform,
    preferredQuality,
    qualityOrder,
} from './playability';

import type {
    MediaHealthDeps,
    PluginTestOptions,
    PluginTestResult,
} from './types';

/** 每个插件最多抽样的歌曲数 */
const MAX_PLUGIN_SAMPLES = 5;

/** 严格成功率：success / total > 2 / 3 才保留 */
export function shouldKeepPlugin(success: number, total: number): boolean {
    return total > 0 && success * 3 > total * 2;
}

export async function runPluginTest(
    deps: MediaHealthDeps,
    options?: PluginTestOptions,
): Promise<PluginTestResult> {
    const signal = options?.signal;
    const onProgress = options?.onProgress;
    onProgress?.({ processed: 0, total: null });

    // 只测试当前启用且能取音源的插件；已关闭的保持关闭，不因测试被重新启用
    const plugins = deps.plugins
        .getAll()
        .filter(
            plugin =>
                deps.plugins.isEnabled(plugin.platform) &&
                plugin.supportedMethods.has('getMediaSource'),
        );
    if (plugins.length === 0) {
        return {
            tested: 0,
            kept: 0,
            closed: 0,
            noSamples: 0,
            aborted: Boolean(signal?.aborted),
        };
    }
    onProgress?.({ processed: 0, total: plugins.length });

    const samples = await collectSamplesByPlatform(deps, MAX_PLUGIN_SAMPLES);
    let processed = 0;
    let kept = 0;
    let closed = 0;
    let noSamples = 0;
    let aborted = false;
    const qualities = qualityOrder(preferredQuality(deps));

    const disable = (platform: string): void => {
        try {
            deps.plugins.setEnabled(platform, false);
        } catch {
            // 持久化失败不中断整轮测试
        }
    };

    for (const plugin of plugins) {
        if (signal?.aborted) {
            aborted = true;
            break;
        }
        const items = samples.get(plugin.platform) ?? [];
        if (items.length === 0) {
            disable(plugin.platform);
            closed += 1;
            noSamples += 1;
        } else {
            let success = 0;
            let total = 0;
            for (const item of items) {
                if (signal?.aborted) {
                    aborted = true;
                    break;
                }
                total += 1;
                let ok = false;
                try {
                    ok = await checkPluginItem(
                        plugin,
                        item,
                        qualities,
                        signal,
                    );
                } catch {
                    ok = false;
                }
                if (signal?.aborted) {
                    aborted = true;
                    break;
                }
                if (ok) {
                    success += 1;
                }
            }
            if (aborted) {
                break;
            }
            if (shouldKeepPlugin(success, total)) {
                kept += 1;
            } else {
                disable(plugin.platform);
                closed += 1;
            }
        }
        processed += 1;
        onProgress?.({ processed, total: plugins.length });
    }

    return {
        tested: processed,
        kept,
        closed,
        noSamples,
        aborted,
    };
}
