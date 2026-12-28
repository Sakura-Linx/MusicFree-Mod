import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { CheckboxGroup } from '@renderer/mainWindow/components/ui/CheckboxGroup';
import songTaskManager from '@renderer/mainWindow/core/songTask/manager';
import {
    filterSourcePreferences,
    getSourceRepairPluginOptions,
    loadSourceRepairPreferences,
    saveSourceRepairPreferences,
} from '@renderer/mainWindow/core/playlistSourceRepair/preference';
import {
    countSourceRepairCandidates,
    createSourceRepairTaskDefinition,
} from '@renderer/mainWindow/core/playlistSourceRepair/runtime';
import './index.scss';

const LOCAL_SOURCE_VALUE = '__local__';
const PLUGIN_SOURCE_PREFIX = 'plugin:';

function pluginValue(hash: string): string {
    return `${PLUGIN_SOURCE_PREFIX}${hash}`;
}

export interface SourceRepairConfirmModalProps {
    close: () => void;
    playlistId: string;
}

/**
 * SourceRepairConfirmModal — 确认修复歌单歌曲源并选择优先来源
 */
export default function SourceRepairConfirmModal({
    close,
    playlistId,
}: SourceRepairConfirmModalProps) {
    const { t } = useTranslation();

    const pluginOptions = useMemo(() => getSourceRepairPluginOptions(), []);
    const availableHashes = useMemo(
        () => new Set(pluginOptions.map((plugin) => plugin.hash)),
        [pluginOptions],
    );

    const [selected, setSelected] = useState<string[]>(() => {
        const preferences = loadSourceRepairPreferences(availableHashes);
        const values: string[] = [];
        if (preferences.includeLocal) values.push(LOCAL_SOURCE_VALUE);
        for (const plugin of pluginOptions) {
            if (preferences.pluginHashes.includes(plugin.hash)) {
                values.push(pluginValue(plugin.hash));
            }
        }
        if (values.length === 0) values.push(LOCAL_SOURCE_VALUE);
        return values;
    });
    const [count, setCount] = useState<number | null>(null);
    const [countError, setCountError] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setCount(null);
        setCountError(false);
        countSourceRepairCandidates(playlistId)
            .then((value) => {
                if (!cancelled) setCount(value);
            })
            .catch(() => {
                if (!cancelled) setCountError(true);
            });
        return () => {
            cancelled = true;
        };
    }, [playlistId]);

    const checkboxOptions = useMemo(
        () => [
            { value: LOCAL_SOURCE_VALUE, label: t('playlist.source_repair_local') },
            ...pluginOptions.map((plugin) => ({
                value: pluginValue(plugin.hash),
                label: plugin.platform,
            })),
        ],
        [pluginOptions, t],
    );

    const handleConfirm = useCallback(() => {
        if (selected.length === 0 || count === null) return;
        const includeLocal = selected.includes(LOCAL_SOURCE_VALUE);
        const pluginHashes = pluginOptions
            .filter((plugin) => selected.includes(pluginValue(plugin.hash)))
            .map((plugin) => plugin.hash);
        const preferences = filterSourcePreferences(
            { includeLocal, pluginHashes },
            availableHashes,
        );
        saveSourceRepairPreferences(preferences);
        songTaskManager.start(createSourceRepairTaskDefinition(playlistId, preferences));
        close();
    }, [selected, count, pluginOptions, availableHashes, playlistId, close]);

    const message = countError
        ? t('playlist.source_repair_count_failed')
        : count === null
          ? t('playlist.source_repair_checking')
          : t('playlist.source_repair_confirm_message', { count });

    return (
        <Modal
            open
            onClose={close}
            title={t('playlist.source_repair')}
            size="sm"
            footer={
                <>
                    <Button variant="secondary" onClick={close}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        onClick={handleConfirm}
                        disabled={selected.length === 0 || count === null}
                    >
                        {t('playlist.source_repair_start')}
                    </Button>
                </>
            }
        >
            <div className="b-source-repair-modal">
                <p className="b-source-repair-modal__message">{message}</p>
                <div className="b-source-repair-modal__section">
                    <div className="b-source-repair-modal__label">
                        {t('playlist.source_repair_preferred_sources')}
                    </div>
                    <div className="b-source-repair-modal__sources">
                        <CheckboxGroup
                            value={selected}
                            options={checkboxOptions}
                            onChange={setSelected}
                        />
                    </div>
                    {selected.length === 0 && (
                        <div className="b-source-repair-modal__hint">
                            {t('playlist.source_repair_select_at_least_one')}
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    );
}
