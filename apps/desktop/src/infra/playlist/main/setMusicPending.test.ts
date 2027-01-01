import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { ipcMain } from 'electron';
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { IPC, type IPlaylistEvent } from '../common/constant';
import { createQueries } from './queries';
import { registerSetMusicPending } from './setMusicPending';

const SCHEMA = `
    CREATE TABLE music_sheets (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, artwork TEXT, description TEXT,
        type TEXT NOT NULL DEFAULT 'user', folder_path TEXT, sort_order INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE music_items (
        platform TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT DEFAULT '',
        album TEXT DEFAULT '', duration REAL, artwork TEXT, raw TEXT, PRIMARY KEY (platform, id)
    );
    CREATE TABLE sheet_music_relation (
        sheet_id TEXT NOT NULL, platform TEXT NOT NULL, music_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0, added_at INTEGER NOT NULL,
        PRIMARY KEY (sheet_id, platform, music_id)
    );
    CREATE TABLE starred_sheets (
        platform TEXT NOT NULL, id TEXT NOT NULL, title TEXT, artwork TEXT, raw TEXT,
        sort_order INTEGER DEFAULT 0, starred_at INTEGER NOT NULL, PRIMARY KEY (platform, id)
    );
`;

describe('registerSetMusicPending', () => {
    let db: Database.Database;
    let handlers: Map<string, (...args: unknown[]) => unknown>;
    let events: IPlaylistEvent[];

    const insertItem = (platform: string, id: string, raw: string) => {
        db.prepare(
            `INSERT INTO music_items (platform, id, title, artist, album, duration, artwork, raw)
             VALUES (?, ?, '歌曲', '歌手', '专辑', 200, 'cover.jpg', ?)`,
        ).run(platform, id, raw);
        db.prepare(
            `INSERT INTO sheet_music_relation (sheet_id, platform, music_id, sort_order, added_at)
             VALUES ('sheet1', ?, ?, 0, 1)`,
        ).run(platform, id);
    };
    const invoke = (payload: unknown) => handlers.get(IPC.SET_MUSIC_PENDING)!({}, payload);
    const rawOf = (platform: string, id: string) =>
        JSON.parse(
            (
                db
                    .prepare('SELECT raw FROM music_items WHERE platform = ? AND id = ?')
                    .get(platform, id) as { raw: string }
            ).raw,
        );

    beforeEach(() => {
        db = new Database(':memory:');
        db.exec(SCHEMA);
        handlers = new Map();
        events = [];
        (ipcMain as any).handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
            handlers.set(channel, fn);
        registerSetMusicPending({ getDatabase: () => db }, createQueries(db), (e) =>
            events.push(e),
        );
    });

    it('清理播放字段并写入 pending，保留展示元数据与歌单关系', () => {
        insertItem(
            'plugin',
            'song1',
            JSON.stringify({
                platform: 'plugin',
                id: 'song1',
                title: '歌曲',
                artist: '歌手',
                album: '专辑',
                duration: 200,
                artwork: 'cover.jpg',
                url: 'https://example.com/a.mp3',
                source: { high: { url: 'x' } },
                qualities: [{ url: 'y' }],
                lyric: 'https://example.com/lrc',
                lrc: 'https://example.com/lrc',
                rawLrc: '[00:00]歌词',
                custom: 'keep',
            }),
        );

        assert.deepEqual(invoke([{ platform: 'plugin', id: 'song1' }]), {
            converted: 1,
            skippedLocal: 0,
            skippedOther: 0,
        });
        assert.deepEqual(rawOf('plugin', 'song1'), {
            platform: 'plugin',
            id: 'song1',
            title: '歌曲',
            artist: '歌手',
            album: '专辑',
            duration: 200,
            artwork: 'cover.jpg',
            custom: 'keep',
            pending: true,
        });
        const relation = db
            .prepare(
                `SELECT COUNT(*) AS count FROM sheet_music_relation
                 WHERE sheet_id = 'sheet1' AND platform = 'plugin' AND music_id = 'song1'`,
            )
            .get() as { count: number };
        assert.equal(relation.count, 1);
        assert.deepEqual(events, [{ origin: 'internal' }]);
    });

    it('跳过本地、已是待匹配与不存在的条目，不重复广播', () => {
        insertItem(LOCAL_PLUGIN_NAME, 'local1', JSON.stringify({ url: 'file:///a.mp3' }));
        insertItem(
            'plugin',
            'already',
            JSON.stringify({ platform: 'plugin', id: 'already', pending: true }),
        );

        assert.deepEqual(
            invoke([
                { platform: LOCAL_PLUGIN_NAME, id: 'local1' },
                { platform: 'plugin', id: 'already' },
                { platform: 'plugin', id: 'missing' },
            ]),
            { converted: 0, skippedLocal: 1, skippedOther: 2 },
        );
        assert.deepEqual(rawOf('plugin', 'already'), {
            platform: 'plugin',
            id: 'already',
            pending: true,
        });
        assert.deepEqual(events, []);
        assert.throws(() => invoke('bad'));
    });
});
