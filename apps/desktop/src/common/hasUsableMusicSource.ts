/**
 * 歌曲是否已有可用音源：
 * - 非空 url（含本地歌曲的 file:// 地址）
 * - 本地歌曲的 localPath
 * - 内嵌 source 中任一条目带非空 url
 *
 * 导入恢复与批量修复共用这一判定，避免待匹配定义漂移。
 */
export function hasUsableMusicSource(item: Record<string, unknown>): boolean {
    if (typeof item.url === 'string' && item.url.trim() !== '') return true;
    if (typeof item.localPath === 'string' && item.localPath.trim() !== '') return true;
    const source = item.source;
    if (source && typeof source === 'object') {
        for (const entry of Object.values(source as Record<string, unknown>)) {
            if (entry && typeof entry === 'object') {
                const url = (entry as Record<string, unknown>).url;
                if (typeof url === 'string' && url.trim() !== '') return true;
            }
        }
    }
    return false;
}
