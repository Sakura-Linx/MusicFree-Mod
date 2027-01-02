import { ListChecks, Plus, Rss, Sparkles, Tags, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SourceAliasTable } from '@musicfree-mod/core';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Select } from '@renderer/mainWindow/components/ui/Select';
import { showModal } from '@renderer/mainWindow/components/ui/Modal/modalManager';
import { usePlugins, usePluginMeta } from '@infra/pluginManager/renderer/hooks';
import pluginManager from '@infra/pluginManager/renderer';
import { sortByPluginOrder } from '@infra/pluginManager/common/sortByOrder';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import { LOCAL_PLUGIN_HASH } from '@common/constant';
import { loadEffectiveSourceAliasTable } from '@renderer/common/sourceAliasTable';
import {
    filterPlugins,
    PLATFORM_GROUP_ALL,
    PLATFORM_GROUP_UNGROUPED,
    type PluginStatusFilter,
} from '@renderer/mainWindow/core/pluginSourceGrouping';
import PluginList from './components/PluginList';
import './index.scss';

/**
 * PluginManagerPage — 插件管理页面
 *
 * 顶部固定标题 + 操作栏，下方支持筛选、多选批量开关与插件列表。
 */
export default function PluginManagerPage() {
    const { t } = useTranslation();
    const plugins = usePlugins();
    const meta = usePluginMeta();

    const [statusFilter, setStatusFilter] = useState<PluginStatusFilter>('all');
    const [platformGroup, setPlatformGroup] = useState<string>(PLATFORM_GROUP_ALL);
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedHashes, setSelectedHashes] = useState<Set<string>>(() => new Set());
    const [aliasTable, setAliasTable] = useState<SourceAliasTable>(() =>
        loadEffectiveSourceAliasTable(),
    );
    const [batchBusy, setBatchBusy] = useState(false);

    const allPlugins = useMemo(
        () =>
            sortByPluginOrder(
                plugins.filter((p) => p.hash !== LOCAL_PLUGIN_HASH),
                meta,
            ),
        [plugins, meta],
    );
    const pluginCount = allPlugins.length;

    const visiblePlugins = useMemo(
        () => filterPlugins(allPlugins, meta, { status: statusFilter, platformGroup }, aliasTable),
        [allPlugins, meta, statusFilter, platformGroup, aliasTable],
    );

    const selectedVisiblePlugins = useMemo(
        () => visiblePlugins.filter((plugin) => selectedHashes.has(plugin.hash)),
        [visiblePlugins, selectedHashes],
    );
    const allVisibleSelected =
        visiblePlugins.length > 0 && selectedVisiblePlugins.length === visiblePlugins.length;

    const statusOptions = useMemo(
        () => [
            { value: 'all', label: t('plugin.filter_status_all') },
            { value: 'enabled', label: t('plugin.filter_status_enabled') },
            { value: 'closed', label: t('plugin.filter_status_closed') },
        ],
        [t],
    );

    const platformGroupOptions = useMemo(
        () => [
            { value: PLATFORM_GROUP_ALL, label: t('plugin.filter_group_all') },
            ...Object.keys(aliasTable).map((group) => ({ value: group, label: group })),
            { value: PLATFORM_GROUP_UNGROUPED, label: t('plugin.filter_group_ungrouped') },
        ],
        [aliasTable, t],
    );

    const canDrag =
        !selectionMode && statusFilter === 'all' && platformGroup === PLATFORM_GROUP_ALL;

    const handleUninstallAll = useCallback(() => {
        showModal('ConfirmModal', {
            title: t('plugin.uninstall_all'),
            message: t('plugin.uninstall_warning'),
            description: t('plugin.confirm_text_uninstall_all', { count: pluginCount }),
            confirmText: t('plugin.confirm_uninstall'),
            confirmDanger: true,
            onConfirm: async () => {
                const count = await pluginManager.uninstallAllPlugins();
                showToast(t('plugin.uninstall_all_success', { count }), {
                    type: count > 0 ? 'success' : 'info',
                });
            },
        });
    }, [pluginCount, t]);

    const handleToggleSelectionMode = useCallback(() => {
        setSelectionMode((prev) => !prev);
        setSelectedHashes(new Set());
    }, []);

    const handleStatusFilterChange = useCallback((value: string) => {
        setStatusFilter(value as PluginStatusFilter);
        setSelectedHashes(new Set());
    }, []);

    const handlePlatformGroupFilterChange = useCallback((value: string) => {
        setPlatformGroup(value);
        setSelectedHashes(new Set());
    }, []);

    const handleToggleSelected = useCallback((hash: string, selected: boolean) => {
        setSelectedHashes((prev) => {
            const next = new Set(prev);
            if (selected) next.add(hash);
            else next.delete(hash);
            return next;
        });
    }, []);

    const handleSelectAll = useCallback(() => {
        setSelectedHashes(() => {
            if (allVisibleSelected) return new Set();
            return new Set(visiblePlugins.map((plugin) => plugin.hash));
        });
    }, [allVisibleSelected, visiblePlugins]);

    const handleBatchSetEnabled = useCallback(
        async (enabled: boolean) => {
            if (batchBusy || selectedVisiblePlugins.length === 0) return;
            const targets = selectedVisiblePlugins;
            setBatchBusy(true);
            try {
                await pluginManager.batchSetPluginMeta(
                    targets.map((plugin) => ({ hash: plugin.hash, meta: { enabled } })),
                );
                setSelectedHashes(new Set());
                showToast(
                    t(enabled ? 'plugin.batch_enable_success' : 'plugin.batch_disable_success', {
                        count: targets.length,
                    }),
                    { type: 'success' },
                );
            } finally {
                setBatchBusy(false);
            }
        },
        [batchBusy, selectedVisiblePlugins, t],
    );

    const handleAliasSaved = useCallback((table: SourceAliasTable) => {
        setAliasTable(table);
        setPlatformGroup((prev) =>
            prev === PLATFORM_GROUP_ALL || prev === PLATFORM_GROUP_UNGROUPED || prev in table
                ? prev
                : PLATFORM_GROUP_ALL,
        );
        setSelectedHashes(new Set());
    }, []);

    const handleOpenAliasModal = useCallback(() => {
        showModal('PluginAliasModal', { table: aliasTable, onSaved: handleAliasSaved });
    }, [aliasTable, handleAliasSaved]);

    const handleOpenRecommendModal = useCallback(() => {
        showModal('PluginGroupRecommendModal', { aliasTable });
    }, [aliasTable]);

    return (
        <div className="p-plugin-manager">
            {/* 头部：标题 + 操作按钮 */}
            <div className="p-plugin-manager__header">
                <div className="p-plugin-manager__title-group">
                    <h2 className="p-plugin-manager__title">{t('plugin.plugin_management')}</h2>
                    {pluginCount > 0 && (
                        <span className="p-plugin-manager__count">
                            {t('plugin.plugin_count', { count: pluginCount })}
                        </span>
                    )}
                </div>
                <div className="p-plugin-manager__header-actions">
                    <Button
                        variant="secondary"
                        size="md"
                        icon={<ListChecks size={16} />}
                        onClick={handleToggleSelectionMode}
                    >
                        {selectionMode ? t('plugin.multi_select_exit') : t('common.multi_select')}
                    </Button>
                    <Button
                        variant="secondary"
                        size="md"
                        icon={<Sparkles size={16} />}
                        onClick={handleOpenRecommendModal}
                    >
                        {t('plugin.recommend_groups')}
                    </Button>
                    <Button
                        variant="secondary"
                        size="md"
                        icon={<Tags size={16} />}
                        onClick={handleOpenAliasModal}
                    >
                        {t('plugin.platform_alias')}
                    </Button>
                    {pluginCount > 0 && (
                        <Button
                            variant="secondary"
                            size="md"
                            icon={<Trash2 size={16} />}
                            onClick={handleUninstallAll}
                        >
                            {t('plugin.uninstall_all')}
                        </Button>
                    )}
                    <Button
                        variant="secondary"
                        size="md"
                        icon={<Rss size={16} />}
                        onClick={() => showModal('PluginSubscriptionModal')}
                    >
                        {t('plugin.subscription_setting')}
                    </Button>
                    <Button
                        variant="primary"
                        size="md"
                        icon={<Plus size={16} />}
                        onClick={() => showModal('PluginInstallModal')}
                    >
                        {t('plugin.install_plugin')}
                    </Button>
                </div>
            </div>

            {/* 筛选栏 */}
            {pluginCount > 0 && (
                <div className="p-plugin-manager__filters">
                    <Select
                        className="p-plugin-manager__filter"
                        value={statusFilter}
                        options={statusOptions}
                        onChange={handleStatusFilterChange}
                    />
                    <Select
                        className="p-plugin-manager__filter"
                        value={platformGroup}
                        options={platformGroupOptions}
                        onChange={handlePlatformGroupFilterChange}
                    />
                </div>
            )}

            {/* 多选批量操作栏 */}
            {selectionMode && pluginCount > 0 && (
                <div className="p-plugin-manager__selection-bar">
                    <div className="p-plugin-manager__selection-left">
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={handleSelectAll}
                            disabled={visiblePlugins.length === 0}
                        >
                            {allVisibleSelected ? t('common.deselect_all') : t('common.select_all')}
                        </Button>
                        <span className="p-plugin-manager__selection-count">
                            {t('plugin.selected_count', {
                                count: selectedVisiblePlugins.length,
                            })}
                        </span>
                    </div>
                    <div className="p-plugin-manager__selection-actions">
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleBatchSetEnabled(true)}
                            disabled={batchBusy || selectedVisiblePlugins.length === 0}
                        >
                            {t('plugin.batch_enable')}
                        </Button>
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleBatchSetEnabled(false)}
                            disabled={batchBusy || selectedVisiblePlugins.length === 0}
                        >
                            {t('plugin.batch_disable')}
                        </Button>
                    </div>
                </div>
            )}

            {/* 插件列表 */}
            <div className="p-plugin-manager__body">
                <PluginList
                    plugins={visiblePlugins}
                    meta={meta}
                    hasPlugins={pluginCount > 0}
                    canDrag={canDrag}
                    selectionMode={selectionMode}
                    selectedHashes={selectedHashes}
                    onToggleSelected={handleToggleSelected}
                />
            </div>
        </div>
    );
}
