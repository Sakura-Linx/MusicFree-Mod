/**
 * 歌单去重规则（纯计算）
 *
 * 标题：trim → 小写 → 压缩空白，保留括号内容；歌手用同一规则归一后全等。
 * 时长：双方都是有效正数且差值超过 5 秒才判为不同版本；缺失 / 异常时长忽略。
 * 保留策略：同一版本内优先保留「非待匹配且具备真实来源身份」的条目，否则保留最早一条。
 */
import { PENDING_MEDIA_PLATFORM } from '@/utils/media';

import type { MusicItem } from '@/types';

/** 时长容差（秒）；差值超过它才算不同版本 */
const DUPLICATE_DURATION_TOLERANCE_SEC = 5;

/** 歌单去重用的文本归一：trim → 小写 → 压缩连续空白 */
export function normalizeDuplicateText(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    return value.trim().toLowerCase().replace(/\s+/g, ' ').trim();
}

interface VersionBucket {
    /** 当前保留的条目下标 */
    keeperIndex: number;
    /** 该版本桶的首个有效时长；没有有效时长时后续有效时长补进来 */
    duration: number | undefined;
}

interface DuplicateGroup {
    /** 同标题 + 歌手的版本桶，按出现顺序排列 */
    buckets: VersionBucket[];
}

function validDuration(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : undefined;
}

function durationsDiffer(
    a: number | undefined,
    b: number | undefined,
): boolean {
    if (a === undefined || b === undefined) {
        return false;
    }
    return Math.abs(a - b) > DUPLICATE_DURATION_TOLERANCE_SEC;
}

/** 非待匹配且具备真实平台 / id 身份 */
function hasRealSource(item: MusicItem): boolean {
    return (
        item.platform !== PENDING_MEDIA_PLATFORM &&
        item.platform.length > 0 &&
        item.id.length > 0
    );
}

/**
 * 返回应删除的重复项下标（升序，对应输入数组）
 * 标题归一后为空的条目不参与去重，避免把无名曲目互相合并
 */
export function findDuplicateMusicIndices(
    items: readonly MusicItem[],
): number[] {
    const groups = new Map<string, DuplicateGroup>();
    const removed: number[] = [];

    for (let index = 0; index < items.length; index += 1) {
        const item = items[index]!;
        // 重复组内按出现顺序比较版本桶；标题为空无法识别同一首，直接跳过
        const title = normalizeDuplicateText(item.title);
        if (!title) {
            continue;
        }
        const artist = normalizeDuplicateText(item.artist);
        const groupKey = `${title}\u0000${artist}`;
        let group = groups.get(groupKey);
        if (!group) {
            group = { buckets: [] };
            groups.set(groupKey, group);
        }
        const duration = validDuration(item.duration);
        const bucket = group.buckets.find(existing =>
            !durationsDiffer(existing.duration, duration),
        );
        if (!bucket) {
            group.buckets.push({ keeperIndex: index, duration });
            continue;
        }
        if (bucket.duration === undefined && duration !== undefined) {
            bucket.duration = duration;
        }
        const keeper = items[bucket.keeperIndex]!;
        if (!hasRealSource(keeper) && hasRealSource(item)) {
            removed.push(bucket.keeperIndex);
            bucket.keeperIndex = index;
        } else {
            removed.push(index);
        }
    }

    return removed.sort((a, b) => a - b);
}
