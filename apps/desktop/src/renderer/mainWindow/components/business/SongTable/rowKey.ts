/** SongTable 行标识：平台 + id 的 JSON 数组，避免不同平台同 id 冲突 */
export function songRowKey(m: IMedia.IMediaBase): string {
    return JSON.stringify([m.platform, String(m.id)]);
}
