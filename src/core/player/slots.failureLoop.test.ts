/**
 * SlotController 连续失败回归：开播即错时 onStarted 不能把连续失败计数和同曲重试记录清零，
 * 否则整个队列（或同一首）会无限自动跳歌 / 无限重载；稳定播放后才重置。
 * 原生桥被 mock；resolver / cache / queue / hooks 用最小 fake
 */
const mockNative = { playWhenReady: false, stopped: false, state: 'idle' };
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        setup: jest.fn(async () => undefined),
        setAudio: jest.fn(
            async (
                _item: unknown,
                autoPlay: boolean,
                _next: unknown,
                keepIntent?: boolean,
            ) => {
                if (keepIntent && mockNative.stopped) {
                    throw Object.assign(new Error('stopped'), {
                        code: 'E_STOPPED',
                    });
                }
                const play = keepIntent
                    ? mockNative.playWhenReady && !mockNative.stopped
                    : autoPlay;
                mockNative.playWhenReady = play;
                mockNative.stopped = false;
                mockNative.state = play ? 'playing' : 'paused';
            },
        ),
        setNext: jest.fn(async () => undefined),
        reset: jest.fn(async () => undefined),
        play: jest.fn(async () => undefined),
        pause: jest.fn(async () => undefined),
        stop: jest.fn(async () => {
            mockNative.stopped = true;
            mockNative.state = 'stopped';
        }),
        getPlayWhenReady: jest.fn(
            async () => mockNative.playWhenReady && !mockNative.stopped,
        ),
        getState: jest.fn(async () => mockNative.state),
        seekTo: jest.fn(async () => undefined),
        setRate: jest.fn(async () => undefined),
        setSourceResolver: jest.fn(() => () => undefined),
        onAudioEnd: jest.fn(() => () => undefined),
        onStarted: jest.fn(() => () => undefined),
        onError: jest.fn(() => () => undefined),
        onEmbeddedArtwork: jest.fn(() => () => undefined),
        onRemote: jest.fn(() => () => undefined),
        onStateChange: jest.fn(() => () => undefined),
        onProgress: jest.fn(() => () => undefined),
    },
    AudioErrorCode: {
        Source: 'E_SOURCE',
        Unsupported: 'E_UNSUPPORTED',
        Resolve: 'E_RESOLVE',
        Decode: 'E_DECODE',
        Unknown: 'E_UNKNOWN',
    },
    isStoppedRejection: (e: unknown) =>
        (e as { code?: unknown } | null)?.code === 'E_STOPPED',
    PlaybackState: {
        Idle: 'idle',
        Playing: 'playing',
        Paused: 'paused',
        Stopped: 'stopped',
    },
    RemoteCommand: {
        Next: 'next',
        Prev: 'prev',
        Stop: 'stop',
        Play: 'play',
        Pause: 'pause',
    },
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));
const mockPendingDelays: Array<{ resolve: () => void }> = [];
jest.mock('@/infra/timer', () => ({
    withTimeout: <T>(promise: Promise<T>): Promise<T> => promise,
    delay: () => {
        return new Promise<void>(resolve => {
            mockPendingDelays.push({ resolve });
        });
    },
}));
jest.mock('./sourceCache', () => ({
    sourceCacheKey: (item: { platform: string; id: string }, quality: string) =>
        `${item.platform}:${item.id}:${quality}`,
}));

import { audioEngine } from '@/native/audioEngine';

import { PlayQueue } from './queue';
import { SlotController } from './slots';
import { RepeatMode } from './types';

import type { SlotHooks } from './slots';
import type { SourceResolver } from './sourceResolver';
import type { AudioItem, Progress } from '@/native/audioEngine';
import type { MusicItem } from '@/types';

const engine = audioEngine as jest.Mocked<typeof audioEngine>;

const track = (id: string): MusicItem =>
    ({ platform: 'demo', id, title: `曲 ${id}` } as MusicItem);

function makeController(items: MusicItem[]) {
    const queue = new PlayQueue();
    queue.replace(items);
    const hooks: SlotHooks = {
        getRepeatMode: () => RepeatMode.Queue,
        getPreferredQuality: () => 'standard',
        stopOnError: () => false,
        onCurrentChange: jest.fn(),
        onPlaybackStarted: jest.fn(),
        onEmbeddedArtwork: jest.fn(),
        onStateChange: jest.fn(),
        onProgress: jest.fn(),
        onPauseAfterCurrentChange: jest.fn(),
        onError: jest.fn(),
    };
    const controller = new SlotController({
        resolver: {
            similarFallbackEnabled: () => false,
        } as SourceResolver,
        cache: {
            getStreamType: () => undefined,
            invalidate: jest.fn(),
        } as never,
        queue,
        hooks,
    });
    return { controller, hooks, queue };
}

function lastSetAudio(): AudioItem {
    const call = engine.setAudio.mock.calls.at(-1);
    if (!call) {
        throw new Error('setAudio 未调用');
    }
    return call[0];
}

function emittedStarted(item: AudioItem): void {
    const call = engine.onStarted.mock.calls.at(-1);
    if (!call) {
        throw new Error('onStarted 未注册');
    }
    call[0](item);
}

function emittedError(item: AudioItem, code = 'E_RESOLVE'): void {
    const call = engine.onError.mock.calls.at(-1);
    if (!call) {
        throw new Error('onError 未注册');
    }
    (call[0] as (e: { code: string; item: AudioItem }) => void)({
        code,
        item,
    });
}

function emittedProgress(position: number, slotId: number): Promise<void> {
    const call = engine.onProgress.mock.calls.at(-1);
    if (!call) {
        throw new Error('onProgress 未注册');
    }
    return (
        call[0] as (progress: Progress, slotId: number) => void | Promise<void>
    )({ position, duration: 180, buffered: position }, slotId) as never;
}

function emittedRemote(command: string): void {
    const call = engine.onRemote.mock.calls.at(-1);
    if (!call) {
        throw new Error('onRemote 未注册');
    }
    (call[0] as (action: { command: string }) => void)({ command });
}

const flush = (): Promise<void> => new Promise(r => setImmediate(r));

async function finishAutoSkip(): Promise<void> {
    const pending = mockPendingDelays.shift();
    if (!pending) {
        throw new Error('没有待完成的自动跳歌');
    }
    pending.resolve();
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockNative.playWhenReady = false;
    mockNative.stopped = false;
    mockNative.state = 'idle';
    mockPendingDelays.length = 0;
});

describe('SlotController · 开播即错不会绕过连续失败上限', () => {
    it('每首开播后立即失败：仍只自动跳 5 首，第 6 首失败后停止并提示', async () => {
        const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(track);
        const { controller, hooks } = makeController(items);
        await controller.setup();
        await controller.play(items[0]!);
        await flush();
        engine.stop.mockClear();

        for (const [index, item] of items.slice(0, 6).entries()) {
            expect(lastSetAudio().id).toBe(item.id);
            emittedStarted(lastSetAudio());
            await flush();
            emittedError(lastSetAudio(), 'E_RESOLVE');
            await flush();
            if (index < 5) {
                expect(engine.stop).not.toHaveBeenCalled();
                await finishAutoSkip();
            }
        }

        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(engine.setAudio).toHaveBeenCalledTimes(6);
        expect(mockPendingDelays).toHaveLength(0);
        expect(hooks.onError).toHaveBeenLastCalledWith({
            code: 'sourceUnavailable',
            item: items[5],
            stopped: true,
        });
        expect(lastSetAudio().id).toBe('f');
    });

    it('同一首开播后立即报 E_SOURCE：onStarted 不清重试记录，只重解析一次', async () => {
        const { controller } = makeController([track('a'), track('b')]);
        await controller.setup();
        await controller.play(track('a'));
        await flush();
        const first = lastSetAudio();
        emittedStarted(first);
        await flush();

        emittedError(first, 'E_SOURCE');
        await flush();
        const reloaded = lastSetAudio();
        expect(reloaded.id).toBe('a');
        expect(reloaded.slotId).not.toBe(first.slotId);
        expect(engine.setAudio).toHaveBeenCalledTimes(2);

        emittedStarted(reloaded);
        await flush();
        emittedError(reloaded, 'E_SOURCE');
        await flush();

        // 不再重载同一首，转入延迟跳歌
        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(mockPendingDelays).toHaveLength(1);
        await finishAutoSkip();
        expect(lastSetAudio().id).toBe('b');
        expect(engine.stop).not.toHaveBeenCalled();
    });

    it('播放进度未跨稳定阈值不清重试记录', async () => {
        const { controller } = makeController([track('a'), track('b')]);
        await controller.setup();
        await controller.play(track('a'));
        await flush();
        const first = lastSetAudio();
        emittedStarted(first);
        await flush();

        emittedError(first, 'E_SOURCE');
        await flush();
        const reloaded = lastSetAudio();
        expect(engine.setAudio).toHaveBeenCalledTimes(2);

        await emittedProgress(2, reloaded.slotId!);
        await flush();
        emittedError(reloaded, 'E_SOURCE');
        await flush();

        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(mockPendingDelays).toHaveLength(1);
        await finishAutoSkip();
        expect(lastSetAudio().id).toBe('b');
    });

    it('稳定播放跨过阈值后重置连续失败计数和重试记录', async () => {
        const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(track);
        const { controller, hooks } = makeController(items);
        await controller.setup();
        await controller.play(items[0]!);
        await flush();

        for (const [index, item] of items.slice(0, 5).entries()) {
            expect(lastSetAudio().id).toBe(item.id);
            emittedStarted(lastSetAudio());
            await flush();
            emittedError(lastSetAudio(), 'E_RESOLVE');
            await flush();
            await finishAutoSkip();
            expect(engine.stop).not.toHaveBeenCalled();
            if (index === 4) {
                expect(lastSetAudio().id).toBe('f');
            }
        }

        // 第 6 首 F 真正播够时长：计数与重试记录重置
        const f = lastSetAudio();
        emittedStarted(f);
        await flush();
        await emittedProgress(5, f.slotId!);
        await flush();
        emittedError(f, 'E_RESOLVE');
        await flush();

        expect(engine.stop).not.toHaveBeenCalled();
        expect(mockPendingDelays).toHaveLength(1);
        await finishAutoSkip();
        expect(lastSetAudio().id).toBe('g');
        expect(hooks.onError).not.toHaveBeenCalledWith({
            code: 'sourceUnavailable',
            item: items[5],
            stopped: true,
        });
    });

    it('稳定播放后同一首可再次重解析一次', async () => {
        const { controller } = makeController([track('a'), track('b')]);
        await controller.setup();
        await controller.play(track('a'));
        await flush();
        emittedStarted(lastSetAudio());
        await flush();

        emittedError(lastSetAudio(), 'E_SOURCE');
        await flush();
        const reloaded = lastSetAudio();
        expect(engine.setAudio).toHaveBeenCalledTimes(2);

        await emittedProgress(5, reloaded.slotId!);
        await flush();
        emittedError(reloaded, 'E_SOURCE');
        await flush();

        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(lastSetAudio().id).toBe('a');
        expect(mockPendingDelays).toHaveLength(0);

        // 新一次加载开播后立即再错：重试记录已用掉，不再无限重载
        const secondReload = lastSetAudio();
        emittedStarted(secondReload);
        await flush();
        emittedError(secondReload, 'E_SOURCE');
        await flush();
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(mockPendingDelays).toHaveLength(1);
    });

    it.each(['next', 'prev', 'play'] as const)(
        '因连续失败停止后，远程 %s 重置失败状态，后续失败仍重新计数',
        async command => {
            const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(track);
            const { controller } = makeController(items);
            await controller.setup();
            await controller.play(items[0]!);
            await flush();

            for (let i = 0; i < 6; i++) {
                emittedStarted(lastSetAudio());
                await flush();
                emittedError(lastSetAudio(), 'E_RESOLVE');
                await flush();
                if (i < 5) {
                    await finishAutoSkip();
                }
            }
            expect(engine.stop).toHaveBeenCalledTimes(1);

            if (command === 'play') {
                mockNative.playWhenReady = true;
                mockNative.stopped = false;
                mockNative.state = 'playing';
            }
            emittedRemote(command);
            await flush();
            expect(mockNative.stopped).toBe(false);

            emittedStarted(lastSetAudio());
            await flush();
            emittedError(lastSetAudio(), 'E_RESOLVE');
            await flush();

            expect(engine.stop).toHaveBeenCalledTimes(1);
            expect(mockPendingDelays).toHaveLength(1);
        },
    );
});
