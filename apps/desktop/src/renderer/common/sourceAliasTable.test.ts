import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_SOURCE_ALIASES } from '@musicfree-mod/core';
import { buildStoredSourceAliasTable, getEffectiveSourceAliasTable } from './sourceAliasTable';

describe('sourceAliasTable', () => {
    it('merges builtin aliases and filters empty groups from stored overrides', () => {
        const table = getEffectiveSourceAliasTable({
            qq: [],
            netease: ['wy', 'WY', '163'],
            custom: ['  Foo ', 'foo'],
            emptyCustom: [],
        });

        assert.equal('qq' in table, false);
        assert.equal('emptyCustom' in table, false);
        assert.deepEqual(table.netease, ['wy', '163']);
        assert.deepEqual(table.custom, ['foo']);
        assert.deepEqual(table.kugou, BUILTIN_SOURCE_ALIASES.kugou);
    });

    it('marks deleted builtin groups with [] and drops removed custom groups in stored overrides', () => {
        const stored = buildStoredSourceAliasTable({
            netease: ['wy'],
            custom: ['foo'],
        });

        assert.deepEqual(stored.netease, ['wy']);
        assert.deepEqual(stored.custom, ['foo']);
        assert.deepEqual(stored.qq, []);
        assert.deepEqual(Object.keys(getEffectiveSourceAliasTable(stored)).sort(), [
            'custom',
            'netease',
        ]);
    });
});
