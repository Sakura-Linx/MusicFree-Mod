import {
    getPreferredRepairSources,
    setPreferredRepairSources,
} from './preferences';

/** 假 MMKV + 可注入的读写失败，不建真实存储 */
const mockStorage = {
    stored: new Map<string, unknown>(),
    failRead: false,
    failWrite: false,
};

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: (_store: unknown, key: string) => {
        if (mockStorage.failRead) {
            throw new Error('read boom');
        }
        return mockStorage.stored.get(key);
    },
    setObject: (_store: unknown, key: string, value: unknown) => {
        if (mockStorage.failWrite) {
            throw new Error('write boom');
        }
        mockStorage.stored.set(key, value);
        return true;
    },
}));

beforeEach(() => {
    mockStorage.stored.clear();
    mockStorage.failRead = false;
    mockStorage.failWrite = false;
});

describe('优先来源偏好', () => {
    it('从未保存过返回 undefined（调用方据此默认勾选本地）', () => {
        expect(getPreferredRepairSources(['本地', 'a'])).toBeUndefined();
    });

    it('保存后能读回，顺序保持不变', () => {
        setPreferredRepairSources(['a', '本地']);
        expect(getPreferredRepairSources(['本地', 'a', 'b'])).toEqual([
            'a',
            '本地',
        ]);
    });

    it('已删除 / 已禁用的插件 ID 在读取时被过滤', () => {
        setPreferredRepairSources(['gone', 'a', 'b']);
        expect(getPreferredRepairSources(['a'])).toEqual(['a']);
    });

    it('勾选的插件全都不在了，返回空数组而不是 undefined', () => {
        setPreferredRepairSources(['gone']);
        expect(getPreferredRepairSources(['a'])).toEqual([]);
    });

    it('存储里不是数组时按没有偏好处理', () => {
        mockStorage.stored.set('preferredPlatforms', 'a');
        expect(getPreferredRepairSources(['a'])).toEqual([]);
    });

    it('只写入字符串、去重并丢弃空串', () => {
        setPreferredRepairSources(['a', 'a', '', 'b']);
        expect(mockStorage.stored.get('preferredPlatforms')).toEqual([
            'a',
            'b',
        ]);
    });

    it('读失败按没有偏好处理，不向上抛', () => {
        mockStorage.failRead = true;
        expect(getPreferredRepairSources(['a'])).toEqual([]);
    });

    it('写失败不向上抛，修复主流程不受影响', () => {
        mockStorage.failWrite = true;
        expect(() => setPreferredRepairSources(['a'])).not.toThrow();
        expect(mockStorage.stored.size).toBe(0);
    });
});
