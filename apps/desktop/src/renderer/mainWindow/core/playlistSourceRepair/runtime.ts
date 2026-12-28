/**
 * 歌单批量修复的运行装配：本地/已下载索引、插件搜索与取源（全局并发限制 + 超时）、
 * 统一探测/批量写回，以及待检查歌曲统计与任务定义。
 */
import { LOCAL_PLUGIN_NAME, QUALITY_KEYS } from '@common/constant';
import { compositeKey } from '@common/mediaKey';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import type {
    IMusicItemSlim,
    IReplaceMusicSourceBatchResultItem,
    IReplaceMusicSourceParams,
} from '@appTypes/infra/playlist';
import appConfig from '@infra/appConfig/renderer';
import downloadManager from '@infra/downloadManager/renderer';
import fsUtil from '@infra/fsUtil/renderer';
import i18n from '@infra/i18n/renderer';
import localMusic from '@infra/localMusic/renderer';
import pluginManager from '@infra/pluginManager/renderer';
import playlistManager from '@infra/playlist/renderer';
import { DOWNLOADED_PLAYLIST_ID } from '@infra/playlist/common/constant';
import type { ISourceRepairPreferences } from '@renderer/common/kvStore';
import type { ISongTaskDefinition } from '../songTask/types';
import { createCallLimiter } from './limiter';
import {
    filterSourcePreferences,
    getSourceRepairPluginOptions,
    type ISourceRepairPluginOption,
} from './preference';
import { isRepairCandidate } from './targets';
import { runSourceRepairTask, SOURCE_REPAIR_BATCH_SIZE, type ISourceRepairTaskDeps } from './task';

export const SOURCE_REPAIR_PLUGIN_CONCURRENCY = 4;
export const SOURCE_REPAIR_PLUGIN_SEARCH_TIMEOUT_MS = 15000;
export const SOURCE_REPAIR_PLUGIN_SOURCE_TIMEOUT_MS = 30000;
export const SOURCE_REPAIR_PROBE_CONCURRENCY = 4;
export const SOURCE_REPAIR_PROBE_TIMEOUT_MS = 15000;

const pluginCallLimiter = createCallLimiter(SOURCE_REPAIR_PLUGIN_CONCURRENCY);
const probeLimiter = createCallLimiter(SOURCE_REPAIR_PROBE_CONCURRENCY);

export interface ISourceRepairPlan {
    preferences: ISourceRepairPreferences;
    includeLocal: boolean;
    checkedPlugins: ISourceRepairPluginOption[];
    fallbackPlugins: ISourceRepairPluginOption[];
}

/** 按当前可用插件再次过滤优先来源，并拆成勾选插件与未勾选兜底插件 */
export function buildSourceRepairPlan(preferences: ISourceRepairPreferences): ISourceRepairPlan {
    const options = getSourceRepairPluginOptions();
    const available = new Set(options.map((plugin) => plugin.hash));
    const filtered = filterSourcePreferences(preferences, available);
    const checked = new Set(filtered.pluginHashes);
    return {
        preferences: filtered,
        includeLocal: filtered.includeLocal,
        checkedPlugins: options.filter((plugin) => checked.has(plugin.hash)),
        fallbackPlugins: options.filter((plugin) => !checked.has(plugin.hash)),
    };
}

/** 本地音乐（含已扫描到的下载文件）与已下载索引，统一带上可探测的地址 */
export async function loadSourceRepairLocalCandidates(): Promise<IMusic.IMusicItem[]> {
    const byKey = new Map<string, IMusic.IMusicItem>();

    const put = (item: IMusic.IMusicItem) => {
        if (!item || typeof item.platform !== 'string' || item.platform === '') return;
        if (typeof item.id !== 'string' && typeof item.id !== 'number') return;
        const id = String(item.id);
        if (!id) return;
        const key = compositeKey(item.platform, id);
        if (!byKey.has(key)) byKey.set(key, item);
    };

    try {
        const items = await localMusic.getAllMusicItems();
        for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const localPath = typeof item.localPath === 'string' ? item.localPath : '';
            const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
            const url = rawUrl || (localPath ? fsUtil.addFileScheme(localPath) : '');
            if (!url) continue;
            if (item.platform === LOCAL_PLUGIN_NAME) {
                put({ ...item, url });
            } else {
                put({
                    ...item,
                    url,
                    ...(localPath ? { localPath } : {}),
                });
            }
        }
    } catch (error) {
        console.warn('[playlistSourceRepair] 读取本地音乐索引失败:', error);
    }

    try {
        const downloaded = await playlistManager.getPlaylistMusicList(DOWNLOADED_PLAYLIST_ID);
        for (const slim of downloaded) {
            const info = downloadManager.isDownloaded(slim);
            if (!info?.path) continue;
            const key = compositeKey(slim.platform, String(slim.id));
            if (byKey.has(key)) continue;
            put({
                ...(slim as unknown as IMusic.IMusicItem),
                url: fsUtil.addFileScheme(info.path),
                localPath: info.path,
            });
        }
    } catch (error) {
        console.warn('[playlistSourceRepair] 读取已下载歌曲索引失败:', error);
    }

    return Array.from(byKey.values());
}

/** 统计歌单里待修复的在线歌曲数量（按 100 首分批读取 raw，不常驻快照） */
export async function countSourceRepairCandidates(playlistId: string): Promise<number> {
    const slimList = await playlistManager.getPlaylistMusicList(playlistId);
    const seen = new Set<string>();
    let keys: IMedia.IMediaBase[] = [];
    let count = 0;

    const flush = async () => {
        if (keys.length === 0) return;
        const current = keys;
        keys = [];
        const raws = await playlistManager.getRawMusicItems(current);
        for (const raw of raws) {
            if (!raw || typeof raw !== 'object') continue;
            if (isRepairCandidate(raw as unknown as Record<string, unknown>)) count++;
        }
    };

    for (const item of slimList as IMusicItemSlim[]) {
        if (!item || item.platform === LOCAL_PLUGIN_NAME) continue;
        if (typeof item.platform !== 'string' || item.platform === '') continue;
        const id = item.id as unknown;
        if (typeof id !== 'string' && typeof id !== 'number') continue;
        if (String(id) === '') continue;
        const key = compositeKey(item.platform, String(id));
        if (seen.has(key)) continue;
        seen.add(key);
        keys.push({ platform: item.platform, id: String(id) });
        if (keys.length >= SOURCE_REPAIR_BATCH_SIZE) await flush();
    }
    await flush();
    return count;
}

function searchViaPlugin(hash: string, query: string): Promise<unknown> {
    return pluginCallLimiter(
        () =>
            pluginManager.callPluginMethod({
                hash,
                method: 'search',
                args: [query, 1, 'music'],
            }),
        SOURCE_REPAIR_PLUGIN_SEARCH_TIMEOUT_MS,
    );
}

function getMediaSourceViaPlugin(
    hash: string,
    musicItem: IMusic.IMusicItem,
): Promise<IGetMediaSourceResult | null> {
    const quality = appConfig.getConfigByKey('playMusic.defaultQuality') ?? 'standard';
    const qualityFallbackOrder =
        appConfig.getConfigByKey('playMusic.whenQualityMissing') === 'higher' ? 'higher' : 'lower';
    return pluginCallLimiter(
        () =>
            pluginManager.adapters.getMediaSource({
                hash,
                musicItem,
                quality,
                qualityOrder: QUALITY_KEYS,
                qualityFallbackOrder,
            }),
        SOURCE_REPAIR_PLUGIN_SOURCE_TIMEOUT_MS,
    );
}

function probeViaPlaylist(url: string): Promise<void> {
    return probeLimiter(
        () => playlistManager.probeMusicSource(url),
        SOURCE_REPAIR_PROBE_TIMEOUT_MS,
    );
}

function replaceBatchViaPlaylist(
    params: IReplaceMusicSourceParams[],
): Promise<IReplaceMusicSourceBatchResultItem[]> {
    return playlistManager.replaceMusicSourceBatch(params);
}

function buildTaskDeps(playlistId: string, plan: ISourceRepairPlan): ISourceRepairTaskDeps {
    return {
        playlistId,
        includeLocal: plan.includeLocal,
        checkedPlugins: plan.checkedPlugins,
        fallbackPlugins: plan.fallbackPlugins,
        getPlaylistSlimList: (id) => playlistManager.getPlaylistMusicList(id),
        getRawMusicItems: (keys) => playlistManager.getRawMusicItems(keys),
        loadLocalCandidates: loadSourceRepairLocalCandidates,
        search: searchViaPlugin,
        getMediaSource: getMediaSourceViaPlugin,
        probe: probeViaPlaylist,
        replaceMusicSourceBatch: replaceBatchViaPlaylist,
    };
}

/** 创建歌单批量修复的歌曲任务定义（点击确认后交给全局任务管理器） */
export function createSourceRepairTaskDefinition(
    playlistId: string,
    preferences: ISourceRepairPreferences,
): ISongTaskDefinition {
    return {
        kind: 'playlist-source-repair',
        title: i18n.t('playlist.source_repair'),
        async run(ctx) {
            const plan = buildSourceRepairPlan(preferences);
            const result = await runSourceRepairTask(buildTaskDeps(playlistId, plan), ctx);
            const resultText =
                result.outcome === 'stopped'
                    ? i18n.t('playlist.source_repair_stopped', { count: result.succeeded })
                    : i18n.t('playlist.source_repair_completed', { count: result.succeeded });
            return { ...result, resultText };
        },
    };
}
