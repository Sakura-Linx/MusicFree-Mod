import { checkItemPlayable } from './playability';

import type {
    DetectPlaylistOptions,
    DetectPlaylistResult,
    MediaHealthDeps,
} from './types';

/** 同时检测的歌曲数：限制并发避免对音源和探测接口造成请求风暴 */
const DETECT_CONCURRENCY = 2;

export async function detectLocalPlaylist(
    playlistId: string,
    deps: MediaHealthDeps,
    options?: DetectPlaylistOptions,
): Promise<DetectPlaylistResult> {
    const signal = options?.signal;
    const onProgress = options?.onProgress;
    onProgress?.({ processed: 0, total: null });
    const detail = await deps.playlist.loadLocalPlaylist(playlistId);
    if (!detail) {
        return {
            checked: 0,
            playable: 0,
            failed: 0,
            failedItems: [],
            aborted: Boolean(signal?.aborted),
        };
    }
    const items = detail.musicList;
    onProgress?.({ processed: 0, total: items.length });
    if (signal?.aborted) {
        return {
            checked: 0,
            playable: 0,
            failed: 0,
            failedItems: [],
            aborted: true,
        };
    }

    const results: (boolean | undefined)[] = new Array(items.length).fill(
        undefined,
    );
    let nextIndex = 0;
    let processed = 0;

    const worker = async (): Promise<void> => {
        while (true) {
            if (signal?.aborted) {
                return;
            }
            const index = nextIndex;
            nextIndex += 1;
            if (index >= items.length) {
                return;
            }
            const item = items[index]!;
            let ok = false;
            try {
                ok = await checkItemPlayable(item, deps, signal);
            } catch {
                ok = false;
            }
            if (signal?.aborted) {
                return;
            }
            results[index] = ok;
            processed += 1;
            onProgress?.({ processed, total: items.length });
        }
    };

    const workers = Array.from(
        { length: Math.min(DETECT_CONCURRENCY, items.length) },
        () => worker(),
    );
    await Promise.all(workers);

    const aborted = Boolean(signal?.aborted);
    const failedItems: typeof items[number][] = [];
    let playable = 0;
    for (let index = 0; index < items.length; index += 1) {
        const result = results[index];
        if (result === true) {
            playable += 1;
        } else if (result === false) {
            failedItems.push(items[index]!);
        }
    }
    return {
        checked: processed,
        playable,
        failed: failedItems.length,
        failedItems,
        aborted,
    };
}
