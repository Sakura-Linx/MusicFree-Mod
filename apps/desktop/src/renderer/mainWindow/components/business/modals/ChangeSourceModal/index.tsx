import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Input } from '@renderer/mainWindow/components/ui/Input';
import { ScrollArea } from '@renderer/mainWindow/components/ui/ScrollArea';
import TabBar from '@renderer/mainWindow/components/ui/TabBar';
import { Artwork } from '@renderer/mainWindow/components/ui/Artwork';
import { StatusPlaceholder } from '@renderer/mainWindow/components/ui/StatusPlaceholder';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import pluginManager from '@infra/pluginManager/renderer';
import playlistManager from '@infra/playlist/renderer';
import appConfig from '@infra/appConfig/renderer';
import { QUALITY_KEYS, RequestStatus } from '@common/constant';
import formatDuration from '@common/formatDuration';
import './index.scss';

export interface ChangeSourceModalProps {
    close: () => void;
    /** 要更换音源的歌曲 */
    musicItem: IMusic.IMusicItem;
}

interface PluginSearchResult {
    loading: boolean;
    data: IMusic.IMusicItem[];
    error?: boolean;
}

/**
 * ChangeSourceModal — 手动更换歌曲音源
 *
 * 并发搜索所有已启用且支持搜索 + 取音源的插件，点击结果先取音源再走统一写回接口。
 * 成功提示并关闭；失败提示并保留弹窗，方便重试。
 */
export default function ChangeSourceModal({ close, musicItem }: ChangeSourceModalProps) {
    const { t } = useTranslation();

    const defaultQuery = useMemo(() => {
        const title = musicItem.title ?? '';
        const artist = musicItem.artist ?? '';
        return `${title}${artist ? `${title ? ' ' : ''}${artist}` : ''}`.trim();
    }, [musicItem.title, musicItem.artist]);
    const [query, setQuery] = useState(defaultQuery);

    const plugins = useMemo(
        () =>
            pluginManager
                .getSortedSearchablePlugins('music')
                .filter((p) => p.supportedMethod.includes('getMediaSource')),
        [],
    );

    const [activePluginKey, setActivePluginKey] = useState(plugins[0]?.hash ?? '');
    const [results, setResults] = useState<Record<string, PluginSearchResult>>({});
    const [changing, setChanging] = useState(false);
    const searchIdRef = useRef(0);

    const tabItems = useMemo(
        () => plugins.map((p) => ({ key: p.hash, label: p.platform })),
        [plugins],
    );

    const doSearch = useCallback(
        (searchQuery: string) => {
            const keyword = searchQuery.trim();
            if (!keyword || plugins.length === 0) return;

            const searchId = ++searchIdRef.current;
            const initialResults: Record<string, PluginSearchResult> = {};
            for (const plugin of plugins) {
                initialResults[plugin.hash] = { loading: true, data: [] };
            }
            setResults(initialResults);

            for (const plugin of plugins) {
                pluginManager
                    .callPluginMethod({
                        hash: plugin.hash,
                        method: 'search',
                        args: [keyword, 1, 'music'],
                    })
                    .then((result: unknown) => {
                        if (searchIdRef.current !== searchId) return;
                        const raw = (result as { data?: unknown } | null | undefined)?.data;
                        const data = Array.isArray(raw)
                            ? raw.filter(
                                  (item): item is IMusic.IMusicItem =>
                                      !!item && typeof item === 'object',
                              )
                            : [];
                        setResults((prev) => ({
                            ...prev,
                            [plugin.hash]: { loading: false, data },
                        }));
                    })
                    .catch(() => {
                        if (searchIdRef.current !== searchId) return;
                        setResults((prev) => ({
                            ...prev,
                            [plugin.hash]: { loading: false, data: [], error: true },
                        }));
                    });
            }
        },
        [plugins],
    );

    const initialSearchDone = useRef(false);
    useEffect(() => {
        if (!initialSearchDone.current && defaultQuery) {
            initialSearchDone.current = true;
            doSearch(defaultQuery);
        }
    }, [defaultQuery, doSearch]);

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === 'Enter') doSearch(query);
        },
        [doSearch, query],
    );

    const handleSelect = useCallback(
        async (item: IMusic.IMusicItem, pluginHash: string) => {
            if (changing) return;
            setChanging(true);
            try {
                const quality = appConfig.getConfigByKey('playMusic.defaultQuality') ?? 'standard';
                const qualityFallbackOrder =
                    appConfig.getConfigByKey('playMusic.whenQualityMissing') === 'higher'
                        ? 'higher'
                        : 'lower';
                const source = await pluginManager.adapters.getMediaSource({
                    hash: pluginHash,
                    musicItem: item,
                    quality,
                    qualityOrder: QUALITY_KEYS,
                    qualityFallbackOrder,
                });
                if (!source?.url) throw new Error('No media source');

                await playlistManager.replaceMusicSource({
                    platform: musicItem.platform,
                    id: musicItem.id,
                    source: {
                        ...item,
                        platform: item.platform,
                        id: item.id,
                        url: source.url,
                    },
                });
                showToast(t('media.change_source_success'), { type: 'success' });
                close();
            } catch {
                showToast(t('media.change_source_failed'), { type: 'error' });
            } finally {
                setChanging(false);
            }
        },
        [changing, close, musicItem.id, musicItem.platform, t],
    );

    const activeResult = results[activePluginKey];
    const resultStatus = !activeResult
        ? RequestStatus.Idle
        : activeResult.loading
          ? RequestStatus.Pending
          : activeResult.error
            ? RequestStatus.Error
            : RequestStatus.Done;

    return (
        <Modal open onClose={close} title={t('media.change_source')} size="lg">
            <div className="b-change-source-modal">
                <div className="b-change-source-modal__search-bar">
                    <Input
                        prefix={<Search size={16} />}
                        placeholder={t('search.placeholder')}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                        allowClear
                        onClear={() => setQuery('')}
                        autoFocus
                    />
                </div>

                {plugins.length > 0 && (
                    <TabBar
                        items={tabItems}
                        activeKey={activePluginKey}
                        onChange={setActivePluginKey}
                        className="b-change-source-modal__tabs"
                    />
                )}

                <ScrollArea className="b-change-source-modal__results">
                    {plugins.length === 0 ? (
                        <StatusPlaceholder
                            status={RequestStatus.Done}
                            isEmpty
                            emptyTitle={t('media.change_source_no_plugin')}
                        />
                    ) : (
                        <>
                            <StatusPlaceholder
                                status={resultStatus}
                                isEmpty={activeResult?.data.length === 0}
                                emptyTitle={t('media.change_source_no_result')}
                                errorTitle={t('lyric.search_failed')}
                                onRetry={() => doSearch(query)}
                            />
                            {resultStatus === RequestStatus.Done &&
                                (activeResult?.data ?? []).map((item, index) => (
                                    <button
                                        key={`${item.platform}-${item.id}-${index}`}
                                        type="button"
                                        className="b-change-source-modal__item"
                                        disabled={changing}
                                        onClick={() => handleSelect(item, activePluginKey)}
                                    >
                                        <Artwork src={item.artwork} size="sm" rounded="sm" />
                                        <div className="b-change-source-modal__item-info">
                                            <div className="b-change-source-modal__item-title">
                                                {item.title}
                                            </div>
                                            <div className="b-change-source-modal__item-meta">
                                                <span>{item.artist}</span>
                                                {item.album && <span>{item.album}</span>}
                                            </div>
                                        </div>
                                        <div className="b-change-source-modal__item-side">
                                            <span className="b-change-source-modal__item-duration">
                                                {formatDuration(item.duration)}
                                            </span>
                                            <span className="b-change-source-modal__item-platform">
                                                {item.platform}
                                            </span>
                                        </div>
                                    </button>
                                ))}
                        </>
                    )}
                </ScrollArea>
            </div>
        </Modal>
    );
}
