import {
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query';
import React, { type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
    provideSourceRepair,
    setPreferredSourceSearchPlatforms,
    type ISourceRepair,
} from '@/core/sourceRepair';

import { showSourceSearchPanel } from './SourceSearchPanel';

import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

const mockState = {
    plugins: [] as Plugin[],
    localItems: [] as MusicItem[],
    downloaded: [] as unknown[],
    storage: new Map<string, unknown>(),
    replaceWithCandidate: jest.fn(),
    showToast: jest.fn(),
};

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: (_store: unknown, key: string) => mockState.storage.get(key),
    setObject: (_store: unknown, key: string, value: unknown) => {
        if (value === undefined) {
            mockState.storage.delete(key);
        } else {
            mockState.storage.set(key, value);
        }
        return true;
    },
}));
jest.mock('@/infra/httpProbe', () => ({
    probeHttpSource: jest.fn(),
    probeHttpSourceMeta: jest.fn(async () => ({ reachable: true })),
}));
jest.mock('@/infra/timer', () => ({
    withTimeout: (promise: Promise<unknown>) => promise,
}));
jest.mock('@/core/plugin', () => ({
    pluginQueryKey: (...parts: unknown[]) => parts,
    useSearchablePlugins: () => mockState.plugins,
}));
jest.mock('@/core/localMusic', () => ({
    useLocalMusicList: () => mockState.localItems,
}));
jest.mock('@/core/download', () => ({
    useDownloadedList: () => mockState.downloaded,
}));
jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
    showToast: (...args: unknown[]) => mockState.showToast(...args),
    useOverlayStatus: () => ({ contentMaxHeight: 800 }),
}));
jest.mock('@/components/ui/Box', () => ({ Box: 'Box' }));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/Chip', () => ({ Chip: 'Chip' }));
jest.mock('@/components/ui/ContentUnavailable', () => ({
    ContentUnavailable: 'ContentUnavailable',
}));
jest.mock('@/components/ui/IconButton', () => ({
    IconButton: 'IconButton',
    iconButtonEdgeInset: () => 0,
}));
jest.mock('@/components/ui/Input', () => ({ Input: 'Input' }));
jest.mock('@/components/ui/ListItem', () => {
    const ReactLib = jest.requireActual<typeof import('react')>('react');
    return {
        ListItem: (props: {
            title?: ReactNode;
            subtitle?: ReactNode;
            trailing?: ReactNode;
            onPress?: () => void;
            accessibilityLabel?: string;
        }) =>
            ReactLib.createElement(
                'ListItem',
                {
                    onPress: props.onPress,
                    accessibilityLabel: props.accessibilityLabel,
                },
                props.title,
                props.subtitle,
                props.trailing,
            ),
    };
});
jest.mock('@/components/ui/MediaList', () => {
    const ReactLib = jest.requireActual<typeof import('react')>('react');
    return {
        MediaList: (props: unknown) => {
            const p = props as {
                data: readonly unknown[];
                isLoading?: boolean;
                empty?: unknown;
                keyExtractor?: (item: unknown) => string;
                renderItem: (info: {
                    item: unknown;
                    index: number;
                }) => ReactNode;
            };
            if (p.data.length === 0) {
                return ReactLib.createElement('MediaListEmpty', {
                    empty: p.empty,
                    isLoading: p.isLoading,
                });
            }
            return ReactLib.createElement(
                'MediaList',
                { isLoading: p.isLoading },
                p.data.map((item, index) =>
                    ReactLib.createElement(
                        ReactLib.Fragment,
                        {
                            key: p.keyExtractor
                                ? p.keyExtractor(item)
                                : String(index),
                        },
                        p.renderItem({ item, index }),
                    ),
                ),
            );
        },
    };
});
jest.mock('@/components/ui/Spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return { layout: token, space: token };
});
jest.mock('@/hooks/useOrientation', () => ({
    useOrientation: () => 'portrait',
}));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key}${JSON.stringify(params)}` : key,
}));

const Panel = showSourceSearchPanel as unknown as React.ComponentType<{
    payload: { item: MusicItem };
    close: (value?: void) => void;
}>;

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'old',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 227,
        ...extra,
    };
}

const TARGET = music();

function makePlugin(
    platform: string,
    candidates: readonly MusicItem[] = [],
    options: { canGetSource?: boolean } = {},
) {
    const search = jest.fn(async () => ({
        data: [...candidates],
        isEnd: true,
    }));
    const getMediaSource = jest.fn(async () => ({
        url: 'https://example.com/a.mp3',
    }));
    const plugin = {
        platform,
        hash: `${platform}-hash`,
        supportedMethods: new Set(
            options.canGetSource === false
                ? ['search']
                : ['search', 'getMediaSource'],
        ),
        methods: { search, getMediaSource },
        state: 'ready',
    } as unknown as Plugin;
    return { plugin, search, getMediaSource };
}

let renderer: ReactTestRenderer | undefined;
let queryClient: QueryClient | undefined;
let close: jest.Mock;

async function flushQuery() {
    for (let i = 0; i < 4; i += 1) {
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
        });
    }
}

async function renderPanel() {
    queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: Infinity, staleTime: 0 },
        },
    });
    let instance: ReactTestRenderer;
    await act(async () => {
        instance = create(
            <QueryClientProvider client={queryClient!}>
                <Panel payload={{ item: TARGET }} close={close} />
            </QueryClientProvider>,
        );
        renderer = instance;
    });
    await flushQuery();
    return instance!;
}

async function unmountPanel() {
    if (renderer) {
        await act(async () => {
            renderer?.unmount();
        });
        renderer = undefined;
    }
    queryClient?.clear();
    queryClient = undefined;
}

function chips(r: ReactTestRenderer) {
    return r.root.findAllByType('Chip' as never);
}

function chip(r: ReactTestRenderer, label: string) {
    return chips(r).find(node => node.props.label === label)!;
}

function rows(r: ReactTestRenderer) {
    return r.root.findAllByType('ListItem' as never);
}

function rowTags(r: ReactTestRenderer) {
    return rows(r)
        .map(row => row.findByType('Tag' as never).props.label as string)
        .sort();
}

async function pressChip(r: ReactTestRenderer, label: string) {
    await act(async () => {
        chip(r, label).props.onPress();
    });
    await flushQuery();
}

beforeEach(() => {
    mockState.plugins = [];
    mockState.localItems = [];
    mockState.downloaded = [];
    mockState.storage.clear();
    mockState.replaceWithCandidate.mockReset();
    mockState.replaceWithCandidate.mockResolvedValue({
        status: 'ok',
        result: {
            queue: 'replaced',
            playlists: 0,
            history: false,
            started: false,
        },
    });
    mockState.showToast.mockReset();
    close = jest.fn();
    provideSourceRepair({
        replaceWithCandidate: (...args: unknown[]) =>
            mockState.replaceWithCandidate(...args),
    } as unknown as ISourceRepair);
});

afterEach(async () => {
    await unmountPanel();
});

describe('SourceSearchPanel 来源筛选', () => {
    it('动态列出本地和可搜索取源的启用插件，默认全选并展示来源标签', async () => {
        const pluginA = makePlugin('Plugin A', [
            music({ platform: 'Plugin A', id: 'a1' }),
        ]);
        const noSourceMethod = makePlugin(
            'Plugin B',
            [music({ platform: 'Plugin B', id: 'b1' })],
            { canGetSource: false },
        );
        mockState.plugins = [pluginA.plugin, noSourceMethod.plugin];
        mockState.localItems = [
            music({
                platform: '下载插件',
                id: 'local-1',
                url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
            }),
        ];

        const r = await renderPanel();

        expect(chips(r).map(node => node.props.label)).toEqual([
            'repairSourcePanel.local',
            'Plugin A',
        ]);
        expect(chips(r).every(node => node.props.selected)).toBe(true);
        expect(
            chip(r, 'repairSourcePanel.local').props.accessibilityRole,
        ).toBe('checkbox');
        expect(pluginA.search).toHaveBeenCalledWith(
            '夜曲 周杰伦',
            1,
            'music',
        );
        expect(noSourceMethod.search).not.toHaveBeenCalled();
        expect(rowTags(r)).toEqual(['Plugin A', 'repairSourcePanel.local']);
    });

    it('筛选后只请求所选插件，切换来源立即更新结果', async () => {
        setPreferredSourceSearchPlatforms(['Plugin B']);
        const pluginA = makePlugin('Plugin A', [
            music({ platform: 'Plugin A', id: 'a1' }),
        ]);
        const pluginB = makePlugin('Plugin B', [
            music({ platform: 'Plugin B', id: 'b1' }),
        ]);
        mockState.plugins = [pluginA.plugin, pluginB.plugin];

        const r = await renderPanel();

        expect(pluginA.search).not.toHaveBeenCalled();
        expect(pluginB.search).toHaveBeenCalledTimes(1);
        expect(chip(r, 'repairSourcePanel.local').props.selected).toBe(false);
        expect(chip(r, 'Plugin A').props.selected).toBe(false);
        expect(chip(r, 'Plugin B').props.selected).toBe(true);
        expect(rowTags(r)).toEqual(['Plugin B']);

        await pressChip(r, 'Plugin A');

        expect(pluginA.search).toHaveBeenCalledTimes(1);
        expect(rowTags(r)).toEqual(['Plugin A', 'Plugin B']);

        await pressChip(r, 'Plugin B');

        expect(rowTags(r)).toEqual(['Plugin A']);
    });

    it('读取偏好时忽略已删除 / 已禁用插件 ID，既不请求也不展示', async () => {
        setPreferredSourceSearchPlatforms([
            'gone',
            'Plugin A',
            'Disabled Plugin',
        ]);
        const pluginA = makePlugin('Plugin A', [
            music({ platform: 'Plugin A', id: 'a1' }),
        ]);
        const disabled = makePlugin('Disabled Plugin', [
            music({ platform: 'Disabled Plugin', id: 'd1' }),
        ]);
        mockState.plugins = [pluginA.plugin];

        const r = await renderPanel();

        expect(chips(r).map(node => node.props.label)).toEqual([
            'repairSourcePanel.local',
            'Plugin A',
        ]);
        expect(chip(r, 'repairSourcePanel.local').props.selected).toBe(false);
        expect(chip(r, 'Plugin A').props.selected).toBe(true);
        expect(pluginA.search).toHaveBeenCalledTimes(1);
        expect(disabled.search).not.toHaveBeenCalled();
        expect(rowTags(r)).toEqual(['Plugin A']);
    });

    it('全部取消来源后提示至少选择一个来源，并记住空选择', async () => {
        const pluginA = makePlugin('Plugin A', [
            music({ platform: 'Plugin A', id: 'a1' }),
        ]);
        mockState.plugins = [pluginA.plugin];

        const r = await renderPanel();

        await pressChip(r, 'repairSourcePanel.local');
        await pressChip(r, 'Plugin A');

        expect(mockState.storage.get('sourceSearchPlatforms')).toEqual([]);
        expect(chips(r).every(node => !node.props.selected)).toBe(true);
        const empty = r.root.findByType('ContentUnavailable' as never);
        expect(empty.props).toMatchObject({
            icon: 'circle-x',
            title: 'sourceSearchPanel.noSelectedSource',
            description: 'sourceSearchPanel.noSelectedSourceHint',
        });

        await unmountPanel();
        pluginA.search.mockClear();
        const reopened = await renderPanel();
        expect(pluginA.search).not.toHaveBeenCalled();
        expect(
            reopened.root.findByType('ContentUnavailable' as never).props
                .title,
        ).toBe('sourceSearchPanel.noSelectedSource');
    });

    it('记住上次选择，下次打开只恢复上次勾选的来源', async () => {
        const pluginA = makePlugin('Plugin A', [
            music({ platform: 'Plugin A', id: 'a1' }),
        ]);
        const pluginB = makePlugin('Plugin B', [
            music({ platform: 'Plugin B', id: 'b1' }),
        ]);
        mockState.plugins = [pluginA.plugin, pluginB.plugin];
        mockState.localItems = [
            music({
                platform: '本地',
                id: 'local-1',
                url: 'file:///music/local.mp3',
            }),
        ];

        const r = await renderPanel();
        await pressChip(r, 'Plugin A');
        expect(mockState.storage.get('sourceSearchPlatforms')).toEqual([
            '本地',
            'Plugin B',
        ]);

        await unmountPanel();
        pluginA.search.mockClear();
        pluginB.search.mockClear();
        const reopened = await renderPanel();

        expect(chip(reopened, 'repairSourcePanel.local').props.selected).toBe(
            true,
        );
        expect(chip(reopened, 'Plugin A').props.selected).toBe(false);
        expect(chip(reopened, 'Plugin B').props.selected).toBe(true);
        expect(pluginA.search).not.toHaveBeenCalled();
        expect(pluginB.search).toHaveBeenCalledTimes(1);
        expect(rowTags(reopened)).toEqual([
            'Plugin B',
            'repairSourcePanel.local',
        ]);
    });

    it('点击结果行调用 replaceWithCandidate，成功后提示并关闭面板', async () => {
        setPreferredSourceSearchPlatforms(['本地']);
        const local = music({
            platform: '本地',
            id: 'local-1',
            url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
        });
        mockState.localItems = [local];

        const r = await renderPanel();
        const row = rows(r).find(
            node =>
                node.findByType('Tag' as never).props.label ===
                'repairSourcePanel.local',
        )!;

        await act(async () => {
            await row.props.onPress();
        });

        expect(mockState.replaceWithCandidate).toHaveBeenCalledWith(
            TARGET,
            expect.objectContaining({
                platform: '本地',
                id: 'local-1',
                title: '夜曲',
                url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
                source: undefined,
                qualities: undefined,
            }),
        );
        expect(mockState.showToast).toHaveBeenCalledWith(
            'sourceSearchPanel.success',
            { type: 'success' },
        );
        expect(close).toHaveBeenCalled();
    });
});
