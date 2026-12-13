import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { installQueryCacheLimit } from './queryCacheLimit';

function makeClient(limit: number) {
    const client = new QueryClient({
        defaultOptions: {
            queries: {
                retry: false,
                staleTime: Infinity,
                gcTime: Infinity,
            },
        },
    });
    const stop = installQueryCacheLimit(client, limit);
    return { client, stop };
}

function keysOf(client: QueryClient): string[] {
    return client
        .getQueryCache()
        .getAll()
        .map(query => query.queryKey.join('/'));
}

describe('installQueryCacheLimit', () => {
    it('超出上限时淘汰最旧的 inactive 查询', () => {
        const { client, stop } = makeClient(3);

        for (let i = 0; i < 6; i += 1) {
            client.setQueryData(['q', i], i);
        }

        expect(keysOf(client)).toEqual(['q/3', 'q/4', 'q/5']);
        stop();
    });

    it('有 observer 的查询不会淘汰，新查询也不会被自己触发删掉', () => {
        const { client, stop } = makeClient(3);
        const observer = new QueryObserver(client, {
            queryKey: ['active'],
            queryFn: async () => 1,
            enabled: false,
        });
        const unsubscribe = observer.subscribe(() => undefined);

        for (let i = 0; i < 5; i += 1) {
            client.setQueryData(['q', i], i);
        }

        expect(keysOf(client)).toEqual(['active', 'q/3', 'q/4']);
        unsubscribe();
        stop();
    });
});
