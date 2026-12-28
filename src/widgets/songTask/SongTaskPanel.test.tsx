import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { atomStore } from '@/utils/atomStore';

import {
    applyDetectPending,
    cancelRunningTask,
    dismissSongTaskResult,
    hideSongTaskPanel,
    showSongTaskPanel,
} from './runner';
import { SongTaskEntry } from './SongTaskEntry';
import { SongTaskPanel } from './SongTaskPanel';
import {
    runningSongTaskAtom,
    songTaskPanelVisibleAtom,
    songTaskPendingBusyAtom,
    songTaskProgressAtom,
    songTaskResultAtom,
} from './store';

import type { MusicItem } from '@/types';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/ProgressBar', () => ({
    ProgressBar: 'ProgressBar',
}));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    elevation: { md: {} },
    layout: {
        screenGutter: 16,
        dialogMaxWidth: 400,
        miniPlayerHeight: 60,
    },
    radius: { lg: 12, full: 999 },
    space: { xs: 4, sm: 8, md: 12, lg: 16 },
    useColors: () => ({
        overlaySurface: '#fff',
        border: '#ccc',
        shadow: '#000',
        primary: '#f00',
    }),
    zIndex: { sticky: 1100 },
}));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
}));
jest.mock('./runner', () => ({
    applyDetectPending: jest.fn(),
    cancelRunningTask: jest.fn(),
    dismissSongTaskResult: jest.fn(),
    hideSongTaskPanel: jest.fn(),
    showSongTaskPanel: jest.fn(),
}));

const mockApply = applyDetectPending as jest.Mock;
const mockCancel = cancelRunningTask as jest.Mock;
const mockDismiss = dismissSongTaskResult as jest.Mock;
const mockHide = hideSongTaskPanel as jest.Mock;
const mockShow = showSongTaskPanel as jest.Mock;

const item: MusicItem = {
    platform: 'p',
    id: '1',
    title: '歌',
    artist: '手',
    album: '',
    artwork: '',
    duration: 100,
};

function resetAtoms() {
    atomStore.set(runningSongTaskAtom, null);
    atomStore.set(songTaskProgressAtom, null);
    atomStore.set(songTaskResultAtom, null);
    atomStore.set(songTaskPanelVisibleAtom, false);
    atomStore.set(songTaskPendingBusyAtom, false);
}

async function render(element: React.ReactElement): Promise<ReactTestRenderer> {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(element);
    });
    return renderer;
}

function textValues(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAllByType('Text' as never)
        .map(node => node.props.children)
        .filter((value): value is string => typeof value === 'string');
}

function buttons(renderer: ReactTestRenderer) {
    return renderer.root.findAllByType('Button' as never);
}

beforeEach(() => {
    resetAtoms();
    mockApply.mockReset();
    mockApply.mockResolvedValue(undefined);
    mockCancel.mockReset();
    mockDismiss.mockReset();
    mockHide.mockReset();
    mockShow.mockReset();
});

describe('SongTaskPanel', () => {
    it('运行中显示任务进度，停止与隐藏按钮生效', async () => {
        atomStore.set(songTaskPanelVisibleAtom, true);
        atomStore.set(runningSongTaskAtom, {
            id: 1,
            kind: 'detect',
            playlistId: 'p1',
        });
        atomStore.set(songTaskProgressAtom, { processed: 2, total: 5 });

        const renderer = await render(<SongTaskPanel />);

        expect(textValues(renderer)).toContain('songTask.kind.detect');
        expect(textValues(renderer)).toContain(
            'songTask.detect.progress:{"current":3,"total":5}',
        );
        expect(
            renderer.root.findByType('ProgressBar' as never).props.value,
        ).toBe(0.4);

        await act(async () => buttons(renderer)[0]!.props.onPress());
        expect(mockCancel).toHaveBeenCalledTimes(1);
        await act(async () => buttons(renderer)[1]!.props.onPress());
        expect(mockHide).toHaveBeenCalledTimes(1);
        await act(async () => renderer.unmount());
    });

    it('检测结果有无法播放项时提供隐藏 / 否 / 是三个动作', async () => {
        atomStore.set(songTaskPanelVisibleAtom, true);
        atomStore.set(songTaskResultAtom, {
            id: 1,
            kind: 'detect',
            playlistId: 'p1',
            result: {
                checked: 3,
                playable: 2,
                failed: 1,
                failedItems: [item],
                aborted: false,
            },
        });

        const renderer = await render(<SongTaskPanel />);

        expect(textValues(renderer)).toEqual(
            expect.arrayContaining([
                'songTask.detect.resultTitle',
                'songTask.detect.resultStats:{"checked":3,"playable":2,"failed":1}',
                'songTask.detect.resultAsk:{"failed":1}',
            ]),
        );
        expect(buttons(renderer)).toHaveLength(3);
        await act(async () => buttons(renderer)[0]!.props.onPress());
        expect(mockHide).toHaveBeenCalledTimes(1);
        await act(async () => buttons(renderer)[1]!.props.onPress());
        expect(mockDismiss).toHaveBeenCalledTimes(1);
        await act(async () => buttons(renderer)[2]!.props.onPress());
        expect(mockApply).toHaveBeenCalledTimes(1);
        await act(async () => renderer.unmount());
    });

    it('隐藏后不渲染浮层', async () => {
        atomStore.set(runningSongTaskAtom, {
            id: 1,
            kind: 'repair',
            playlistId: 'p1',
        });
        const renderer = await render(<SongTaskPanel />);
        expect(renderer.toJSON()).toBeNull();
        await act(async () => renderer.unmount());
    });
});

describe('SongTaskEntry', () => {
    it('浮层隐藏时显示恢复入口，运行中和结果态文案不同', async () => {
        atomStore.set(runningSongTaskAtom, {
            id: 1,
            kind: 'detect',
            playlistId: 'p1',
        });
        const runningRenderer = await render(<SongTaskEntry />);
        expect(textValues(runningRenderer)).toContain(
            'songTask.entry.running:{"name":"songTask.kind.detect"}',
        );
        const pressable = runningRenderer.root.findByProps({
            accessibilityRole: 'button',
        });
        await act(async () => pressable.props.onPress());
        expect(mockShow).toHaveBeenCalledTimes(1);
        await act(async () => runningRenderer.unmount());

        resetAtoms();
        atomStore.set(songTaskResultAtom, {
            id: 1,
            kind: 'repair',
            playlistId: 'p1',
            result: {
                checked: 1,
                repaired: 0,
                failed: 1,
                restricted: 0,
                aborted: false,
            },
        });
        const resultRenderer = await render(<SongTaskEntry />);
        expect(textValues(resultRenderer)).toContain(
            'songTask.entry.result:{"name":"songTask.kind.repair"}',
        );
        await act(async () => resultRenderer.unmount());
    });
});
