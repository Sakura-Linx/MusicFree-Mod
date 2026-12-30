import {
    BUILTIN_SOURCE_ALIASES,
    matchSourceAlias,
    mergeSourceAliases,
    normalizePlatformName,
    parseSourceAliasTable,
    recommendSourceGroups,
    serializeSourceAliasTable,
} from './sourceAlias';

describe('平台别名映射', () => {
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

    it('qy 为模糊别名，仅推荐并需确认；其他内置别名精确命中', () => {
        expect(matchSourceAlias('qy')).toEqual({
            canonical: 'qq',
            fuzzy: true,
        });
        expect(matchSourceAlias('tx')).toEqual({
            canonical: 'qq',
            fuzzy: false,
        });
        // 反向包含 / 短令牌不误伤真实平台
        expect(matchSourceAlias('music')).toBeUndefined();
        expect(matchSourceAlias('a')).toBeUndefined();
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

    it('自定义别名表覆盖内置组，序列化 / 解析可往返', () => {
        const table = mergeSourceAliases({
            qq: ['tx', 'qq', '自定义QQ'],
            custom: ['foo', 'bar'],
        });
        expect(table.qq).toEqual(['tx', 'qq', '自定义qq']);
        expect(normalizePlatformName('自定义QQ', table)).toBe('qq');
        expect(normalizePlatformName('bar', table)).toBe('custom');
        // 未覆盖的内置组仍然保留
        expect(normalizePlatformName('kugou', table)).toBe('kugou');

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
