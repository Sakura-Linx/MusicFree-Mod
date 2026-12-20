/**
 * 修复歌曲源的进度条：读取歌单时不确定态，之后按「第 X / Y 首」显示确定进度
 * 只订阅本例歌单的进度 atom，每处理完一首只重渲本组件，不带动歌单列表
 */
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { useCurrentMusic } from '@/core/player';
import { borderWidth, layout, space, useColors } from '@/design';
import { useT } from '@/i18n';

import { useSourceRepairProgress } from '../store';

export function RepairProgressBanner({ playlistId }: { playlistId: string }) {
    const t = useT();
    const colors = useColors();
    const insets = useSafeAreaInsets();
    const current = useCurrentMusic();
    const progress = useSourceRepairProgress(playlistId);
    if (!progress) {
        return null;
    }
    const { processed, total } = progress;
    const label =
        total === null
            ? t('playlistDetail.repairSource.preparing')
            : t('playlistDetail.repairSource.progress', {
                  current: Math.min(processed + 1, total),
                  total,
              });
    return (
        <View
            style={[
                styles.root,
                {
                    backgroundColor: colors.surface,
                    borderTopColor: colors.border,
                    // 有播放条时底部安全区由播放条承接，没有时自己让出色带
                    paddingBottom: current
                        ? space.md
                        : Math.max(space.md, insets.bottom),
                },
            ]}
        >
            <Text size="sm" color="textSecondary" numberOfLines={1}>
                {label}
            </Text>
            <ProgressBar
                value={
                    total === null || total === 0 ? undefined : processed / total
                }
                accessibilityLabel={label}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.sm,
        gap: space.xs,
        borderTopWidth: borderWidth.hairline,
    },
});
