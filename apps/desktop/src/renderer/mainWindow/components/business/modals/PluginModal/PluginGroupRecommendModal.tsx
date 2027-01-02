import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { recommendSourceGroups, type SourceAliasTable } from '@musicfree-mod/core';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Select } from '@renderer/mainWindow/components/ui/Select';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import pluginManager from '@infra/pluginManager/renderer';
import { usePlugins, usePluginMeta } from '@infra/pluginManager/renderer/hooks';
import { sortByPluginOrder } from '@infra/pluginManager/common/sortByOrder';
import { LOCAL_PLUGIN_HASH } from '@common/constant';
import {
    buildSourceRedirectPlan,
    isSourceRedirectPlanAlreadyConsistent,
} from '@renderer/mainWindow/core/pluginSourceGrouping';
import './index.scss';

export interface PluginGroupRecommendModalProps {
    close: () => void;
    aliasTable: SourceAliasTable;
}

/**
 * PluginGroupRecommendModal — 自动分组推荐弹窗
 *
 * 按当前生效的平台别名表对已装插件分组，为每组挑选主源并生成
 * sourceRedirectPlatform 写入计划；确认后通过 batchSetPluginMeta 批量写入。
 */
export default function PluginGroupRecommendModal({
    close,
    aliasTable,
}: PluginGroupRecommendModalProps) {
    const { t } = useTranslation();
    const rawPlugins = usePlugins();
    const meta = usePluginMeta();
    const [overwriteExisting, setOverwriteExisting] = useState(false);
    const [primaryByCanonical, setPrimaryByCanonical] = useState<Record<string, string>>({});
    const [applying, setApplying] = useState(false);

    const plugins = useMemo(
        () =>
            sortByPluginOrder(
                rawPlugins.filter((plugin) => plugin.hash !== LOCAL_PLUGIN_HASH),
                meta,
            ),
        [rawPlugins, meta],
    );
    const pluginByHash = useMemo(
        () => new Map(plugins.map((plugin) => [plugin.hash, plugin])),
        [plugins],
    );

    const recommendations = useMemo(
        () => recommendSourceGroups(plugins, aliasTable),
        [plugins, aliasTable],
    );

    const plan = useMemo(
        () =>
            buildSourceRedirectPlan(plugins, meta, recommendations, {
                overwriteExisting,
                primaryByCanonical,
            }),
        [plugins, meta, recommendations, overwriteExisting, primaryByCanonical],
    );
    const totalSkippedExisting = useMemo(
        () => plan.groups.reduce((sum, group) => sum + group.skippedExistingPlatforms.length, 0),
        [plan.groups],
    );
    const allPrimaryGroupsConsistent = useMemo(
        () => isSourceRedirectPlanAlreadyConsistent(plan),
        [plan],
    );

    const handlePrimaryChange = useCallback((canonical: string, hash: string) => {
        setPrimaryByCanonical((prev) => ({ ...prev, [canonical]: hash }));
    }, []);

    const handleApply = useCallback(async () => {
        if (plan.updates.length === 0 || applying) return;
        setApplying(true);
        try {
            await pluginManager.batchSetPluginMeta(plan.updates);
            showToast(t('plugin.recommend_applied', { count: plan.updates.length }), {
                type: 'success',
            });
            close();
        } finally {
            setApplying(false);
        }
    }, [applying, close, plan.updates, t]);

    return (
        <Modal
            open
            onClose={close}
            title={t('plugin.recommend_title')}
            subtitle={t('plugin.recommend_desc')}
            size="lg"
            footer={
                <div className="plugin-modal__footer-actions">
                    <Button variant="secondary" onClick={close} disabled={applying}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        onClick={handleApply}
                        disabled={plan.updates.length === 0 || applying}
                        loading={applying}
                    >
                        {t('plugin.recommend_apply')}
                    </Button>
                </div>
            }
        >
            <div className="plugin-modal__recommend">
                {recommendations.length === 0 ? (
                    <p className="plugin-modal__muted-text">{t('plugin.recommend_empty')}</p>
                ) : (
                    <>
                        <div className="plugin-modal__recommend-groups">
                            {plan.groups.map((group) => (
                                <div
                                    className="plugin-modal__recommend-group"
                                    key={group.canonical}
                                >
                                    <div className="plugin-modal__recommend-group-header">
                                        <span className="plugin-modal__recommend-group-name">
                                            {group.canonical}
                                        </span>
                                        <span className="plugin-modal__recommend-group-platforms">
                                            {group.platforms.join(' / ')}
                                        </span>
                                    </div>
                                    {group.needsConfirm.length > 0 && (
                                        <p className="plugin-modal__recommend-warn">
                                            {t('plugin.recommend_needs_confirm', {
                                                platforms: group.needsConfirm.join(' / '),
                                            })}
                                        </p>
                                    )}
                                    {group.primary ? (
                                        <>
                                            <div className="plugin-modal__recommend-primary-row">
                                                <span className="plugin-modal__recommend-primary-label">
                                                    {t('plugin.recommend_primary')}
                                                </span>
                                                <Select
                                                    className="plugin-modal__recommend-select"
                                                    value={group.primary.hash}
                                                    options={group.candidates.map((candidate) => {
                                                        const version = pluginByHash.get(
                                                            candidate.hash,
                                                        )?.version;
                                                        return {
                                                            value: candidate.hash,
                                                            label: version
                                                                ? `${candidate.platform} v${version}`
                                                                : candidate.platform,
                                                        };
                                                    })}
                                                    onChange={(hash) =>
                                                        handlePrimaryChange(group.canonical, hash)
                                                    }
                                                    disabled={applying}
                                                />
                                            </div>
                                            {group.skippedExistingPlatforms.length > 0 && (
                                                <p className="plugin-modal__muted-text">
                                                    {t('plugin.recommend_kept_existing', {
                                                        count: group.skippedExistingPlatforms
                                                            .length,
                                                    })}
                                                </p>
                                            )}
                                        </>
                                    ) : (
                                        <p className="plugin-modal__recommend-warn">
                                            {t('plugin.recommend_skip_no_primary')}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>

                        <label className="plugin-modal__recommend-overwrite">
                            <input
                                type="checkbox"
                                className="plugin-modal__checkbox"
                                checked={overwriteExisting}
                                onChange={(e) => setOverwriteExisting(e.target.checked)}
                            />
                            <span className="plugin-modal__recommend-overwrite-text">
                                <span className="plugin-modal__recommend-overwrite-title">
                                    {t('plugin.recommend_overwrite_existing')}
                                </span>
                                <span className="plugin-modal__muted-text">
                                    {t('plugin.recommend_overwrite_existing_desc')}
                                </span>
                            </span>
                        </label>

                        {plan.updates.length > 0 && (
                            <p className="plugin-modal__muted-text">
                                {t('plugin.recommend_updates_count', {
                                    count: plan.updates.length,
                                })}
                            </p>
                        )}
                        {!overwriteExisting && totalSkippedExisting > 0 && (
                            <p className="plugin-modal__recommend-warn">
                                {t('plugin.recommend_existing_requires_overwrite')}
                            </p>
                        )}
                        {plan.updates.length === 0 &&
                            totalSkippedExisting === 0 &&
                            allPrimaryGroupsConsistent && (
                                <p className="plugin-modal__muted-text">
                                    {t('plugin.recommend_already_consistent')}
                                </p>
                            )}
                        {plan.updates.length === 0 &&
                            totalSkippedExisting === 0 &&
                            !allPrimaryGroupsConsistent && (
                                <p className="plugin-modal__muted-text">
                                    {t('plugin.recommend_no_updates')}
                                </p>
                            )}
                    </>
                )}
            </div>
        </Modal>
    );
}
