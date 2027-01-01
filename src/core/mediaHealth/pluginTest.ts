import {
    checkPluginItemAccess,
    collectSamplesByPlatform,
    preferredQuality,
    qualityOrder,
} from './playability';

import type {
    MediaHealthDeps,
    PluginTestOptions,
    PluginTestResult,
} from './types';
import type { PluginTestRecord } from '@/core/plugin';

/** 每个插件最多抽样的歌曲数 */
const MAX_PLUGIN_SAMPLES = 5;

/** 连续多首全受限才会允许自动关闭：至少两首，避免单个候选误杀插件 */
const MIN_AUTO_CLOSE_SAMPLES = 2;

/** 严格成功率：success / total > 2 / 3 才保留 */
export function shouldKeepPlugin(success: number, total: number): boolean {
    return total > 0 && success * 3 > total * 2;
}

interface PluginSampleStats {
    total: number;
    reachable: number;
    vipCount: number;
    trialCount: number;
    restrictedCount: number;
}

function shouldAutoClose(
    stats: PluginSampleStats,
    autoCloseVip: boolean,
    autoCloseTrial: boolean,
    searchable: boolean,
): boolean {
    if (
        searchable ||
        stats.total < MIN_AUTO_CLOSE_SAMPLES ||
        stats.reachable !== stats.total ||
        stats.restrictedCount !== stats.total
    ) {
        // 支持搜索的插件关闭后会从搜索来源里消失，VIP/试听开关只标记、不关闭
        return false;
    }
    const allVip = autoCloseVip && stats.vipCount === stats.total;
    const allTrial = autoCloseTrial && stats.trialCount === stats.total;
    if (allVip || allTrial) {
        return true;
    }
    // 两项都允许自动关闭时，VIP 与试听混合的全受限样本也视为连续多首不可正常播放
    return autoCloseVip && autoCloseTrial;
}

function buildRecord(
    stats: PluginSampleStats | null,
    status: PluginTestRecord['status'],
    startedAt: number,
): PluginTestRecord {
    const vip = (stats?.vipCount ?? 0) > 0;
    const trial = (stats?.trialCount ?? 0) > 0;
    return {
        status,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        testedAt: Date.now(),
        vip,
        trial,
        allRestricted:
            stats !== null &&
            stats.total > 0 &&
            stats.restrictedCount === stats.total,
    };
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

    const autoCloseVip = deps.config.get('basic.autoCloseVipPlugin') ?? false;
    const autoCloseTrial =
        deps.config.get('basic.autoCloseTrialPlugin') ?? false;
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
    const saveRecord = (platform: string, record: PluginTestRecord): void => {
        try {
            deps.plugins.setPluginTestResult?.(platform, record);
        } catch {
            // 持久化失败不中断整轮测试
        }
    };

    for (const plugin of plugins) {
        if (signal?.aborted) {
            aborted = true;
            break;
        }
        const startedAt = Date.now();
        const items = samples.get(plugin.platform) ?? [];
        if (items.length === 0) {
            // 没有样本可能只是还没播放/收藏过该插件，不能据此判断插件不可用
            kept += 1;
            noSamples += 1;
            saveRecord(
                plugin.platform,
                buildRecord(null, 'noResults', startedAt),
            );
        } else {
            const stats: PluginSampleStats = {
                total: items.length,
                reachable: 0,
                vipCount: 0,
                trialCount: 0,
                restrictedCount: 0,
            };
            for (const item of items) {
                if (signal?.aborted) {
                    aborted = true;
                    break;
                }
                let check = {
                    reachable: false,
                    usable: false,
                    restricted: false,
                    vip: false,
                    trial: false,
                };
                try {
                    check = await checkPluginItemAccess(
                        plugin,
                        item,
                        qualities,
                        signal,
                    );
                } catch {
                    check = {
                        reachable: false,
                        usable: false,
                        restricted: false,
                        vip: false,
                        trial: false,
                    };
                }
                if (signal?.aborted) {
                    aborted = true;
                    break;
                }
                if (check.reachable) {
                    stats.reachable += 1;
                }
                if (check.restricted) {
                    stats.restrictedCount += 1;
                }
                if (check.vip) {
                    stats.vipCount += 1;
                }
                if (check.trial) {
                    stats.trialCount += 1;
                }
            }
            if (aborted) {
                break;
            }
            const reachableEnough = shouldKeepPlugin(
                stats.reachable,
                stats.total,
            );
            const allRestricted = stats.restrictedCount === stats.total;
            const keep =
                reachableEnough &&
                !shouldAutoClose(
                    stats,
                    autoCloseVip,
                    autoCloseTrial,
                    plugin.supportedMethods.has('search'),
                );
            if (keep) {
                kept += 1;
            } else {
                disable(plugin.platform);
                closed += 1;
            }
            const status: PluginTestRecord['status'] =
                stats.reachable > 0 && (keep || allRestricted)
                    ? 'available'
                    : 'unavailable';
            saveRecord(plugin.platform, buildRecord(stats, status, startedAt));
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
