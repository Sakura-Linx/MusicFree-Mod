import { PENDING_MEDIA_PLATFORM } from '@/utils/media';

import { findDuplicateMusicIndices, normalizeDuplicateText } from './dedupe';

import type { MusicItem } from '@/types';

function music(id: string, extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'p',
        id,
        title: 'Song',
        artist: 'Artist',
        album: '',
        artwork: '',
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
            music('1', { title: '  Hello   World ', artist: 'A  B' }),
            music('2', { title: 'hello world', artist: 'a b' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([1]);
    });

    it('不剥离括号：带版本标注的标题不互相合并', () => {
        const items = [
            music('1', { title: 'Song' }),
            music('2', { title: 'Song (Live)' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([]);
    });

    it('歌手不同不判重复', () => {
        const items = [
            music('1', { artist: 'Alice' }),
            music('2', { artist: 'Bob' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([]);
    });

    it('标题为空的条目不参与去重', () => {
        const items = [
            music('1', { title: '  ' }),
            music('2', { title: '' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([]);
    });

    it('双方时长有效且差不超过 5 秒判为重复，超过则视为不同版本', () => {
        const sameVersion = [
            music('1', { duration: 180 }),
            music('2', { duration: 185 }),
            music('3', { duration: 100 }),
        ];
        expect(findDuplicateMusicIndices(sameVersion)).toEqual([1]);

        const differentVersion = [
            music('1', { duration: 180 }),
            music('2', { duration: 186 }),
            music('3', { duration: 100 }),
        ];
        expect(findDuplicateMusicIndices(differentVersion)).toEqual([]);
    });

    it('缺失或异常时长忽略时长比较', () => {
        const items = [
            music('1', { duration: 0 }),
            music('2', { duration: 999 }),
            music('3', { duration: Number.NaN }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([1, 2]);
    });

    it('优先保留非待匹配且有真实来源的条目，否则保留最早一条', () => {
        const items = [
            music('1', { platform: PENDING_MEDIA_PLATFORM }),
            music('2', { platform: PENDING_MEDIA_PLATFORM }),
            music('3', { platform: 'plugin', id: 'real' }),
            music('4', { platform: 'plugin', id: 'later' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([0, 1, 3]);
    });

    it('已有真实来源条目时，后续待匹配条目不替换它', () => {
        const items = [
            music('1', { platform: 'plugin', id: 'real' }),
            music('2', { platform: PENDING_MEDIA_PLATFORM }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([1]);
    });

    it('同一版本桶只与桶内代表时长比较，不同版本可各自保留真实来源', () => {
        const items = [
            music('1', { duration: 100, platform: PENDING_MEDIA_PLATFORM }),
            music('2', { duration: 200, platform: PENDING_MEDIA_PLATFORM }),
            music('3', { duration: 102, platform: 'plugin', id: 'real-1' }),
            music('4', { duration: 198, platform: 'plugin', id: 'real-2' }),
        ];
        expect(findDuplicateMusicIndices(items)).toEqual([0, 1]);
    });
});
