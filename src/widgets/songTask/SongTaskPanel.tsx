/**
 * 全局任务浮层：运行中显示进度与停止 / 隐藏；完成后显示统计结果与后续动作
 * 非模态卡片，不阻塞切歌 / 搜索 / 浏览其它页面；隐藏后状态仍保留在全局 store
 */
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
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

import {
    applyDetectPending,
    cancelRunningTask,
    dismissSongTaskResult,
    hideSongTaskPanel,
} from './runner';
import {
    useRunningSongTask,
    useSongTaskPanelVisible,
    useSongTaskPendingBusy,
    useSongTaskProgress,
    useSongTaskQueueCount,
    useSongTaskResult,
} from './store';

import type { RunningSongTask, SongTaskProgress } from './types';

function progressLabel(
    t: ReturnType<typeof useT>,
    task: RunningSongTask,
    progress: SongTaskProgress | null,
): string {
    const processed = progress?.processed ?? 0;
    const total = progress?.total ?? null;
    if (task.kind === 'repair') {
        return total === null
            ? t('songTask.repair.preparing')
            : t('songTask.repair.progress', {
                  current: Math.min(processed + 1, total),
                  total,
              });
    }
    if (task.kind === 'detect') {
        return total === null
            ? t('songTask.detect.preparing')
            : t('songTask.detect.progress', {
                  current: Math.min(processed + 1, total),
                  total,
              });
    }
    return total === null
        ? t('songTask.pluginTest.preparing')
        : t('songTask.pluginTest.progress', {
              current: Math.min(processed + 1, total),
              total,
          });
}

function taskTitle(t: ReturnType<typeof useT>, kind: RunningSongTask['kind']) {
    return t(`songTask.kind.${kind}`);
}

function RunningContent({
    task,
    progress,
}: {
    task: RunningSongTask;
    progress: SongTaskProgress | null;
}) {
    const t = useT();
    const queueCount = useSongTaskQueueCount();
    const label = progressLabel(t, task, progress);
    const total = progress?.total ?? null;
    const processed = progress?.processed ?? 0;
    return (
        <>
            <Text size="lg" weight="bold" numberOfLines={1}>
                {taskTitle(t, task.kind)}
            </Text>
            <Text
                size="sm"
                color="textSecondary"
                numberOfLines={1}
                accessibilityLiveRegion="polite"
            >
                {label}
            </Text>
            <ProgressBar
                value={
                    total === null || total === 0
                        ? undefined
                        : processed / total
                }
                accessibilityLabel={label}
            />
            {queueCount > 0 ? (
                <Text size="xs" color="textSecondary" numberOfLines={1}>
                    {t('songTask.queuedCount', { count: queueCount })}
                </Text>
            ) : null}
            <View style={styles.actions}>
                <Button
                    variant="outline"
                    tone="danger"
                    size="sm"
                    onPress={cancelRunningTask}
                >
                    {t('songTask.action.stop')}
                </Button>
                <Button
                    variant="outline"
                    tone="neutral"
                    size="sm"
                    onPress={hideSongTaskPanel}
                >
                    {t('songTask.action.hide')}
                </Button>
            </View>
        </>
    );
}

function ResultContent() {
    const t = useT();
    const result = useSongTaskResult();
    const pendingBusy = useSongTaskPendingBusy();
    if (!result) {
        return null;
    }
    if (result.kind === 'detect') {
        const { checked, playable, failed } = result.result;
        return (
            <>
                <Text size="lg" weight="bold" numberOfLines={1}>
                    {t('songTask.detect.resultTitle')}
                </Text>
                <Text size="sm" color="textSecondary" lineHeight="normal">
                    {t('songTask.detect.resultStats', {
                        checked,
                        playable,
                        failed,
                    })}
                </Text>
                {failed > 0 ? (
                    <>
                        <Text size="sm" color="textSecondary" lineHeight="normal">
                            {t('songTask.detect.resultAsk', { failed })}
                        </Text>
                        <View style={styles.actions}>
                            <Button
                                variant="outline"
                                tone="neutral"
                                size="sm"
                                onPress={hideSongTaskPanel}
                            >
                                {t('songTask.action.hide')}
                            </Button>
                            <Button
                                variant="outline"
                                tone="neutral"
                                size="sm"
                                onPress={dismissSongTaskResult}
                            >
                                {t('songTask.action.no')}
                            </Button>
                            <Button
                                variant="filled"
                                tone="primary"
                                size="sm"
                                loading={pendingBusy}
                                disabled={pendingBusy}
                                onPress={() => {
                                    applyDetectPending().catch(() => {});
                                }}
                            >
                                {t('songTask.action.yes')}
                            </Button>
                        </View>
                    </>
                ) : (
                    <View style={styles.actions}>
                        <Button
                            variant="filled"
                            tone="primary"
                            size="sm"
                            onPress={dismissSongTaskResult}
                        >
                            {t('songTask.action.confirm')}
                        </Button>
                    </View>
                )}
            </>
        );
    }
    if (result.kind === 'repair') {
        const { checked, repaired, failed, restricted } = result.result;
        return (
            <>
                <Text size="lg" weight="bold" numberOfLines={1}>
                    {t('songTask.repair.resultTitle')}
                </Text>
                <Text size="sm" color="textSecondary" lineHeight="normal">
                    {restricted > 0
                        ? t('songTask.repair.resultStatsRestricted', {
                              checked,
                              repaired,
                              failed,
                              restricted,
                          })
                        : t('songTask.repair.resultStats', {
                              checked,
                              repaired,
                              failed,
                          })}
                </Text>
                <View style={styles.actions}>
                    <Button
                        variant="filled"
                        tone="primary"
                        size="sm"
                        onPress={dismissSongTaskResult}
                    >
                        {t('songTask.action.confirm')}
                    </Button>
                </View>
            </>
        );
    }
    const { tested, kept, closed, noSamples } = result.result;
    return (
        <>
            <Text size="lg" weight="bold" numberOfLines={1}>
                {t('songTask.pluginTest.resultTitle')}
            </Text>
            <Text size="sm" color="textSecondary" lineHeight="normal">
                {t('songTask.pluginTest.resultStats', {
                    tested,
                    kept,
                    closed,
                    noSamples,
                })}
            </Text>
            <View style={styles.actions}>
                <Button
                    variant="filled"
                    tone="primary"
                    size="sm"
                    onPress={dismissSongTaskResult}
                >
                    {t('songTask.action.confirm')}
                </Button>
            </View>
        </>
    );
}

/** 全局任务浮层卡片：仅在有运行中任务或结果且未隐藏时渲染 */
export function SongTaskPanel() {
    const colors = useColors();
    const insets = useSafeAreaInsets();
    const visible = useSongTaskPanelVisible();
    const running = useRunningSongTask();
    const progress = useSongTaskProgress();
    const result = useSongTaskResult();
    if (!visible || (!running && !result)) {
        return null;
    }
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
            <View
                style={[
                    styles.card,
                    elevation.md,
                    {
                        backgroundColor: colors.overlaySurface,
                        borderColor: colors.border,
                        shadowColor: colors.shadow,
                    },
                ]}
            >
                {running ? (
                    <RunningContent task={running} progress={progress} />
                ) : (
                    <ResultContent />
                )}
            </View>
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
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingHorizontal: layout.screenGutter,
    },
    card: {
        width: '100%',
        maxWidth: layout.dialogMaxWidth,
        borderRadius: radius.lg,
        borderWidth: borderWidth.hairline,
        padding: space.lg,
        gap: space.sm,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: space.sm,
        marginTop: space.xs,
    },
});
