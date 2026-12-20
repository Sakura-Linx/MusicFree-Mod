/**
 * 修复进度条：读取中不确定态、处理中显示第 X / Y 首与确定进度、结束即消失
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
    beginSourceRepair,
    endSourceRepair,
    reportSourceRepairProgress,
} from '../store';

import { RepairProgressBanner } from './RepairProgressBanner';

jest.mock('@/components/ui/ProgressBar', () => ({
    ProgressBar: 'ProgressBar',
}));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/player', () => ({ useCurrentMusic: () => undefined }));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    layout: { screenGutter: 16 },
    space: { xs: 4, sm: 8, md: 12 },
    useColors: () => ({ surface: '#fff', border: '#000' }),
}));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));

let renderer!: ReactTestRenderer;

function renderBanner(): void {
    act(() => {
        renderer = create(<RepairProgressBanner playlistId="pl" />);
    });
}

function progressBar() {
    return renderer.root.findByType('ProgressBar' as never);
}

function label() {
    return renderer.root.findByType('Text' as never).props.children as string;
}

beforeEach(() => {
    endSourceRepair('pl');
});

afterEach(() => {
    act(() => renderer?.unmount());
});

it('不在修复时什么都不渲染', () => {
    renderBanner();

    expect(renderer.toJSON()).toBeNull();
});

it('读取歌单时展示不确定态，随后按第 X / Y 首更新进度', () => {
    renderBanner();

    act(() => beginSourceRepair('pl'));
    expect(label()).toBe('playlistDetail.repairSource.preparing');
    expect(progressBar().props.value).toBeUndefined();
    expect(progressBar().props.accessibilityLabel).toBe(
        'playlistDetail.repairSource.preparing',
    );

    act(() =>
        reportSourceRepairProgress('pl', { processed: 0, total: 5 }),
    );
    expect(label()).toBe(
        'playlistDetail.repairSource.progress:{"current":1,"total":5}',
    );
    expect(progressBar().props.value).toBe(0);

    act(() =>
        reportSourceRepairProgress('pl', { processed: 2, total: 5 }),
    );
    expect(label()).toBe(
        'playlistDetail.repairSource.progress:{"current":3,"total":5}',
    );
    expect(progressBar().props.value).toBe(0.4);
    expect(progressBar().props.accessibilityLabel).toBe(
        'playlistDetail.repairSource.progress:{"current":3,"total":5}',
    );

    act(() => endSourceRepair('pl'));
    expect(renderer.toJSON()).toBeNull();
});
