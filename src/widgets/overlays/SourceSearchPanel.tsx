/**
 * 手动更换音源面板：一首歌在所有已启用插件里搜候选，选中一条后取源并校验，通过才替换
 *
 * 打开即用「歌名 歌手」自动搜一次；结果按同名同歌手 → 仅同名 → 其他、再按时长接近排序。
 * 只取每个插件首页（手动选源通常一两条就能定），每个来源独立请求、互不拖累。
 * 点选后由 sourceRepair 统一写回队列 / 收藏 / 歌单 / 历史；失败留在面板可换一条。
 */
import { useQueries } from '@tanstack/react-query';
import { memo, useCallback, useMemo, useState } from 'react';
import {
    Keyboard,
    ScrollView,
    StyleSheet,
    View,
    useWindowDimensions,
} from 'react-native';

import { definePanel, showToast, useOverlayStatus } from '@/components/overlay';
import { Box } from '@/components/ui/Box';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Input } from '@/components/ui/Input';
import { ListItem } from '@/components/ui/ListItem';
import { MediaList } from '@/components/ui/MediaList';
import { Spinner } from '@/components/ui/Spinner';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import { useDownloadedList } from '@/core/download';
import { useLocalMusicList } from '@/core/localMusic';
import { pluginQueryKey, useSearchablePlugins } from '@/core/plugin';
import {
    collectLocalCandidates,
    compareCandidates,
    getPreferredSourceSearchPlatforms,
    searchLocalCandidates,
    setPreferredSourceSearchPlatforms,
    sourceRepair,
    type LocalCandidate,
    type RankedCandidate,
} from '@/core/sourceRepair';
import { layout, space } from '@/design';
import { useOrientation } from '@/hooks/useOrientation';
import { useT } from '@/i18n';
import { isFiniteNumber } from '@/utils/guards';
import { LOCAL_MEDIA_PLATFORM, mediaKey } from '@/utils/media';
import { firstNonBlank } from '@/utils/text';
import { formatDuration } from '@/utils/time';

import type { OverlayProps } from '@/components/overlay';
import type { Plugin } from '@/core/plugin';
import type { MusicItem, SearchResult } from '@/types';

/** 竖屏内容区高占比：给输入与结果一个有界高度，仍露出背景 */
const PORTRAIT_CONTENT_RATIO = 0.72;

/** 手动选源只取首页；翻页对「换一首歌」的场景收益很低 */
const FIRST_PAGE = 1;

/** 一个可筛选的来源：本地是内建来源，其余为支持搜索且可取值的已启用插件 */
interface SourceOption {
    platform: string;
    label: string;
    local: boolean;
    plugin?: Plugin;
}

/** 聚合所选来源的首页结果，去重后按与目标的接近程度排序 */
function useSourceCandidates(
    target: MusicItem,
    sources: readonly SourceOption[],
    localCandidates: readonly LocalCandidate[],
    query: string,
) {
    const pluginSources = useMemo(
        () =>
            sources.flatMap((source, sourceIndex) =>
                source.plugin
                    ? [{ plugin: source.plugin, sourceIndex }]
                    : [],
            ),
        [sources],
    );
    const localSourceIndex = useMemo(
        () => sources.findIndex(source => source.local),
        [sources],
    );
    const queries = useQueries({
        queries: pluginSources.map(({ plugin }) => ({
            // 与搜索页的 'search' 键区分：那边是 InfiniteData，键撞了会互相覆盖
            queryKey: pluginQueryKey(
                plugin.platform,
                'sourcePick',
                plugin.hash,
                'music',
                query,
            ),
            enabled: query !== '',
            // 切回来源时重新请求，避免刚筛掉的来源沿用旧缓存不刷新
            staleTime: 0,
            queryFn: (): Promise<SearchResult<'music'>> =>
                plugin.methods.search(query, FIRST_PAGE, 'music'),
        })),
    });

    // 聚合去重 + 排序都是纯内存小计算，查询落地时重算即可，不缓存（依赖数组会随来源数变长）
    const seen = new Set<string>();
    const ranked: RankedCandidate[] = [];
    const add = (item: MusicItem, sourceIndex: number): void => {
        const key = mediaKey(item);
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        ranked.push({ item, sourceIndex });
    };
    if (localSourceIndex >= 0 && query !== '') {
        for (const item of searchLocalCandidates(localCandidates, query)) {
            add(item, localSourceIndex);
        }
    }
    pluginSources.forEach(({ sourceIndex }, queryIndex) => {
        const data = queries[queryIndex]?.data;
        if (!data) {
            return;
        }
        for (const item of data.data) {
            add(item, sourceIndex);
        }
    });
    ranked.sort((a, b) => compareCandidates(target, a, b));

    const loading =
        query !== '' && queries.some(queryResult => queryResult.isLoading);
    const errorCount = queries.filter(queryResult => queryResult.isError).length;
    // 本地来源没有网络失败；只有仅选插件且全部失败时才是「所有来源失败」
    const allFailed =
        query !== '' &&
        queries.length > 0 &&
        localSourceIndex < 0 &&
        errorCount === queries.length;
    const retry = () => {
        queries.forEach(queryResult => {
            queryResult.refetch().catch(() => {});
        });
    };

    return {
        items: ranked,
        loading,
        errorCount,
        allFailed,
        retry,
    };
}

interface SourceResultRowProps {
    candidate: RankedCandidate;
    /** 命中该结果的来源名（本地会本地化；插件为插件名） */
    sourceLabel: string;
    onSelect: (item: MusicItem) => void;
    /** 本行正在取源：尾部显示 spinner */
    loading?: boolean;
}

/** 结果行：歌名 + 来源 Tag 为主辨识层，次行歌手 · 专辑 · 时长 */
const SourceResultRow = memo(function SourceResultRowView({
    candidate,
    sourceLabel,
    onSelect,
    loading,
}: SourceResultRowProps) {
    const t = useT();
    const { item } = candidate;
    const platformLabel = sourceLabel || item.platform;
    // 插件结果不可信：展示字段非字符串 / 全空白一律当缺失
    const title = firstNonBlank(item.title) ?? t('media.unknownTitle');
    const metaParts = [
        firstNonBlank(item.artist),
        firstNonBlank(item.album),
        isFiniteNumber(item.duration) && item.duration > 0
            ? formatDuration(item.duration)
            : null,
    ].filter(Boolean) as string[];
    const a11yLabel = t('sourceSearchPanel.a11y.result', {
        fields: [title, ...metaParts, platformLabel].join('，'),
    });
    return (
        <ListItem
            title={
                <Box row align="center" gap="sm">
                    <Text
                        weight="medium"
                        numberOfLines={1}
                        style={styles.title}
                    >
                        {title}
                    </Text>
                    <Tag label={platformLabel} />
                </Box>
            }
            subtitle={
                metaParts.length > 0 ? (
                    <Text size="sm" color="textSecondary" numberOfLines={1}>
                        {metaParts.join(' · ')}
                    </Text>
                ) : undefined
            }
            trailing={
                loading ? (
                    <Spinner size="sm" color="textSecondary" />
                ) : undefined
            }
            onPress={() => onSelect(item)}
            accessibilityLabel={a11yLabel}
        />
    );
});

export interface SourceSearchInput {
    /** 要换源的目标歌（保留它的歌名 / 歌手展示） */
    item: MusicItem;
}

function SourceSearchPanelView({
    payload,
    close,
}: OverlayProps<SourceSearchInput, void>) {
    const { item: target } = payload;
    const t = useT();
    const orientation = useOrientation();
    const { height: windowHeight } = useWindowDimensions();
    const { contentMaxHeight } = useOverlayStatus();
    const landscape = orientation === 'landscape';

    // 本地恒可用，插件只留已启用且能真正搜索 / 取到播放地址的源
    const searchable = useSearchablePlugins('music');
    const localMusicList = useLocalMusicList();
    const downloadedList = useDownloadedList();
    const localCandidates = useMemo(
        () => collectLocalCandidates(localMusicList, downloadedList),
        [localMusicList, downloadedList],
    );
    const sourceOptions = useMemo<SourceOption[]>(
        () => [
            {
                platform: LOCAL_MEDIA_PLATFORM,
                label: t('repairSourcePanel.local'),
                local: true,
            },
            ...searchable
                .filter(
                    plugin =>
                        plugin.platform !== LOCAL_MEDIA_PLATFORM &&
                        plugin.supportedMethods.has('getMediaSource'),
                )
                .map(plugin => ({
                    platform: plugin.platform,
                    label: plugin.platform,
                    local: false,
                    plugin,
                })),
        ],
        [searchable, t],
    );
    const availablePlatforms = useMemo(
        () => sourceOptions.map(source => source.platform),
        [sourceOptions],
    );
    // 上次手动选择（已按当前可用来源过滤）；从未保存过则默认全选
    const storedSelection = useMemo(
        () => getPreferredSourceSearchPlatforms(availablePlatforms),
        [availablePlatforms],
    );
    const [selection, setSelection] = useState<string[] | null>(null);
    const selectedPlatforms = useMemo(() => {
        const chosen = selection ?? storedSelection ?? availablePlatforms;
        const chosenSet = new Set(chosen);
        return availablePlatforms.filter(platform => chosenSet.has(platform));
    }, [selection, storedSelection, availablePlatforms]);
    const selectedSet = useMemo(
        () => new Set(selectedPlatforms),
        [selectedPlatforms],
    );
    const selectedSources = useMemo(
        () =>
            sourceOptions.filter(source => selectedSet.has(source.platform)),
        [sourceOptions, selectedSet],
    );
    const toggleSource = useCallback(
        (platform: string) => {
            const chosen = selection ?? storedSelection ?? availablePlatforms;
            const next = new Set(chosen);
            if (next.has(platform)) {
                next.delete(platform);
            } else {
                next.add(platform);
            }
            const ordered = availablePlatforms.filter(item =>
                next.has(item),
            );
            setSelection(ordered);
            setPreferredSourceSearchPlatforms(ordered);
        },
        [selection, storedSelection, availablePlatforms],
    );

    const defaultQuery = [target.title, target.artist]
        .filter(
            part => typeof part === 'string' && part.trim() !== '',
        )
        .join(' ');
    const [draftQuery, setDraftQuery] = useState(defaultQuery);
    // 打开即搜：预填词非空即首帧提交，免空白态
    const [submittedQuery, setSubmittedQuery] = useState(defaultQuery);

    const { items, loading, errorCount, allFailed, retry } =
        useSourceCandidates(
            target,
            selectedSources,
            localCandidates,
            submittedQuery,
        );

    // 正在取源的结果行 mediaKey（非空 = 忙）：行内 spinner，锁定二次提交与重复点选
    const [applyingKey, setApplyingKey] = useState<string | null>(null);
    const busy = applyingKey !== null;

    const submit = useCallback(() => {
        if (busy) {
            return;
        }
        const query = draftQuery.trim();
        if (query === '') {
            return;
        }
        setSubmittedQuery(query);
        Keyboard.dismiss();
    }, [draftQuery, busy]);

    // 输入被改动（与已提交词不一致）就回到 idle，避免旧词结果被当成新词误点
    const showResults =
        busy || (submittedQuery !== '' && draftQuery.trim() === submittedQuery);

    const select = useCallback(
        async (candidate: MusicItem) => {
            if (busy) {
                return;
            }
            setApplyingKey(mediaKey(candidate));
            try {
                const outcome = await sourceRepair.replaceWithCandidate(
                    target,
                    candidate,
                );
                if (outcome.status === 'ok') {
                    showToast(t('sourceSearchPanel.success'), {
                        type: 'success',
                    });
                    close();
                    return;
                }
                const message =
                    outcome.status === 'sameSource'
                        ? t('sourceSearchPanel.sameSource')
                        : outcome.status === 'conflict'
                          ? t('sourceSearchPanel.conflict')
                          : t('sourceSearchPanel.noPlayable');
                showToast(message, {
                    type: outcome.status === 'noSource' ? 'error' : 'info',
                });
            } catch {
                showToast(t('sourceSearchPanel.failed'), { type: 'error' });
            }
            setApplyingKey(null);
        },
        [busy, target, t, close],
    );

    const renderRow = useCallback(
        ({ item }: { item: RankedCandidate }) => (
            <SourceResultRow
                candidate={item}
                sourceLabel={
                    selectedSources[item.sourceIndex]?.label ??
                    item.item.platform
                }
                onSelect={select}
                loading={mediaKey(item.item) === applyingKey}
            />
        ),
        [select, applyingKey, selectedSources],
    );

    // 竖屏内容高度：期望占比，收敛到壳可用高之内，避免溢出被裁；横屏交给 flex
    const portraitHeight = Math.min(
        windowHeight * PORTRAIT_CONTENT_RATIO,
        contentMaxHeight ?? windowHeight,
    );
    const noSelectedSource = selectedSources.length === 0;

    const header = (
        <View style={styles.header}>
            <View style={styles.headerText}>
                <Text size="xl" weight="bold" numberOfLines={1}>
                    {t('sourceSearchPanel.title')}
                </Text>
                <Text
                    size="sm"
                    color="textSecondary"
                    numberOfLines={1}
                    style={styles.subtitle}
                >
                    {t('sourceSearchPanel.targetHint', { title: target.title })}
                </Text>
            </View>
            <IconButton
                icon="x"
                onPress={() => close()}
                accessibilityLabel={t('common.close')}
            />
        </View>
    );

    return (
        <View style={landscape ? styles.rootFill : { height: portraitHeight }}>
            {header}
            <View style={styles.searchRow}>
                <Input
                    value={draftQuery}
                    onChangeText={setDraftQuery}
                    size="md"
                    leadingIcon="search"
                    clearable
                    returnKeyType="search"
                    onSubmitEditing={submit}
                    placeholder={t('sourceSearchPanel.placeholder')}
                    accessibilityLabel={t('sourceSearchPanel.a11y.input')}
                    style={styles.input}
                />
                <Button
                    size="md"
                    onPress={submit}
                    disabled={draftQuery.trim() === '' || busy}
                >
                    {t('common.search')}
                </Button>
            </View>
            <View
                style={styles.filterBlock}
                pointerEvents={busy ? 'none' : 'auto'}
            >
                <Text
                    size="sm"
                    color="textSecondary"
                    style={styles.filterLabel}
                >
                    {t('sourceSearchPanel.sourcesLabel')}
                </Text>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.filterChips}
                >
                    {sourceOptions.map(source => (
                        <Chip
                            key={source.platform}
                            label={source.label}
                            selected={selectedSet.has(source.platform)}
                            onPress={() => toggleSource(source.platform)}
                            accessibilityRole="checkbox"
                        />
                    ))}
                </ScrollView>
            </View>
            {errorCount > 0 && items.length > 0 ? (
                <Text
                    size="sm"
                    color="textSecondary"
                    style={styles.partialError}
                >
                    {t('sourceSearchPanel.partialError')}
                </Text>
            ) : null}
            <View style={styles.content} pointerEvents={busy ? 'none' : 'auto'}>
                {noSelectedSource ? (
                    <ContentUnavailable
                        icon="circle-x"
                        title={t('sourceSearchPanel.noSelectedSource')}
                        description={t(
                            'sourceSearchPanel.noSelectedSourceHint',
                        )}
                    />
                ) : showResults ? (
                    <MediaList
                        data={items}
                        renderItem={renderRow}
                        keyExtractor={candidate => mediaKey(candidate.item)}
                        isLoading={loading}
                        empty={
                            allFailed
                                ? {
                                      icon: 'circle-x',
                                      title: t(
                                          'sourceSearchPanel.sourceError',
                                      ),
                                      description: t(
                                          'sourceSearchPanel.sourceErrorHint',
                                      ),
                                      action: {
                                          label: t('common.retry'),
                                          onPress: retry,
                                      },
                                  }
                                : {
                                      icon: 'search',
                                      title: t('sourceSearchPanel.noResults'),
                                      description: t(
                                          'sourceSearchPanel.noResultsHint',
                                      ),
                                  }
                        }
                    />
                ) : (
                    <ContentUnavailable
                        icon="search"
                        title={t('sourceSearchPanel.idle')}
                    />
                )}
            </View>
        </View>
    );
}

/** 打开手动更换音源面板（单曲「更多」菜单拉起，payload.item = 目标歌） */
export const showSourceSearchPanel = definePanel<SourceSearchInput, void>(
    SourceSearchPanelView,
    // 顶部搜索框 + 下方结果列表：键盘 overlap 不避让，避免面板被顶起
    { keyboardBehavior: 'overlap' },
);

const styles = StyleSheet.create({
    rootFill: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
        paddingLeft: layout.screenGutter,
        /** 右端是贴边关闭按钮，外推后图标本体落回内容线 */
        paddingRight: iconButtonEdgeInset(layout.screenGutter),
        paddingBottom: space.md,
    },
    headerText: {
        flex: 1,
    },
    subtitle: {
        marginTop: space.xs,
    },
    searchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
    },
    input: {
        flex: 1,
    },
    filterBlock: {
        paddingBottom: space.md,
    },
    filterLabel: {
        paddingHorizontal: space.lg,
        marginBottom: space.xs,
    },
    filterChips: {
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.lg,
    },
    partialError: {
        paddingHorizontal: space.lg,
        paddingBottom: space.sm,
    },
    content: {
        flex: 1,
        minHeight: 0,
    },
    title: {
        flexShrink: 1,
    },
});
