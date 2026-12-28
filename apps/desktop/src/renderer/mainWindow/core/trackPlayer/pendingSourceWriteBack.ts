/**
 * 待匹配歌曲播放成功后的自动写回，以及写回成功后当前歌曲元数据的同步。
 */
import type {
    IMusicItemSlim,
    IMusicSourceChangedEvent,
    IReplaceMusicSourceInput,
} from '@appTypes/infra/playlist';
import { compositeKey, isSameMedia } from '@common/mediaKey';
import musicItemToSlim from '@common/musicItemToSlim';
import playlistManager from '@infra/playlist/renderer';
import { syncKV } from '@renderer/common/kvStore';
import { sourceCache } from './sourceCache';
import { currentMusicAtom, store } from './store';
import type { IResolvedSource } from './types';

/** 播放成功回写器：同一首旧 key 只发起一次写回，失败后允许后续重试 */
export class PendingSourceWriteBack {
    private attemptedKeys = new Set<string>();

    /**
     * 仅当歌曲待匹配且拿到有效音源时写回。
     * 本插件 / 本地缓存保持原身份只清 pending；相似源换源跟随匹配到的新身份与元数据。
     */
    maybeWriteBack(
        musicItem: IMusic.IMusicItem,
        resolution: IResolvedSource,
        isCurrent: () => boolean,
    ): void {
        if (musicItem.pending !== true) return;
        if (!isCurrent()) return;
        const url = resolution.result?.url;
        if (!url) return;

        const oldKey = compositeKey(musicItem.platform, String(musicItem.id));
        if (this.attemptedKeys.has(oldKey)) return;
        this.attemptedKeys.add(oldKey);

        const match = resolution.kind === 'similar' ? resolution.match : undefined;
        const target = match ?? musicItem;
        const source: IReplaceMusicSourceInput = {
            platform: target.platform,
            id: target.id,
            title: target.title,
            artist: target.artist,
            album: target.album,
            duration: target.duration ?? null,
            artwork: target.artwork ?? null,
            url,
        };
        playlistManager
            .replaceMusicSource({
                platform: musicItem.platform,
                id: musicItem.id,
                source,
            })
            .catch((e) => {
                this.attemptedKeys.delete(oldKey);
                console.warn('[TrackPlayer] 待匹配歌曲回写音源失败:', e);
            });
    }
}

export interface ISourceChangeHost {
    replaceQueueMusic(from: IMedia.IMediaBase, to: IMedia.IMediaBase, item: IMusicItemSlim): void;
    setMetadata(musicItem: IMusic.IMusicItem): void;
    resetTruncation(): void;
}

/** 统一写回成功：失效旧音源缓存、替换队列条目，并同步正在播放歌曲的元数据 */
export function handleSourceChanged(
    event: IMusicSourceChangedEvent,
    host: ISourceChangeHost,
): void {
    sourceCache.invalidate(event.from);
    sourceCache.invalidate(event.to);
    host.replaceQueueMusic(event.from, event.to, event.item);

    const current = store.get(currentMusicAtom);
    if (!current || !isSameMedia(current, event.from)) return;
    void syncCurrentMusicAfterSourceChange(event, host);
}

async function syncCurrentMusicAfterSourceChange(
    event: IMusicSourceChangedEvent,
    host: ISourceChangeHost,
): Promise<void> {
    try {
        const raw = await playlistManager.getRawMusicItem(event.to.platform, String(event.to.id));
        const current = store.get(currentMusicAtom);
        // 等待期间已切歌或又发生了变更
        if (!current || !isSameMedia(current, event.from)) return;
        const existing = current as unknown as IMusic.IMusicItem;
        const updated: IMusic.IMusicItem = raw ?? {
            ...existing,
            ...event.item,
            platform: event.to.platform,
            id: String(event.to.id),
            pending: undefined,
        };
        if (!isSameMedia(current, updated)) host.resetTruncation();
        store.set(currentMusicAtom, musicItemToSlim(updated));
        host.setMetadata(updated);
        syncKV.set('player.currentMusic', updated);
    } catch (e) {
        console.warn('[TrackPlayer] 同步当前歌曲换源结果失败:', e);
    }
}
