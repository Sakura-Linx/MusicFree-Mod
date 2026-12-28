import {
    BUILTIN_SOURCE_ALIASES,
    matchSourceAlias,
    mergeSourceAliases,
    normalizeAliasToken,
    normalizePlatformName,
    parseSourceAliasTable,
    recommendSourceGroups,
    serializeSourceAliasTable,
} from './sourceAlias';

describe('平台别名映射', () => {
    it('normalizeAliasToken：去空白并转小写', () => {
        expect(normalizeAliasToken(' QQ 音乐 ')).toBe('qq音乐');
    });

    it.each([
        ['wy', 'netease'],
        ['netease', 'netease'],
        ['163', 'netease'],
        ['wangyi', 'netease'],
        ['wyy', 'netease'],
        ['网易云', 'netease'],
        ['网易云音乐', 'netease'],
        ['tx', 'qq'],
        ['qqmusic', 'qq'],
        ['qq音乐', 'qq'],
        ['QY', 'qq'],
        ['kg', 'kugou'],
        ['酷狗', 'kugou'],
        ['kw', 'kuwo'],
        ['酷我', 'kuwo'],
        ['mg', 'migu'],
        ['咪咕', 'migu'],
        ['qs', 'soda'],
        ['汽水', 'soda'],
        ['bili', 'bilibili'],
        ['B站', 'bilibili'],
        ['哔哩哔哩', 'bilibili'],
        ['joox', 'joox'],
    ])('%s 归一为 %s', (platform, canonical) => {
        expect(normalizePlatformName(platform)).toBe(canonical);
    });

    it('qy 为模糊别名需确认，其他内置别名精确命中', () => {
        expect(matchSourceAlias('qy')).toEqual({
            canonical: 'qq',
            fuzzy: true,
        });
        expect(matchSourceAlias('tx')).toEqual({
            canonical: 'qq',
            fuzzy: false,
        });
        expect(matchSourceAlias('')).toBeUndefined();
        expect(matchSourceAlias('unknown')).toBeUndefined();
        expect(Object.keys(BUILTIN_SOURCE_ALIASES)).toEqual(
            expect.arrayContaining([
                'netease',
                'qq',
                'kugou',
                'kuwo',
                'migu',
                'soda',
                'bilibili',
                'joox',
            ]),
        );
    });

    it('mergeSourceAliases：自定义覆盖内置并保留未覆盖组，忽略非法输入', () => {
        const table = mergeSourceAliases({
            qq: ['tx', 'qq', '自定义QQ', 1, 'tx'],
            custom: ['foo', 'bar', 'FOO'],
            bad: 'not-array',
        });
        expect(table.qq).toEqual(['tx', 'qq', '自定义qq']);
        expect(table.custom).toEqual(['foo', 'bar']);
        expect(table.kugou).toEqual(BUILTIN_SOURCE_ALIASES.kugou);
        expect(mergeSourceAliases(null)).toEqual(BUILTIN_SOURCE_ALIASES);
        expect(mergeSourceAliases([])).toEqual(BUILTIN_SOURCE_ALIASES);
        expect(normalizePlatformName('自定义QQ', table)).toBe('qq');
        expect(normalizePlatformName('bar', table)).toBe('custom');
        expect(normalizePlatformName('kugou', table)).toBe('kugou');
        expect(normalizePlatformName(' 未知 平台 ', table)).toBe('未知平台');
    });

    it('别名表序列化 / 解析可往返，非法文本返回 null', () => {
        const table = mergeSourceAliases({
            qq: ['tx', 'qq', '自定义QQ'],
            custom: ['foo', 'bar'],
        });
        const text = serializeSourceAliasTable(table);
        expect(parseSourceAliasTable(text)).toEqual(table);
        expect(parseSourceAliasTable('')).toBeNull();
        expect(parseSourceAliasTable('坏行没有冒号')).toBeNull();
        expect(parseSourceAliasTable('qq：tx，qq')).toEqual({
            qq: ['tx', 'qq'],
        });
    });
});

describe('自动分组推荐', () => {
    it('按平台组归类并标出 qy 需确认，排除听书 / 新闻 / 播客类插件', () => {
        const recommendations = recommendSourceGroups([
            { platform: 'wy', description: '网易云音乐' },
            { platform: 'netease', description: '网易云备用' },
            { platform: 'tx', description: 'QQ 音乐' },
            { platform: 'QY', description: 'QQ 音乐旧接口' },
            { platform: 'news', description: '新闻资讯' },
            { platform: 'ting', description: '听书插件' },
            { platform: 'pod', description: '播客' },
            { platform: 'radio', description: '电台' },
        ]);

        expect(recommendations).toEqual([
            {
                canonical: 'netease',
                platforms: ['wy', 'netease'],
                needsConfirm: [],
            },
            {
                canonical: 'qq',
                platforms: ['tx', 'QY'],
                needsConfirm: ['QY'],
            },
        ]);
    });
});
