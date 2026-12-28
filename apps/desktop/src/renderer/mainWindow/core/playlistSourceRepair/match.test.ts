/**
 * 歌单批量修复的严格匹配规则
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    matchesStrictTarget,
    normalizeArtistForMatch,
    normalizeTitleForMatch,
    searchQueryForTarget,
    stripTitleBrackets,
} from './match';

const target = {
    title: '晴天',
    artist: '周杰伦',
    duration: 269,
};

describe('stripTitleBrackets', () => {
    it('去掉半角/全角圆括号、方括号、中文方头括号及内容', () => {
        assert.equal(stripTitleBrackets('晴天 (Live)'), '晴天');
        assert.equal(stripTitleBrackets('晴天（现场版）'), '晴天');
        assert.equal(stripTitleBrackets('晴天 [伴奏]'), '晴天');
        assert.equal(stripTitleBrackets('晴天［伴奏］'), '晴天');
        assert.equal(stripTitleBrackets('晴天【DJ版】'), '晴天');
    });

    it('支持嵌套括号，一直剥到没有括号为止', () => {
        assert.equal(stripTitleBrackets('晴天 (Live (2024))'), '晴天');
        assert.equal(stripTitleBrackets('晴天（现场（新版））'), '晴天');
    });

    it('没有括号时保留原歌名大小写', () => {
        assert.equal(stripTitleBrackets('  Hello World  '), 'Hello World');
    });
});

describe('归一化', () => {
    it('歌名与歌手忽略大小写、全半角与空白差异', () => {
        assert.equal(normalizeTitleForMatch('Ｈｅｌｌｏ  (Live)'), 'hello');
        assert.equal(normalizeArtistForMatch(' 周杰伦 '), '周杰伦');
        assert.equal(normalizeArtistForMatch('ＡＢＣ　ｄｅｆ'), 'abcdef');
    });

    it('搜索词用去掉括号内容的歌名加歌手', () => {
        assert.equal(
            searchQueryForTarget({ title: '晴天 (Live)', artist: ' 周杰伦 ' }),
            '晴天 周杰伦',
        );
    });
});

describe('matchesStrictTarget', () => {
    it('括号内容不影响歌名匹配，但歌手必须完全相等', () => {
        assert.equal(
            matchesStrictTarget(target, { title: '晴天 (Live)', artist: '周杰伦', duration: 270 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦 ', duration: 264 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦/费玉清', duration: 269 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦 Jay', duration: 269 }),
            false,
        );
    });

    it('不做别名或相似匹配', () => {
        assert.equal(
            matchesStrictTarget(target, { title: '晴天 (现场)', artist: '周杰伦', duration: 269 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天2', artist: '周杰伦', duration: 269 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴 天', artist: '周杰伦', duration: 269 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '七里香', artist: '周杰伦', duration: 269 }),
            false,
        );
    });

    it('任一端时长缺失或为 0 都不匹配，差值不超过 5 秒才匹配', () => {
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 269 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 264 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 274 }),
            true,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 263.9 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 274.1 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: 0 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '周杰伦', duration: undefined }),
            false,
        );
        assert.equal(
            matchesStrictTarget(
                { ...target, duration: 0 },
                { title: '晴天', artist: '周杰伦', duration: 269 },
            ),
            false,
        );
        assert.equal(
            matchesStrictTarget(
                { ...target, duration: undefined },
                { title: '晴天', artist: '周杰伦', duration: 269 },
            ),
            false,
        );
    });

    it('任一端歌名或歌手为空时不匹配', () => {
        assert.equal(
            matchesStrictTarget(target, { title: '', artist: '周杰伦', duration: 269 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '(Live)', artist: '周杰伦', duration: 269 }),
            false,
        );
        assert.equal(
            matchesStrictTarget(target, { title: '晴天', artist: '', duration: 269 }),
            false,
        );
        assert.equal(
            matchesStrictTarget({ title: '', artist: '周杰伦', duration: 269 }, { ...target }),
            false,
        );
    });
});
