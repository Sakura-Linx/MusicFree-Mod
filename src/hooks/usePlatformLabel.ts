import { useT } from '@/i18n';
import { PENDING_MEDIA_PLATFORM } from '@/utils/media';

/**
 * 媒体行上展示的平台名：待匹配的占位身份不把 wire 值 `__pending__` 漏给用户
 * 只改显示，复制 / 存储 / 路由仍用原始 platform
 */
export function usePlatformLabel(platform: string | undefined): string {
    const t = useT();
    if (!platform) {
        return '';
    }
    return platform === PENDING_MEDIA_PLATFORM
        ? t('media.pendingSource')
        : platform;
}
