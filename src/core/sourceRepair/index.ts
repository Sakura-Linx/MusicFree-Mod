/**
 * 修复歌曲源：为歌单里取不到播放地址的在线歌曲重新匹配音源
 *
 * 顺序严格按「本地优先」：先在本机扫描库与已下载文件里按歌名 / 歌手 / 时长找；
 * 本地没有，再在其它已启用插件上搜索。网络候选必须通过一次真实 HTTP 探测才算有效，
 * 避免把插件返回的死链写回歌单。替换时保留目标曲的歌名 / 歌手展示，音源身份与
 * 专辑 / 封面 / 时长等元数据改用命中的曲目。
 */
import { withTimeout } from '@/infra/timer';
import {
    isLocalPlatform,
    isSameMediaRef,
    LOCAL_MEDIA_PLATFORM,
    QUALITY_KEYS,
} from '@/utils/media';
import {
    detectMetadataAccess,
    isBlockedAccess,
    mergeAccess,
} from '@/utils/mediaAccess';

import {
    hasAutoSourceConflict,
    replaceHistoryItem,
    resolveAutoSource,
} from './autoSource';
import {
    collectLocalCandidates,
    indexLocalCandidates,
} from './localCandidates';
import {
    matchesAutoSourceTarget,
    matchesRepairTarget,
    stripTitleBrackets,
} from './match';
import {
    findLocalMatch,
    hasEmbeddedSource,
    localSourceUrl,
    withLocalSource,
    withNetworkSource,
} from './replacement';
import {
    searchPlayableConcurrently,
    searchPlayableOnPlugin,
} from './search';
import {
    findPlayableSource,
    GET_SOURCE_TIMEOUT_MS,
} from './sourceAccess';

import type { LocalCandidate } from './replacement';
import type { SourceAttemptResult } from './sourceAccess';
import type {
    ISourceRepair,
    ManualSourceOutcome,
    SourceRepairDeps,
    SourceRepairOptions,
    SourceRepairResult,
    SourceReplacement,
} from './types';
import type { AutoSourceMatch } from '@/core/player';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, QualityKey } from '@/types';

/** 每批写回的替换数：整张歌单攒着会把全部替换快照同时留在内存 */
const REPLACE_BATCH_SIZE = 100;

interface MatchResult {
    item: MusicItem | null;
    restricted: boolean;
}

export class SourceRepair implements ISourceRepair {
    readonly #playlist: SourceRepairDeps['playlist'];
    readonly #plugins: SourceRepairDeps['plugins'];
    readonly #localMusic: SourceRepairDeps['localMusic'];
    readonly #downloads: SourceRepairDeps['downloads'];
    readonly #config: SourceRepairDeps['config'];
    readonly #player: SourceRepairDeps['player'];
    readonly #history: SourceRepairDeps['history'];
    readonly #notifyRestricted?: () => void;
    /** 每个歌单在途的那一轮：重复触发复用同一 promise，避免并发写同一歌单 */
    readonly #running = new Map<
        string,
        { promise: Promise<SourceRepairResult>; controller: AbortController }
    >();

    constructor(deps: SourceRepairDeps) {
        this.#playlist = deps.playlist;
        this.#plugins = deps.plugins;
        this.#localMusic = deps.localMusic;
        this.#downloads = deps.downloads;
        this.#config = deps.config;
        this.#player = deps.player;
        this.#history = deps.history;
        this.#notifyRestricted = deps.notifyRestricted;
    }

    isRepairing(playlistId: string): boolean {
        return this.#running.has(playlistId);
    }

    repairLocalPlaylist(
        playlistId: string,
        preferredPlatforms?: readonly string[],
        options?: SourceRepairOptions,
    ): Promise<SourceRepairResult> {
        const existing = this.#running.get(playlistId);
        if (existing) {
            return existing.promise;
        }
        const controller = new AbortController();
        const task = this.#repair(
            playlistId,
            preferredPlatforms,
            controller.signal,
            options?.onProgress,
        ).finally(() => {
            this.#running.delete(playlistId);
        });
        this.#running.set(playlistId, { promise: task, controller });
        return task;
    }

    cancelRepair(playlistId: string): void {
        this.#running.get(playlistId)?.controller.abort();
    }

    async replaceWithCandidate(
        target: MusicItem,
        candidate: MusicItem,
    ): Promise<ManualSourceOutcome> {
        const localUrl = localSourceUrl(candidate);
        const sameRef = isSameMediaRef(target, candidate);
        if (sameRef) {
            const targetUrl =
                typeof target.url === 'string' ? target.url.trim() : '';
            if (localUrl === null || targetUrl === localUrl) {
                return { status: 'sameSource' };
            }
        }
        // 只有目标曲在队列里时才需要防重复成员：新身份已在队列其它位置就注定写不进去
        if (
            hasAutoSourceConflict(
                this.#player.getQueue(),
                target,
                candidate,
            )
        ) {
            return { status: 'conflict' };
        }
        let item: MusicItem;
        if (localUrl !== null) {
            item = withLocalSource(target, { item: candidate, url: localUrl });
        } else {
            const plugin = this.#plugins.pickSourcePlugin(candidate);
            if (!plugin?.supportedMethods.has('getMediaSource')) {
                return { status: 'noSource' };
            }
            const attempt = await findPlayableSource(
                plugin,
                candidate,
                this.#qualityOrder(),
                undefined,
                this.#trialObserved(plugin.platform),
            );
            if (!attempt.match) {
                return {
                    status: attempt.restricted ? 'restricted' : 'noSource',
                };
            }
            item = withNetworkSource(target, attempt.match);
        }
        const queue = await this.#player.replaceQueueItem(target, item);
        // 取源期间队列可能被别的操作改动（外部点播等）：以实际写入结果为准
        if (queue === 'conflict') {
            return { status: 'conflict' };
        }
        const playlists = await this.#playlist
            .replaceMusicEverywhere(target, item)
            .catch(() => 0);
        const history = replaceHistoryItem(this.#history, target, item);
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

    async findAutoSource(target: MusicItem): Promise<AutoSourceMatch | null> {
        return resolveAutoSource(target, {
            localIndex: this.#buildLocalIndex(),
            quality: this.#preferredQuality(),
            plugins: this.#plugins.getSearchablePlugins('music'),
            isEnabled: platform => this.#plugins.isEnabled(platform),
            searchOnPlugin: (plugin, item, query) =>
                this.#searchPlugin(
                    plugin,
                    item,
                    query,
                    matchesAutoSourceTarget,
                    undefined,
                ),
            queue: this.#player.getQueue(),
            replaceMusicEverywhere: (from, to) =>
                this.#playlist.replaceMusicEverywhere(from, to).catch(() => 0),
            replaceHistory: (from, to) =>
                replaceHistoryItem(this.#history, from, to),
            onRestricted: this.#notifyRestricted,
            normalizePlatform: platform => this.#normalizePlatform(platform),
        });
    }

    async #repair(
        playlistId: string,
        preferredPlatforms: readonly string[] | undefined,
        signal: AbortSignal,
        onProgress: SourceRepairOptions['onProgress'],
    ): Promise<SourceRepairResult> {
        onProgress?.({ processed: 0, total: null });
        const detail = await this.#playlist.loadLocalPlaylist(playlistId);
        if (!detail) {
            return {
                checked: 0,
                repaired: 0,
                failed: 0,
                restricted: 0,
                aborted: false,
            };
        }
        const online = detail.musicList.filter(
            item => !isLocalPlatform(item.platform),
        );
        onProgress?.({ processed: 0, total: online.length });
        if (signal.aborted) {
            return {
                checked: 0,
                repaired: 0,
                failed: 0,
                restricted: 0,
                aborted: true,
            };
        }
        const localIndex = this.#buildLocalIndex();
        const preferred = new Set(preferredPlatforms ?? []);
        let batch: SourceReplacement[] = [];
        let repaired = 0;
        let failed = 0;
        let restricted = 0;
        let processed = 0;
        let aborted = false;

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
            if (signal.aborted) {
                aborted = true;
                break;
            }
            let playable = false;
            let replacement: SourceReplacement | null = null;
            let restrictedHit = false;
            try {
                playable = await this.#isCurrentlyPlayable(item, signal);
                if (!playable && !signal.aborted) {
                    const matched = await this.#matchSource(
                        item,
                        localIndex,
                        preferred,
                        signal,
                    );
                    replacement = matched.item
                        ? { from: item, item: matched.item }
                        : null;
                    restrictedHit = matched.item === null && matched.restricted;
                }
            } catch {
                // 单首匹配异常只算这一首没修成，不中断整张歌单
                replacement = null;
            }
            // 取消后当前这首不计已处理也不计失败；已攒下的批次仍照常写回
            if (signal.aborted) {
                aborted = true;
                break;
            }
            if (!playable) {
                if (!replacement) {
                    failed += 1;
                    if (restrictedHit) {
                        restricted += 1;
                    }
                } else {
                    batch.push(replacement);
                    if (batch.length >= REPLACE_BATCH_SIZE) {
                        await flush();
                    }
                }
            }
            processed += 1;
            onProgress?.({ processed, total: online.length });
        }
        await flush();
        if (restricted > 0) {
            this.#notifyRestricted?.();
        }

        return {
            checked: processed,
            repaired,
            failed,
            restricted,
            aborted,
        };
    }

    /** 本机扫描库 + 已下载文件按标题建索引（同一标题下再逐条比歌手与时长） */
    #buildLocalIndex(): Map<string, LocalCandidate[]> {
        return indexLocalCandidates(
            collectLocalCandidates(
                this.#localMusic.getMusicList(),
                this.#downloads.listDownloaded(),
            ),
        );
    }

    /**
     * 当前音源还算不算能播：插件能给出非空 URL，或条目自带内嵌音源 / 直链
     * 这里不探测 URL（探测只用于新匹配到的网络候选）；插件正常返回即视为可用，
     * 否则每首歌都要多打一次 HTTP，整张歌单会慢到不可用
     */
    async #isCurrentlyPlayable(
        item: MusicItem,
        signal: AbortSignal,
    ): Promise<boolean> {
        const plugin = this.#plugins.pickSourcePlugin(item);
        if (plugin?.supportedMethods.has('getMediaSource')) {
            const source = await withTimeout(
                plugin.methods.getMediaSource(item, this.#preferredQuality()),
                GET_SOURCE_TIMEOUT_MS,
                { signal },
            ).catch(() => null);
            if (typeof source?.url === 'string' && source.url.trim()) {
                const access = mergeAccess(
                    detectMetadataAccess(source, item),
                    this.#trialObserved(plugin.platform)
                        ? { vip: false, trial: true }
                        : { vip: false, trial: false },
                );
                if (!isBlockedAccess(access)) {
                    return true;
                }
            }
        }
        return hasEmbeddedSource(item);
    }

    /**
     * 按优先来源找音源：先在勾选的来源里找（本地优先，勾选插件并行），
     * 都不命中再走兜底（本地排最前，其余插件按现有顺序串行）
     * 命中受限候选（VIP / 试听）时跳过继续下一个，全部受限时返回 restricted 标记
     */
    async #matchSource(
        item: MusicItem,
        localIndex: Map<string, LocalCandidate[]>,
        preferred: ReadonlySet<string>,
        signal: AbortSignal,
    ): Promise<MatchResult> {
        const query = stripTitleBrackets(item.title);
        const plugins = this.#searchablePluginsFor(item);
        const preferredKeys = new Set(
            [...preferred].map(platform => this.#normalizePlatform(platform)),
        );
        const itemKey = this.#normalizePlatform(item.platform);
        const preferredPlugins = plugins.filter(plugin => {
            const key = this.#normalizePlatform(plugin.platform);
            return key !== itemKey && preferredKeys.has(key);
        });
        const fallbackPlugins = plugins.filter(
            plugin => !preferredPlugins.includes(plugin),
        );
        const localPreferred = preferred.has(LOCAL_MEDIA_PLATFORM);
        const options = {
            qualityOrder: this.#qualityOrder(),
            trialObserved: (platform: string) =>
                this.#trialObserved(platform),
        };
        let restricted = false;

        if (localPreferred) {
            const local = findLocalMatch(item, localIndex);
            if (local) {
                return { item: withLocalSource(item, local), restricted: false };
            }
        }

        if (query && preferredPlugins.length > 0) {
            const attempt = await searchPlayableConcurrently(
                preferredPlugins,
                item,
                query,
                signal,
                matchesRepairTarget,
                options,
            );
            if (attempt.match) {
                return {
                    item: withNetworkSource(item, attempt.match),
                    restricted: false,
                };
            }
            restricted ||= attempt.restricted;
        }
        if (signal.aborted) {
            return { item: null, restricted };
        }

        // 兜底阶段：本地没有网络成本，排在最前
        if (!localPreferred) {
            const local = findLocalMatch(item, localIndex);
            if (local) {
                return { item: withLocalSource(item, local), restricted: false };
            }
        }

        // 兜底按插件顺序串行，避免同时向十几个插件发请求
        if (query) {
            for (const plugin of fallbackPlugins) {
                if (signal.aborted) {
                    return { item: null, restricted };
                }
                const attempt = await this.#searchPlugin(
                    plugin,
                    item,
                    query,
                    matchesRepairTarget,
                    signal,
                );
                if (attempt.match) {
                    return {
                        item: withNetworkSource(item, attempt.match),
                        restricted: false,
                    };
                }
                restricted ||= attempt.restricted;
            }
        }

        return { item: null, restricted };
    }

    /** 可参与修复搜索的其它已启用插件（排除歌曲自身来源与同平台别名） */
    #searchablePluginsFor(item: MusicItem): Plugin[] {
        const itemKey = this.#normalizePlatform(item.platform);
        return this.#plugins
            .getSearchablePlugins('music')
            .filter(
                plugin =>
                    plugin.supportedMethods.has('getMediaSource') &&
                    this.#normalizePlatform(plugin.platform) !== itemKey,
            );
    }

    #searchPlugin(
        plugin: Plugin,
        target: MusicItem,
        query: string,
        matches: (target: MusicItem, candidate: MusicItem) => boolean,
        signal?: AbortSignal,
    ): Promise<SourceAttemptResult> {
        return searchPlayableOnPlugin(
            plugin,
            target,
            query,
            signal,
            matches,
            {
                qualityOrder: this.#qualityOrder(),
                trialObserved: (platform: string) =>
                    this.#trialObserved(platform),
            },
        );
    }

    #trialObserved(platform: string): boolean {
        return this.#plugins.isTrialObserved?.(platform) ?? false;
    }

    #normalizePlatform(platform: string): string {
        return (
            this.#plugins.normalizePlatform?.(platform) ??
            platform.trim().toLowerCase()
        );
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
    SourceRepairOptions,
    SourceRepairProgress,
    SourceRepairResult,
    SourceReplacement,
} from './types';
export { candidateRank, compareCandidates } from './candidates';
export type { RankedCandidate } from './candidates';
export {
    collectLocalCandidates,
    searchLocalCandidates,
} from './localCandidates';
export type { LocalCandidate } from './replacement';
export {
    getPreferredRepairSources,
    getPreferredSourceSearchPlatforms,
    setPreferredRepairSources,
    setPreferredSourceSearchPlatforms,
} from './preferences';
