import { atomStore } from '@/utils/atomStore';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import {
    clearLoadedDetails,
    loadedDetailsAtom,
    retainLoadedDetail,
    setLoadedDetail,
} from './store';
import { FAVORITE_PLAYLIST_ID, PlaylistMusicSortMode } from './types';

import type { LocalPlaylistDetail } from './types';

function detail(id: string): LocalPlaylistDetail {
    const base: Omit<LocalPlaylistDetail, 'id' | 'kind'> = {
        platform: LOCAL_MEDIA_PLATFORM,
        title: id,
        musicCount: 0,
        createdAt: 0,
        hasCustomArtwork: false,
        musicList: [],
        sortMode: PlaylistMusicSortMode.Manual,
    };
    return id === FAVORITE_PLAYLIST_ID
        ? { ...base, id: FAVORITE_PLAYLIST_ID, kind: 'favorite' }
        : { ...base, id, kind: 'user' };
}

function keys(): string[] {
    return [...atomStore.get(loadedDetailsAtom).keys()];
}

beforeEach(() => {
    clearLoadedDetails();
});

describe('loadedDetailsAtom LRU', () => {
    it('普通详情最多保留 5 份，favorite 始终保留', () => {
        setLoadedDetail('favorite', detail('favorite'));
        for (let i = 1; i <= 6; i += 1) {
            setLoadedDetail(`p${i}`, detail(`p${i}`));
        }

        expect(keys()).toEqual(['favorite', 'p2', 'p3', 'p4', 'p5', 'p6']);
    });

    it('重新打开会把详情移到最新，不按首次加载顺序淘汰', () => {
        setLoadedDetail('favorite', detail('favorite'));
        for (let i = 1; i <= 5; i += 1) {
            setLoadedDetail(`p${i}`, detail(`p${i}`));
        }
        setLoadedDetail('p1', detail('p1'));
        setLoadedDetail('p6', detail('p6'));

        expect(keys()).toEqual(['favorite', 'p3', 'p4', 'p5', 'p1', 'p6']);
    });

    it('仍在页面使用的详情不参与淘汰，释放后恢复', () => {
        const release = retainLoadedDetail('p1');
        setLoadedDetail('favorite', detail('favorite'));
        for (let i = 1; i <= 6; i += 1) {
            setLoadedDetail(`p${i}`, detail(`p${i}`));
        }
        expect(keys()).toContain('p1');

        setLoadedDetail('p7', detail('p7'));
        expect(keys()).toContain('p1');
        expect(keys()).not.toContain('p2');

        release();
        setLoadedDetail('p8', detail('p8'));
        expect(keys()).not.toContain('p1');
    });

    it('同一详情被多处 retain 时，最后一次 release 才解除保护', () => {
        const releaseA = retainLoadedDetail('p1');
        const releaseB = retainLoadedDetail('p1');
        setLoadedDetail('p1', detail('p1'));
        for (let i = 2; i <= 7; i += 1) {
            setLoadedDetail(`p${i}`, detail(`p${i}`));
        }

        releaseA();
        setLoadedDetail('p8', detail('p8'));
        expect(keys()).toContain('p1');

        releaseB();
        setLoadedDetail('p9', detail('p9'));
        expect(keys()).not.toContain('p1');
    });
});
