import {
    LOCAL_MEDIA_PLATFORM,
    QUALITY_KEYS,
    coerceMusicItem,
    hasPlayableIdentity,
    isLocalPlatform,
    isLyricUrl,
    isNonBlankLyric,
    isQualityBelow,
    isQualityKey,
    isSameMediaRef,
    mediaKey,
    parseMediaKey,
} from './mediaIdentity';

import type { MediaRef } from './mediaIdentity';

interface TestMusic extends MediaRef {
    title?: string;
}

describe('媒体标识', () => {
    it('mediaKey 用 JSON 编码避免分隔符撞键，parseMediaKey 可逆', () => {
        const ref: MediaRef = { platform: 'demo', id: '1' };
        expect(mediaKey(ref)).toBe('["demo","1"]');
        for (const item of [
            ref,
            { platform: '本地', id: '/sdcard/a b.mp3' },
            { platform: 'a:b', id: 'c/"d"' },
        ]) {
            expect(parseMediaKey(mediaKey(item))).toEqual(item);
        }
        expect(mediaKey({ platform: 'a', id: 'b:c' })).not.toBe(
            mediaKey({ platform: 'a:b', id: 'c' }),
        );
    });

    it('parseMediaKey：非法编码返回 null', () => {
        for (const key of [
            '',
            'demo@1',
            '{"platform":"demo","id":"1"}',
            '["demo"]',
            '["demo","1","x"]',
            '["demo",1]',
            '[',
        ]) {
            expect(parseMediaKey(key)).toBeNull();
        }
    });

    it('isSameMediaRef 只看 platform + id', () => {
        expect(
            isSameMediaRef(
                { platform: 'p', id: '1' },
                { platform: 'p', id: '1' },
            ),
        ).toBe(true);
        expect(
            isSameMediaRef(
                { platform: 'p', id: '1' },
                { platform: 'p', id: '2' },
            ),
        ).toBe(false);
    });

    it('hasPlayableIdentity：platform / id 都须为非空字符串', () => {
        expect(hasPlayableIdentity({ platform: 'p', id: '1' })).toBe(true);
        expect(hasPlayableIdentity({ platform: '', id: '1' })).toBe(false);
        expect(hasPlayableIdentity({ platform: 'p', id: '' })).toBe(false);
        expect(
            hasPlayableIdentity({
                platform: 'p',
                id: 1,
            } as unknown as MediaRef),
        ).toBe(false);
    });

    it('coerceMusicItem：字符串 id 原样返回，数字 id 转字符串，非法返回 null', () => {
        const valid: TestMusic = { platform: 'p', id: '1', title: 't' };
        expect(coerceMusicItem<TestMusic>(valid)).toBe(valid);
        expect(
            coerceMusicItem<TestMusic>({ platform: 'p', id: 12, title: 't' }),
        ).toEqual({ platform: 'p', id: '12', title: 't' });
        expect(coerceMusicItem(null)).toBeNull();
        expect(coerceMusicItem({ platform: '', id: '1' })).toBeNull();
        expect(coerceMusicItem({ platform: 'p', id: 0 })).toEqual({
            platform: 'p',
            id: '0',
        });
        expect(coerceMusicItem({ platform: 'p', id: Number.NaN })).toBeNull();
    });

    it('本地平台常量与判定', () => {
        expect(LOCAL_MEDIA_PLATFORM).toBe('本地');
        expect(isLocalPlatform(LOCAL_MEDIA_PLATFORM)).toBe(true);
        expect(isLocalPlatform('p')).toBe(false);
        expect(isLocalPlatform(undefined)).toBe(false);
    });
});

describe('音质档位与歌词文本', () => {
    it('音质键合法性与排位比较', () => {
        expect(QUALITY_KEYS).toEqual(['low', 'standard', 'high', 'super']);
        expect(isQualityKey('high')).toBe(true);
        expect(isQualityKey('ultra')).toBe(false);
        expect(isQualityBelow('low', 'high')).toBe(true);
        expect(isQualityBelow('super', 'high')).toBe(false);
        expect(isQualityBelow('low', 'low')).toBe(false);
    });

    it('歌词正文与歌词地址判定', () => {
        expect(isNonBlankLyric('abc')).toBe(true);
        expect(isNonBlankLyric('   ')).toBe(false);
        expect(isNonBlankLyric(null)).toBe(false);
        expect(isLyricUrl('https://example.com/a.lrc')).toBe(true);
        expect(isLyricUrl('HTTP://example.com/a.lrc')).toBe(true);
        expect(isLyricUrl('ftp://example.com/a.lrc')).toBe(false);
        expect(isLyricUrl(1)).toBe(false);
    });
});
