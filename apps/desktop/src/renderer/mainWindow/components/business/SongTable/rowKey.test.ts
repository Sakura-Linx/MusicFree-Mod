import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { songRowKey, toggleRowKey } from './rowKey';

describe('SongTable row selection key', () => {
    it('builds keys from platform and stringified id', () => {
        assert.equal(songRowKey({ platform: 'p1', id: '1' }), JSON.stringify(['p1', '1']));
    });

    it('toggles a key without mutating the previous selection', () => {
        const previous = new Set<string>();
        const selected = toggleRowKey(previous, 'a');
        assert.equal(previous.size, 0);
        assert.deepEqual([...selected], ['a']);

        const cleared = toggleRowKey(selected, 'a');
        assert.deepEqual([...cleared], []);
        assert.deepEqual([...selected], ['a']);
    });
});
