/**
 * 修复歌曲源：为歌单里取不到播放地址的在线歌曲重新匹配音源
 *
 * 顺序严格按「本地优先」：先在本机扫描库与已下载文件里按歌名 / 歌手 / 时长找；
 * 本地没有，再在其它已启用插件上搜索。网络候选必须通过一次真实 HTTP 探测才算有效，
 * 避免把插件返回的死链写回歌单。替换时保留目标曲的歌名 / 歌手展示，音源身份与
 * 专辑 / 封面 / 时长等元数据改用命中的曲目。
 */
import { probeHttpSource } from '@/infra/httpProbe';
import { withTimeout } from '@/infra/timer';
import {
    isLocalPlatform,
    isSameMediaRef,
    LOCAL_MEDIA_PLATFORM,
    localPathToUri,
    QUALITY_KEYS,
    uriToLocalPath,
} from '@/utils/media';

import {
    durationDistance,
    matchesRepairTarget,
    normalizeRepairTitle,
    stripTitleBrackets,
} from './match';

import type {
    ISourceRepair,
    ManualSourceOutcome,
    SourceRepairDeps,
    SourceRepairResult,
    SourceReplacement,
} from './types';
import type { Plugin } from '@/core/plugin';
import type { MediaSource, MusicItem, QualityKey } from '@/types';

/** 单次插件搜索超时（毫秒） */
const SEARCH_TIMEOUT_MS = 8000;

/** 单次 getMediaSource 超时（毫秒） */
const GET_SOURCE_TIMEOUT_MS = 10000;

/** 每个插件最多尝试的匹配候选数（严格匹配后通常只有一两条） */
const MAX_CANDIDATES = 3;

/** 每批写回的替换数：整张歌单攒着会把全部替换快照同时留在内存 */
const REPLACE_BATCH_SIZE = 100;

/** 本地文件候选：文件对应的曲目快照 + 可直接播放的 url */
interface LocalCandidate {
    item: MusicItem;
    url: string;
}

/** 网络匹配结果：命中曲目 + 已探测可播的音源 */
interface NetworkMatch {
    item: MusicItem;
    source: MediaSource;
    quality: QualityKey;
}

export class SourceRepair implements ISourceRepair {
    readonly #playlist: SourceRepairDeps['playlist'];
    readonly #plugins: SourceRepairDeps['plugins'];
    readonly #localMusic: SourceRepairDeps['localMusic'];
    readonly #downloads: SourceRepairDeps['downloads'];
    readonly #config: SourceRepairDeps['config'];
    readonly #player: SourceRepairDeps['player'];
    readonly #history: SourceRepairDeps['history'];
    /** 每个歌单在途的那一轮：重复触发复用同一 promise，避免并发写同一歌单 */
    readonly #running = new Map<string, Promise<SourceRepairResult>>();

    constructor(deps: SourceRepairDeps) {
        this.#playlist = deps.playlist;
        this.#plugins = deps.plugins;
        this.#localMusic = deps.localMusic;
        this.#downloads = deps.downloads;
        this.#config = deps.config;
        this.#player = deps.player;
        this.#history = deps.history;
    }

    isRepairing(playlistId: string): boolean {
        return this.#running.has(playlistId);
    }

    repairLocalPlaylist(
        playlistId: string,
        preferredPlatforms?: readonly string[],
    ): Promise<SourceRepairResult> {
        const existing = this.#running.get(playlistId);
        if (existing) {
            return existing;
        }
        const task = this.#repair(playlistId, preferredPlatforms).finally(() => {
            this.#running.delete(playlistId);
        });
        this.#running.set(playlistId, task);
        return task;
    }

    async replaceWithCandidate(
        target: MusicItem,
        candidate: MusicItem,
    ): Promise<ManualSourceOutcome> {
        if (isSameMediaRef(target, candidate)) {
            return { status: 'sameSource' };
        }
        // 只有目标曲在队列里时才需要防重复成员：新身份已在队列其它位置就注定写不进去
        const currentQueue = this.#player.getQueue();
        const inQueue = currentQueue.some(item => isSameMediaRef(item, target));
        const conflict =
            inQueue &&
            currentQueue.some(item => isSameMediaRef(item, candidate));
        if (conflict) {
            return { status: 'conflict' };
        }
        const plugin = this.#plugins.pickSourcePlugin(candidate);
        if (!plugin?.supportedMethods.has('getMediaSource')) {
            return { status: 'noSource' };
        }
        const match = await this.#playableSource(plugin, candidate);
        if (!match) {
            return { status: 'noSource' };
        }
        const item = withNetworkSource(target, match);
        const queue = await this.#player.replaceQueueItem(target, item);
        // 取源期间队列可能被别的操作改动（外部点播等）：以实际写入结果为准
        if (queue === 'conflict') {
            return { status: 'conflict' };
        }
        const playlists = await this.#playlist
            .replaceMusicEverywhere(target, item)
            .catch(() => 0);
        const history = this.#replaceInHistory(target, item);
        // 三个容器都没有这首歌（例如搜索结果里点开的）：直接把新音源播起来，别让点选落空
        const started = queue === 'absent' && playlists === 0 && !history;
        if (started) {
            await this.#player.play(item);
        }
        return {
            status: 'ok',
            result: { queue, playlists, history, started },
        };
    }

    async #repair(
        playlistId: string,
        preferredPlatforms?: readonly string[],
    ): Promise<SourceRepairResult> {
        const detail = await this.#playlist.loadLocalPlaylist(playlistId);
        if (!detail) {
            return { checked: 0, repaired: 0, failed: 0 };
        }
        const online = detail.musicList.filter(
            item => !isLocalPlatform(item.platform),
        );
        const localIndex = this.#buildLocalIndex();
        const preferred = new Set(preferredPlatforms ?? []);
        let batch: SourceReplacement[] = [];
        let repaired = 0;
        let failed = 0;

        // 写盘在调用方的 try 之外：替换本身失败必须向上抛，不能被当成单首匹配失败吞掉
        const flush = async (): Promise<void> => {
            if (batch.length === 0) {
                return;
            }
            const current = batch;
            batch = [];
            const written = await this.#playlist.replaceLocalPlaylistMusic(
                playlistId,
                current,
            );
            repaired += written;
            // 撞身份被跳过的那部分也算没修成，不能谎报成功
            failed += current.length - written;
        };

        for (const item of online) {
            let playable = false;
            let replacement: SourceReplacement | null = null;
            try {
                playable = await this.#isCurrentlyPlayable(item);
                if (!playable) {
                    const matched = await this.#matchSource(
                        item,
                        localIndex,
                        preferred,
                    );
                    replacement = matched
                        ? { from: item, item: matched }
                        : null;
                }
            } catch {
                // 单首匹配异常只算这一首没修成，不中断整张歌单
                replacement = null;
            }
            if (playable) {
                continue;
            }
            if (!replacement) {
                failed += 1;
                continue;
            }
            batch.push(replacement);
            if (batch.length >= REPLACE_BATCH_SIZE) {
                await flush();
            }
        }
        await flush();

        return {
            checked: online.length,
            repaired,
            failed,
        };
    }

    /** 本机扫描库 + 已下载文件按标题建索引（同一标题下再逐条比歌手与时长） */
    #buildLocalIndex(): Map<string, LocalCandidate[]> {
        const byTitle = new Map<string, LocalCandidate[]>();
        const seenUrls = new Set<string>();
        const add = (item: MusicItem, url: string): void => {
            if (!url || seenUrls.has(url)) {
                return;
            }
            const title = normalizeRepairTitle(item.title);
            if (!title) {
                return;
            }
            const list = byTitle.get(title);
            if (list) {
                list.push({ item, url });
            } else {
                byTitle.set(title, [{ item, url }]);
            }
            seenUrls.add(url);
        };

        for (const item of this.#localMusic.getMusicList()) {
            const url =
                typeof item.url === 'string' && item.url.trim()
                    ? item.url
                    : uriToLocalPath(item.url ?? '');
            add(item, url);
        }
        for (const entry of this.#downloads.listDownloaded()) {
            add(entry.item as MusicItem, localPathToUri(entry.file.path));
        }
        return byTitle;
    }

    /**
     * 当前音源还算不算能播：插件能给出非空 URL，或条目自带内嵌音源 / 直链
     * 这里不探测 URL（探测只用于新匹配到的网络候选）；插件正常返回即视为可用，
     * 否则每首歌都要多打一次 HTTP，整张歌单会慢到不可用
     */
    async #isCurrentlyPlayable(item: MusicItem): Promise<boolean> {
        const plugin = this.#plugins.pickSourcePlugin(item);
        if (plugin?.supportedMethods.has('getMediaSource')) {
            const source = await withTimeout(
                plugin.methods.getMediaSource(item, this.#preferredQuality()),
                GET_SOURCE_TIMEOUT_MS,
            ).catch(() => null);
            if (typeof source?.url === 'string' && source.url.trim()) {
                return true;
            }
        }
        return hasEmbeddedSource(item);
    }

    /**
     * 按优先来源找音源：先在勾选的来源里找（本地优先，勾选插件并行），
     * 都不命中再走兜底（本地排最前，其余插件按现有顺序串行）
     * preferred 里的平台 ID 已经由调用方按当前可用来源过滤过，未知值不会走到这里
     */
    async #matchSource(
        item: MusicItem,
        localIndex: Map<string, LocalCandidate[]>,
        preferred: ReadonlySet<string>,
    ): Promise<MusicItem | null> {
        const query = stripTitleBrackets(item.title);
        const plugins = this.#searchablePluginsFor(item);
        const preferredPlugins = plugins.filter(plugin =>
            preferred.has(plugin.platform),
        );
        const fallbackPlugins = plugins.filter(
            plugin => !preferred.has(plugin.platform),
        );
        const localPreferred = preferred.has(LOCAL_MEDIA_PLATFORM);

        if (localPreferred) {
            const local = findLocalMatch(item, localIndex);
            if (local) {
                return withLocalSource(item, local);
            }
        }

        if (query && preferredPlugins.length > 0) {
            const match = await this.#searchConcurrently(
                item,
                preferredPlugins,
                query,
            );
            if (match) {
                return withNetworkSource(item, match);
            }
        }

        // 兜底阶段：本地没有网络成本，排在最前
        if (!localPreferred) {
            const local = findLocalMatch(item, localIndex);
            if (local) {
                return withLocalSource(item, local);
            }
        }

        // 兜底按插件顺序串行，避免同时向十几个插件发请求
        if (query) {
            for (const plugin of fallbackPlugins) {
                const match = await this.#searchOnPlugin(plugin, item, query);
                if (match) {
                    return withNetworkSource(item, match);
                }
            }
        }

        return null;
    }

    /** 可参与修复搜索的其它已启用插件（排除歌曲自身来源） */
    #searchablePluginsFor(item: MusicItem): Plugin[] {
        return this.#plugins
            .getSearchablePlugins('music')
            .filter(
                plugin =>
                    plugin.platform !== item.platform &&
                    plugin.supportedMethods.has('getMediaSource'),
            );
    }

    /**
     * 优先阶段并行搜索：谁先给出有效可播结果就用谁
     * 不用 Promise.any——它把 null 也当成功；这里全部无果才 resolve null
     */
    #searchConcurrently(
        item: MusicItem,
        plugins: readonly Plugin[],
        query: string,
    ): Promise<NetworkMatch | null> {
        if (plugins.length === 0) {
            return Promise.resolve(null);
        }
        return new Promise(resolve => {
            let settled = false;
            let remaining = plugins.length;
            for (const plugin of plugins) {
                const done = (match: NetworkMatch | null): void => {
                    if (settled) {
                        return;
                    }
                    if (match) {
                        settled = true;
                        resolve(match);
                        return;
                    }
                    remaining -= 1;
                    if (remaining === 0) {
                        settled = true;
                        resolve(null);
                    }
                };
                // #searchOnPlugin 内部已吞掉搜索 / 取源异常；这里仍兜一层，防止 rejected promise 卡死等全部返回
                this.#searchOnPlugin(plugin, item, query).then(done, () =>
                    done(null),
                );
            }
        });
    }

    async #searchOnPlugin(
        plugin: Plugin,
        target: MusicItem,
        query: string,
    ): Promise<NetworkMatch | null> {
        const result = await withTimeout(
            plugin.methods.search(query, 1, 'music'),
            SEARCH_TIMEOUT_MS,
        ).catch(() => null);
        const candidates = (result?.data ?? [])
            .filter(candidate => matchesRepairTarget(target, candidate))
            .sort((a, b) => durationDistance(target, a) - durationDistance(target, b))
            .slice(0, MAX_CANDIDATES);
        for (const candidate of candidates) {
            const match = await this.#playableSource(plugin, candidate);
            if (match) {
                return match;
            }
        }
        return null;
    }

    /** 按音质顺序向插件取源，逐个探测；首个真实可访问的 URL 胜出 */
    async #playableSource(
        plugin: Plugin,
        item: MusicItem,
    ): Promise<NetworkMatch | null> {
        for (const quality of this.#qualityOrder()) {
            const source = await withTimeout(
                plugin.methods.getMediaSource(item, quality),
                GET_SOURCE_TIMEOUT_MS,
            ).catch(() => null);
            if (!source) {
                continue;
            }
            const url =
                typeof source.url === 'string' ? source.url.trim() : '';
            if (!/^https?:\/\//i.test(url)) {
                continue;
            }
            const headers = sourceHeaders(source);
            if (await probeHttpSource(url, headers)) {
                return {
                    item,
                    source: { ...source, url },
                    quality: source.quality ?? quality,
                };
            }
        }
        return null;
    }

    /**
     * 历史里若存在这条记录则原位换成新快照；历史按 platform+id 去重，最多命中一条
     * 返回是否改过，供「三处都没命中」判断
     */
    #replaceInHistory(target: MusicItem, item: MusicItem): boolean {
        const current = this.#history.getHistory();
        let changed = false;
        const next = current.map(entry => {
            if (!isSameMediaRef(entry, target)) {
                return entry;
            }
            changed = true;
            return item;
        });
        if (changed) {
            this.#history.replace(next);
        }
        return changed;
    }

    #preferredQuality(): QualityKey {
        return this.#config.get('basic.defaultPlayQuality') ?? 'standard';
    }

    /** 首选音质在前，其余按 utils 的音质排位补足（低档往往更容易拿到） */
    #qualityOrder(): QualityKey[] {
        const preferred = this.#preferredQuality();
        return [
            preferred,
            ...QUALITY_KEYS.filter(quality => quality !== preferred),
        ];
    }
}

/** 在本地索引里找严格匹配；同时命中多条时取时长最接近的 */
function findLocalMatch(
    target: MusicItem,
    index: Map<string, LocalCandidate[]>,
): LocalCandidate | undefined {
    const list = index.get(normalizeRepairTitle(target.title));
    if (!list) {
        return undefined;
    }
    let best: LocalCandidate | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of list) {
        if (!matchesRepairTarget(target, candidate.item)) {
            continue;
        }
        const distance = durationDistance(target, candidate.item);
        if (distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

/** 命中曲字段有值就用它，空串 / 缺省回退目标曲 */
function textOrFallback(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim() !== ''
        ? value
        : fallback;
}

/** 命中曲时长有效才采用，缺失 / 非正数回退目标曲 */
function durationOrFallback(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : fallback;
}

/**
 * 把命中曲的完整元数据并回原曲：platform / id、专辑、封面、时长等以命中曲为准；
 * 歌名 / 歌手 / 别名保留原曲——批量匹配会剥离括号，命中可能只是同名的另一个版本。
 * 命中曲缺字段时回退原值，避免插件返回空串把已有信息清掉。
 */
function withMatchedMetadata(target: MusicItem, matched: MusicItem): MusicItem {
    return {
        ...target,
        ...matched,
        title: target.title,
        artist: target.artist,
        alias: target.alias,
        album: textOrFallback(matched.album, target.album),
        artwork: textOrFallback(matched.artwork, target.artwork),
        duration: durationOrFallback(matched.duration, target.duration),
        lyric: matched.lyric ?? target.lyric,
        lrc: matched.lrc ?? target.lrc,
        rawLrc: matched.rawLrc ?? target.rawLrc,
    };
}

/** 本地命中：换成命中文件的身份、本地 url 与元数据，歌名 / 歌手仍用目标曲的 */
function withLocalSource(target: MusicItem, local: LocalCandidate): MusicItem {
    return {
        ...withMatchedMetadata(target, local.item),
        url: local.url,
        source: undefined,
        qualities: undefined,
    };
}

/** 网络命中：换成命中曲的身份、已验证的音源与元数据，歌名 / 歌手仍用目标曲的 */
function withNetworkSource(target: MusicItem, match: NetworkMatch): MusicItem {
    return {
        ...withMatchedMetadata(target, match.item),
        url: match.source.url,
        source: { [match.quality]: match.source },
        qualities: undefined,
    };
}

/** 条目自带的内嵌音源 / 静态直链（无需插件也能播） */
function hasEmbeddedSource(item: MusicItem): boolean {
    const urls = [
        item.url,
        ...Object.values(item.source ?? {}).map(source => source?.url),
        ...Object.values(item.qualities ?? {}).map(quality => quality?.url),
    ];
    return urls.some(url => typeof url === 'string' && url.trim() !== '');
}

/** MediaSource → 探测用 headers：插件 headers 原样带，userAgent 并入 UA */
function sourceHeaders(source: MediaSource): Record<string, string> | undefined {
    const headers: Record<string, string> = { ...(source.headers ?? {}) };
    if (
        typeof source.userAgent === 'string' &&
        source.userAgent &&
        !Object.keys(headers).some(key => key.toLowerCase() === 'user-agent')
    ) {
        headers['User-Agent'] = source.userAgent;
    }
    return Object.keys(headers).length > 0 ? headers : undefined;
}

/** 裸对象 live-binding；由 app/container 装配 */
export let sourceRepair: ISourceRepair;

/** 仅 app/container 调：装配 sourceRepair 单例 */
export function provideSourceRepair(instance: ISourceRepair): void {
    sourceRepair = instance;
}

export type {
    ISourceRepair,
    ManualSourceOutcome,
    ManualSourceResult,
    SourceRepairDeps,
    SourceRepairResult,
    SourceReplacement,
} from './types';
export { candidateRank, compareCandidates } from './candidates';
export type { RankedCandidate } from './candidates';
export {
    getPreferredRepairSources,
    setPreferredRepairSources,
} from './preferences';
