import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showToast } from '@/components/overlay';
import { mediaHealth } from '@/core/mediaHealth';
import { showPendingToast } from '@/widgets/songTask';

import { useBatchActions } from './useBatchActions';

import type { BatchAction, MusicSelectionSource } from '../lib/sources';
import type { PendingConversionResult } from '@/core/mediaHealth';
import type { MusicItem } from '@/types';

jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/core/mediaHealth', () => ({
    mediaHealth: { setPending: jest.fn() },
}));
jest.mock('@/core/player', () => ({
    player: { enqueueNext: jest.fn() },
}));
jest.mock('@/core/download', () => ({
    download: { enqueue: jest.fn() },
    isDownloadSupported: true,
}));
jest.mock('@/widgets/songTask', () => ({ showPendingToast: jest.fn() }));
jest.mock('@/widgets/overlays/AddToPlaylistPanel', () => ({
    showAddToPlaylistPanel: jest.fn(),
}));

const mockSetPending = mediaHealth.setPending as jest.Mock;
const mockPendingToast = showPendingToast as jest.Mock;
const mockToast = showToast as jest.Mock;

const source: MusicSelectionSource = { loadInitial: async () => [] };

const item: MusicItem = {
    platform: 'p',
    id: '1',
    title: '歌',
    artist: '手',
    album: '',
    artwork: '',
    duration: 100,
};

async function renderActions(
    onReplaced: (replacements: readonly unknown[]) => void,
): Promise<{ renderer: ReactTestRenderer; actions: readonly BatchAction[] }> {
    let actions: readonly BatchAction[] = [];
    function Harness() {
        actions = useBatchActions(source, jest.fn(), onReplaced);
        return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Harness />);
    });
    return { renderer, actions };
}

beforeEach(() => {
    mockSetPending.mockReset();
    mockPendingToast.mockReset();
    mockToast.mockReset();
});

describe('useBatchActions 设为待匹配', () => {
    it('执行后提示结果并在有替换项时更新列表', async () => {
        const result: PendingConversionResult = {
            converted: 1,
            skippedLocal: 0,
            skippedCurrent: 0,
            skippedOther: 0,
            failed: 0,
            replacements: [{ from: item, item: { ...item, id: 'next' } }],
        };
        mockSetPending.mockResolvedValue(result);
        const onReplaced = jest.fn();
        const { renderer, actions } = await renderActions(onReplaced);
        const action = actions[0]!;

        expect(action.label).toBe('musicSelection.actions.setPending');
        let outcome;
        await act(async () => {
            outcome = await action.execute([item]);
        });

        expect(mockSetPending).toHaveBeenCalledWith([item]);
        expect(mockPendingToast).toHaveBeenCalledWith(result);
        expect(onReplaced).toHaveBeenCalledWith(result.replacements);
        expect(outcome).toEqual({ disposition: 'stay', applied: true });
        await act(async () => renderer.unmount());
    });

    it('全部跳过时保留选中', async () => {
        mockSetPending.mockResolvedValue({
            converted: 0,
            skippedLocal: 1,
            skippedCurrent: 0,
            skippedOther: 0,
            failed: 0,
            replacements: [],
        });
        const onReplaced = jest.fn();
        const { renderer, actions } = await renderActions(onReplaced);

        let outcome;
        await act(async () => {
            outcome = await actions[0]!.execute([item]);
        });

        expect(outcome).toEqual({ disposition: 'stay', applied: false });
        expect(onReplaced).not.toHaveBeenCalled();
        await act(async () => renderer.unmount());
    });

    it('异常时提示失败且不更新列表', async () => {
        mockSetPending.mockRejectedValue(new Error('boom'));
        const onReplaced = jest.fn();
        const { renderer, actions } = await renderActions(onReplaced);

        let outcome;
        await act(async () => {
            outcome = await actions[0]!.execute([item]);
        });

        expect(outcome).toEqual({ disposition: 'stay', applied: false });
        expect(mockToast).toHaveBeenCalledWith('songTask.pending.failed', {
            type: 'error',
        });
        expect(onReplaced).not.toHaveBeenCalled();
        await act(async () => renderer.unmount());
    });
});
