/**
 * 歌曲任务底座：单任务、等待队列、冲突三选一、面板状态与完成事件
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from 'jotai';
import { SongTaskManager, songTaskAtom, songTaskConflictAtom } from './manager';
import type { ISongTaskDefinition, ISongTaskRunResult, ISongTaskSnapshot } from './types';

function tick(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

const RESULT: ISongTaskRunResult = {
    outcome: 'completed',
    succeeded: 1,
    failed: 0,
    resultText: 'done',
};

function makeTask(title: string, run: ISongTaskDefinition['run']): ISongTaskDefinition {
    return { kind: 'test', title, run };
}

function createManager() {
    const store = createStore();
    return { manager: new SongTaskManager(store), store };
}

describe('SongTaskManager', () => {
    it('运行任务并同步快照、进度与结束结果，关闭后清空', async () => {
        const { manager, store } = createManager();
        const done = deferred<ISongTaskRunResult>();
        const events: ISongTaskSnapshot[] = [];
        manager.onFinished(({ snapshot }) => events.push(snapshot));

        manager.start(
            makeTask('任务A', async (ctx) => {
                ctx.report({ indeterminate: false, current: 1, total: 2, succeeded: 0, failed: 0 });
                return done.promise;
            }),
        );

        assert.equal(manager.getSnapshot()?.title, '任务A');
        assert.equal(manager.getSnapshot()?.status, 'running');
        assert.equal(manager.getSnapshot()?.panelOpen, true);
        assert.equal(store.get(songTaskAtom)?.title, '任务A');
        // 首次 report 已同步进入 atom
        assert.equal(manager.getSnapshot()?.current, 1);
        assert.equal(manager.getSnapshot()?.total, 2);

        done.resolve(RESULT);
        await tick();

        const snapshot = manager.getSnapshot();
        assert.equal(snapshot?.status, 'completed');
        assert.equal(snapshot?.resultText, 'done');
        assert.equal(snapshot?.panelOpen, true);
        assert.equal(events.length, 1);
        assert.equal(events[0].status, 'completed');
        assert.equal(store.get(songTaskAtom)?.status, 'completed');

        manager.dismissResult();
        assert.equal(manager.getSnapshot(), null);
        assert.equal(store.get(songTaskAtom), null);
    });

    it('任务冲突选择等待：当前任务结束后自动执行排队任务', async () => {
        const { manager, store } = createManager();
        const first = deferred<ISongTaskRunResult>();
        const ran: string[] = [];

        manager.start(makeTask('任务A', () => first.promise));
        const outcome = manager.start(
            makeTask('任务B', async () => {
                ran.push('B');
                return { ...RESULT, resultText: 'B done' };
            }),
        );

        assert.equal(outcome, 'conflict');
        assert.deepEqual(manager.getConflict(), {
            activeId: manager.getSnapshot()?.id,
            activeTitle: '任务A',
            nextTitle: '任务B',
        });
        assert.equal(store.get(songTaskConflictAtom)?.nextTitle, '任务B');
        assert.equal(manager.getSnapshot()?.title, '任务A');

        manager.resolveConflict('wait');
        assert.equal(manager.getConflict(), null);
        assert.equal(store.get(songTaskConflictAtom), null);
        assert.equal(manager.getSnapshot()?.queuedCount, 1);
        assert.deepEqual(ran, []);

        first.resolve(RESULT);
        await tick();
        await tick();

        assert.deepEqual(ran, ['B']);
        assert.equal(manager.getSnapshot()?.title, '任务B');
        assert.equal(manager.getSnapshot()?.status, 'completed');
        assert.equal(manager.getSnapshot()?.resultText, 'B done');
    });

    it('任务冲突选择取消：不中断当前任务，也不执行新任务', async () => {
        const { manager } = createManager();
        const first = deferred<ISongTaskRunResult>();
        let secondRan = false;

        manager.start(makeTask('任务A', () => first.promise));
        manager.start(
            makeTask('任务B', async () => {
                secondRan = true;
                return RESULT;
            }),
        );
        manager.resolveConflict('cancel');

        assert.equal(manager.getConflict(), null);
        assert.equal(manager.getSnapshot()?.queuedCount, 0);
        first.resolve(RESULT);
        await tick();
        await tick();

        assert.equal(secondRan, false);
        assert.equal(manager.getSnapshot()?.title, '任务A');
        assert.equal(manager.getSnapshot()?.status, 'completed');
    });

    it('任务冲突选择确认：中断当前任务并优先执行新任务', async () => {
        const { manager } = createManager();
        const events: ISongTaskSnapshot[] = [];
        manager.onFinished(({ snapshot }) => events.push(snapshot));
        const bGate = deferred<ISongTaskRunResult>();
        const cGate = deferred<ISongTaskRunResult>();
        const order: string[] = [];

        manager.start(
            makeTask('任务A', async (ctx) => {
                await new Promise<void>((resolve) => {
                    if (ctx.signal.aborted) return resolve();
                    ctx.signal.addEventListener('abort', () => resolve(), { once: true });
                });
                return { outcome: 'stopped', succeeded: 0, failed: 0, resultText: 'A stopped' };
            }),
        );
        // 已有一个等待任务，确认新任务后新任务应排到它前面
        manager.start(
            makeTask('任务C', async () => {
                order.push('C');
                return cGate.promise;
            }),
        );
        manager.resolveConflict('wait');
        manager.start(
            makeTask('任务B', async () => {
                order.push('B');
                return bGate.promise;
            }),
        );
        manager.resolveConflict('confirm');

        assert.equal(manager.getSnapshot()?.status, 'stopping');
        await tick();
        await tick();

        assert.deepEqual(order, ['B']);
        assert.equal(manager.getSnapshot()?.title, '任务B');
        assert.equal(manager.getSnapshot()?.status, 'running');
        assert.equal(events[0].status, 'stopped');
        assert.equal(events[0].title, '任务A');

        bGate.resolve({ ...RESULT, resultText: 'B done' });
        await tick();
        await tick();
        assert.deepEqual(order, ['B', 'C']);
        assert.equal(manager.getSnapshot()?.title, '任务C');
        assert.equal(events[1].title, '任务B');
        assert.equal(events[1].status, 'completed');

        cGate.resolve({ ...RESULT, resultText: 'C done' });
        await tick();
        assert.equal(manager.getSnapshot()?.title, '任务C');
        assert.equal(manager.getSnapshot()?.status, 'completed');
    });

    it('最小化/重新打开面板与停止请求', async () => {
        const { manager } = createManager();
        const first = deferred<ISongTaskRunResult>();
        let aborted = false;

        manager.start(
            makeTask('任务A', async (ctx) => {
                ctx.signal.addEventListener('abort', () => {
                    aborted = true;
                });
                return first.promise;
            }),
        );

        manager.minimizePanel();
        assert.equal(manager.getSnapshot()?.panelOpen, false);
        manager.openPanel();
        assert.equal(manager.getSnapshot()?.panelOpen, true);

        assert.equal(manager.requestStopCurrent(), true);
        assert.equal(manager.getSnapshot()?.status, 'stopping');
        assert.equal(aborted, true);

        first.resolve({ outcome: 'stopped', succeeded: 2, failed: 1, resultText: 'stopped' });
        await tick();
        assert.equal(manager.getSnapshot()?.status, 'stopped');
        assert.equal(manager.getSnapshot()?.succeeded, 2);
    });

    it('任务抛错时进入 failed 并触发结束事件', async () => {
        const { manager } = createManager();
        const events: ISongTaskSnapshot[] = [];
        manager.onFinished(({ snapshot }) => events.push(snapshot));

        manager.start(
            makeTask('任务A', async () => {
                throw new Error('writeback failed');
            }),
        );
        await tick();

        assert.equal(manager.getSnapshot()?.status, 'failed');
        assert.equal(manager.getSnapshot()?.errorText, 'writeback failed');
        assert.equal(events.length, 1);
        assert.equal(events[0].status, 'failed');
    });
});
