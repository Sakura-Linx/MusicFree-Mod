/**
 * 并发限流器：全局插件调用共用，避免多个歌曲同时轰炸插件运行时。
 * 每个任务从开始占用名额时计时，超时按失败处理并释放名额，防止单个插件卡死后堵住整队。
 */
export class CallTimeoutError extends Error {
    constructor() {
        super('Call timed out');
        this.name = 'CallTimeoutError';
    }
}

export function createCallLimiter(limit: number) {
    let active = 0;
    const queue: Array<() => void> = [];

    const acquire = (): Promise<void> => {
        if (active < limit) {
            active++;
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            queue.push(resolve);
        });
    };

    const release = () => {
        const next = queue.shift();
        if (next) {
            next();
        } else {
            active--;
        }
    };

    return async function run<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
        await acquire();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const timeout = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new CallTimeoutError()), timeoutMs);
            });
            return await Promise.race([fn(), timeout]);
        } finally {
            if (timer) clearTimeout(timer);
            release();
        }
    };
}

export type CallLimiter = ReturnType<typeof createCallLimiter>;
