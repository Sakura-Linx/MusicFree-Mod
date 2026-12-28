import {
    detectMetadataAccess,
    detectProbeAccess,
    isBlockedAccess,
    isEarlyTrialEnd,
    mergeAccess,
} from './mediaAccess';

describe('detectMetadataAccess', () => {
    it('识别 vip / pay / trial 等常见字段', () => {
        expect(detectMetadataAccess({ vip: true })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ pay: 1 })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ isVip: 'true' })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ trial: true })).toEqual({
            vip: false,
            trial: true,
        });
        expect(detectMetadataAccess({ preview: '1' })).toEqual({
            vip: false,
            trial: true,
        });
        // 网易云 fee=1 VIP，fee=8 低音质免费 / 片段试听
        expect(detectMetadataAccess({ fee: 1 })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ fee: 4 })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ fee: 8 })).toEqual({
            vip: false,
            trial: true,
        });
        expect(detectMetadataAccess({ fee: '试听' })).toEqual({
            vip: false,
            trial: true,
        });
        expect(detectMetadataAccess({ fee: 0 })).toEqual({
            vip: false,
            trial: false,
        });
    });

    it('兼容额外元数据对象并合并字段，非对象输入按空处理', () => {
        expect(
            detectMetadataAccess({ url: 'https://a' }, { needPay: true }),
        ).toEqual({ vip: true, trial: false });
        expect(detectMetadataAccess(null)).toEqual({
            vip: false,
            trial: false,
        });
        expect(detectMetadataAccess([{ vip: true }])).toEqual({
            vip: false,
            trial: false,
        });
    });

    it('字段名忽略大小写、下划线与连字符；vip 字段的文字值也可识别', () => {
        expect(detectMetadataAccess({ need_vip: 'yes' })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ 'is-paid': 'paid' })).toEqual({
            vip: true,
            trial: false,
        });
        expect(detectMetadataAccess({ trial: 'vip' })).toEqual({
            vip: true,
            trial: false,
        });
    });
});

describe('detectProbeAccess', () => {
    it('小于 60 秒且明显短于全曲时标为可能试听', () => {
        expect(
            detectProbeAccess(
                { contentLength: 400_000, contentType: 'audio/mpeg' },
                240,
            ),
        ).toEqual({ vip: false, trial: true });
    });

    it('完整大小、流媒体播放列表、无时长或不完整时长都不误判', () => {
        expect(
            detectProbeAccess(
                { contentLength: 5_000_000, contentType: 'audio/mpeg' },
                240,
            ),
        ).toEqual({ vip: false, trial: false });
        for (const contentType of [
            'application/vnd.apple.mpegurl',
            'application/dash+xml',
            'text/html',
        ]) {
            expect(
                detectProbeAccess({ contentLength: 10_000, contentType }, 240),
            ).toEqual({ vip: false, trial: false });
        }
        expect(detectProbeAccess({ contentLength: 400_000 }, 0)).toEqual({
            vip: false,
            trial: false,
        });
        expect(detectProbeAccess({ contentLength: 0 }, 240)).toEqual({
            vip: false,
            trial: false,
        });
        expect(detectProbeAccess({ contentLength: Number.NaN }, 240)).toEqual({
            vip: false,
            trial: false,
        });
    });
});

describe('mediaAccess 辅助函数', () => {
    it('mergeAccess 合并多信号，isBlockedAccess 任一命中即拦截', () => {
        const merged = mergeAccess(
            { vip: false, trial: false },
            { vip: true, trial: false },
            { vip: false, trial: true },
        );
        expect(merged).toEqual({ vip: true, trial: true });
        expect(isBlockedAccess(merged)).toBe(true);
        expect(isBlockedAccess({ vip: false, trial: false })).toBe(false);
        expect(isBlockedAccess({ vip: true, trial: false })).toBe(true);
    });

    it('约 30 秒自然结束且歌曲时长远大于此判为早结束试听', () => {
        expect(isEarlyTrialEnd(30, 240)).toBe(true);
        expect(isEarlyTrialEnd(25, 200)).toBe(true);
        expect(isEarlyTrialEnd(35, 200)).toBe(true);
        expect(isEarlyTrialEnd(30, 80)).toBe(false);
        expect(isEarlyTrialEnd(10, 240)).toBe(false);
        expect(isEarlyTrialEnd(45, 240)).toBe(false);
        expect(isEarlyTrialEnd(30, 0)).toBe(false);
        expect(isEarlyTrialEnd(Number.NaN, 240)).toBe(false);
    });
});
