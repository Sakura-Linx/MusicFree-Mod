/**
 * 单首歌曲的替换来源查找（纯调度，不直接碰插件/文件系统，便于单测）：
 * 1. 勾选本地：先查本地音乐/已下载索引并探测
 * 2. 再并行搜索勾选插件，按插件返回顺序取候选，经 getMediaSource 取源并探测，首个有效者采用
 * 3. 全部失败后兜底：本地若尚未查过仍排第一，再按配置顺序串行搜索未勾选插件
 * 候选必须严格匹配且探测通过才会返回；任何插件调用报错/超时都只当没找到。
 */
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import type { IReplaceMusicSourceInput } from '@appTypes/infra/playlist';
import { matchesStrictTarget, searchQueryForTarget } from './match';

export interface IRepairPluginRef {
    hash: string;
    platform: string;
}

export interface ISourceSearchDeps {
    includeLocal: boolean;
    /** 本地音乐与已下载索引（platform/id 为本地来源标识，url 为 file:// 或 http 地址） */
    localCandidates: readonly IMusic.IMusicItem[];
    /** 勾选的插件，按配置顺序 */
    checkedPlugins: readonly IRepairPluginRef[];
    /** 未勾选插件，按配置顺序，作为兜底 */
    fallbackPlugins: readonly IRepairPluginRef[];
    search(hash: string, query: string): Promise<unknown>;
    getMediaSource(
        hash: string,
        musicItem: IMusic.IMusicItem,
    ): Promise<IGetMediaSourceResult | null>;
    probe(url: string): Promise<void>;
    isStale?(): boolean;
}

export interface IResolvedRepairSource {
    kind: 'local' | 'plugin';
    /** 命中的来源标识 */
    platform: string;
    id: string | number;
    /** 传给统一写回的替换来源 */
    replacement: IReplaceMusicSourceInput;
}

function extractSearchCandidates(result: unknown): Record<string, unknown>[] {
    const data = (result as { data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(data)) return [];
    return data.filter(
        (item): item is Record<string, unknown> =>
            !!item && typeof item === 'object' && !Array.isArray(item),
    );
}

function normalizeId(value: unknown): string | number | null {
    if (typeof value === 'string') return value.trim() !== '' ? value : null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return null;
}

function normalizeCandidate(
    raw: Record<string, unknown>,
    plugin: IRepairPluginRef,
): IMusic.IMusicItem | null {
    const id = normalizeId(raw.id);
    if (id === null) return null;
    const platform =
        typeof raw.platform === 'string' && raw.platform.trim() !== ''
            ? raw.platform
            : plugin.platform;
    return { ...raw, platform, id } as IMusic.IMusicItem;
}

function textField(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

function buildLocalReplacement(
    candidate: IMusic.IMusicItem,
    url: string,
): IReplaceMusicSourceInput {
    const localPath = textField((candidate as Record<string, unknown>).localPath);
    return {
        platform: candidate.platform,
        id: candidate.id,
        ...(textField(candidate.title) !== undefined ? { title: candidate.title } : {}),
        ...(textField(candidate.artist) !== undefined ? { artist: candidate.artist } : {}),
        ...(textField(candidate.album) !== undefined ? { album: candidate.album } : {}),
        duration: typeof candidate.duration === 'number' ? candidate.duration : null,
        artwork: textField(candidate.artwork) ?? null,
        ...(localPath ? { localPath } : {}),
        url,
    };
}

function pickMediaSourceFields(source: IGetMediaSourceResult): IPlugin.IMediaSourceResult {
    return {
        ...(source.url !== undefined ? { url: source.url } : {}),
        ...(source.headers !== undefined ? { headers: source.headers } : {}),
        ...(source.userAgent !== undefined ? { userAgent: source.userAgent } : {}),
        ...(source.quality !== undefined ? { quality: source.quality } : {}),
        ...(source.size !== undefined ? { size: source.size } : {}),
        ...(source.maxAge !== undefined ? { maxAge: source.maxAge } : {}),
        ...(source.loudness !== undefined ? { loudness: source.loudness } : {}),
        ...(source.peak !== undefined ? { peak: source.peak } : {}),
    };
}

function buildPluginReplacement(
    plugin: IRepairPluginRef,
    candidate: IMusic.IMusicItem,
    source: IGetMediaSourceResult,
    url: string,
): IReplaceMusicSourceInput {
    const quality = source.quality ?? 'standard';
    const mediaSource = { ...pickMediaSourceFields(source), url, quality };
    return {
        platform: candidate.platform || plugin.platform,
        id: candidate.id,
        ...(textField(candidate.title) !== undefined ? { title: candidate.title } : {}),
        ...(textField(candidate.artist) !== undefined ? { artist: candidate.artist } : {}),
        ...(textField(candidate.album) !== undefined ? { album: candidate.album } : {}),
        duration: typeof candidate.duration === 'number' ? candidate.duration : null,
        artwork: textField(candidate.artwork) ?? null,
        url,
        source: { [quality]: mediaSource },
    };
}

async function tryLocal(
    target: IMusic.IMusicItem,
    deps: ISourceSearchDeps,
    stale: () => boolean,
): Promise<IResolvedRepairSource | null> {
    for (const candidate of deps.localCandidates) {
        if (stale()) return null;
        if (!matchesStrictTarget(target, candidate)) continue;
        const url = typeof candidate.url === 'string' ? candidate.url.trim() : '';
        if (!url) continue;
        try {
            await deps.probe(url);
        } catch {
            continue;
        }
        if (stale()) return null;
        return {
            kind: 'local',
            platform: candidate.platform,
            id: candidate.id,
            replacement: buildLocalReplacement(candidate, url),
        };
    }
    return null;
}

async function searchPlugin(
    plugin: IRepairPluginRef,
    target: IMusic.IMusicItem,
    query: string,
    deps: ISourceSearchDeps,
    stale: () => boolean,
): Promise<IMusic.IMusicItem[]> {
    try {
        const result = await deps.search(plugin.hash, query);
        if (stale()) return [];
        const matched: IMusic.IMusicItem[] = [];
        for (const raw of extractSearchCandidates(result)) {
            const candidate = normalizeCandidate(raw, plugin);
            if (candidate && matchesStrictTarget(target, candidate)) {
                matched.push(candidate);
            }
        }
        return matched;
    } catch {
        return [];
    }
}

async function resolveFromCandidates(
    plugin: IRepairPluginRef,
    candidates: readonly IMusic.IMusicItem[],
    deps: ISourceSearchDeps,
    stale: () => boolean,
): Promise<IResolvedRepairSource | null> {
    for (const candidate of candidates) {
        if (stale()) return null;
        let source: IGetMediaSourceResult | null;
        try {
            source = await deps.getMediaSource(plugin.hash, candidate);
        } catch {
            continue;
        }
        if (stale()) return null;
        const url = typeof source?.url === 'string' ? source.url.trim() : '';
        if (!source || !url) continue;
        try {
            await deps.probe(url);
        } catch {
            continue;
        }
        if (stale()) return null;
        return {
            kind: 'plugin',
            platform: candidate.platform || plugin.platform,
            id: candidate.id,
            replacement: buildPluginReplacement(plugin, candidate, source, url),
        };
    }
    return null;
}

/**
 * 与已勾选插件并行搜索：哪个插件先返回就先处理它的候选（同一插件的候选按返回顺序），
 * 取源与探测按返回顺序串行进行，首个有效者直接采用。
 */
async function tryCheckedPluginsParallel(
    target: IMusic.IMusicItem,
    query: string,
    plugins: readonly IRepairPluginRef[],
    deps: ISourceSearchDeps,
    stale: () => boolean,
): Promise<IResolvedRepairSource | null> {
    if (plugins.length === 0) return null;
    if (!query) return null;

    return new Promise<IResolvedRepairSource | null>((resolve) => {
        let remaining = plugins.length;
        let settled = false;
        let chain: Promise<void> = Promise.resolve();

        const finish = (value: IResolvedRepairSource | null) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };

        const processPlugin = async (
            plugin: IRepairPluginRef,
            candidates: readonly IMusic.IMusicItem[],
        ) => {
            if (settled) return;
            if (stale()) {
                finish(null);
                return;
            }
            try {
                if (candidates.length > 0) {
                    const resolved = await resolveFromCandidates(plugin, candidates, deps, stale);
                    if (settled) return;
                    if (resolved) {
                        finish(resolved);
                        return;
                    }
                    if (stale()) {
                        finish(null);
                        return;
                    }
                }
            } catch {
                if (stale()) {
                    finish(null);
                    return;
                }
            }
            remaining--;
            if (remaining === 0) finish(null);
        };

        for (const plugin of plugins) {
            searchPlugin(plugin, target, query, deps, stale).then(
                (candidates) => {
                    // 按搜索返回顺序排队处理，而不是按配置顺序
                    chain = chain.then(() => processPlugin(plugin, candidates));
                },
                () => {
                    chain = chain.then(() => processPlugin(plugin, []));
                },
            );
        }
    });
}

async function tryPluginsSerial(
    target: IMusic.IMusicItem,
    query: string,
    plugins: readonly IRepairPluginRef[],
    deps: ISourceSearchDeps,
    stale: () => boolean,
): Promise<IResolvedRepairSource | null> {
    if (!query) return null;
    for (const plugin of plugins) {
        if (stale()) return null;
        const candidates = await searchPlugin(plugin, target, query, deps, stale);
        if (stale()) return null;
        if (candidates.length === 0) continue;
        const resolved = await resolveFromCandidates(plugin, candidates, deps, stale);
        if (resolved) return resolved;
    }
    return null;
}

/** 为一首歌找第一个严格匹配且探测有效的替换来源 */
export async function findReplacementSource(
    target: IMusic.IMusicItem,
    deps: ISourceSearchDeps,
): Promise<IResolvedRepairSource | null> {
    const stale = deps.isStale ?? (() => false);
    if (stale()) return null;
    const query = searchQueryForTarget(target);

    if (deps.includeLocal) {
        const local = await tryLocal(target, deps, stale);
        if (local) return local;
        if (stale()) return null;
    }

    const checked = await tryCheckedPluginsParallel(
        target,
        query,
        deps.checkedPlugins,
        deps,
        stale,
    );
    if (checked) return checked;
    if (stale()) return null;

    // 兜底：本地若还没查过仍排第一
    if (!deps.includeLocal) {
        const local = await tryLocal(target, deps, stale);
        if (local) return local;
        if (stale()) return null;
    }

    return tryPluginsSerial(target, query, deps.fallbackPlugins, deps, stale);
}
