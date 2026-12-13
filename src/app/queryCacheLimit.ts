/**
 * Query 缓存条数上限：翻阅大量歌单 / 搜索词会为每个新 key 建一条查询，
 * 只有 gcTime 时，持续浏览会让无组件订阅的旧查询堆在内存里
 *
 * 只在新增查询时检查一次；有 observer 的查询永不淘汰（可能正被页面使用），
 * 先淘汰最久没更新过的 inactive 查询，避免删掉刚建、observer 还没挂上的那一条
 */
import { notifyManager } from '@tanstack/react-query';

import type { Query, QueryClient } from '@tanstack/react-query';

/** 查询最后活跃时间：没拿到过数据也没失败过的（0）最先淘汰 */
function lastActiveAt(query: Query): number {
    return query.state.dataUpdatedAt || query.state.errorUpdatedAt || 0;
}

/** 给 QueryClient 装上条数上限；返回退订函数（测试 / 热更新用） */
export function installQueryCacheLimit(
    client: QueryClient,
    limit: number,
): () => void {
    const cache = client.getQueryCache();
    return cache.subscribe(event => {
        // 只在新增时检查：数据更新也会高频发事件，每次扫全表没必要
        if (event.type !== 'added') {
            return;
        }
        const queries = cache.getAll();
        if (queries.length <= limit) {
            return;
        }
        const excess = queries.length - limit;
        const candidates = queries
            .filter(
                query =>
                    query !== event.query &&
                    query.getObserversCount() === 0 &&
                    query.state.fetchStatus !== 'fetching',
            )
            .sort((a, b) => lastActiveAt(a) - lastActiveAt(b))
            .slice(0, excess);
        if (candidates.length === 0) {
            return;
        }
        notifyManager.batch(() => {
            for (const query of candidates) {
                cache.remove(query);
            }
        });
    });
}
