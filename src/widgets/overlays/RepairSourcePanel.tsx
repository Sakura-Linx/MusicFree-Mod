/**
 * 修复歌曲源面板（组合内容，非壳）：确认修复范围，并让用户勾选优先使用的来源
 * 只收集决定，不执行——修复由调用方跑，面板在开写前就已关闭
 * 来源列表由调用方按「当前仍可用」筛好传入，面板不再读插件管理器
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { PanelCheckRow } from '@/components/ui/PanelCheckRow';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';

/** 一个可勾选的修复来源：platform 是插件平台 ID（本地为固定 wire 值），label 是展示名 */
export interface RepairSourceItem {
    platform: string;
    label: string;
}

export interface RepairSourceOptions {
    /** 待检查的在线歌曲数 */
    count: number;
    /** 当前可用的来源，顺序即展示顺序（调用方把本地排在最前） */
    sources: readonly RepairSourceItem[];
    /** 上次勾选的来源，已按当前可用来源过滤 */
    selectedPlatforms: readonly string[];
}

function RepairSourcePanelView({
    payload,
    close,
}: OverlayProps<RepairSourceOptions, string[]>) {
    const t = useT();
    const { count, sources } = payload;
    // 只认当前列表里的 ID：插件可能在两次打开之间被删除
    const [selected, setSelected] = useState<string[]>(() => {
        const available = new Set(sources.map(source => source.platform));
        return payload.selectedPlatforms.filter(platform =>
            available.has(platform),
        );
    });

    const toggle = (platform: string) => {
        setSelected(current =>
            current.includes(platform)
                ? current.filter(item => item !== platform)
                : [...current, platform],
        );
    };

    return (
        <ScrollView contentContainerStyle={styles.root}>
            <Text size="xl" weight="bold" lineHeight="tight">
                {t('repairSourcePanel.title')}
            </Text>
            <Text size="sm" color="textSecondary">
                {t('repairSourcePanel.message', { count })}
            </Text>
            <Text size="sm" color="textSecondary">
                {t('repairSourcePanel.hint')}
            </Text>
            {sources.length > 0 ? (
                <View style={styles.list}>
                    {sources.map(source => (
                        <PanelCheckRow
                            key={source.platform}
                            checked={selected.includes(source.platform)}
                            onPress={() => toggle(source.platform)}
                            label={source.label}
                        />
                    ))}
                </View>
            ) : null}
            <View style={styles.actions}>
                <Button
                    variant="outline"
                    tone="neutral"
                    style={styles.actionBtn}
                    onPress={() => close()}
                >
                    {t('common.cancel')}
                </Button>
                <Button
                    variant="filled"
                    tone="primary"
                    style={styles.actionBtn}
                    onPress={() => close(selected)}
                >
                    {t('common.confirm')}
                </Button>
            </View>
        </ScrollView>
    );
}

/** 修复歌曲源面板：`await showRepairSourcePanel({...})` → 勾选的来源平台 ID，取消 / 返回键 / backdrop 为 undefined */
export const showRepairSourcePanel = definePanel(RepairSourcePanelView);

const styles = StyleSheet.create({
    root: {
        paddingHorizontal: space.lg,
        gap: space.md,
    },
    list: {
        gap: space.xs,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
    },
    actionBtn: {
        flex: 1,
    },
});
