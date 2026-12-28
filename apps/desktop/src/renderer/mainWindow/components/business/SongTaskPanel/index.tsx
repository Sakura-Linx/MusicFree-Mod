import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CircleCheck, CircleX, Loader2, Minus, X } from 'lucide-react';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { ProgressBar } from '@renderer/mainWindow/components/ui/ProgressBar';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import i18n from '@infra/i18n/renderer';
import songTaskManager from '@renderer/mainWindow/core/songTask/manager';
import { useSongTaskConflict, useSongTaskSnapshot } from '@renderer/mainWindow/core/songTask/hooks';
import type { ISongTaskSnapshot } from '@renderer/mainWindow/core/songTask/types';
import './index.scss';

function isActiveStatus(status: ISongTaskSnapshot['status']): boolean {
    return status === 'running' || status === 'stopping';
}

/** 全局歌曲任务浮动面板：运行进度、结束结果、后台入口与退出确认 */
export function SongTaskPanel() {
    const { t } = useTranslation();
    const snapshot = useSongTaskSnapshot();
    const [exitConfirmOpen, setExitConfirmOpen] = useState(false);

    // 全局完成/停止/失败 Toast；进度 atom 只在这里订阅，不影响歌单页面
    useEffect(
        () =>
            songTaskManager.onFinished(({ snapshot: finished }) => {
                if (finished.status === 'completed') {
                    showToast(
                        finished.resultText ??
                            i18n.t('playlist.source_repair_completed', {
                                count: finished.succeeded,
                            }),
                        { type: 'success' },
                    );
                } else if (finished.status === 'stopped') {
                    showToast(
                        finished.resultText ??
                            i18n.t('playlist.source_repair_stopped', {
                                count: finished.succeeded,
                            }),
                        { type: 'info' },
                    );
                } else if (finished.status === 'failed') {
                    showToast(i18n.t('playlist.source_repair_failed'), {
                        type: 'error',
                        description: finished.errorText,
                    });
                }
            }),
        [],
    );

    const handleCloseClick = useCallback(() => {
        if (!snapshot) return;
        if (isActiveStatus(snapshot.status)) {
            setExitConfirmOpen(true);
            return;
        }
        songTaskManager.dismissResult();
    }, [snapshot]);

    const handleStopFromExit = useCallback(() => {
        songTaskManager.requestStopCurrent();
        songTaskManager.minimizePanel();
        setExitConfirmOpen(false);
    }, []);

    const handleContinueInBackground = useCallback(() => {
        songTaskManager.minimizePanel();
        setExitConfirmOpen(false);
    }, []);

    if (!snapshot) return null;

    const active = isActiveStatus(snapshot.status);
    const progressPercent =
        snapshot.total > 0 ? Math.round((snapshot.current / snapshot.total) * 100) : 0;

    const statusText = (() => {
        if (snapshot.status === 'running') {
            if (snapshot.indeterminate) return t('playlist.source_repair_reading');
            return t('playlist.source_repair_progress', {
                current: snapshot.current,
                total: snapshot.total,
            });
        }
        if (snapshot.status === 'stopping') {
            return t('playlist.source_repair_stopping');
        }
        if (snapshot.status === 'completed') {
            return (
                snapshot.resultText ??
                t('playlist.source_repair_completed', { count: snapshot.succeeded })
            );
        }
        if (snapshot.status === 'stopped') {
            return (
                snapshot.resultText ??
                t('playlist.source_repair_stopped', { count: snapshot.succeeded })
            );
        }
        return t('playlist.source_repair_failed');
    })();

    const countsText = t('playlist.source_repair_result_counts', {
        succeeded: snapshot.succeeded,
        failed: snapshot.failed,
    });

    if (!snapshot.panelOpen) {
        return (
            <button
                type="button"
                className="b-song-task-panel b-song-task-panel--minimized"
                onClick={() => songTaskManager.openPanel()}
                title={t('playlist.source_repair')}
            >
                {active ? (
                    <Loader2 size={16} className="b-song-task-panel__spin" />
                ) : snapshot.status === 'completed' ? (
                    <CircleCheck size={16} className="b-song-task-panel__entry-icon is-success" />
                ) : snapshot.status === 'failed' ? (
                    <CircleX size={16} className="b-song-task-panel__entry-icon is-error" />
                ) : (
                    <AlertTriangle size={16} className="b-song-task-panel__entry-icon" />
                )}
                <span className="b-song-task-panel__entry-text">
                    <span className="b-song-task-panel__entry-title">{snapshot.title}</span>
                    <span className="b-song-task-panel__entry-sub">{statusText}</span>
                </span>
            </button>
        );
    }

    return (
        <>
            <aside className="b-song-task-panel" role="status" aria-live="polite">
                <div className="b-song-task-panel__header">
                    <span className="b-song-task-panel__title">{snapshot.title}</span>
                    <div className="b-song-task-panel__actions">
                        <button
                            type="button"
                            className="b-song-task-panel__icon-btn"
                            onClick={() => songTaskManager.minimizePanel()}
                            aria-label={t('playlist.source_repair_hide')}
                            title={t('playlist.source_repair_hide')}
                        >
                            <Minus size={16} />
                        </button>
                        <button
                            type="button"
                            className="b-song-task-panel__icon-btn"
                            onClick={handleCloseClick}
                            aria-label={t('common.close')}
                            title={t('common.close')}
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                <div className="b-song-task-panel__body">
                    {active ? (
                        <>
                            <div className="b-song-task-panel__status">{statusText}</div>
                            {snapshot.indeterminate ? (
                                <div className="b-song-task-panel__progress is-indeterminate" />
                            ) : (
                                <ProgressBar
                                    variant="thick"
                                    interactive={false}
                                    value={progressPercent}
                                    className="b-song-task-panel__progress"
                                />
                            )}
                            <div className="b-song-task-panel__counts">{countsText}</div>
                        </>
                    ) : (
                        <>
                            <div
                                className={`b-song-task-panel__status${
                                    snapshot.status === 'failed' ? ' is-error' : ''
                                }`}
                            >
                                {statusText}
                            </div>
                            {snapshot.status === 'failed' && snapshot.errorText && (
                                <div className="b-song-task-panel__error">{snapshot.errorText}</div>
                            )}
                            <div className="b-song-task-panel__counts">{countsText}</div>
                        </>
                    )}
                </div>

                <div className="b-song-task-panel__footer">
                    {active ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            danger
                            onClick={() => songTaskManager.requestStopCurrent()}
                            disabled={snapshot.status === 'stopping'}
                        >
                            {t('playlist.source_repair_stop')}
                        </Button>
                    ) : (
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => songTaskManager.dismissResult()}
                        >
                            {t('common.close')}
                        </Button>
                    )}
                </div>
            </aside>

            <Modal
                open={exitConfirmOpen}
                onClose={() => setExitConfirmOpen(false)}
                title={t('playlist.source_repair_exit_title')}
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" danger onClick={handleStopFromExit}>
                            {t('playlist.source_repair_stop')}
                        </Button>
                        <Button variant="primary" onClick={handleContinueInBackground}>
                            {t('playlist.source_repair_continue')}
                        </Button>
                    </>
                }
            >
                <p className="b-song-task-panel__exit-message">
                    {t('playlist.source_repair_exit_message')}
                </p>
            </Modal>
        </>
    );
}

/** 任务冲突弹窗：确认中断当前任务 / 取消 / 等待当前任务结束后执行 */
export function SongTaskConflictModal() {
    const { t } = useTranslation();
    const conflict = useSongTaskConflict();

    if (!conflict) return null;

    const resolve = (action: 'confirm' | 'cancel' | 'wait') => {
        songTaskManager.resolveConflict(action);
    };

    return (
        <Modal
            open
            onClose={() => resolve('cancel')}
            title={t('song_task.conflict_title')}
            size="sm"
            footer={
                <>
                    <Button variant="primary" onClick={() => resolve('confirm')}>
                        {t('common.confirm')}
                    </Button>
                    <Button variant="secondary" onClick={() => resolve('cancel')}>
                        {t('common.cancel')}
                    </Button>
                    <Button variant="secondary" onClick={() => resolve('wait')}>
                        {t('song_task.wait')}
                    </Button>
                </>
            }
        >
            <p className="b-song-task-panel__exit-message">
                {t('song_task.conflict_message', {
                    active: conflict.activeTitle,
                    next: conflict.nextTitle,
                })}
            </p>
        </Modal>
    );
}

export default SongTaskPanel;
