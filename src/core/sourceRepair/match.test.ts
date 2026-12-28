import {
    REPAIR_DURATION_TOLERANCE_SEC,
    matchesAutoSourceTarget,
    matchesRepairTarget,
    normalizeRepairTitle,
    stripTitleBrackets,
} from './match';

import type { MusicItem } from '@/types';

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'p',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 227,
        ...extra,
    };
}

describe('stripTitleBrackets', () => {
    it('去掉半角 / 全角 / 方头括号里的版本说明', () => {
        expect(stripTitleBrackets('夜曲 (Live版)')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲（弹唱版）')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲 [Remix]')).toBe('夜曲');
        expect(stripTitleBrackets('夜曲【伴奏】')).toBe('夜曲');
    });

    it('保留括号外的文字并压缩空白', () => {
        expect(stripTitleBrackets(' 夜曲 (Live)  (伴奏) ')).toBe('夜曲');
    });
});

describe('normalizeRepairTitle', () => {
    it('剥离括号后小写去空白', () => {
        expect(normalizeRepairTitle(' Hello (Live) World ')).toBe(
            'helloworld',
        );
    });

    it('非字符串按空串处理', () => {
        expect(normalizeRepairTitle(undefined)).toBe('');
    });
});

describe('matchesRepairTarget', () => {
    const target = music();

    it('歌名剥离括号、歌手与时长都对应即匹配', () => {
        expect(
            matchesRepairTarget(
                target,
                music({
                    platform: 'q',
                    id: '2',
                    title: '夜曲 (Live版)',
                    duration: 230,
                }),
            ),
        ).toBe(true);
    });

    it('时长容差边界内匹配，超出不匹配', () => {
        expect(
            matchesRepairTarget(
                target,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC }),
            ),
        ).toBe(true);
        expect(
            matchesRepairTarget(
                target,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC + 1 }),
            ),
        ).toBe(false);
    });

    it('歌手不对应不匹配', () => {
        expect(
            matchesRepairTarget(target, music({ artist: '其他歌手' })),
        ).toBe(false);
    });

    it('歌名剥离括号后不一致不匹配', () => {
        expect(
            matchesRepairTarget(target, music({ title: '夜曲二' })),
        ).toBe(false);
    });

    it('任一缺时长不匹配', () => {
        expect(
            matchesRepairTarget(music({ duration: 0 }), music()),
        ).toBe(false);
        expect(
            matchesRepairTarget(target, music({ duration: 0 })),
        ).toBe(false);
    });

    it('目标缺歌名或歌手不匹配', () => {
        expect(
            matchesRepairTarget(music({ title: '' }), music()),
        ).toBe(false);
        expect(
            matchesRepairTarget(music({ artist: '' }), music()),
        ).toBe(false);
    });
});

describe('matchesAutoSourceTarget', () => {
    const target = music({ title: '夜曲 (Live版)' });

    it('标题剥离括号、歌手归一后全等即匹配（不要求两边括号一致）', () => {
        expect(
            matchesAutoSourceTarget(
                target,
                music({ title: '夜曲', artist: ' 周 杰伦 ' }),
            ),
        ).toBe(true);
        expect(
            matchesAutoSourceTarget(target, music({ title: '夜曲二' })),
        ).toBe(false);
    });

    it('双方有效时长允许 ±5 秒，超出不匹配', () => {
        expect(
            matchesAutoSourceTarget(
                target,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC }),
            ),
        ).toBe(true);
        expect(
            matchesAutoSourceTarget(
                target,
                music({ duration: 227 + REPAIR_DURATION_TOLERANCE_SEC + 1 }),
            ),
        ).toBe(false);
    });

    it('任一方时长缺失 / 异常时忽略时长比较', () => {
        expect(
            matchesAutoSourceTarget(
                music({ duration: 0 }),
                music({ duration: 300 }),
            ),
        ).toBe(true);
        expect(
            matchesAutoSourceTarget(
                target,
                music({ duration: Number.NaN }),
            ),
        ).toBe(true);
        expect(
            matchesAutoSourceTarget(
                target,
                music({ duration: -1 }),
            ),
        ).toBe(true);
    });

    it('目标缺歌名或歌手不匹配', () => {
        expect(
            matchesAutoSourceTarget(music({ title: '' }), music()),
        ).toBe(false);
        expect(
            matchesAutoSourceTarget(music({ artist: '' }), music()),
        ).toBe(false);
    });
});
