import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    isAllSelected,
    resolveSelectedSongs,
    splitPendingTargets,
    toggleSelectAll,
} from './batchSelection';
import { songRowKey } from '../../components/business/SongTable/rowKey';

const song = (platform: string, id: string): IMusic.IMusicItemBase => ({
    platform,
    id,
    title: id,
    artist: '',
});

describe('LocalPlaylistPage batch selection', () => {
    it('resolves selected songs in playlist order using the SongTable row key', () => {
        const list = [song('p1', '1'), song('p2', '1'), song('p1', '2')];
        const selected = new Set([
            songRowKey(list[2]),
            songRowKey(list[0]),
            JSON.stringify(['missing', '9']),
        ]);

        assert.equal(songRowKey(list[0]), JSON.stringify(['p1', '1']));
        assert.deepEqual(
            resolveSelectedSongs(list, selected).map((item) => `${item.platform}:${item.id}`),
            ['p1:1', 'p1:2'],
        );
    });

    it('returns no selected songs for an empty selection', () => {
        const list = [song('p1', '1')];
        assert.deepEqual(resolveSelectedSongs(list, new Set()), []);
    });

    it('skips the currently playing song and keeps other selected songs', () => {
        const current = song('p2', '7');
        const items = [
            song('p1', '1'),
            current,
            { platform: 'p3', id: 42 } as unknown as IMedia.IMediaBase,
        ];

        const result = splitPendingTargets(items, current);

        assert.equal(result.skippedCurrent, 1);
        assert.deepEqual(result.targets, [
            { platform: 'p1', id: '1' },
            { platform: 'p3', id: '42' },
        ]);
    });

    it('does not skip a same-id song from another platform', () => {
        const current = song('p1', '1');
        const result = splitPendingTargets([song('p2', '1')], current);

        assert.equal(result.skippedCurrent, 0);
        assert.deepEqual(result.targets, [{ platform: 'p2', id: '1' }]);
    });

    it('selects all current songs when partially selected and clears when all selected', () => {
        const list = [song('p1', '1'), song('p2', '1')];
        const partial = new Set([songRowKey(list[0])]);

        assert.equal(isAllSelected(list, partial), false);
        const all = toggleSelectAll(list, partial);
        assert.equal(isAllSelected(list, all), true);
        assert.deepEqual(
            [...all],
            list.map((item) => songRowKey(item)),
        );
        assert.equal(toggleSelectAll(list, all).size, 0);
    });

    it('treats an empty list as not selectable', () => {
        assert.equal(isAllSelected([], new Set()), false);
        assert.equal(toggleSelectAll([], new Set()).size, 0);
    });
});
