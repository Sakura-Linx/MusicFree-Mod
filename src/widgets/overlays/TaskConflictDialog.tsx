/**
 * 全局任务冲突弹窗：已有任务运行时启动另一个任务，提供三选一
 * 确认 = 中断当前并立即执行新任务；取消 = 保持现状；等待执行 = 加入队列等当前自然结束
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { defineDialog } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';

import type { OverlayProps } from '@/components/overlay';

export type TaskConflictChoice = 'confirm' | 'cancel' | 'wait';

export interface TaskConflictOptions {
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
    waitText: string;
}

function TaskConflictDialogView({
    payload,
    close,
}: OverlayProps<TaskConflictOptions, TaskConflictChoice>) {
    return (
        <View style={styles.root}>
            <Text size="xl" weight="bold" lineHeight="tight">
                {payload.title}
            </Text>
            <ScrollView style={styles.messageScroll} bounces={false}>
                <Text
                    color="textSecondary"
                    lineHeight="normal"
                    style={styles.message}
                >
                    {payload.message}
                </Text>
            </ScrollView>
            <View style={styles.actions}>
                <Button
                    variant="ghost"
                    tone="neutral"
                    onPress={() => close('cancel')}
                >
                    {payload.cancelText}
                </Button>
                <Button
                    variant="outline"
                    tone="primary"
                    onPress={() => close('wait')}
                >
                    {payload.waitText}
                </Button>
                <Button
                    variant="filled"
                    tone="primary"
                    onPress={() => close('confirm')}
                >
                    {payload.confirmText}
                </Button>
            </View>
        </View>
    );
}

/** 任务冲突弹窗：返回 confirm / wait / cancel；返回键 / backdrop 视为取消 */
export const showTaskConflictDialog = defineDialog(TaskConflictDialogView);

const styles = StyleSheet.create({
    root: {
        flexShrink: 1,
    },
    messageScroll: {
        flexGrow: 0,
        flexShrink: 1,
    },
    message: {
        marginTop: space.sm,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: space.sm,
        marginTop: space.xl,
    },
});
