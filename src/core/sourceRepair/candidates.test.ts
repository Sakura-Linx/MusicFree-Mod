import { candidateRank, compareCandidates } from './candidates';

import type { RankedCandidate } from './candidates';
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

function ranked(item: MusicItem, sourceIndex = 0): RankedCandidate {
    return { item, sourceIndex };
}

describe('candidateRank', () => {
    it('同名同歌手排最前，仅同名次之，其他最后', () => {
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

    it('标题剥掉括号版本说明后再比较，歌手忽略大小写与空白', () => {
        const target = music({ title: '夜曲 (Live版)' });
        expect(
            candidateRank(
                target,
                music({ title: '夜曲', artist: ' 周杰伦 ' }),
            ),
        ).toBe(0);
    });
});

describe('compareCandidates', () => {
    it('先按匹配档位，再按时长接近，最后按来源顺序', () => {
        const target = music();

        expect(
            compareCandidates(
                target,
                ranked(music({ title: '夜曲', id: 'a' })),
                ranked(music({ title: '晴天', id: 'b' })),
            ),
        ).toBeLessThan(0);

        expect(
            compareCandidates(
                target,
                ranked(music({ title: '夜曲', id: 'a', duration: 226 })),
                ranked(music({ title: '夜曲', id: 'b', duration: 260 })),
            ),
        ).toBeLessThan(0);

        expect(
            compareCandidates(
                target,
                ranked(music({ title: '夜曲', artist: '别人', id: 'a' }), 0),
                ranked(music({ title: '夜曲', artist: '别人', id: 'b' }), 1),
            ),
        ).toBeLessThan(0);
    });

    it('时长缺失时不与另一条缺失值互相抵消，仍按来源顺序稳定排序', () => {
        const target = music({ duration: undefined });

        expect(
            compareCandidates(
                target,
                ranked(music({ title: '夜曲', id: 'a', duration: undefined }), 0),
                ranked(music({ title: '夜曲', id: 'b', duration: undefined }), 1),
            ),
        ).toBeLessThan(0);
    });
});
