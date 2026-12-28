import { isRecord, isString } from '@musicfree-mod/core';

function hasNonBlankString(value: unknown): boolean {
    return isString(value) && value.trim() !== '';
}

/**
 * 歌曲是否已有可用音源：
 * - 非空 url（含本地歌曲的 file:// 地址）
 * - 本地歌曲的 localPath
 * - 内嵌 source 中任一条目带非空 url
 *
 * 导入恢复与批量修复共用这一判定，避免待匹配定义漂移。
 */
export function hasUsableMusicSource(item: Record<string, unknown>): boolean {
    if (hasNonBlankString(item.url)) return true;
    if (hasNonBlankString(item.localPath)) return true;
    const source = item.source;
    if (!isRecord(source)) return false;
    return Object.values(source).some((entry) => isRecord(entry) && hasNonBlankString(entry.url));
}
