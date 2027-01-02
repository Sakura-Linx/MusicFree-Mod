import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_SOURCE_ALIASES, type SourceGroupRecommendation } from '@musicfree-mod/core';
import type { IPluginMetaAll } from '@appTypes/infra/pluginManager';
import {
    buildSourceRedirectPlan,
    filterPlugins,
    getSourceGroupPrimaryCandidates,
    isPluginClosed,
    isSourceRedirectPlanAlreadyConsistent,
    isUsableSourceRedirectTarget,
    PLATFORM_GROUP_ALL,
    PLATFORM_GROUP_UNGROUPED,
} from './pluginSourceGrouping';

function makePlugin(
    platform: string,
    hash: string,
    options: {
        methods?: string[];
        unavailable?: IPlugin.PluginUnavailableReason;
        failureStreak?: number;
    } = {},
): IPlugin.IPluginDelegate {
    return {
        platform,
        hash,
        path: '',
        supportedMethod: options.methods ?? [],
        unavailable: options.unavailable,
        failureStreak: options.failureStreak,
    } as IPlugin.IPluginDelegate;
}

describe('plugin closed filter', () => {
    it('treats disabled or unavailable plugins as closed, failureStreak alone is not closed', () => {
        const plugins = [
            makePlugin('wy', 'enabled'),
            makePlugin('wy', 'disabled'),
            makePlugin('wy', 'loadFailed', { unavailable: 'loadFailed' }),
            makePlugin('wy', 'parseError', { unavailable: 'parseError' }),
            makePlugin('wy', 'streak', { failureStreak: 3 }),
        ];
        const meta: IPluginMetaAll = {
            disabled: { enabled: false },
            loadFailed: { enabled: true },
            streak: { enabled: true },
        };

        assert.equal(isPluginClosed(plugins[1], meta), true);
        assert.equal(isPluginClosed(plugins[2], meta), true);
        assert.equal(isPluginClosed(plugins[3], meta), true);
        assert.equal(isPluginClosed(plugins[4], meta), false);

        assert.deepEqual(
            filterPlugins(
                plugins,
                meta,
                { status: 'closed', platformGroup: PLATFORM_GROUP_ALL },
                BUILTIN_SOURCE_ALIASES,
            ).map((plugin) => plugin.hash),
            ['disabled', 'loadFailed', 'parseError'],
        );
        assert.deepEqual(
            filterPlugins(
                plugins,
                meta,
                { status: 'enabled', platformGroup: PLATFORM_GROUP_ALL },
                BUILTIN_SOURCE_ALIASES,
            ).map((plugin) => plugin.hash),
            ['enabled', 'streak'],
        );
    });

    it('filters by normalized platform group and ungrouped', () => {
        const plugins = [
            makePlugin('网易云音乐', 'netease'),
            makePlugin('unknown-platform', 'ungrouped'),
        ];
        const meta: IPluginMetaAll = {};

        assert.deepEqual(
            filterPlugins(
                plugins,
                meta,
                { status: 'all', platformGroup: 'netease' },
                BUILTIN_SOURCE_ALIASES,
            ).map((plugin) => plugin.hash),
            ['netease'],
        );
        assert.deepEqual(
            filterPlugins(
                plugins,
                meta,
                { status: 'all', platformGroup: PLATFORM_GROUP_UNGROUPED },
                BUILTIN_SOURCE_ALIASES,
            ).map((plugin) => plugin.hash),
            ['ungrouped'],
        );
    });
});

describe('source redirect plan', () => {
    const recommendation: SourceGroupRecommendation[] = [
        {
            canonical: 'netease',
            platforms: ['wy', 'wyy', '163'],
            needsConfirm: ['wy'],
        },
    ];

    const plugins = [
        makePlugin('wy', 'disabled', {
            methods: ['getMediaSource'],
        }),
        makePlugin('wy', 'primary', {
            methods: ['getMediaSource'],
        }),
        makePlugin('wyy', 'other'),
        makePlugin('163', 'other2', {
            methods: ['getMediaSource'],
        }),
        makePlugin('wy', 'same-platform', {
            methods: ['getMediaSource'],
        }),
    ];

    const meta: IPluginMetaAll = {
        disabled: { order: 0, enabled: false },
        primary: { order: 1, sourceRedirectPlatform: 'qq' },
        other: { order: 2, sourceRedirectPlatform: 'old' },
        other2: { order: 3 },
        'same-platform': { order: 4 },
    };

    it('picks first enabled getMediaSource plugin by order and keeps existing redirects by default', () => {
        const plan = buildSourceRedirectPlan(plugins, meta, recommendation);

        assert.equal(plan.groups[0].primary?.hash, 'primary');
        assert.deepEqual(
            plan.groups[0].candidates.map((candidate) => candidate.hash),
            ['primary', 'other2', 'same-platform'],
        );
        assert.deepEqual(plan.groups[0].skippedExistingPlatforms, ['wyy']);
        assert.deepEqual(plan.updates, [
            { hash: 'disabled', meta: { sourceRedirectPlatform: 'wy' } },
            { hash: 'other2', meta: { sourceRedirectPlatform: 'wy' } },
            { hash: 'same-platform', meta: { sourceRedirectPlatform: 'wy' } },
        ]);
        assert.equal(
            plan.updates.some(
                (update) =>
                    update.hash === 'primary' && update.meta.sourceRedirectPlatform === 'wy',
            ),
            false,
        );
    });

    it('overwrites existing redirects and clears the primary own redirect when checked', () => {
        const plan = buildSourceRedirectPlan(plugins, meta, recommendation, {
            overwriteExisting: true,
        });
        const byHash = new Map(
            plan.updates.map((update) => [update.hash, update.meta.sourceRedirectPlatform]),
        );

        assert.equal(byHash.get('primary'), null);
        assert.equal(byHash.get('disabled'), 'wy');
        assert.equal(byHash.get('other'), 'wy');
        assert.equal(byHash.get('other2'), 'wy');
        assert.equal(byHash.get('same-platform'), 'wy');
        assert.equal(
            plan.updates.some(
                (update) =>
                    update.hash === 'primary' && update.meta.sourceRedirectPlatform === 'wy',
            ),
            false,
        );
    });

    it('skips a group when no enabled plugin supports getMediaSource', () => {
        const noPrimaryPlugins = [
            makePlugin('wy', 'disabled', { methods: ['getMediaSource'] }),
            makePlugin('wyy', 'noSource', { methods: ['search'] }),
        ];
        const plan = buildSourceRedirectPlan(
            noPrimaryPlugins,
            { disabled: { order: 0, enabled: false }, noSource: { order: 1 } },
            [
                {
                    canonical: 'netease',
                    platforms: ['wy', 'wyy'],
                    needsConfirm: [],
                },
            ],
        );

        assert.deepEqual(plan.updates, []);
        assert.equal(plan.groups[0].primary, null);
        assert.equal(plan.groups[0].skipReason, 'noPrimary');
        assert.deepEqual(plan.groups[0].candidates, []);
    });

    it('reports groups already matching their primary as consistent', () => {
        const consistentPlugins = [
            makePlugin('aa', 'pa', { methods: ['getMediaSource'] }),
            makePlugin('bb', 'pb', { methods: ['search'] }),
        ];
        const consistentMeta: IPluginMetaAll = {
            pa: { order: 0 },
            pb: { order: 1, sourceRedirectPlatform: 'aa' },
        };
        const consistentRecommendation: SourceGroupRecommendation[] = [
            {
                canonical: 'group',
                platforms: ['aa', 'bb'],
                needsConfirm: [],
            },
        ];
        const plan = buildSourceRedirectPlan(
            consistentPlugins,
            consistentMeta,
            consistentRecommendation,
        );

        assert.deepEqual(plan.updates, []);
        assert.deepEqual(plan.groups[0].skippedExistingPlatforms, []);
        assert.equal(isSourceRedirectPlanAlreadyConsistent(plan), true);

        const skippedPlan = buildSourceRedirectPlan(
            consistentPlugins,
            {
                ...consistentMeta,
                pb: { order: 1, sourceRedirectPlatform: 'other' },
            },
            consistentRecommendation,
        );
        assert.deepEqual(skippedPlan.updates, []);
        assert.deepEqual(skippedPlan.groups[0].skippedExistingPlatforms, ['bb']);
        assert.equal(isSourceRedirectPlanAlreadyConsistent(skippedPlan), false);
    });

    it('validates redirect targets exist, are enabled, and support getMediaSource', () => {
        const enabledSource = makePlugin('a', 'h1', { methods: ['getMediaSource'] });
        const disabledSource = makePlugin('b', 'h2', { methods: ['getMediaSource'] });
        const noMedia = makePlugin('c', 'h3', { methods: ['search'] });
        const targetMeta: IPluginMetaAll = { h2: { enabled: false } };

        assert.equal(isUsableSourceRedirectTarget(enabledSource, targetMeta), true);
        assert.equal(isUsableSourceRedirectTarget(disabledSource, targetMeta), false);
        assert.equal(isUsableSourceRedirectTarget(noMedia, targetMeta), false);
        assert.equal(isUsableSourceRedirectTarget(null, targetMeta), false);
        assert.equal(isUsableSourceRedirectTarget(undefined, targetMeta), false);
    });
});

describe('source primary selection', () => {
    const switchPlugins = [
        makePlugin('alpha', 'alpha', { methods: ['getMediaSource'] }),
        makePlugin('beta', 'beta', { methods: ['getMediaSource'] }),
        makePlugin('gamma', 'gamma', { methods: ['getMediaSource'] }),
        makePlugin('delta', 'delta', { methods: ['getMediaSource'] }),
        makePlugin('epsilon', 'epsilon', { methods: ['search'] }),
    ];
    const switchMeta: IPluginMetaAll = {
        alpha: { order: 2 },
        beta: { order: 0 },
        gamma: { order: 1 },
        delta: { order: -1, enabled: false },
    };
    const switchRecommendation: SourceGroupRecommendation[] = [
        {
            canonical: 'group',
            platforms: ['alpha', 'beta', 'gamma', 'delta', 'epsilon'],
            needsConfirm: [],
        },
    ];

    it('builds candidates from enabled getMediaSource plugins ordered by meta.order', () => {
        assert.deepEqual(
            getSourceGroupPrimaryCandidates(
                switchPlugins,
                switchMeta,
                switchRecommendation[0].platforms,
            ).map((plugin) => plugin.hash),
            ['beta', 'gamma', 'alpha'],
        );
    });

    it('recomputes the plan after switching primary and treats the old primary as an other plugin', () => {
        const defaultPlan = buildSourceRedirectPlan(
            switchPlugins,
            switchMeta,
            switchRecommendation,
        );
        assert.equal(defaultPlan.groups[0].primary?.hash, 'beta');
        assert.deepEqual(defaultPlan.updates, [
            { hash: 'alpha', meta: { sourceRedirectPlatform: 'beta' } },
            { hash: 'gamma', meta: { sourceRedirectPlatform: 'beta' } },
            { hash: 'delta', meta: { sourceRedirectPlatform: 'beta' } },
            { hash: 'epsilon', meta: { sourceRedirectPlatform: 'beta' } },
        ]);

        const switchedPlan = buildSourceRedirectPlan(
            switchPlugins,
            switchMeta,
            switchRecommendation,
            { primaryByCanonical: { group: 'gamma' } },
        );
        assert.equal(switchedPlan.groups[0].primary?.hash, 'gamma');
        assert.deepEqual(switchedPlan.updates, [
            { hash: 'alpha', meta: { sourceRedirectPlatform: 'gamma' } },
            { hash: 'beta', meta: { sourceRedirectPlatform: 'gamma' } },
            { hash: 'delta', meta: { sourceRedirectPlatform: 'gamma' } },
            { hash: 'epsilon', meta: { sourceRedirectPlatform: 'gamma' } },
        ]);
        assert.equal(
            switchedPlan.updates.some((update) => update.hash === 'gamma'),
            false,
        );
    });

    it('falls back to the default primary when the selected hash is not a candidate', () => {
        const plan = buildSourceRedirectPlan(switchPlugins, switchMeta, switchRecommendation, {
            primaryByCanonical: { group: 'delta' },
        });

        assert.equal(plan.groups[0].primary?.hash, 'beta');
    });

    it('keeps existing redirects by default and clears primary / overwrites old primary when checked', () => {
        const existingPlugins = [
            makePlugin('aa', 'pa', { methods: ['getMediaSource'] }),
            makePlugin('bb', 'pb', { methods: ['getMediaSource'] }),
            makePlugin('cc', 'pc', { methods: ['search'] }),
        ];
        const existingMeta: IPluginMetaAll = {
            pa: { order: 0, sourceRedirectPlatform: 'old-a' },
            pb: { order: 1, sourceRedirectPlatform: 'old-b' },
            pc: { order: 2, sourceRedirectPlatform: 'old-c' },
        };
        const existingRecommendation: SourceGroupRecommendation[] = [
            {
                canonical: 'group',
                platforms: ['aa', 'bb', 'cc'],
                needsConfirm: [],
            },
        ];

        const defaultPlan = buildSourceRedirectPlan(
            existingPlugins,
            existingMeta,
            existingRecommendation,
        );
        assert.equal(defaultPlan.groups[0].primary?.hash, 'pa');
        assert.deepEqual(defaultPlan.updates, []);
        assert.deepEqual(defaultPlan.groups[0].skippedExistingPlatforms, ['bb', 'cc']);

        const overwritePlan = buildSourceRedirectPlan(
            existingPlugins,
            existingMeta,
            existingRecommendation,
            { overwriteExisting: true },
        );
        assert.deepEqual(overwritePlan.updates, [
            { hash: 'pa', meta: { sourceRedirectPlatform: null } },
            { hash: 'pb', meta: { sourceRedirectPlatform: 'aa' } },
            { hash: 'pc', meta: { sourceRedirectPlatform: 'aa' } },
        ]);

        const switchedDefaultPlan = buildSourceRedirectPlan(
            existingPlugins,
            existingMeta,
            existingRecommendation,
            { primaryByCanonical: { group: 'pb' } },
        );
        assert.equal(switchedDefaultPlan.groups[0].primary?.hash, 'pb');
        assert.deepEqual(switchedDefaultPlan.updates, []);
        assert.deepEqual(switchedDefaultPlan.groups[0].skippedExistingPlatforms, ['aa', 'cc']);

        const switchedOverwritePlan = buildSourceRedirectPlan(
            existingPlugins,
            existingMeta,
            existingRecommendation,
            {
                overwriteExisting: true,
                primaryByCanonical: { group: 'pb' },
            },
        );
        assert.equal(switchedOverwritePlan.groups[0].primary?.hash, 'pb');
        assert.deepEqual(switchedOverwritePlan.updates, [
            { hash: 'pb', meta: { sourceRedirectPlatform: null } },
            { hash: 'pa', meta: { sourceRedirectPlatform: 'bb' } },
            { hash: 'pc', meta: { sourceRedirectPlatform: 'bb' } },
        ]);
    });
});
