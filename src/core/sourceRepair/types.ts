import type { IConfig } from '@/core/config';
import type { IDownload } from '@/core/download';
import type { IHistory } from '@/core/history';
import type { ILocalMusic } from '@/core/localMusic';
import type {
    AutoSourceMatch,
    IPlayer,
    ReplaceQueueItemResult,
} from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { IPluginManager } from '@/core/plugin';
import type { MusicItem } from '@/types';

/** 修复歌曲源时的替换单位：旧快照按 from 定位，换成 item（身份与元数据可随音源改变） */
export interface SourceReplacement {
    from: MusicItem;
    item: MusicItem;
}

/** 修复结果：检查了多少首在线歌曲、替换成功多少、需要修复但没匹配到多少 */
export interface SourceRepairResult {
    readonly checked: number;
    readonly repaired: number;
    readonly failed: number;
    /** 命中了试听 / 无 VIP 限制候选、但没有可用候选可替换的曲数 */
    readonly restricted: number;
    /** 被用户取消提前收尾；已匹配的批次仍已写回 */
    readonly aborted: boolean;
}

/** 修复进度：total 为 null 表示还在读取歌单，processed 为已处理完的在线曲数 */
export interface SourceRepairProgress {
    readonly processed: number;
    readonly total: number | null;
}

/** 单轮修复的观察与取消选项 */
export interface SourceRepairOptions {
    onProgress?(progress: SourceRepairProgress): void;
}

/** 手动换源成功后的落点：队列 / 歌单 / 历史各改了什么，未命中任何容器时直接播放 */
export interface ManualSourceResult {
    /** 队列内的替换结果；absent 表示这首歌本来就不在队列 */
    readonly queue: ReplaceQueueItemResult;
    /** 替换到的本地歌单数（含「我喜欢」） */
    readonly playlists: number;
    /** 历史里是否有这条记录并已替换 */
    readonly history: boolean;
    /** 三个容器都没命中，已把新音源直接加入队列播放 */
    readonly started: boolean;
}

/** 手动换源结果：失败分支都未改任何数据 */
export type ManualSourceOutcome =
    | { readonly status: 'ok'; readonly result: ManualSourceResult }
    /** 候选在所有音质档都取不到可访问的 URL */
    | { readonly status: 'noSource' }
    /** 候选可达但命中 VIP / 试听限制，未替换原歌 */
    | { readonly status: 'restricted' }
    /** 新身份已经在播放队列里，继续换会出现两个同身份条目 */
    | { readonly status: 'conflict' }
    /** 选的就是当前音源本身 */
    | { readonly status: 'sameSource' };

/** 修复歌曲源端口：命令式一次性任务，UI 只关心结果与是否在跑 */
export interface ISourceRepair {
    /**
     * 修复某个本地歌单：先按用户勾选的优先来源搜索（本地 / 插件），
     * 都找不到时再在其余已启用插件里兜底；
     * 匹配成功后原位替换音源，保留原曲的歌名 / 歌手，专辑 / 封面 / 时长等改用命中曲的元数据
     *
     * @param preferredPlatforms 优先来源平台 ID（含本地 wire 值）；不传 / 传空数组时保持本地优先、插件顺序兜底
     * @param options 进度回调；取消走 cancelRepair(playlistId)
     */
    repairLocalPlaylist(
        playlistId: string,
        preferredPlatforms?: readonly string[],
        options?: SourceRepairOptions,
    ): Promise<SourceRepairResult>;
    /** 取消该歌单在跑的一轮修复；已匹配的批次照常写回，结果带 aborted 标记 */
    cancelRepair(playlistId: string): void;
    /** 该歌单是否已有一轮修复在跑（防重复点击） */
    isRepairing(playlistId: string): boolean;
    /**
     * 手动换源：为 target 采用候选 candidate 的音源
     *
     * 候选经与播放同一套规则取源并做可达性探测，通过后保留 target 的歌名 / 歌手，
     * 音源身份与专辑 / 封面 / 时长等元数据改用 candidate，并一次写入队列、收藏与全部本地歌单、历史；
     * 新身份与队列冲突时整体不写
     */
    replaceWithCandidate(
        target: MusicItem,
        candidate: MusicItem,
    ): Promise<ManualSourceOutcome>;
    /**
     * 自动换源查询：来源不可用时在本地库 / 已启用插件里找匹配的可播替代源；
     * 匹配规则为标题剥离括号后归一 + 歌手归一全等、双方有效时长 ±5 秒（缺失 / 异常忽略）。
     * 命中后同步把歌单与历史里的 target 换到新条目；队列写回由播放器按冲突检查处理。
     * 队列里新身份已存在其它位置（冲突）或没找到可用源时返回 null
     */
    findAutoSource(target: MusicItem): Promise<AutoSourceMatch | null>;
}

/** 修复歌曲源的构造依赖：各类写回、插件搜索、本地库与下载记录、音质偏好 */
export interface SourceRepairDeps {
    playlist: Pick<
        IPlaylist,
        | 'loadLocalPlaylist'
        | 'replaceLocalPlaylistMusic'
        | 'replaceMusicEverywhere'
    >;
    plugins: Pick<
        IPluginManager,
        'getSearchablePlugins' | 'pickSourcePlugin' | 'isEnabled'
    > &
        Partial<
            Pick<
                IPluginManager,
                'isTrialObserved' | 'normalizePlatform'
            >
        >;
    localMusic: Pick<ILocalMusic, 'getMusicList'>;
    downloads: Pick<IDownload, 'listDownloaded'>;
    config: Pick<IConfig, 'get'>;
    player: Pick<IPlayer, 'getQueue' | 'replaceQueueItem' | 'play'>;
    history: Pick<IHistory, 'getHistory' | 'replace'>;
    /** 全部候选均为 VIP / 试听时的用户提示（由组合根注入） */
    notifyRestricted?: () => void;
}
