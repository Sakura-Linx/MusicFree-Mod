import { setPlugins } from './store';

import { PluginManager } from '.';

import type { Plugin } from './types';
import type { IConfig } from '@/core/config';

interface FakeStore {
    getString(key: string): string | undefined;
    getNumber(key: string): number | undefined;
    set(key: string, value: string | number): void;
    remove(key: string): void;
    getAllKeys(): string[];
    clearAll(): void;
}

jest.mock('@/infra/storage', () => {
    const stores = new Map<string, FakeStore>();
    const create = (): FakeStore => {
        const strings = new Map<string, string>();
        const numbers = new Map<string, number>();
        return {
            getString: key => strings.get(key),
            getNumber: key => numbers.get(key),
            set: (key, value) => {
                if (typeof value === 'number') {
                    numbers.set(key, value);
                } else {
                    strings.set(key, value);
                }
            },
            remove: key => {
                strings.delete(key);
                numbers.delete(key);
            },
            getAllKeys: () => [...strings.keys(), ...numbers.keys()],
            clearAll: () => {
                strings.clear();
                numbers.clear();
            },
        };
    };
    return {
        __stores: stores,
        getOrCreateMMKV: (id: string) => {
            let store = stores.get(id);
            if (!store) {
                store = create();
                stores.set(id, store);
            }
            return store;
        },
        getObject: (store: FakeStore, key: string) => {
            const raw = store.getString(key);
            if (raw === undefined) {
                return undefined;
            }
            try {
                return JSON.parse(raw);
            } catch {
                return undefined;
            }
        },
        setObject: (store: FakeStore, key: string, value: unknown) => {
            if (value === undefined) {
                store.remove(key);
                return true;
            }
            store.set(key, JSON.stringify(value));
            return true;
        },
    };
});

jest.mock('./sourceStore', () => ({
    PluginSourceStore: class {
        list = async () => [];
        read = async () => '';
        save = async () => undefined;
        remove = async () => undefined;
    },
}));
jest.mock('./localPlugin', () => ({
    localPlugin: { platform: '本地', hash: 'local-plugin-hash' },
}));
jest.mock('./runtime', () => ({
    createRuntimePool: () => ({
        register: jest.fn(),
        refusalOf: () => undefined,
        failureStreakOf: () => 0,
        remove: jest.fn(),
        setEnabled: jest.fn(),
        pushUserVariables: jest.fn(),
        drain: async () => undefined,
    }),
}));
jest.mock('@dr.pogodin/react-native-fs', () => ({ readFile: jest.fn() }));
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0' }));
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => {}),
}));
jest.mock('react-native-mmkv', () => ({
    useMMKVObject: () => [undefined, jest.fn()],
    createMMKV: jest.fn(),
}));

const config = {
    get: jest.fn(),
    getStored: jest.fn(),
    set: jest.fn(),
    subscribe: jest.fn(() => () => undefined),
} as unknown as IConfig;

function plugin(
    platform: string,
    supportedMethods: readonly string[] = ['getMediaSource'],
): Plugin {
    return {
        platform,
        hash: `${platform}-hash`,
        state: 'ready',
        supportedMethods: new Set(supportedMethods),
        methods: {},
        load: () => Promise.resolve(),
    } as unknown as Plugin;
}

beforeEach(() => {
    const stores = (
        jest.requireMock('@/infra/storage') as {
            __stores: Map<string, FakeStore>;
        }
    ).__stores;
    for (const store of stores.values()) {
        store.clearAll();
    }
});

async function setup(
    platforms: string[],
    supportedMethods: readonly string[] = ['getMediaSource'],
): Promise<PluginManager> {
    const manager = new PluginManager({
        config,
        getCurrentMusic: () => null,
        getLocale: () => 'zh-CN',
        subscribeLocale: () => undefined,
    });
    await manager.setup();
    const installed = platforms.map(platform =>
        plugin(platform, supportedMethods),
    );
    setPlugins(new Map(installed.map(item => [item.platform, item])));
    manager.setOrder(platforms);
    return manager;
}

describe('PluginManager 平台别名与主源', () => {
    it('别名归一查找会过滤禁用插件并优先主源', async () => {
        const manager = await setup(['wy', 'netease']);
        expect(manager.normalizePlatform('163')).toBe('netease');
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            manager.getByPlatform('wy'),
        );

        manager.setMainSource('netease', 'netease', false);
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            manager.getByPlatform('netease'),
        );

        manager.setEnabled('wy', false);
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            manager.getByPlatform('netease'),
        );

        manager.setMainSource('netease', null);
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            manager.getByPlatform('netease'),
        );

        manager.setEnabled('netease', false);
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            undefined,
        );
    });

    it('设置主源一键重定向同平台别名，并防止替代链形成循环', async () => {
        const manager = await setup(['wy', '163', 'netease']);
        manager.setAlternative('wy', '163');
        manager.setAlternative('163', 'wy');

        expect(manager.getAlternative('wy')).toBe('163');
        // 163 → wy 会成环，被忽略
        expect(manager.getAlternative('163')).toBeNull();

        manager.setAlternative('netease', 'wy');
        manager.setMainSource('netease', 'netease');

        expect(manager.getMainSource('netease')).toBe('netease');
        expect(manager.getAlternative('wy')).toBe('netease');
        expect(manager.getAlternative('163')).toBe('netease');
        expect(manager.getAlternative('netease')).toBeNull();
    });

    it('自动推荐只写主源时保留目标插件已有的手动替代源', async () => {
        const manager = await setup(['wy', 'netease']);
        manager.setAlternative('netease', 'wy');

        manager.setMainSource('netease', 'netease', false);

        expect(manager.getMainSource('netease')).toBe('netease');
        expect(manager.getAlternative('netease')).toBe('wy');
    });

    it('设置主源拒绝不存在 / 禁用 / 不能取源的目标', async () => {
        const manager = await setup(['wy', 'netease']);
        manager.setMainSource('netease', 'missing');
        expect(manager.getMainSource('netease')).toBeNull();

        manager.setEnabled('netease', false);
        manager.setMainSource('netease', 'netease');
        expect(manager.getMainSource('netease')).toBeNull();
        expect(manager.getByMediaItem({ platform: 'wy', id: '1' })).toBe(
            manager.getByPlatform('wy'),
        );

        const noSource = await setup(['wy', 'netease'], []);
        noSource.setMainSource('netease', 'netease');
        expect(noSource.getMainSource('netease')).toBeNull();
    });

    it('检测结果与播放试听观察可持久化读取', async () => {
        const manager = await setup(['a']);
        const record = {
            status: 'available' as const,
            elapsedMs: 123,
            testedAt: 1000,
            vip: false,
            trial: true,
            allRestricted: true,
        };
        manager.setPluginTestResult('a', record);
        manager.markTrialObserved('a');

        expect(manager.getPluginTestResult('a')).toEqual(record);
        expect(manager.isTrialObserved('a')).toBe(true);
    });
});
