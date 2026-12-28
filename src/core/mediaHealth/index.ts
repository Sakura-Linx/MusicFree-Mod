import { detectLocalPlaylist } from './detect';
import { setItemsPending } from './pending';
import { runPluginTest } from './pluginTest';

import type {
    DetectPlaylistOptions,
    DetectPlaylistResult,
    IMediaHealth,
    MediaHealthDeps,
    PendingConversionResult,
    PluginTestOptions,
    PluginTestResult,
} from './types';
import type { MusicItem } from '@/types';

export class MediaHealth implements IMediaHealth {
    readonly #deps: MediaHealthDeps;

    constructor(deps: MediaHealthDeps) {
        this.#deps = deps;
    }

    detectPlaylist(
        playlistId: string,
        options?: DetectPlaylistOptions,
    ): Promise<DetectPlaylistResult> {
        return detectLocalPlaylist(playlistId, this.#deps, options);
    }

    setPending(items: readonly MusicItem[]): Promise<PendingConversionResult> {
        return setItemsPending(items, this.#deps);
    }

    testPlugins(options?: PluginTestOptions): Promise<PluginTestResult> {
        return runPluginTest(this.#deps, options);
    }
}

/** 裸对象 live-binding；由 app/container 装配 */
export let mediaHealth: IMediaHealth;

/** 仅 app/container 调：装配 mediaHealth 单例 */
export function provideMediaHealth(instance: IMediaHealth): void {
    mediaHealth = instance;
}

export type {
    DetectPlaylistOptions,
    DetectPlaylistResult,
    IMediaHealth,
    MediaHealthDeps,
    MediaProgress,
    PendingConversionResult,
    PendingReplacement,
    PluginTestOptions,
    PluginTestResult,
} from './types';
export { buildPendingItem } from './pending';
export { checkPluginItemAccess } from './playability';
export type { PluginItemCheck } from './playability';
export { shouldKeepPlugin } from './pluginTest';
