/**
 * 插件调用并发限流器：并发上限、FIFO 排队、超时释放名额与异常释放
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CallTimeoutError, createCallLimiter } from './limiter';

function tick(ms = 0): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('createCallLimiter', () => {
    it('并发执行不超过上限，结束后释放名额', async () => {
        const run = createCallLimiter(2);
        let active = 0;
        let peak = 0;
        const order: number[] = [];

        const tasks = [1, 2, 3, 4].map((n) =>
            run(async () => {
                active++;
                peak = Math.max(peak, active);
                order.push(n);
                await tick(5);
                active--;
                return n;
            }, 1000),
        );

        const results = await Promise.all(tasks);
        assert.deepEqual(results, [1, 2, 3, 4]);
        assert.equal(peak, 2);
        assert.deepEqual(order, [1, 2, 3, 4]);
    });

    it('任务抛错或超时后仍释放名额，后续调用可以继续', async () => {
        const run = createCallLimiter(1);

        await assert.rejects(
            () =>
                run(async () => {
                    throw new Error('boom');
                }, 1000),
            /boom/,
        );

        await assert.rejects(
            () => run(() => new Promise<void>(() => {}), 10),
            (error: unknown) => error instanceof CallTimeoutError,
        );

        const value = await run(async () => 42, 100);
        assert.equal(value, 42);
    });

    it('支持同步抛错并继续释放名额', async () => {
        const run = createCallLimiter(1);
        await assert.rejects(
            () =>
                run(() => {
                    throw new Error('sync');
                }, 100),
            /sync/,
        );
        assert.equal(await run(async () => 'ok', 100), 'ok');
    });
});
