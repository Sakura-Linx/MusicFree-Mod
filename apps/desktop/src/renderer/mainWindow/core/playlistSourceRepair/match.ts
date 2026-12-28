/**
 * 歌单批量修复的严格匹配规则（纯函数）：
 * - 歌名剥离括号内容（Live版/弹唱版等）再归一化，必须完全相等
 * - 歌手归一化后必须完全相等，不做相似度、不拆分工序
 * - 时长双方都必须为正数，误差不超过 5 秒
 *
 * 具体规则由共享核心提供，这里保留桌面原有导出名与调用签名。
 */
export {
    matchesStrictTarget,
    normalizeArtistForMatch,
    normalizeTitleForMatch,
    searchQueryForTarget,
    stripTitleBrackets,
} from '@musicfree-mod/core';
