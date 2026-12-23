import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showTaskConflictDialog } from './TaskConflictDialog';

import type { TaskConflictOptions } from './TaskConflictDialog';

jest.mock('@/components/overlay', () => ({
    defineDialog: (view: unknown) => view,
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => ({ space: { sm: 8, xl: 20 } }));

const Dialog = showTaskConflictDialog as unknown as React.ComponentType<{
    payload: TaskConflictOptions;
    close: (value?: string) => void;
}>;

const payload: TaskConflictOptions = {
    title: '任务进行中',
    message: '检测任务进行中，是否中断并执行修复？',
    confirmText: '确认',
    cancelText: '取消',
    waitText: '等待执行',
};

function buttons(renderer: ReactTestRenderer) {
    return renderer.root.findAllByType('Button' as never);
}

async function render() {
    const close = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Dialog payload={payload} close={close} />);
    });
    return { renderer, close };
}

describe('TaskConflictDialog', () => {
    it('渲染标题正文与三个选择，并分别返回 cancel / wait / confirm', async () => {
        const { renderer, close } = await render();

        expect(buttons(renderer).map(node => node.props.children)).toEqual([
            '取消',
            '等待执行',
            '确认',
        ]);

        await act(async () => {
            buttons(renderer)[0]!.props.onPress();
        });
        expect(close).toHaveBeenLastCalledWith('cancel');

        await act(async () => {
            buttons(renderer)[1]!.props.onPress();
        });
        expect(close).toHaveBeenLastCalledWith('wait');

        await act(async () => {
            buttons(renderer)[2]!.props.onPress();
        });
        expect(close).toHaveBeenLastCalledWith('confirm');

        await act(async () => renderer.unmount());
    });
});
