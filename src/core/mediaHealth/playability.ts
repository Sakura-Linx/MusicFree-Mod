import { exists } from '@dr.pogodin/react-native-fs';

import { probeHttpSource } from '@/infra/httpProbe';
import { withTimeout } from '@/infra/timer';
import {
    isLocalPlatform,
    isSameMediaRef,
    QUALITY_KEYS,
    uriToLocalPath,
} from '@/utils/media';

import type { MediaHealthDeps } from './types';
import type { Plugin } from '@/core/plugin';
import type { MediaRef, MusicItem, QualityKey } from '@/types';

/** 单次插件取源超时 */
export const GET_SOURCE_TIMEOUT_MS = 10000;
/** 本地文件存在性探测超时 */
const LOCAL_EXISTS_TIMEOUT_MS = 1500;

/** 首选音质在前，其余按音质排位补足 */
export function qualityOrder(preferred: QualityKey): QualityKey[] {
    return [preferred, ...QUALITY_KEYS.filter(quality => quality !== preferred)];
}

export function preferredQuality(deps: MediaHealthDeps): QualityKey {
    return deps.config.get('basic.defaultPlayQuality') ?? 'standard';
}

/** 路径是否存在；失败 / 超时按不存在处理 */
export async function pathExists(
    path: string,
    timeoutMs = LOCAL_EXISTS_TIMEOUT_MS,
): Promise<boolean> {
    if (!path) {
        return false;
    }
    try {
        return await withTimeout(exists(path), timeoutMs);
    } catch {
        return false;
    }
}

/** 设备上是否存在该曲目的有效本地文件 */
export async function hasValidLocalFile(
    item: MediaRef,
    deps: Pick<MediaHealthDeps, 'mediaMeta'>,
): Promise<boolean> {
    for (const local of deps.mediaMeta.getLocalFiles(item)) {
        if (await pathExists(local.path)) {
            return true;
        }
    }
    return false;
}

async function hasValidLocalPlatformFile(item: MusicItem): Promise<boolean> {
    const path = uriToLocalPath(item.url ?? '');
    if (path && (await pathExists(path))) {
        return true;
    }
    return false;
}

/** 探测一个音源 URL：http(s) 走 HTTP 探测，file 看本地文件存在性 */
async function probeUrl(
    url: string,
    headers: Record<string, string> | undefined,
    signal?: AbortSignal,
): Promise<boolean> {
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) {
        return probeHttpSource(trimmed, headers, { signal });
    }
    if (/^file:\/\//i.test(trimmed)) {
        return pathExists(uriToLocalPath(trimmed));
    }
    return false;
}

function headersOf(source: {
    headers?: Record<string, string>;
    userAgent?: string;
}): Record<string, string> | undefined {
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

/** 条目自带的内嵌音源 / 直链里是否有可访问的 URL */
async function hasPlayableEmbeddedSource(
    item: MusicItem,
    signal?: AbortSignal,
): Promise<boolean> {
    const sources: {
        url?: string;
        headers?: Record<string, string>;
        userAgent?: string;
    }[] = [
        ...(item.url ? [{ url: item.url }] : []),
        ...Object.values(item.source ?? {}).filter(
            (source): source is NonNullable<typeof source> => Boolean(source),
        ),
        ...Object.values(item.qualities ?? {})
            .filter(
                (quality): quality is NonNullable<typeof quality> =>
                    Boolean(quality),
            )
            .map(quality => ({ url: quality.url })),
    ];
    for (const source of sources) {
        if (signal?.aborted) {
            return false;
        }
        if (
            typeof source.url === 'string' &&
            (await probeUrl(source.url, headersOf(source), signal))
        ) {
            return true;
        }
    }
    return false;
}

/** 通过指定插件取源并探测可访问性；任一音质档成功即可 */
async function checkViaPlugin(
    plugin: Plugin,
    item: MusicItem,
    qualities: readonly QualityKey[],
    signal?: AbortSignal,
): Promise<boolean> {
    if (!plugin.supportedMethods.has('getMediaSource')) {
        return false;
    }
    for (const quality of qualities) {
        if (signal?.aborted) {
            return false;
        }
        let source: Awaited<
            ReturnType<typeof plugin.methods.getMediaSource>
        > | null = null;
        try {
            source = await withTimeout(
                plugin.methods.getMediaSource(item, quality),
                GET_SOURCE_TIMEOUT_MS,
                { signal },
            ).catch(() => null);
        } catch {
            source = null;
        }
        if (signal?.aborted) {
            return false;
        }
        if (!source) {
            continue;
        }
        const url = typeof source.url === 'string' ? source.url : '';
        if (await probeUrl(url, headersOf(source), signal)) {
            return true;
        }
    }
    return false;
}

/** 单曲当前是否可播放：本地文件优先，其次插件取源，最后尝试条目自带直链 */
export async function checkItemPlayable(
    item: MusicItem,
    deps: MediaHealthDeps,
    signal?: AbortSignal,
): Promise<boolean> {
    if (signal?.aborted) {
        return false;
    }
    if (isLocalPlatform(item.platform)) {
        return (
            (await hasValidLocalPlatformFile(item)) ||
            (await hasValidLocalFile(item, deps))
        );
    }
    if (await hasValidLocalFile(item, deps)) {
        return true;
    }
    if (signal?.aborted) {
        return false;
    }
    const plugin = deps.plugins.pickSourcePlugin(item);
    if (plugin) {
        const ok = await checkViaPlugin(
            plugin,
            item,
            qualityOrder(preferredQuality(deps)),
            signal,
        );
        if (ok || signal?.aborted) {
            return ok;
        }
    }
    return hasPlayableEmbeddedSource(item, signal);
}

/** 插件可用性测试：只通过插件自身取源并探测，不回落条目自带直链 */
export async function checkPluginItem(
    plugin: Plugin,
    item: MusicItem,
    qualities: readonly QualityKey[],
    signal?: AbortSignal,
): Promise<boolean> {
    return checkViaPlugin(plugin, item, qualities, signal);
}

/** 按 platform 收集可抽样歌曲（最多每平台 limit 首；歌单、收藏、历史、队列、下载、本地库） */
export async function collectSamplesByPlatform(
    deps: MediaHealthDeps,
    limit: number,
): Promise<Map<string, MusicItem[]>> {
    const samples = new Map<string, MusicItem[]>();
    const seen = new Set<string>();
    const add = (item: MusicItem | undefined | null): void => {
        if (
            !item ||
            typeof item.platform !== 'string' ||
            item.platform.length === 0 ||
            typeof item.id !== 'string' ||
            item.id.length === 0
        ) {
            return;
        }
        const key = `${item.platform}\u0000${item.id}`;
        if (seen.has(key)) {
            return;
        }
        const list = samples.get(item.platform);
        if (list && list.length >= limit) {
            return;
        }
        seen.add(key);
        if (list) {
            list.push(item);
        } else {
            samples.set(item.platform, [item]);
        }
    };

    const summaries = deps.playlist.getLocalPlaylists();
    for (const summary of summaries) {
        try {
            const detail = await deps.playlist.loadLocalPlaylist(summary.id);
            for (const item of detail?.musicList ?? []) {
                add(item);
            }
        } catch {
            // 单个歌单损坏不影响其它样本收集
        }
    }
    for (const item of deps.player.getQueue()) {
        add(item);
    }
    for (const item of deps.history.getHistory()) {
        add(item);
    }
    for (const entry of deps.downloads.listDownloaded()) {
        add(entry.item as MusicItem);
    }
    for (const item of deps.localMusic.getMusicList()) {
        add(item);
    }
    return samples;
}

/** 当前播放项判断（供待匹配跳过当前曲） */
export function isCurrentItem(
    item: MediaRef,
    deps: Pick<MediaHealthDeps, 'player'>,
): boolean {
    return deps.player.isCurrent(item);
}

/** 同一身份判断（保留导出让测试与调用方共用） */
export function sameRef(a: MediaRef, b: MediaRef): boolean {
    return isSameMediaRef(a, b);
}
