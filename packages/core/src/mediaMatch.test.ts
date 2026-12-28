import {
    REPAIR_DURATION_TOLERANCE_SEC,
    candidateRank,
    compareCandidates,
    durationDistance,
    matchesAutoSourceTarget,
    matchesRepairTarget,
    matchesStrictTarget,
    normalizeArtistForMatch,
    normalizeMatchText,
    normalizeRepairTitle,
    normalizeTitleForMatch,
    pickSimilarMusic,
    searchQueryForTarget,
    similarSearchTitle,
    stripTitleBrackets,
} from './mediaMatch';

import type { RankedCandidate } from './mediaMatch';

interface TestMusic {
    platform: string;
    id: string;
    title: string;
    artist: string;
    duration?: number | string;
    alias?: string;
}

function music(extra: Partial<TestMusic> = {}): TestMusic {
    return {
        platform: 'p',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        duration: 227,
        ...extra,
    };
}

function ranked(item: TestMusic, sourceIndex = 0): RankedCandidate<TestMusic> {
    return { item, sourceIndex };
}

describe('文本归一与括号剥离', () => {
    it('normalizeMatchText 转小写去空白并做 NFKC 归一', () => {
        expect(normalizeMatchText(' Hello   World ')).toBe('helloworld');
        expect(normalizeMatchText('ＡＢＣ　１２')).toBe('abc12');
        expect(normalizeMatchText(undefined)).toBe('');
        expect(normalizeMatchText(123)).toBe('');
    });

    it('stripTitleBrackets 去掉半角 / 全角 / 方括号 / 方头括号与嵌套括号', () => {
        expect(stripTitleBrackets('夜曲 (Live)')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲（弹唱版）')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲 [Remix]')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲【伴奏】')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲 ((Live) Remix)')).toBe('夜曲');
        expect(stripTitleBrackets(' 夜曲 (Live)  (伴奏) ')).toBe('夜曲');
        expect(stripTitleBrackets(undefined)).toBe('');
    });

    it('normalizeRepairTitle / normalizeTitleForMatch / normalizeArtistForMatch', () => {
        expect(normalizeRepairTitle(' Hello (Live) World ')).toBe('helloworld');
        expect(normalizeTitleForMatch('夜曲（Live）')).toBe('夜曲');
        expect(normalizeArtistForMatch(' 周 杰 伦 ')).toBe('周杰伦');
        expect(normalizeRepairTitle(undefined)).toBe('');
    });
});

describe('严格与宽松匹配', () => {
    const target = music();

    it('严格匹配：歌名剥括号、歌手归一、±5 秒边界', () => {
        expect(
            matchesRepairTarget(
                target,
                music({
                    platform: 'q',
                    id: '2',
                    title: '夜曲 (Live)',
                    artist: ' 周杰伦 ',
                    duration: 227 + REPAIR_DURATION_TOLERANCE_SEC,
                }),
            ),
        ).toBe(true);
        expect(
            matchesRepairTarget(
                target,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC + 1 }),
            ),
        ).toBe(false);
        expect(matchesStrictTarget(target, music({ duration: '232' }))).toBe(
            true,
        );
    });

    it('严格匹配：歌手 / 歌名不一致、缺时长或目标身份不足均不匹配', () => {
        expect(matchesRepairTarget(target, music({ artist: '其他歌手' }))).toBe(
            false,
        );
        expect(matchesRepairTarget(target, music({ title: '晴天' }))).toBe(
            false,
        );
        expect(matchesRepairTarget(target, music({ duration: 0 }))).toBe(false);
        expect(
            matchesRepairTarget(target, music({ duration: undefined })),
        ).toBe(false);
        expect(matchesRepairTarget(music({ title: '' }), music())).toBe(false);
        expect(matchesRepairTarget(music({ artist: '' }), music())).toBe(false);
    });

    it('宽松匹配：任一方时长缺失 / 异常时忽略时长比较', () => {
        const autoTarget = music({ title: '夜曲 (Live)' });
        expect(
            matchesAutoSourceTarget(
                autoTarget,
                music({ title: '夜曲', artist: ' 周杰伦 ' }),
            ),
        ).toBe(true);
        expect(
            matchesAutoSourceTarget(
                autoTarget,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC + 1 }),
            ),
        ).toBe(false);
        for (const duration of [0, -1, Number.NaN, undefined]) {
            expect(
                matchesAutoSourceTarget(
                    music({ duration }),
                    music({ duration: 300 }),
                ),
            ).toBe(true);
        }
    });

    it('durationDistance：有效时长取绝对差，无效时长返回无穷大', () => {
        expect(
            durationDistance(
                music({ duration: 227 }),
                music({ duration: 230 }),
            ),
        ).toBe(3);
        expect(
            durationDistance(
                music({ duration: 227 }),
                music({ duration: undefined }),
            ),
        ).toBe(Number.POSITIVE_INFINITY);
        expect(
            durationDistance(music({ duration: 0 }), music({ duration: -1 })),
        ).toBe(Number.POSITIVE_INFINITY);
    });

    it('searchQueryForTarget：去括号标题 + 去空白歌手', () => {
        expect(
            searchQueryForTarget({ title: '夜曲 (Live)', artist: ' 周杰伦 ' }),
        ).toBe('夜曲 周杰伦');
        expect(searchQueryForTarget({ title: '夜曲', artist: '  ' })).toBe(
            '夜曲',
        );
    });
});

describe('候选排序与比较', () => {
    it('candidateRank：同名同歌手 0，仅同名 1，其他 2', () => {
        const target = music();
        expect(
            candidateRank(
                target,
                music({ title: '夜曲 (Live)', artist: '周杰伦' }),
            ),
        ).toBe(0);
        expect(
            candidateRank(target, music({ title: '夜曲', artist: '别人' })),
        ).toBe(1);
        expect(
            candidateRank(target, music({ title: '晴天', artist: '周杰伦' })),
        ).toBe(2);
    });

    it('compareCandidates：按档位、时长接近、来源顺序排序', () => {
        const target = music();
        expect(
            compareCandidates(
                target,
                ranked(music({ title: '夜曲' })),
                ranked(music({ title: '晴天' })),
            ),
        ).toBeLessThan(0);
        expect(
            compareCandidates(
                target,
                ranked(music({ duration: 226 })),
                ranked(music({ duration: 260 })),
            ),
        ).toBeLessThan(0);
        expect(
            compareCandidates(
                target,
                ranked(music({ artist: '别人' }), 0),
                ranked(music({ artist: '别人' }), 1),
            ),
        ).toBeLessThan(0);
    });

    it('双方时长都无效时不相消，仍按来源顺序稳定排序', () => {
        const target = music({ duration: undefined });
        expect(
            compareCandidates(
                target,
                ranked(music({ duration: undefined }), 0),
                ranked(music({ duration: undefined }), 1),
            ),
        ).toBeLessThan(0);
    });
});

describe('相似曲目选择', () => {
    it('similarSearchTitle：非空 alias 优先，否则 trim 标题', () => {
        expect(
            similarSearchTitle(music({ title: ' 原名 ', alias: ' 别名 ' })),
        ).toBe('别名');
        expect(
            similarSearchTitle(music({ title: ' 原名 ', alias: '  ' })),
        ).toBe('原名');
    });

    it('pickSimilarMusic：alias 匹配优先，带歌手择优与拒绝不像的标题', () => {
        const target = music({
            title: 'Original Name',
            artist: '歌手',
            alias: '中文别名',
        });
        const byAlias = music({ title: '中文别名', artist: '歌手' });
        const byOriginal = music({ title: 'Original Name', artist: '歌手' });
        expect(pickSimilarMusic(target, [byOriginal, byAlias])).toBe(byAlias);
        expect(
            pickSimilarMusic(target, [
                music({ title: '完全无关', artist: '歌手' }),
            ]),
        ).toBeNull();
        expect(pickSimilarMusic(music({ title: '' }), [music({})])).toBeNull();
    });

    it('pickSimilarMusic：超长标题只接受完整相等', () => {
        const long = 'a'.repeat(300);
        const nearly = music({ title: `${long}b` });
        const exact = music({ title: long });
        expect(pickSimilarMusic(music({ title: long }), [nearly])).toBeNull();
        expect(pickSimilarMusic(music({ title: long }), [nearly, exact])).toBe(
            exact,
        );
    });
});
