/** SongTable 行标识：平台 + id 的 JSON 数组，避免不同平台同 id 冲突 */
export function songRowKey(m: IMedia.IMediaBase): string {
    return JSON.stringify([m.platform, String(m.id)]);
}

/** 切换单个行标识的选中状态，返回新集合 */
export function toggleRowKey(ids: ReadonlySet<string>, key: string): Set<string> {
    const next = new Set(ids);
    if (next.has(key)) {
        next.delete(key);
    } else {
        next.add(key);
    }
    return next;
}
