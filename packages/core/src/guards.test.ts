import {
    integerInRange,
    isBoolean,
    isFiniteNumber,
    isNonEmptyString,
    isRecord,
    isString,
    numberInRange,
    oneOf,
    stringMatching,
} from './guards';

describe('守卫', () => {
    it('isRecord：普通对象通过，null / 数组 / 原始值不通过', () => {
        expect(isRecord({})).toBe(true);
        expect(isRecord({ a: 1 })).toBe(true);
        expect(isRecord(null)).toBe(false);
        expect(isRecord([])).toBe(false);
        expect(isRecord('x')).toBe(false);
    });

    it('字符串守卫区分空串与类型', () => {
        expect(isString('')).toBe(true);
        expect(isString(1)).toBe(false);
        expect(isNonEmptyString('a')).toBe(true);
        expect(isNonEmptyString('')).toBe(false);
    });

    it('isFiniteNumber：排除 NaN 与 ±Infinity', () => {
        expect(isFiniteNumber(0)).toBe(true);
        expect(isFiniteNumber(-1.5)).toBe(true);
        expect(isFiniteNumber(Number.NaN)).toBe(false);
        expect(isFiniteNumber(Number.POSITIVE_INFINITY)).toBe(false);
        expect(isFiniteNumber('1')).toBe(false);
    });

    it('isBoolean：只认真正的布尔值', () => {
        expect(isBoolean(false)).toBe(true);
        expect(isBoolean(true)).toBe(true);
        expect(isBoolean(0)).toBe(false);
        expect(isBoolean('true')).toBe(false);
        expect(isBoolean(null)).toBe(false);
    });
});

describe('组合子', () => {
    it('oneOf：字符串 / 数字枚举严格匹配', () => {
        const isOrder = oneOf('asc', 'desc');
        expect(isOrder('asc')).toBe(true);
        expect(isOrder('sideways')).toBe(false);
        const isMaxLines = oneOf(1, 2, 3, 4);
        expect(isMaxLines(2)).toBe(true);
        expect(isMaxLines(5)).toBe(false);
        expect(isMaxLines('2')).toBe(false);
    });

    it('numberInRange：闭区间与 clamp', () => {
        const isOpacity = numberInRange(0, 0.9);
        expect(isOpacity(0)).toBe(true);
        expect(isOpacity(0.9)).toBe(true);
        expect(isOpacity(-0.1)).toBe(false);
        expect(isOpacity(Number.NaN)).toBe(false);
        expect(isOpacity('0.5')).toBe(false);
        expect(isOpacity.clamp(2)).toBe(0.9);
        expect(isOpacity.clamp(-1)).toBe(0);
    });

    it('integerInRange：拒绝非整数，clamp 对非整数返回 undefined', () => {
        const isMaxDownload = integerInRange(1, 5);
        expect(isMaxDownload(1)).toBe(true);
        expect(isMaxDownload(5)).toBe(true);
        expect(isMaxDownload(2.5)).toBe(false);
        expect(isMaxDownload(0)).toBe(false);
        expect(isMaxDownload(Number.POSITIVE_INFINITY)).toBe(false);
        expect(isMaxDownload.clamp(9)).toBe(5);
        expect(isMaxDownload.clamp(2.5)).toBeUndefined();
    });

    it('stringMatching：带 g / y 标志仍稳定且不污染原正则', () => {
        const global = /a/g;
        const isA = stringMatching(global);
        expect([isA('a'), isA('a'), isA('a')]).toEqual([true, true, true]);
        expect(isA('b')).toBe(false);
        expect(isA(1)).toBe(false);

        const sticky = /a/y;
        const isSticky = stringMatching(sticky);
        expect([isSticky('a'), isSticky('a')]).toEqual([true, true]);
        expect(global.lastIndex).toBe(0);
        expect(sticky.lastIndex).toBe(0);
    });
});
