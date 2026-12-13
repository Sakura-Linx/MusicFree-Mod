import { PlayQueue } from './queue';

import type { MusicItem } from '@/types';

function music(id: string, extra: Partial<MusicItem> = {}): MusicItem {
    return {
        platform: 'p',
        id,
        title: `歌${id}`,
        artist: '',
        album: '',
        artwork: '',
        duration: 0,
        ...extra,
    };
}

describe('PlayQueue.replaceItem', () => {
    it('原位替换成员，保留位置与队列长度，并更新索引', () => {
        const queue = new PlayQueue();
        queue.append([music('a'), music('b'), music('c')]);
        const replacement = music('b2');

        expect(queue.replaceItem(music('b'), replacement)).toBe(true);

        expect(queue.items.map(item => item.id)).toEqual(['a', 'b2', 'c']);
        expect(queue.size).toBe(3);
        expect(queue.indexOf(music('b'))).toBe(-1);
        expect(queue.indexOf(replacement)).toBe(1);
    });

    it('不在队列时返回 false，不改队列', () => {
        const queue = new PlayQueue();
        queue.append([music('a')]);

        expect(queue.replaceItem(music('missing'), music('b'))).toBe(false);
        expect(queue.items.map(item => item.id)).toEqual(['a']);
    });

    it('保留插入序：随机后还原仍落在原位置', () => {
        const queue = new PlayQueue();
        queue.append([music('a'), music('b'), music('c')]);
        queue.replaceItem(music('b'), music('b2'));
        queue.shuffle();
        queue.restoreOrder();

        expect(queue.items.map(item => item.id)).toEqual(['a', 'b2', 'c']);
    });
});

describe('PlayQueue 身份守卫', () => {
    it('append / insertAfter 丢弃缺 platform 或 id 的条目', () => {
        const queue = new PlayQueue();
        queue.append([
            music('a'),
            music('', { id: '' }),
            { ...music('b'), platform: '' },
        ]);
        queue.insertAfter(music('a'), [
            music('c'),
            { ...music('d'), id: '' },
        ]);

        expect(queue.items.map(item => item.id)).toEqual(['a', 'c']);
    });

    it('replace 丢弃缺身份的条目', () => {
        const queue = new PlayQueue();
        queue.replace([
            music('a'),
            { ...music('b'), platform: '' },
            music(''),
            music('c'),
        ]);

        expect(queue.items.map(item => item.id)).toEqual(['a', 'c']);
    });

    it('replaceItem 拒绝缺身份的新曲', () => {
        const queue = new PlayQueue();
        queue.append([music('a')]);

        expect(queue.replaceItem(music('a'), music(''))).toBe(false);
        expect(queue.items.map(item => item.id)).toEqual(['a']);
    });
});
