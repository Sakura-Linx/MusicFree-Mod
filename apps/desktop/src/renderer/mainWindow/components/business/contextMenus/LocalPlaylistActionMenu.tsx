import type { ContextMenuEntry } from '../../ui/ContextMenu';
import { showModal } from '../../ui/Modal/modalManager';
import i18n from '@infra/i18n/renderer';
import { Wrench } from 'lucide-react';

export interface LocalPlaylistActionMenuContext {
    playlistId: string;
}

/** LocalPlaylistActionMenu — 本地歌单详情页工具栏操作菜单 */
export function LocalPlaylistActionMenu(ctx: LocalPlaylistActionMenuContext): ContextMenuEntry[] {
    const { playlistId } = ctx;
    return [
        {
            id: 'repair-source',
            icon: <Wrench />,
            label: i18n.t('playlist.source_repair'),
            onClick() {
                showModal('SourceRepairConfirmModal', { playlistId });
            },
        },
    ];
}
