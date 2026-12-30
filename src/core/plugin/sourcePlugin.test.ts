import { MAX_REDIRECT_HOPS, sourcePluginOf } from './sourcePlugin';

import type { Plugin } from './types';
import type { MediaBase } from '@/types';

const plugin = (platform: string, methods: string[]) =>
    ({ platform, supportedMethods: new Set(methods) } as unknown as Plugin);

const own = plugin('src', ['getMediaSource']);
const item = { platform: 'src', id: '1' } as MediaBase;

function manager(
    alt: string | null | Record<string, string | null>,
    installed: Plugin[],
    extra: {
        enabled?: (platform: string) => boolean;
        normalize?: (platform: string) => string;
        mainSource?: string | null;
        order?: string[];
    } = {},
) {
    const byPlatform = (p: string) => installed.find(x => x.platform === p);
    const alternatives =
        typeof alt === 'object' && alt !== null
            ? alt
            : () => alt;
    const getAlternative =
        typeof alternatives === 'function'
            ? alternatives
            : (platform: string) => alternatives[platform] ?? null;
    return {
        getAlternative,
        getByPlatform: byPlatform,
        getByMediaItem: (m: MediaBase) => byPlatform(m.platform),
        isEnabled: extra.enabled ?? (() => true),
        getAll: () => installed,
        getOrder: () => extra.order ?? installed.map(p => p.platform),
        normalizePlatform: extra.normalize ?? ((p: string) => p.toLowerCase()),
        getMainSource: () => extra.mainSource ?? null,
    };
}

describe('sourcePluginOf（播放、下载取源共用）', () => {
    it('设了替代插件且它能解析音源：用替代插件', () => {
        const alt = plugin('alt', ['getMediaSource']);
        expect(sourcePluginOf(manager('alt', [own, alt]), item)).toBe(alt);
    });

    it.each([
        ['没设替代插件', null, []],
        ['替代插件没装', 'alt', []],
        ['替代插件不能解析音源', 'alt', [plugin('alt', ['search'])]],
    ])('%s：用条目自己的插件', (_label, alt, extra) => {
        expect(sourcePluginOf(manager(alt, [own, ...extra]), item)).toBe(own);
    });

    it('替代源防循环并受最大跳数保护', () => {
        const a = plugin('a', ['getMediaSource']);
        const b = plugin('b', ['getMediaSource']);
        const itemA = { platform: 'a', id: '1' } as MediaBase;
        expect(
            sourcePluginOf(
                manager({ a: 'b', b: 'a' }, [a, b]),
                itemA,
            ),
        ).toBe(b);

        // 形成闭环且都不可用时不会死循环，也不返回不可用插件
        expect(
            sourcePluginOf(
                manager({ a: 'b', b: 'a' }, [a, b], {
                    enabled: () => false,
                }),
                itemA,
            ),
        ).toBeUndefined();

        // 超出最大跳数的有效目标不再追：中间节点都不可用，第 6 跳的有效目标被最大跳数挡住
        const targets: Plugin[] = [];
        const chain: Record<string, string | null> = {};
        for (let i = 0; i <= MAX_REDIRECT_HOPS + 1; i += 1) {
            targets.push(plugin(`p${i}`, ['getMediaSource']));
            chain[`p${i}`] = `p${i + 1}`;
        }
        const blocked = sourcePluginOf(
            manager(chain, targets, {
                enabled: p => p === `p${MAX_REDIRECT_HOPS + 1}`,
            }),
            { platform: 'p0', id: '1' } as MediaBase,
        );
        expect(blocked).not.toBe(targets[MAX_REDIRECT_HOPS + 1]);
    });

    it('设置主源后优先主源，主源失效按插件顺序兜底同平台其它已启用插件', () => {
        const wy = plugin('wy', ['getMediaSource']);
        const netease = plugin('netease', ['getMediaSource']);
        const backup = plugin('163', ['getMediaSource']);
        const itemWy = { platform: 'wy', id: '1' } as MediaBase;
        const normalize = (p: string) =>
            ['wy', 'netease', '163'].includes(p.toLowerCase())
                ? 'netease'
                : p.toLowerCase();

        // 主源 netease 可用 → 用它
        expect(
            sourcePluginOf(
                manager(null, [wy, netease, backup], {
                    normalize,
                    mainSource: 'netease',
                }),
                itemWy,
            ),
        ).toBe(netease);

        // 主源禁用 → 按 order 兜底（backup 排在 wy 前）
        expect(
            sourcePluginOf(
                manager(null, [wy, netease, backup], {
                    normalize,
                    mainSource: 'netease',
                    order: ['netease', '163', 'wy'],
                    enabled: p => p !== 'netease',
                }),
                itemWy,
            ),
        ).toBe(backup);

        // 未设置主源时自己的插件仍优先
        expect(
            sourcePluginOf(
                manager(null, [wy, netease, backup], {
                    normalize,
                    order: ['netease', '163', 'wy'],
                }),
                itemWy,
            ),
        ).toBe(wy);

        // 自己的插件禁用时用同平台其它启用插件兜底
        expect(
            sourcePluginOf(
                manager(null, [wy, netease], {
                    normalize,
                    enabled: p => p !== 'wy',
                }),
                itemWy,
            ),
        ).toBe(netease);
    });
});
