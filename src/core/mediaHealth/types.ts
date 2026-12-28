import type { IConfig } from '@/core/config';
import type { IDownload } from '@/core/download';
import type { IHistory } from '@/core/history';
import type { ILocalMusic } from '@/core/localMusic';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { IPluginManager } from '@/core/plugin';
import type { MusicItem } from '@/types';

/** 媒体健康任务的通用进度：total 为 null 表示还在准备数据 */
export interface MediaProgress {
    readonly processed: number;
    readonly total: number | null;
}

export interface DetectPlaylistOptions {
    signal?: AbortSignal;
    onProgress?(progress: MediaProgress): void;
}

export interface DetectPlaylistResult {
    readonly checked: number;
    readonly playable: number;
    readonly failed: number;
    /** 检测失败的曲目，供设为待匹配使用 */
    readonly failedItems: readonly MusicItem[];
    readonly aborted: boolean;
}

export interface PendingReplacement {
    readonly from: MusicItem;
    readonly item: MusicItem;
}

export interface PendingConversionResult {
    readonly converted: number;
    /** 本地歌曲或存在有效本地文件的曲目 */
    readonly skippedLocal: number;
    /** 正在播放的曲目 */
    readonly skippedCurrent: number;
    /** 已经是待匹配等无需转换的曲目 */
    readonly skippedOther: number;
    readonly failed: number;
    readonly replacements: readonly PendingReplacement[];
}

export interface PluginTestOptions {
    signal?: AbortSignal;
    onProgress?(progress: MediaProgress): void;
}

export interface PluginTestResult {
    readonly tested: number;
    readonly kept: number;
    readonly closed: number;
    readonly noSamples: number;
    readonly aborted: boolean;
}

/** 媒体健康端口：歌单可播放性检测、插件可用性测试、批量设为待匹配 */
export interface IMediaHealth {
    detectPlaylist(
        playlistId: string,
        options?: DetectPlaylistOptions,
    ): Promise<DetectPlaylistResult>;
    setPending(items: readonly MusicItem[]): Promise<PendingConversionResult>;
    testPlugins(options?: PluginTestOptions): Promise<PluginTestResult>;
}

export interface MediaHealthDeps {
    playlist: Pick<
        IPlaylist,
        | 'getLocalPlaylists'
        | 'loadLocalPlaylist'
        | 'replaceMusicEverywhere'
    >;
    plugins: Pick<
        IPluginManager,
        'getAll' | 'isEnabled' | 'setEnabled' | 'pickSourcePlugin'
    > &
        Partial<
            Pick<
                IPluginManager,
                'setPluginTestResult' | 'isTrialObserved'
            >
        >;
    localMusic: Pick<ILocalMusic, 'getMusicList'>;
    downloads: Pick<IDownload, 'listDownloaded' | 'forgetDownload'>;
    history: Pick<IHistory, 'getHistory' | 'replace'>;
    player: Pick<
        IPlayer,
        'getQueue' | 'isCurrent' | 'replaceQueueItem' | 'clearMediaCache'
    >;
    mediaMeta: Pick<IMediaMeta, 'getLocalFiles' | 'clearLocalFile'>;
    config: Pick<IConfig, 'get'>;
}
