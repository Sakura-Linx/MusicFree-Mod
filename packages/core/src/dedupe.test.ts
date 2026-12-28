import {
    dedupeMusicByMediaKey,
    dedupeMusicByTitleArtist,
    findDuplicateMusicIndices,
    normalizeDuplicateText,
} from './dedupe';

interface TestMusic {
    platform: string;
    id: string;
    title: string;
    artist: string;
    duration?: number;
}

function music(extra: Partial<TestMusic> = {}): TestMusic {
    return {
        platform: 'p',
        id: '1',
        title: 'Song',
        artist: 'Artist',
        duration: 180,
        ...extra,
    };
}

describe('normalizeDuplicateText', () => {
    it('trim、小写并压缩空白，但保留括号内容', () => {
        expect(normalizeDuplicateText('  Hello   World (Live)  ')).toBe(
            'hello world (live)',
        );
        expect(normalizeDuplicateText(undefined)).toBe('');
    });
});

describe('findDuplicateMusicIndices', () => {
    it('标题与歌手归一后相等判为重复，保留最早一条', () => {
        const items = [
            music({ id: '1', title: '  Hello   World ', artist: 'A  B' }),
            music({ id: '2', title: 'hello world', artist: 'a b' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([1]);
    });

    it('不剥离括号：带版本标注的标题不互相合并', () => {
        const items = [
            music({ id: '1', title: 'Song' }),
            music({ id: '2', title: 'Song (Live)' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([]);
    });

    it('歌手不同不判重复，标题为空不参与去重', () => {
        expect(
            findDuplicateMusicIndices([
                music({ id: '1', artist: 'Alice' }),
                music({ id: '2', artist: 'Bob' }),
            ]),
        ).toEqual([]);
        expect(
            findDuplicateMusicIndices([
                music({ id: '1', title: '  ' }),
                music({ id: '2', title: '' }),
            ]),
        ).toEqual([]);
    });

    it('双方时长有效且差不超过 5 秒判重复，超过则视为不同版本', () => {
        expect(
            findDuplicateMusicIndices([
                music({ id: '1', duration: 180 }),
                music({ id: '2', duration: 185 }),
                music({ id: '3', duration: 100 }),
            ]),
        ).toEqual([1]);
        expect(
            findDuplicateMusicIndices([
                music({ id: '1', duration: 180 }),
                music({ id: '2', duration: 186 }),
                music({ id: '3', duration: 100 }),
            ]),
        ).toEqual([]);
    });

    it('缺失或异常时长忽略时长比较', () => {
        const items = [
            music({ id: '1', duration: 0 }),
            music({ id: '2', duration: 999 }),
            music({ id: '3', duration: Number.NaN }),
            music({ id: '4', duration: undefined }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([1, 2, 3]);
    });

    it('默认按 platform / id 判定来源身份，优先保留有身份条目', () => {
        const items = [
            music({ id: '1', platform: '', duration: 180 }),
            music({ id: '2', platform: 'plugin', duration: 180 }),
            music({ id: '3', platform: 'plugin', duration: 180 }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([0, 2]);
    });

    it('可通过 isPreferredSource 注入平台专属保留策略（如 pending 语义）', () => {
        const isPreferred = (item: TestMusic): boolean =>
            item.platform !== '__pending__' &&
            item.platform.length > 0 &&
            item.id.length > 0;
        const items = [
            music({ id: '1', platform: '__pending__' }),
            music({ id: '2', platform: '__pending__' }),
            music({ platform: 'plugin', id: 'real' }),
            music({ platform: 'plugin', id: 'later' }),
        ];
        expect(
            findDuplicateMusicIndices(items, {
                isPreferredSource: isPreferred,
            }),
        ).toEqual([0, 1, 3]);
        expect(
            findDuplicateMusicIndices(
                [
                    music({ id: '1', platform: 'plugin' }),
                    music({ id: '2', platform: '__pending__' }),
                ],
                { isPreferredSource: isPreferred },
            ),
        ).toEqual([1]);
    });

    it('同一版本桶只与桶内代表时长比较，不同版本可各自保留来源条目', () => {
        const isPreferred = (item: TestMusic): boolean =>
            item.platform !== '__pending__';
        const items = [
            music({ id: '1', duration: 100, platform: '__pending__' }),
            music({ id: '2', duration: 200, platform: '__pending__' }),
            music({ id: '3', duration: 102, platform: 'plugin' }),
            music({ id: '4', duration: 198, platform: 'plugin' }),
        ];
        expect(
            findDuplicateMusicIndices(items, {
                isPreferredSource: isPreferred,
            }),
        ).toEqual([0, 1]);
    });
});

describe('备份导入去重纯规则', () => {
    it('dedupeMusicByTitleArtist：按归一 title + artist 去重，保留首次', () => {
        const first = music({ id: '1', title: '  Hello  ', artist: 'A B' });
        const second = music({ id: '2', title: 'hello', artist: 'a b' });
        const otherVersion = music({
            id: '3',
            title: 'Hello (Live)',
            artist: 'A B',
        });
        const result = dedupeMusicByTitleArtist([first, second, otherVersion]);
        expect(result.duplicates).toBe(1);
        expect(result.musicList).toEqual([first, otherVersion]);
        expect(result.musicList[0]).toBe(first);
    });

    it('dedupeMusicByTitleArtist：空标题条目原样保留，无重复时复用原数组', () => {
        const blankA = music({ id: '1', title: '  ' });
        const blankB = music({ id: '2', title: '' });
        const result = dedupeMusicByTitleArtist([blankA, blankB]);
        expect(result.duplicates).toBe(0);
        expect(result.musicList).toEqual([blankA, blankB]);
        expect(result.musicList).toBe(result.musicList);
        const items = [blankA, blankB];
        expect(dedupeMusicByTitleArtist(items).musicList).toBe(items);
    });

    it('dedupeMusicByMediaKey：按 platform + id 去重，分隔符不撞键', () => {
        const first = music({ platform: 'p', id: '1' });
        const duplicate = music({ platform: 'p', id: '1', title: 'Other' });
        const delimiterA = music({ platform: 'a', id: 'b:c' });
        const delimiterB = music({ platform: 'a:b', id: 'c' });
        const result = dedupeMusicByMediaKey([
            first,
            duplicate,
            delimiterA,
            delimiterB,
        ]);
        expect(result.duplicates).toBe(1);
        expect(result.musicList).toEqual([first, delimiterA, delimiterB]);
    });
});
