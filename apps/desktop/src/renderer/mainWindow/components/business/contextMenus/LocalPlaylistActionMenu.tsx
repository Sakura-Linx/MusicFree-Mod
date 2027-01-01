import type { ContextMenuEntry } from '../../ui/ContextMenu';
import { showModal } from '../../ui/Modal/modalManager';
import { showToast } from '../../ui/Toast';
import playlistManager from '@infra/playlist/renderer';
import i18n from '@infra/i18n/renderer';
import { findDuplicateMusicIndices, hasPlayableIdentity } from '@musicfree-mod/core';
import {
    getPendingGroupSortPreference,
    setPendingGroupSortPreference,
    type PendingGroupPosition,
} from '../SongTable/useSongTableSort';
import { ArrowDownToLine, ArrowUpToLine, CopyX, Wrench } from 'lucide-react';

export interface LocalPlaylistActionMenuContext {
    playlistId: string;
}

/** LocalPlaylistActionMenu — 本地歌单详情页工具栏操作菜单 */
export function LocalPlaylistActionMenu(ctx: LocalPlaylistActionMenuContext): ContextMenuEntry[] {
    const { playlistId } = ctx;
    const sortKey = `playlist.sort.${playlistId}` as const;
    const togglePendingGroup = (group: PendingGroupPosition) => {
        const next = getPendingGroupSortPreference(sortKey) === group ? undefined : group;
        setPendingGroupSortPreference(sortKey, next);
    };

    return [
        {
            id: 'repair-source',
            icon: <Wrench />,
            label: i18n.t('playlist.source_repair'),
            onClick() {
                showModal('SourceRepairConfirmModal', { playlistId });
            },
        },
        {
            id: 'dedupe',
            icon: <CopyX />,
            label: i18n.t('playlist.dedupe'),
            onClick() {
                showModal('ConfirmModal', {
                    title: i18n.t('playlist.dedupe'),
                    message: i18n.t('playlist.dedupe_confirm_message'),
                    confirmText: i18n.t('playlist.dedupe'),
                    onConfirm: async () => {
                        try {
                            const list = await playlistManager.getPlaylistMusicList(playlistId);
                            const duplicateIndices = findDuplicateMusicIndices(list, {
                                isPreferredSource: (item) =>
                                    item.pending !== true &&
                                    hasPlayableIdentity({
                                        platform: item.platform,
                                        id: item.id,
                                    }),
                            });
                            if (duplicateIndices.length === 0) {
                                showToast(i18n.t('playlist.dedupe_none'), { type: 'info' });
                                return;
                            }
                            const duplicates = duplicateIndices.map((index) => list[index]);
                            await playlistManager.removeMusicFromPlaylist(duplicates, playlistId);
                            await playlistManager.reloadState().catch(() => {});
                            showToast(
                                i18n.t('playlist.dedupe_done', { count: duplicates.length }),
                                { type: 'success' },
                            );
                        } catch {
                            showToast(i18n.t('playlist.dedupe_failed'), { type: 'error' });
                        }
                    },
                });
            },
        },
        { type: 'separator' },
        {
            id: 'pending-top',
            icon: <ArrowUpToLine />,
            label: i18n.t('playlist.pending_sort_top'),
            onClick() {
                togglePendingGroup('top');
            },
        },
        {
            id: 'pending-bottom',
            icon: <ArrowDownToLine />,
            label: i18n.t('playlist.pending_sort_bottom'),
            onClick() {
                togglePendingGroup('bottom');
            },
        },
    ];
}
