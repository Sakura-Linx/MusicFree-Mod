import type { IConfig } from '@/core/config';
import type { IDownload } from '@/core/download';
import type { ILocalMusic } from '@/core/localMusic';
import type { IPlaylist } from '@/core/playlist';
import type { IPluginManager } from '@/core/plugin';
import type { MusicItem } from '@/types';

/** 修复歌曲源时的替换单位：旧快照按 from 定位，换成 item（身份可随音源改变） */
export interface SourceReplacement {
    from: MusicItem;
    item: MusicItem;
}

/** 修复结果：检查了多少首在线歌曲、替换成功多少、需要修复但没匹配到多少 */
export interface SourceRepairResult {
    readonly checked: number;
    readonly repaired: number;
    readonly failed: number;
}

/** 修复歌曲源端口：命令式一次性任务，UI 只关心结果与是否在跑 */
export interface ISourceRepair {
    /**
     * 修复某个本地歌单：先找本地音乐（含下载文件），再找其它已启用插件；
     * 匹配成功后原位替换音源，保留原曲的歌名 / 歌手展示
     */
    repairLocalPlaylist(playlistId: string): Promise<SourceRepairResult>;
    /** 该歌单是否已有一轮修复在跑（防重复点击） */
    isRepairing(playlistId: string): boolean;
}

/** 修复歌曲源的构造依赖：歌单写回、插件搜索、本地库与下载记录、音质偏好 */
export interface SourceRepairDeps {
    playlist: Pick<
        IPlaylist,
        'loadLocalPlaylist' | 'replaceLocalPlaylistMusic'
    >;
    plugins: Pick<IPluginManager, 'getSearchablePlugins' | 'pickSourcePlugin'>;
    localMusic: Pick<ILocalMusic, 'getMusicList'>;
    downloads: Pick<IDownload, 'listDownloaded'>;
    config: Pick<IConfig, 'get'>;
}
