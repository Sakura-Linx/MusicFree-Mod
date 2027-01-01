/**
 * 插件检测的纯策略（不执行插件调用、不读写开关与持久化）
 */

/** 每个插件最多抽样的歌曲数 */
export const MAX_PLUGIN_SAMPLES = 5;

/** 连续多首全受限才会允许自动关闭：至少两首，避免单个候选误杀插件 */
export const MIN_AUTO_CLOSE_SAMPLES = 2;

export type PluginTestStatus = 'available' | 'unavailable' | 'noResults';

/** 插件抽样统计（由调用端累计后传入） */
export interface PluginSampleStats {
    total: number;
    reachable: number;
    vipCount: number;
    trialCount: number;
    restrictedCount: number;
}

export interface PluginTestDecision {
    keep: boolean;
    status: PluginTestStatus;
    allRestricted: boolean;
    vip: boolean;
    trial: boolean;
}

/** 严格成功率：success / total > 2 / 3 才保留 */
export function shouldKeepPlugin(success: number, total: number): boolean {
    return total > 0 && success * 3 > total * 2;
}

/** 无样本不足以判定插件不可用，不自动关闭 */
export function shouldCloseNoSamples(_sampleCount: number): boolean {
    return false;
}

/** 连续多首全受限且全部为 VIP / 试听时是否允许自动关闭（支持搜索的插件始终保留） */
export function shouldAutoClosePlugin(
    stats: PluginSampleStats,
    autoCloseVip: boolean,
    autoCloseTrial: boolean,
    searchable = true,
): boolean {
    if (
        searchable ||
        stats.total < MIN_AUTO_CLOSE_SAMPLES ||
        stats.reachable !== stats.total ||
        stats.restrictedCount !== stats.total
    ) {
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

/**
 * 汇总一次抽样结果对应的保留 / 关闭决策与检测状态
 * stats 为 null 或 total <= 0 时表示无样本，保留插件并返回 noResults
 */
export function decidePluginTestOutcome(
    stats: PluginSampleStats | null,
    options: {
        autoCloseVip?: boolean;
        autoCloseTrial?: boolean;
        searchable?: boolean;
    } = {},
): PluginTestDecision {
    if (!stats || stats.total <= 0) {
        return {
            keep: true,
            status: 'noResults',
            allRestricted: false,
            vip: false,
            trial: false,
        };
    }
    const autoCloseVip = options.autoCloseVip ?? false;
    const autoCloseTrial = options.autoCloseTrial ?? false;
    const reachableEnough = shouldKeepPlugin(stats.reachable, stats.total);
    const allRestricted = stats.restrictedCount === stats.total;
    const keep =
        reachableEnough &&
        !shouldAutoClosePlugin(
            stats,
            autoCloseVip,
            autoCloseTrial,
            options.searchable ?? true,
        );
    const status: PluginTestStatus =
        stats.reachable > 0 && (keep || allRestricted)
            ? 'available'
            : 'unavailable';
    return {
        keep,
        status,
        allRestricted,
        vip: stats.vipCount > 0,
        trial: stats.trialCount > 0,
    };
}
