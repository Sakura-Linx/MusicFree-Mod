import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { hasUsableMusicSource } from '@common/hasUsableMusicSource';

/** 在线歌曲且 pending 或没有可用音源；本地歌曲跳过 */
export function isRepairCandidate(item: Record<string, unknown>): boolean {
    if (item.platform === LOCAL_PLUGIN_NAME) return false;
    return item.pending === true || !hasUsableMusicSource(item);
}
