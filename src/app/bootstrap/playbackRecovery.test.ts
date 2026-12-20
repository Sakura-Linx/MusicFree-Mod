/**
 * 启动后回收提示与后台清图缓存：只消费一次、失败不阻塞；退后台且播放活跃才清 memory cache
 */
import { Image as ExpoImage } from 'expo-image';
import { AppState } from 'react-native';

import { showToast } from '@/components/overlay';
import { player } from '@/core/player';
import systemGates from '@/infra/systemGates';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import {
    promptIfPlaybackReclaimed,
    subscribeBackgroundImageCacheRelease,
} from './playbackRecovery';

const mockConsumePlaybackReclaimed = jest.fn(async () => true);
let appStateHandler: ((state: string) => void) | undefined;

jest.mock('expo-image', () => ({
    Image: { clearMemoryCache: jest.fn(async () => true) },
}));
jest.mock('react-native', () => ({
    AppState: {
        addEventListener: jest.fn(
            (_type: string, handler: (state: string) => void) => {
                appStateHandler = handler;
                return { remove: jest.fn() };
            },
        ),
    },
}));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/core/player', () => ({
    player: { getPlaybackState: jest.fn(() => 'stopped') },
}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/infra/systemGates', () => ({
    __esModule: true,
    default: { openBackgroundRunSettings: jest.fn(async () => undefined) },
}));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        consumePlaybackReclaimed: () => mockConsumePlaybackReclaimed(),
    },
    isPlaybackActive: (state: string) =>
        state === 'playing' || state === 'loading' || state === 'buffering',
}));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(async () => true),
}));

beforeEach(() => {
    jest.clearAllMocks();
    appStateHandler = undefined;
    mockConsumePlaybackReclaimed.mockResolvedValue(true);
    jest.mocked(showConfirmDialog).mockResolvedValue(true);
    jest.mocked(systemGates.openBackgroundRunSettings).mockResolvedValue(
        undefined,
    );
});

it('无回收标记时不弹提示、不去设置', async () => {
    mockConsumePlaybackReclaimed.mockResolvedValue(false);
    await promptIfPlaybackReclaimed();
    expect(showConfirmDialog).not.toHaveBeenCalled();
    expect(systemGates.openBackgroundRunSettings).not.toHaveBeenCalled();
});

it('确认去设置时跳后台运行管理；取消则不去', async () => {
    await promptIfPlaybackReclaimed();
    expect(showConfirmDialog).toHaveBeenCalledWith(
        expect.objectContaining({
            title: 'playbackReclaimedDialog.title',
            message: 'playbackReclaimedDialog.message',
            confirmText: 'playbackReclaimedDialog.confirm',
            cancelText: 'playbackReclaimedDialog.cancel',
        }),
    );
    expect(systemGates.openBackgroundRunSettings).toHaveBeenCalledTimes(1);

    jest.clearAllMocks();
    mockConsumePlaybackReclaimed.mockResolvedValue(true);
    jest.mocked(showConfirmDialog).mockResolvedValue(false);
    await promptIfPlaybackReclaimed();
    expect(systemGates.openBackgroundRunSettings).not.toHaveBeenCalled();
});

it('跳设置失败时提示操作失败', async () => {
    jest.mocked(systemGates.openBackgroundRunSettings).mockRejectedValue(
        new Error('no activity'),
    );
    await promptIfPlaybackReclaimed();
    expect(showToast).toHaveBeenCalledWith('feedback.operationFailed', {
        type: 'error',
    });
});

it('退后台且播放活跃才清 expo-image 内存缓存', () => {
    subscribeBackgroundImageCacheRelease();
    expect(AppState.addEventListener).toHaveBeenCalledWith(
        'change',
        expect.any(Function),
    );
    expect(appStateHandler).toBeDefined();

    jest.mocked(player.getPlaybackState).mockReturnValue('paused' as never);
    appStateHandler?.('background');
    expect(ExpoImage.clearMemoryCache).not.toHaveBeenCalled();

    jest.mocked(player.getPlaybackState).mockReturnValue('playing' as never);
    appStateHandler?.('background');
    expect(ExpoImage.clearMemoryCache).toHaveBeenCalledTimes(1);
});
