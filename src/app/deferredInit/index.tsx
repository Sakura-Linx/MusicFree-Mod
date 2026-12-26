import { useEffectLinkImport } from '@/widgets/hooks/useEffectLinkImport';

/** 非关键的一次性初始化统一入口；内部任务不向组合根暴露 */
export function DeferredInit() {
    // 音效包深链：下载 / 解析结果到了就弹提示或确认（从任何页面都能弹）
    useEffectLinkImport();
    return null;
}
