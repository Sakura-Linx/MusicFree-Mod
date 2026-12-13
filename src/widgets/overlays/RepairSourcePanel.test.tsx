import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showRepairSourcePanel } from './RepairSourcePanel';

import type { RepairSourceOptions } from './RepairSourcePanel';

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/PanelCheckRow', () => ({
    PanelCheckRow: 'PanelCheckRow',
}));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => ({ space: { lg: 16, md: 12, xs: 4 } }));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        `${key}${params ? JSON.stringify(params) : ''}`,
}));

const Panel = showRepairSourcePanel as unknown as React.ComponentType<{
    payload: RepairSourceOptions;
    close: (value?: string[]) => void;
}>;

const sources = [
    { platform: '本地', label: '本地' },
    { platform: 'a', label: 'Plugin A' },
    { platform: 'b', label: 'Plugin B' },
];

function row(renderer: ReactTestRenderer, label: string) {
    return renderer.root
        .findAllByType('PanelCheckRow' as never)
        .find(node => node.props.label === label)!;
}

function buttons(renderer: ReactTestRenderer) {
    return renderer.root.findAllByType('Button' as never);
}

async function render(payload: RepairSourceOptions) {
    const close = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Panel payload={payload} close={close} />);
    });
    return { renderer, close };
}

describe('RepairSourcePanel', () => {
    it('按传入的选择渲染勾选状态，并报出待检查数量', async () => {
        const { renderer, close } = await render({
            count: 3,
            sources,
            selectedPlatforms: ['本地', 'b'],
        });

        expect(row(renderer, '本地').props.checked).toBe(true);
        expect(row(renderer, 'Plugin A').props.checked).toBe(false);
        expect(row(renderer, 'Plugin B').props.checked).toBe(true);
        expect(
            renderer.root
                .findAllByType('Text' as never)
                .map(node => node.props.children)
                .find(
                    text =>
                        typeof text === 'string' &&
                        text.startsWith('repairSourcePanel.message'),
                ),
        ).toBe('repairSourcePanel.message{"count":3}');

        await act(async () => {
            buttons(renderer)[1]!.props.onPress();
        });
        expect(close).toHaveBeenCalledWith(['本地', 'b']);
        await act(async () => renderer.unmount());
    });

    it('点击行切换勾选，确认返回最新选择', async () => {
        const { renderer, close } = await render({
            count: 1,
            sources,
            selectedPlatforms: ['本地'],
        });

        await act(async () => {
            row(renderer, 'Plugin A').props.onPress();
        });
        expect(row(renderer, 'Plugin A').props.checked).toBe(true);

        await act(async () => {
            row(renderer, '本地').props.onPress();
        });
        expect(row(renderer, '本地').props.checked).toBe(false);

        await act(async () => {
            buttons(renderer)[1]!.props.onPress();
        });
        expect(close).toHaveBeenCalledWith(['a']);
        await act(async () => renderer.unmount());
    });

    it('全部取消勾选也能确认，表示没有优先来源', async () => {
        const { renderer, close } = await render({
            count: 1,
            sources,
            selectedPlatforms: ['本地'],
        });

        await act(async () => {
            row(renderer, '本地').props.onPress();
        });
        await act(async () => {
            buttons(renderer)[1]!.props.onPress();
        });
        expect(close).toHaveBeenCalledWith([]);
        await act(async () => renderer.unmount());
    });

    it('已不存在的来源 ID 在渲染时被忽略', async () => {
        const { renderer, close } = await render({
            count: 1,
            sources,
            selectedPlatforms: ['deleted', 'a'],
        });

        expect(row(renderer, 'Plugin A').props.checked).toBe(true);

        await act(async () => {
            buttons(renderer)[1]!.props.onPress();
        });
        expect(close).toHaveBeenCalledWith(['a']);
        await act(async () => renderer.unmount());
    });

    it('取消返回 undefined，不带上任何选择', async () => {
        const { renderer, close } = await render({
            count: 1,
            sources,
            selectedPlatforms: ['本地'],
        });

        await act(async () => {
            buttons(renderer)[0]!.props.onPress();
        });
        expect(close).toHaveBeenCalledWith();
        await act(async () => renderer.unmount());
    });
});
