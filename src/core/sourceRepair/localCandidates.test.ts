import { collectLocalCandidates, searchLocalCandidates } from './localCandidates';

import type { DownloadedEntry } from '@/core/download';
import type { MusicItem } from '@/types';

function music(extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'plugin',
        id: '1',
        title: '夜曲',
        artist: '周杰伦',
        album: '',
        artwork: '',
        duration: 227,
        ...extra,
    };
}

describe('本地换源候选', () => {
    it('合并扫描库与下载记录，同一文件 URL 只保留一条且下载条目改指向本地文件', () => {
        const local = music({
            platform: '本地',
            id: 'local-1',
            url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
        });
        const downloaded = {
            item: music({
                id: 'down-1',
                title: '晴天',
                url: 'https://example.com/old.mp3',
                source: { standard: { url: 'https://example.com/old.mp3' } },
            }),
            mediaKey: 'plugin:down-1',
            file: {
                path: '/downloads/晴天.mp3',
                extension: 'mp3',
                sizeBytes: 1,
                completedAt: 1,
                resolvedQuality: 'standard',
            },
        } as unknown as DownloadedEntry;

        const candidates = collectLocalCandidates([local], [downloaded]);

        expect(candidates).toHaveLength(2);
        expect(
            searchLocalCandidates(candidates, '周杰伦 夜曲'),
        ).toEqual([
            expect.objectContaining({
                platform: '本地',
                id: 'local-1',
                url: 'file:///music/%E5%A4%9C%E6%9B%B2.mp3',
            }),
        ]);
        expect(searchLocalCandidates(candidates, '晴天')).toEqual([
            expect.objectContaining({
                id: 'down-1',
                url: 'file:///downloads/%E6%99%B4%E5%A4%A9.mp3',
                source: undefined,
                qualities: undefined,
            }),
        ]);
    });

    it('关键词按空白拆词匹配歌名 / 别名 / 歌手，空词不返回候选', () => {
        const candidates = collectLocalCandidates(
            [
                music({
                    id: 'a',
                    title: '稻香',
                    artist: '周杰伦',
                    url: 'file:///music/a.mp3',
                }),
                music({
                    id: 'b',
                    title: '晴天',
                    artist: '别人',
                    url: 'file:///music/b.mp3',
                }),
                music({
                    id: 'c',
                    title: '夜曲',
                    alias: 'Nocturne',
                    artist: '',
                    url: 'file:///music/c.mp3',
                }),
            ],
            [],
        );

        expect(searchLocalCandidates(candidates, '  ')).toEqual([]);
        expect(searchLocalCandidates(candidates, '周杰伦 稻香')).toHaveLength(1);
        expect(searchLocalCandidates(candidates, 'night')).toEqual([]);
        expect(searchLocalCandidates(candidates, 'nocturne')).toEqual([
            expect.objectContaining({ id: 'c' }),
        ]);
    });
});
