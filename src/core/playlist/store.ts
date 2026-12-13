/**
 * Local + Starred playlists 的 client state（jotai）
 * Playlist（命令式）经 setter 整表替换，React 侧订阅；变更一律新数组/新值，不原地 mutate
 */
import { atom } from 'jotai';

import { atomStore } from '@/utils/atomStore';

import { FAVORITE_PLAYLIST_ID } from './types';

import type {
    LocalPlaylist,
    LocalPlaylistDetail,
    PlaylistStatus,
    StarredPlaylist,
} from './types';

/** 普通歌单详情的常驻上限；favorite 与页面仍挂载的详情不占这个名额、也不被淘汰 */
const LOADED_DETAIL_LIMIT = 5;

/**
 * 活动详情引用计数：页面卸载前不淘汰，避免后台批量换源 / 恢复把当前页的详情挤掉
 * 用计数而不是 Set——同一 id 可能同时被多个页面 / 组件订阅
 */
const retainedDetails = new Map<string, number>();

/** Local playlist 摘要列表（favorite 恒居首） */
export const localPlaylistsAtom = atom<readonly LocalPlaylist[]>([]);
/** 存储健康状态 */
export const playlistStatusAtom = atom<PlaylistStatus>('ready');
/** favorite 成员键集，供 O(1) 响应式 isFavorite */
export const favoriteKeysAtom = atom<ReadonlySet<string>>(new Set<string>());
/** 已加载歌单详情（含 favorite），供详情视图响应式订阅 */
export const loadedDetailsAtom = atom<ReadonlyMap<string, LocalPlaylistDetail>>(
    new Map(),
);

/** Starred（收藏的远程歌单）快照列表 */
export const starredPlaylistsAtom = atom<readonly StarredPlaylist[]>([]);
/** starred 成员键集，供 O(1) 响应式 isPlaylistStarred */
export const starredKeysAtom = atom<ReadonlySet<string>>(new Set<string>());

export function getLocalPlaylists(): readonly LocalPlaylist[] {
    return atomStore.get(localPlaylistsAtom);
}

export function getStarredPlaylists(): readonly StarredPlaylist[] {
    return atomStore.get(starredPlaylistsAtom);
}

export function setLocalPlaylists(next: readonly LocalPlaylist[]): void {
    atomStore.set(localPlaylistsAtom, next);
}

export function setPlaylistStatus(next: PlaylistStatus): void {
    atomStore.set(playlistStatusAtom, next);
}

export function setFavoriteKeys(next: ReadonlySet<string>): void {
    atomStore.set(favoriteKeysAtom, next);
}

export function setStarredPlaylists(next: readonly StarredPlaylist[]): void {
    atomStore.set(starredPlaylistsAtom, next);
}

export function setStarredKeys(next: ReadonlySet<string>): void {
    atomStore.set(starredKeysAtom, next);
}

/**
 * 标记某份详情正在页面上使用；返回的释放函数幂等
 * 页面在 effect 里 retain、卸载时 release，LRU 淘汰会跳过这些 id
 */
export function retainLoadedDetail(id: string): () => void {
    retainedDetails.set(id, (retainedDetails.get(id) ?? 0) + 1);
    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        const count = retainedDetails.get(id) ?? 0;
        if (count <= 1) {
            retainedDetails.delete(id);
        } else {
            retainedDetails.set(id, count - 1);
        }
    };
}

export function setLoadedDetail(id: string, detail: LocalPlaylistDetail): void {
    const next = new Map(atomStore.get(loadedDetailsAtom));
    // 先删后插：Map 的插入顺序即最近使用顺序，重复打开的歌单不会被当成最旧
    next.delete(id);
    next.set(id, detail);

    let ordinary = 0;
    for (const key of next.keys()) {
        if (key !== FAVORITE_PLAYLIST_ID && !retainedDetails.has(key)) {
            ordinary += 1;
        }
    }
    if (ordinary > LOADED_DETAIL_LIMIT) {
        for (const key of next.keys()) {
            if (ordinary <= LOADED_DETAIL_LIMIT) {
                break;
            }
            if (key === FAVORITE_PLAYLIST_ID || retainedDetails.has(key)) {
                continue;
            }
            next.delete(key);
            ordinary -= 1;
        }
    }
    atomStore.set(loadedDetailsAtom, next);
}

export function removeLoadedDetails(ids: readonly string[]): void {
    const current = atomStore.get(loadedDetailsAtom);
    let next: Map<string, LocalPlaylistDetail> | undefined;
    for (const id of ids) {
        if (current.has(id)) {
            next ??= new Map(current);
            next.delete(id);
        }
    }
    if (next) {
        atomStore.set(loadedDetailsAtom, next);
    }
}

export function clearLoadedDetails(): void {
    atomStore.set(loadedDetailsAtom, new Map<string, LocalPlaylistDetail>());
}
