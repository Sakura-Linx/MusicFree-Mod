/**
 * 全局任务入口胶囊：浮层隐藏后仍显示，点按恢复进度或结果
 * 只在有运行中任务或未确认结果时出现，不阻塞页面其它交互
 */
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import {
    borderWidth,
    elevation,
    layout,
    radius,
    space,
    useColors,
    zIndex,
} from '@/design';
import { useT } from '@/i18n';

import { showSongTaskPanel } from './runner';
import {
    useRunningSongTask,
    useSongTaskPanelVisible,
    useSongTaskResult,
} from './store';

export function SongTaskEntry() {
    const t = useT();
    const colors = useColors();
    const insets = useSafeAreaInsets();
    const visible = useSongTaskPanelVisible();
    const running = useRunningSongTask();
    const result = useSongTaskResult();
    if (visible || (!running && !result)) {
        return null;
    }
    const label = running
        ? t('songTask.entry.running', {
              name: t(`songTask.kind.${running.kind}`),
          })
        : t('songTask.entry.result', {
              name: t(`songTask.kind.${result!.kind}`),
          });
    return (
        <View
            pointerEvents="box-none"
            style={[
                styles.wrapper,
                {
                    paddingBottom:
                        insets.bottom + layout.miniPlayerHeight + space.sm,
                },
            ]}
        >
            <Pressable
                onPress={showSongTaskPanel}
                accessibilityRole="button"
                accessibilityLabel={label}
                style={[
                    styles.pill,
                    elevation.md,
                    {
                        backgroundColor: colors.overlaySurface,
                        borderColor: colors.border,
                        shadowColor: colors.shadow,
                    },
                ]}
            >
                <Icon
                    name={running ? 'loader-circle' : 'circle-check'}
                    size="sm"
                    color="primary"
                />
                <Text size="sm" weight="medium" numberOfLines={1}>
                    {label}
                </Text>
            </Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    wrapper: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: zIndex.sticky,
        alignItems: 'flex-end',
        justifyContent: 'flex-end',
        paddingHorizontal: layout.screenGutter,
    },
    pill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.full,
        borderWidth: borderWidth.hairline,
        maxWidth: '100%',
    },
});
