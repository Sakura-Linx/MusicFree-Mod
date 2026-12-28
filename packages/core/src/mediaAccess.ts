/**
 * VIP / 仅试听判定（纯计算）
 * 元数据字段只作线索，文件大小只是弱辅助，最终由 HTTP 探测与播放行为交叉确认。
 */

/** 候选源的访问限制信号 */
export interface MediaAccess {
    /** 需要 VIP / 付费权限 */
    vip: boolean;
    /** 仅试听或明显不完整的片段 */
    trial: boolean;
}

/** 探测结果里与访问限制相关的部分 */
export interface ProbedAccess {
    contentLength?: number;
    contentType?: string;
}

/** 低于该估算时长且明显短于歌曲时长时判为可能试听片段 */
const TRIAL_MAX_SECONDS = 60;
/** 弱辅助估算用的低码率（80 kbps）：按此估算仍少于 60 秒且远短于全曲才判试听 */
const MIN_BITRATE_BYTES_PER_SECOND = 10000;
/** 播放约 30 秒就自然结束：允许 25–35 秒窗口 */
const EARLY_END_MIN_SECONDS = 25;
const EARLY_END_MAX_SECONDS = 35;

const EMPTY_ACCESS: MediaAccess = Object.freeze({ vip: false, trial: false });

/** 字段名归一：小写去掉下划线 / 连字符 */
function normalizeKey(key: string): string {
    return key.toLowerCase().replace(/[_-]/g, '');
}

function isTruthyFlag(value: unknown): boolean {
    if (value === true) {
        return true;
    }
    if (typeof value === 'number') {
        return value === 1;
    }
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        return text === '1' || text === 'true' || text === 'yes';
    }
    return false;
}

const VIP_KEYS = new Set([
    'vip',
    'isvip',
    'viponly',
    'onlyvip',
    'needvip',
    'needsvip',
    'pay',
    'payplay',
    'payvip',
    'needpay',
    'ispaid',
    'viprequired',
]);
const TRIAL_KEYS = new Set([
    'trial',
    'istrial',
    'trialonly',
    'onlytrial',
    'trialurl',
    'freetrial',
    'paytrial',
    'istrialonly',
    'ispreview',
    'preview',
]);

function parseTrialText(value: string): boolean {
    const text = value.trim().toLowerCase();
    return (
        text.includes('trial') || text.includes('试听') || text === 'preview'
    );
}

/** 从插件返回的元数据字段判断 VIP / 试听限制（兼容 fee / pay / vip / trial 等常见字段） */
export function detectMetadataAccess(
    source: unknown,
    extra?: unknown,
): MediaAccess {
    const records = [source, extra].filter(
        (value): value is Record<string, unknown> =>
            typeof value === 'object' &&
            value !== null &&
            !Array.isArray(value),
    );
    if (records.length === 0) {
        return EMPTY_ACCESS;
    }
    let vip = false;
    let trial = false;
    for (const record of records) {
        for (const [rawKey, value] of Object.entries(record)) {
            const key = normalizeKey(rawKey);
            if (TRIAL_KEYS.has(key) && isTruthyFlag(value)) {
                trial = true;
            }
            if (VIP_KEYS.has(key) && isTruthyFlag(value)) {
                vip = true;
            }
            if (key === 'fee') {
                if (
                    value === 1 ||
                    value === '1' ||
                    value === 4 ||
                    value === '4'
                ) {
                    // 1 = VIP，4 = 购买专辑 / 付费单曲
                    vip = true;
                } else if (
                    value === 8 ||
                    value === '8' ||
                    (typeof value === 'string' && parseTrialText(value))
                ) {
                    // 8 = 低音质免费 / 片段试听
                    trial = true;
                } else if (typeof value === 'string') {
                    const text = value.trim().toLowerCase();
                    if (
                        text === 'vip' ||
                        text === 'paid' ||
                        text.includes('vip')
                    ) {
                        vip = true;
                    }
                }
            }
            if (
                typeof value === 'string' &&
                (VIP_KEYS.has(key) || TRIAL_KEYS.has(key)) &&
                parseTrialText(value)
            ) {
                trial = true;
            }
            if (typeof value === 'string' && VIP_KEYS.has(key)) {
                const text = value.trim().toLowerCase();
                if (
                    text === 'vip' ||
                    text === 'paid' ||
                    text === 'pay' ||
                    text.includes('vip')
                ) {
                    vip = true;
                }
            }
            if (
                key === 'trial' &&
                typeof value === 'string' &&
                value.trim().toLowerCase() === 'vip'
            ) {
                vip = true;
            }
        }
    }
    return vip || trial ? { vip, trial } : EMPTY_ACCESS;
}

function isStreamPlaylistType(contentType: string | undefined): boolean {
    if (!contentType) {
        return false;
    }
    return (
        contentType.includes('mpegurl') ||
        contentType.includes('dash+xml') ||
        contentType.includes('text/html')
    );
}

/**
 * 用 HTTP 探测到的 Content-Length / Content-Type 做弱辅助判断：
 * 按低码率估算仍不足 60 秒、且不到歌曲时长一半时，标为可能试听 / 不完整。
 */
export function detectProbeAccess(
    probe: ProbedAccess,
    expectedDuration?: number,
): MediaAccess {
    const contentLength = probe.contentLength;
    if (
        !contentLength ||
        contentLength <= 0 ||
        !Number.isFinite(contentLength) ||
        isStreamPlaylistType(probe.contentType)
    ) {
        return EMPTY_ACCESS;
    }
    const duration =
        typeof expectedDuration === 'number' &&
        Number.isFinite(expectedDuration) &&
        expectedDuration > 0
            ? expectedDuration
            : undefined;
    if (!duration) {
        return EMPTY_ACCESS;
    }
    const estimatedSeconds = contentLength / MIN_BITRATE_BYTES_PER_SECOND;
    if (
        estimatedSeconds < TRIAL_MAX_SECONDS &&
        estimatedSeconds < duration * 0.5
    ) {
        return { vip: false, trial: true };
    }
    return EMPTY_ACCESS;
}

/** 合并多份访问信号 */
export function mergeAccess(...signals: readonly MediaAccess[]): MediaAccess {
    let vip = false;
    let trial = false;
    for (const signal of signals) {
        vip ||= signal.vip;
        trial ||= signal.trial;
    }
    return vip || trial ? { vip, trial } : EMPTY_ACCESS;
}

/** 候选是否应被拦截（VIP 或试听任一命中） */
export function isBlockedAccess(access: MediaAccess): boolean {
    return access.vip || access.trial;
}

/**
 * 播放中约 30 秒自然结束、而歌曲应有时长远大于此：判为可能仅试听
 * 只在自然播完处理里调用；拖动 / 手动切歌不会触发。
 */
export function isEarlyTrialEnd(
    playedSeconds: number,
    expectedDuration?: number,
): boolean {
    if (
        !Number.isFinite(playedSeconds) ||
        playedSeconds < EARLY_END_MIN_SECONDS ||
        playedSeconds > EARLY_END_MAX_SECONDS
    ) {
        return false;
    }
    if (
        typeof expectedDuration !== 'number' ||
        !Number.isFinite(expectedDuration) ||
        expectedDuration <= 0
    ) {
        return false;
    }
    return expectedDuration >= Math.max(90, playedSeconds * 2);
}
