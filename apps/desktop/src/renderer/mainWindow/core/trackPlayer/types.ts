/**
 * TrackPlayer 模块内部类型
 */
import type LyricParser from '@common/lyricParser';
import type { IParsedLrcItem } from '@common/lyricParser';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';

export interface ICurrentLyric {
    parser?: LyricParser;
    currentLrc?: IParsedLrcItem;
}

/** 一次取音源的结果，带上来源类型（本地缓存 / 本插件 / 其他插件相似歌） */
export interface IResolvedSource<
    T extends IPlugin.IMediaSourceResult = IPlugin.IMediaSourceResult,
> {
    result: T;
    kind: 'local' | 'own' | 'similar';
    /** 相似歌换源时匹配到的歌曲（含目标 platform / id 与元数据） */
    match?: IMusic.IMusicItem;
}

export type IPlaybackSourceResult = IResolvedSource<IGetMediaSourceResult>;

export interface IPlayOptions {
    restartOnSameMedia?: boolean;
    /** 调用方已持有的完整条目；入队写入尚未落库时代替数据库查询结果 */
    musicItem?: IMusic.IMusicItem;
}

/** resolveSource 的可选行为 */
export interface IResolveSourceOptions {
    /** 为 true 时，仅在本地已下载文件的音质与目标音质一致时才使用本地文件（切换音质场景，不换相似歌） */
    requireQualityMatch?: boolean;
    /** 插件给的地址播不了后的重试：不再问本插件与歌曲自带音源，只找其他插件的相似歌 */
    similarOnly?: boolean;
    /** 启动恢复：还没开始播放，不换相似歌（首屏要等这次取音源，不能被跨插件搜索拖住） */
    skipSimilar?: boolean;
    /** 跳过本地已下载文件，直接从插件获取在线音源（本地文件播放失败回退时用） */
    skipLocal?: boolean;
    /** requireQualityMatch 时插件拿不到音源：是否改用这个音质不一致的本地文件（不传则不回退） */
    acceptLocalFallback?: (local: IPlugin.IMediaSourceResult) => boolean;
}
