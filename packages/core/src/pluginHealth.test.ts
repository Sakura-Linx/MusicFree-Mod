import {
    MAX_PLUGIN_SAMPLES,
    MIN_AUTO_CLOSE_SAMPLES,
    decidePluginTestOutcome,
    shouldAutoClosePlugin,
    shouldCloseNoSamples,
    shouldKeepPlugin,
} from './pluginHealth';

import type { PluginSampleStats } from './pluginHealth';

function stats(extra: Partial<PluginSampleStats> = {}): PluginSampleStats {
    return {
        total: 2,
        reachable: 2,
        vipCount: 0,
        trialCount: 0,
        restrictedCount: 0,
        ...extra,
    };
}

describe('插件检测纯策略', () => {
    it('常量与抽样上限', () => {
        expect(MAX_PLUGIN_SAMPLES).toBe(5);
        expect(MIN_AUTO_CLOSE_SAMPLES).toBe(2);
    });

    it('shouldKeepPlugin：成功率必须严格高于 2/3', () => {
        expect(shouldKeepPlugin(2, 3)).toBe(false);
        expect(shouldKeepPlugin(3, 4)).toBe(true);
        expect(shouldKeepPlugin(1, 2)).toBe(false);
        expect(shouldKeepPlugin(0, 0)).toBe(false);
        expect(shouldKeepPlugin(1, 1)).toBe(true);
        expect(shouldKeepPlugin(4, 5)).toBe(true);
        expect(shouldKeepPlugin(3, 5)).toBe(false);
    });

    it('shouldCloseNoSamples：零或负样本关闭', () => {
        expect(shouldCloseNoSamples(0)).toBe(true);
        expect(shouldCloseNoSamples(-1)).toBe(true);
        expect(shouldCloseNoSamples(1)).toBe(false);
    });

    it('shouldAutoClosePlugin：至少两首且全部可达、全部受限', () => {
        const allVip = stats({ vipCount: 2, restrictedCount: 2 });
        expect(shouldAutoClosePlugin(allVip, false, false)).toBe(false);
        expect(shouldAutoClosePlugin(allVip, true, false)).toBe(true);
        expect(shouldAutoClosePlugin(allVip, false, true)).toBe(false);

        const allTrial = stats({ trialCount: 2, restrictedCount: 2 });
        expect(shouldAutoClosePlugin(allTrial, false, true)).toBe(true);

        const mixed = stats({
            vipCount: 1,
            trialCount: 1,
            restrictedCount: 2,
        });
        expect(shouldAutoClosePlugin(mixed, true, false)).toBe(false);
        expect(shouldAutoClosePlugin(mixed, false, true)).toBe(false);
        expect(shouldAutoClosePlugin(mixed, true, true)).toBe(true);
    });

    it('shouldAutoClosePlugin：样本不足、不可达或未全受限时不关闭', () => {
        const one = stats({
            total: 1,
            reachable: 1,
            vipCount: 1,
            restrictedCount: 1,
        });
        expect(shouldAutoClosePlugin(one, true, true)).toBe(false);
        const unreachable = stats({
            total: 2,
            reachable: 1,
            vipCount: 2,
            restrictedCount: 2,
        });
        expect(shouldAutoClosePlugin(unreachable, true, true)).toBe(false);
        const notAllRestricted = stats({
            total: 2,
            vipCount: 1,
            restrictedCount: 1,
        });
        expect(shouldAutoClosePlugin(notAllRestricted, true, true)).toBe(false);
    });

    it('decidePluginTestOutcome：无样本返回 noResults 并关闭', () => {
        expect(decidePluginTestOutcome(null)).toEqual({
            keep: false,
            status: 'noResults',
            allRestricted: false,
            vip: false,
            trial: false,
        });
        expect(decidePluginTestOutcome(stats({ total: 0 }))).toEqual({
            keep: false,
            status: 'noResults',
            allRestricted: false,
            vip: false,
            trial: false,
        });
    });

    it('decidePluginTestOutcome：低成功率关闭，成功插件保留', () => {
        expect(
            decidePluginTestOutcome(
                stats({
                    total: 3,
                    reachable: 2,
                    restrictedCount: 0,
                }),
            ),
        ).toEqual({
            keep: false,
            status: 'unavailable',
            allRestricted: false,
            vip: false,
            trial: false,
        });
        expect(
            decidePluginTestOutcome(
                stats({
                    total: 2,
                    reachable: 2,
                    restrictedCount: 0,
                }),
            ),
        ).toEqual({
            keep: true,
            status: 'available',
            allRestricted: false,
            vip: false,
            trial: false,
        });
    });

    it('decidePluginTestOutcome：全受限默认保留并标 available，开启自动关闭后关闭', () => {
        const allVip = stats({ vipCount: 2, restrictedCount: 2 });
        expect(decidePluginTestOutcome(allVip)).toEqual({
            keep: true,
            status: 'available',
            allRestricted: true,
            vip: true,
            trial: false,
        });
        expect(decidePluginTestOutcome(allVip, { autoCloseVip: true })).toEqual(
            {
                keep: false,
                status: 'available',
                allRestricted: true,
                vip: true,
                trial: false,
            },
        );
    });

    it('decidePluginTestOutcome：可达但不可用且非全受限时标 unavailable', () => {
        expect(
            decidePluginTestOutcome(
                stats({ total: 2, reachable: 0, restrictedCount: 0 }),
            ),
        ).toEqual({
            keep: false,
            status: 'unavailable',
            allRestricted: false,
            vip: false,
            trial: false,
        });
    });
});
