/**
 * 媒体身份、音质档位与歌词文本的纯判定
 * 不包含 pending 平台标记语义；pending 适配由各端调用方处理。
 */

/** 媒体身份：platform + id 唯一确定一个媒体 */
export interface MediaRef {
    platform: string;
    id: string;
}

/** 本地媒体的 platform wire 值 */
export const LOCAL_MEDIA_PLATFORM = '本地';

/** 这个 platform 值是不是「本地」的内建本地插件身份 */
export function isLocalPlatform(platform: string | undefined): boolean {
    return platform === LOCAL_MEDIA_PLATFORM;
}

/** 音质档位 */
export type QualityKey = 'low' | 'standard' | 'high' | 'super';

/**
 * 音质从低到高的排位：回退顺序与合法性校验的共同来源
 * 新增音质档需同步改此数组与 `QualityKey` 类型
 */
export const QUALITY_KEYS: readonly QualityKey[] = [
    'low',
    'standard',
    'high',
    'super',
];

const QUALITY_SET = new Set<string>(QUALITY_KEYS);

/** 是否合法音质档；校验不可信来源（持久化数据 / 插件返回值） */
export function isQualityKey(value: unknown): value is QualityKey {
    return typeof value === 'string' && QUALITY_SET.has(value);
}

/**
 * `quality` 是否低于 `floor`（按 `QUALITY_KEYS` 排位）
 * 运行时任一方不在排位表内就返回 false，按「不低」处理
 */
export function isQualityBelow(
    quality: QualityKey,
    floor: QualityKey,
): boolean {
    const a = QUALITY_KEYS.indexOf(quality);
    const b = QUALITY_KEYS.indexOf(floor);
    return a >= 0 && b >= 0 && a < b;
}

/**
 * 媒体唯一键：把 platform + id 编码成一个字符串，用作 Map 的键
 * 用 JSON 数组编码而不是 `platform@id` 拼接，避免字段里本身含分隔符时两首歌撞键
 */
export function mediaKey(ref: MediaRef): string {
    return JSON.stringify([ref.platform, ref.id]);
}

/** mediaKey 的逆运算；不是 mediaKey 编码出的串（格式不符、字段非字符串）返回 null */
export function parseMediaKey(key: string): MediaRef | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(key);
    } catch {
        return null;
    }
    if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === 'string' &&
        typeof parsed[1] === 'string'
    ) {
        return { platform: parsed[0], id: parsed[1] };
    }
    return null;
}

/** 两个媒体引用是否指向同一首（只看 platform + id，忽略其它字段） */
export function isSameMediaRef(a: MediaRef, b: MediaRef): boolean {
    return a.platform === b.platform && a.id === b.id;
}

/**
 * 引用是否具备可播身份：platform / id 均为非空字符串
 * 运行时条目可能来自插件或旧备份，类型声明保证不了；缺身份会生成假 mediaKey
 */
export function hasPlayableIdentity(ref: MediaRef): boolean {
    return (
        typeof ref.platform === 'string' &&
        ref.platform.length > 0 &&
        typeof ref.id === 'string' &&
        ref.id.length > 0
    );
}

/**
 * 将不可信来源（持久化数据或外部输入）规范为合法媒体条目：platform 和 id 均不能为空
 * legacy 数字 id 统一转换为字符串，以满足 MediaRef.id 契约；无法规范化时返回 null
 * id 已是非空字符串时原样返回，避免不必要的复制
 */
export function coerceMusicItem<T extends MediaRef = MediaRef>(
    value: unknown,
): T | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const { platform, id } = value as { platform?: unknown; id?: unknown };
    if (typeof platform !== 'string' || platform.length === 0) {
        return null;
    }
    if (typeof id === 'string' && id.length > 0) {
        return value as T;
    }
    if (typeof id === 'number' && Number.isFinite(id)) {
        return { ...(value as T), id: String(id) };
    }
    return null;
}

/** 歌词正文：非空白字符串（插件常给只有空白的占位） */
export function isNonBlankLyric(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/** 旧歌词协议里的歌词地址：只认 http(s) */
export function isLyricUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https?:\/\//i.test(value);
}
