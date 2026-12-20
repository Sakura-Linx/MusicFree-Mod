/**
 * 播放被系统回收后的恢复引导与后台内存清理
 * 提示弹窗 / 系统门 / i18n 都在 app 层组装；原生只提供回收标记与跳设置能力
 */
import { Image as ExpoImage } from 'expo-image';
import { AppState } from 'react-native';

import { showToast } from '@/components/overlay';
import { player } from '@/core/player';
import { t } from '@/i18n';
import systemGates from '@/infra/systemGates';
import { audioEngine, isPlaybackActive } from '@/native/audioEngine';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

/** 启动后一次性检查上次播放是否被系统回收；仅提示不自动续播，不阻塞启动流程 */
export async function promptIfPlaybackReclaimed(): Promise<void> {
    let reclaimed = false;
    try {
        reclaimed = await audioEngine.consumePlaybackReclaimed();
    } catch {
        return;
    }
    if (!reclaimed) {
        return;
    }
    const goSettings = await showConfirmDialog({
        title: t('playbackReclaimedDialog.title'),
        message: t('playbackReclaimedDialog.message'),
        confirmText: t('playbackReclaimedDialog.confirm'),
        cancelText: t('playbackReclaimedDialog.cancel'),
    });
    if (!goSettings) {
        return;
    }
    try {
        await systemGates.openBackgroundRunSettings();
    } catch {
        showToast(t('feedback.operationFailed'), { type: 'error' });
    }
}

/** 播放中退到后台时清 expo-image 内存缓存（保留磁盘缓存），降低被系统回收的风险 */
export function subscribeBackgroundImageCacheRelease(): void {
    AppState.addEventListener('change', state => {
        if (state !== 'background' && state !== 'inactive') {
            return;
        }
        if (!isPlaybackActive(player.getPlaybackState())) {
            return;
        }
        ExpoImage.clearMemoryCache().catch(() => undefined);
    });
}
