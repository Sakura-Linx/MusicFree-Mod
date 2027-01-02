import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, List, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
    normalizeAliasToken,
    parseSourceAliasTable,
    serializeSourceAliasTable,
    type SourceAliasTable,
} from '@musicfree-mod/core';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Input } from '@renderer/mainWindow/components/ui/Input';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import {
    resetSourceAliasTable,
    saveEffectiveSourceAliasTable,
    stripEmptyAliasGroups,
} from '@renderer/common/sourceAliasTable';
import './index.scss';

export interface PluginAliasModalProps {
    close: () => void;
    table: SourceAliasTable;
    onSaved: (table: SourceAliasTable) => void;
}

function cloneTable(table: SourceAliasTable): SourceAliasTable {
    const result: SourceAliasTable = {};
    for (const [group, aliases] of Object.entries(table)) {
        result[group] = [...aliases];
    }
    return result;
}

/**
 * PluginAliasModal — 平台别名表编辑弹窗
 *
 * 默认展示合并内置表并过滤空组后的别名表；
 * 支持列表编辑（增删平台组和别名）与文本编辑/粘贴两种方式。
 */
export default function PluginAliasModal({ close, table, onSaved }: PluginAliasModalProps) {
    const { t } = useTranslation();
    const [edited, setEdited] = useState<SourceAliasTable>(() => cloneTable(table));
    const [mode, setMode] = useState<'list' | 'text'>('list');
    const [text, setText] = useState(() => serializeSourceAliasTable(table));
    const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});
    const [newGroupName, setNewGroupName] = useState('');
    const [newGroupAliases, setNewGroupAliases] = useState('');
    const [error, setError] = useState<string | null>(null);

    const groupEntries = useMemo(() => Object.entries(edited), [edited]);

    const removeGroup = useCallback((group: string) => {
        setError(null);
        setEdited((prev) => {
            const next = { ...prev };
            delete next[group];
            return next;
        });
    }, []);

    const removeAlias = useCallback((group: string, alias: string) => {
        setError(null);
        setEdited((prev) => ({
            ...prev,
            [group]: (prev[group] ?? []).filter((item) => item !== alias),
        }));
    }, []);

    const addAlias = useCallback(
        (group: string) => {
            const draft = aliasDrafts[group] ?? '';
            const tokens = draft
                .split(/[,，]/)
                .map((item) => normalizeAliasToken(item))
                .filter(Boolean);
            if (tokens.length === 0) return;
            setError(null);
            setEdited((prev) => {
                const current = prev[group] ?? [];
                const next = [...current];
                for (const token of tokens) {
                    if (!next.includes(token)) next.push(token);
                }
                return { ...prev, [group]: next };
            });
            setAliasDrafts((prev) => ({ ...prev, [group]: '' }));
        },
        [aliasDrafts],
    );

    const addGroup = useCallback(() => {
        const rawName = newGroupName.trim();
        if (!normalizeAliasToken(rawName)) {
            setError(t('plugin.alias_group_required'));
            return;
        }
        const parsed = parseSourceAliasTable(`${rawName}: ${newGroupAliases}`);
        if (!parsed) {
            setError(t('plugin.alias_invalid_format'));
            return;
        }
        const group = Object.keys(parsed)[0];
        const aliases = parsed[group] ?? [];
        if (aliases.length === 0) {
            setError(t('plugin.alias_group_needs_alias'));
            return;
        }
        if (Object.prototype.hasOwnProperty.call(edited, group)) {
            setError(t('plugin.alias_group_exists'));
            return;
        }
        setEdited((prev) => ({ ...prev, [group]: aliases }));
        setNewGroupName('');
        setNewGroupAliases('');
        setError(null);
    }, [edited, newGroupAliases, newGroupName, t]);

    const switchToText = useCallback(() => {
        setText(serializeSourceAliasTable(edited));
        setMode('text');
        setError(null);
    }, [edited]);

    const switchToList = useCallback(() => {
        const parsed = parseSourceAliasTable(text);
        if (!parsed) {
            setError(t('plugin.alias_invalid_format'));
            return;
        }
        setEdited(stripEmptyAliasGroups(parsed));
        setMode('list');
        setError(null);
    }, [t, text]);

    const handleSave = useCallback(() => {
        let effective: SourceAliasTable;
        if (mode === 'text') {
            const parsed = parseSourceAliasTable(text);
            if (!parsed) {
                setError(t('plugin.alias_invalid_format'));
                return;
            }
            effective = stripEmptyAliasGroups(parsed);
        } else {
            effective = stripEmptyAliasGroups(edited);
        }
        if (Object.keys(effective).length === 0) {
            setError(t('plugin.alias_empty'));
            return;
        }
        const saved = saveEffectiveSourceAliasTable(effective);
        onSaved(saved);
        showToast(t('plugin.alias_saved'), { type: 'success' });
        close();
    }, [close, edited, mode, onSaved, t, text]);

    const handleRestoreDefault = useCallback(() => {
        const restored = resetSourceAliasTable();
        onSaved(restored);
        showToast(t('plugin.alias_restored'), { type: 'success' });
        close();
    }, [close, onSaved, t]);

    return (
        <Modal
            open
            onClose={close}
            title={t('plugin.platform_alias')}
            subtitle={t('plugin.platform_alias_desc')}
            size="lg"
            footer={
                <div className="plugin-modal__footer-actions">
                    <Button variant="secondary" onClick={close}>
                        {t('common.cancel')}
                    </Button>
                    <Button variant="primary" onClick={handleSave}>
                        {t('common.save')}
                    </Button>
                </div>
            }
        >
            <div className="plugin-modal__alias">
                <div className="plugin-modal__alias-toolbar">
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={mode === 'list' ? <FileText size={14} /> : <List size={14} />}
                        onClick={mode === 'list' ? switchToText : switchToList}
                    >
                        {mode === 'list'
                            ? t('plugin.alias_text_mode')
                            : t('plugin.alias_list_mode')}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        icon={<RotateCcw size={14} />}
                        onClick={handleRestoreDefault}
                    >
                        {t('plugin.alias_restore_default')}
                    </Button>
                </div>

                {error && (
                    <p className="plugin-modal__alias-error" role="alert">
                        {error}
                    </p>
                )}

                {mode === 'list' ? (
                    <>
                        <div className="plugin-modal__alias-groups">
                            {groupEntries.map(([group, aliases]) => (
                                <div className="plugin-modal__alias-group" key={group}>
                                    <div className="plugin-modal__alias-group-header">
                                        <span className="plugin-modal__alias-group-name">
                                            {group}
                                        </span>
                                        <button
                                            type="button"
                                            className="plugin-modal__alias-remove-btn"
                                            onClick={() => removeGroup(group)}
                                            aria-label={t('plugin.alias_remove_group')}
                                            title={t('plugin.alias_remove_group')}
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                    <div className="plugin-modal__alias-tokens">
                                        {aliases.map((alias) => (
                                            <span className="plugin-modal__alias-token" key={alias}>
                                                {alias}
                                                <button
                                                    type="button"
                                                    className="plugin-modal__alias-token-remove"
                                                    onClick={() => removeAlias(group, alias)}
                                                    aria-label={t('plugin.alias_remove_alias')}
                                                >
                                                    <X size={10} />
                                                </button>
                                            </span>
                                        ))}
                                        <div className="plugin-modal__alias-alias-add">
                                            <Input
                                                className="plugin-modal__alias-input"
                                                value={aliasDrafts[group] ?? ''}
                                                placeholder={t(
                                                    'plugin.alias_add_alias_placeholder',
                                                )}
                                                onChange={(e) =>
                                                    setAliasDrafts((prev) => ({
                                                        ...prev,
                                                        [group]: e.target.value,
                                                    }))
                                                }
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        addAlias(group);
                                                    }
                                                }}
                                            />
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => addAlias(group)}
                                            >
                                                {t('common.add')}
                                            </Button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="plugin-modal__alias-add-group">
                            <Input
                                className="plugin-modal__alias-input"
                                value={newGroupName}
                                placeholder={t('plugin.alias_group_name')}
                                onChange={(e) => setNewGroupName(e.target.value)}
                            />
                            <Input
                                className="plugin-modal__alias-input"
                                value={newGroupAliases}
                                placeholder={t('plugin.alias_aliases_placeholder')}
                                onChange={(e) => setNewGroupAliases(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        addGroup();
                                    }
                                }}
                            />
                            <Button
                                variant="secondary"
                                size="sm"
                                icon={<Plus size={14} />}
                                onClick={addGroup}
                            >
                                {t('plugin.alias_add_group')}
                            </Button>
                        </div>
                    </>
                ) : (
                    <textarea
                        className="plugin-modal__alias-textarea"
                        value={text}
                        rows={14}
                        spellCheck={false}
                        onChange={(e) => {
                            setText(e.target.value);
                            setError(null);
                        }}
                    />
                )}
            </div>
        </Modal>
    );
}
