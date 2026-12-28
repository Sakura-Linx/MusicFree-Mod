import { isSameMediaRef } from '@musicfree-mod/core';

/**
 * 生成媒体资源的复合键（platform + id）。
 * 用于在 Set / Map 中快速查找。
 * 桌面已有排序键依赖 `platform\0id` 格式，保持原编码不变。
 */
export function compositeKey(platform: string, id: string): string {
    return `${platform}\0${String(id)}`;
}

/** 判断两个媒体资源是否为同一首（platform + id 相等） */
export function isSameMedia(
    a: IMedia.IMediaBase | null | undefined,
    b: IMedia.IMediaBase | null | undefined,
): boolean {
    if (!a || !b) return false;
    return isSameMediaRef(
        { platform: a.platform, id: String(a.id) },
        { platform: b.platform, id: String(b.id) },
    );
}
