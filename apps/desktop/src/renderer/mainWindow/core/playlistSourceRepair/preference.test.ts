/**
 * 优先来源偏好：可用插件过滤、全部失效回退本地与读写持久化
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { testStorage } from './testEnv';
import {
    filterSourcePreferences,
    loadSourceRepairPreferences,
    saveSourceRepairPreferences,
} from './preference';

beforeEach(() => {
    testStorage.clear();
});

describe('filterSourcePreferences', () => {
    it('没保存过偏好时默认只勾选本地', () => {
        assert.deepEqual(filterSourcePreferences(null, new Set(['a'])), {
            includeLocal: true,
            pluginHashes: [],
        });
    });

    it('过滤已删除/禁用/不再支持取源的插件并去重', () => {
        assert.deepEqual(
            filterSourcePreferences(
                { includeLocal: false, pluginHashes: ['a', 'gone', 'b', 'a', 'bad'] },
                new Set(['a', 'b', 'c']),
            ),
            { includeLocal: false, pluginHashes: ['a', 'b'] },
        );
    });

    it('本地未勾选且过滤后没有可用插件时回退只勾选本地', () => {
        assert.deepEqual(
            filterSourcePreferences(
                { includeLocal: false, pluginHashes: ['deleted'] },
                new Set(['a']),
            ),
            { includeLocal: true, pluginHashes: [] },
        );
        assert.deepEqual(
            filterSourcePreferences({ includeLocal: false, pluginHashes: [] }, new Set()),
            { includeLocal: true, pluginHashes: [] },
        );
    });

    it('保持本地勾选时即使没有插件也保留本地', () => {
        assert.deepEqual(
            filterSourcePreferences(
                { includeLocal: true, pluginHashes: ['gone', 'a'] },
                new Set(['a']),
            ),
            { includeLocal: true, pluginHashes: ['a'] },
        );
    });
});

describe('偏好持久化', () => {
    it('保存后可读回，并按当前可用插件过滤', () => {
        saveSourceRepairPreferences({ includeLocal: false, pluginHashes: ['a', 'gone'] });
        const loaded = loadSourceRepairPreferences(new Set(['a', 'b']));
        assert.deepEqual(loaded, { includeLocal: false, pluginHashes: ['a'] });
    });

    it('存储内容损坏时回退默认本地', () => {
        testStorage.set('playlistSourceRepair.preferredSources', '{bad json');
        assert.deepEqual(loadSourceRepairPreferences(new Set(['a'])), {
            includeLocal: true,
            pluginHashes: [],
        });
    });
});
