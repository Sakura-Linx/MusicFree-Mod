import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pluginManager } from '@/core/plugin';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';
import { startPluginOp } from '@/widgets/overlays/pluginOp';

import { useSelectMode } from './useSelectMode';

import type { Plugin } from '@/core/plugin';

jest.mock('@react-navigation/native', () => ({
    usePreventRemove: jest.fn(),
}));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/core/plugin', () => ({
    pluginManager: {
        uninstallMany: jest.fn(),
        updateMany: jest.fn(),
        setEnabled: jest.fn(),
    },
}));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(),
}));
jest.mock('@/widgets/overlays/pluginOp', () => {
    const { atom } = jest.requireActual('jotai');
    return {
        pluginOpAtom: atom(null),
        startPluginOp: jest.fn(),
    };
});

const mockUninstall = pluginManager.uninstallMany as jest.Mock;
const mockSetEnabled = pluginManager.setEnabled as jest.Mock;
const mockConfirm = showConfirmDialog as jest.Mock;
const mockStartOp = startPluginOp as jest.Mock;

function plugin(platform: string): Plugin {
    return { platform } as Plugin;
}

type HookResult = ReturnType<typeof useSelectMode>;

async function renderHook(plugins: Plugin[]) {
    let latest!: HookResult;
    function Harness({ list }: { list: Plugin[] }) {
        latest = useSelectMode(list);
        return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Harness list={plugins} />);
    });
    return {
        get result() {
            return latest;
        },
        async update(next: Plugin[]) {
            await act(async () => {
                renderer.update(<Harness list={next} />);
            });
        },
        async unmount() {
            await act(async () => renderer.unmount());
        },
    };
}

beforeEach(() => {
    mockUninstall.mockReset();
    mockUninstall.mockResolvedValue(undefined);
    mockSetEnabled.mockReset();
    mockConfirm.mockReset();
    mockConfirm.mockResolvedValue(true);
    mockStartOp.mockReset();
    mockStartOp.mockReturnValue(true);
});

describe('useSelectMode', () => {
    it('全选与批量卸载只作用于传入的可见插件集合', async () => {
        const all = [plugin('a'), plugin('b'), plugin('c')];
        const visible = [plugin('b'), plugin('c')];
        const hook = await renderHook(all);
        await act(async () => hook.result.enter());
        act(() => hook.result.toggleAll());
        expect([...hook.result.selected].sort()).toEqual(['a', 'b', 'c']);
        expect(hook.result.allSelected).toBe(true);

        // 过滤后仅剩 b / c：选中计数与批量操作不包含被筛掉的 a
        await hook.update(visible);
        expect([...hook.result.selected].sort()).toEqual(['b', 'c']);
        expect(hook.result.allSelected).toBe(true);

        await act(async () => {
            hook.result.uninstallSelected();
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockConfirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'pluginManager.selecting.confirmUninstall',
            }),
        );
        expect(mockUninstall).toHaveBeenCalledWith(['b', 'c']);
        await hook.unmount();
    });

    it('取消后退出多选时清空选择，批量更新只提交可见项', async () => {
        const hook = await renderHook([plugin('a'), plugin('b')]);
        await act(async () => hook.result.enter('a'));
        expect([...hook.result.selected]).toEqual(['a']);
        await act(async () => hook.update([plugin('b')]));
        expect([...hook.result.selected]).toEqual([]);

        act(() => hook.result.toggleAll());
        await act(async () => {
            hook.result.updateSelected();
        });
        expect(mockStartOp).toHaveBeenCalledWith(
            'updating',
            expect.any(Function),
        );
        expect(hook.result.selecting).toBe(false);
        await hook.unmount();
    });

    it('批量启停只作用于当前可见的选中项，并退出多选', async () => {
        const all = [plugin('a'), plugin('b'), plugin('c')];
        const hook = await renderHook(all);
        await act(async () => hook.result.enter());
        act(() => hook.result.toggleAll());
        // 筛选后只剩 b / c：被筛掉的 a 不应收到启停调用
        await hook.update([plugin('b'), plugin('c')]);

        act(() => hook.result.disableSelected());
        expect(mockSetEnabled.mock.calls).toEqual([
            ['b', false],
            ['c', false],
        ]);
        expect(hook.result.selecting).toBe(false);
        expect([...hook.result.selected]).toEqual([]);

        mockSetEnabled.mockClear();
        await act(async () => hook.result.enter());
        act(() => hook.result.toggle('b'));
        act(() => hook.result.enableSelected());
        expect(mockSetEnabled).toHaveBeenCalledWith('b', true);
        expect(mockSetEnabled).toHaveBeenCalledTimes(1);
        await hook.unmount();
    });
});
