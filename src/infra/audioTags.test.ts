import {
    exists,
    readDir,
    touch,
    unlink,
    type ReadDirResItemT,
} from '@dr.pogodin/react-native-fs';

import {
    clearLocalCoverCache,
    pruneLocalCoverCache,
    resolveCover,
} from './audioTags';

const mockExtract = jest.fn(
    async (_source: string, dest: string) =>
        ({ status: 0, path: dest, mime: 'image/jpeg', byteCount: 1 } as const),
);

jest.mock('@dr.pogodin/react-native-fs', () => ({
    CachesDirectoryPath: '/cache',
    exists: jest.fn(async () => false),
    readDir: jest.fn(),
    touch: jest.fn(),
    unlink: jest.fn(),
}));
jest.mock('@/native/specs/NativeAudioTags', () => ({
    __esModule: true,
    default: {
        extractPrimaryCover: (source: string, dest: string) =>
            mockExtract(source, dest),
    },
}));

const mockExists = jest.mocked(exists);
const mockReadDir = jest.mocked(readDir);
const mockTouch = jest.mocked(touch);
const mockUnlink = jest.mocked(unlink);

const DAY = 24 * 60 * 60 * 1000;
const MIB = 1024 * 1024;

function cover(
    name: string,
    ageMs: number,
    size: number,
    isFile = true,
): ReadDirResItemT {
    return {
        name,
        path: `/cache/${name}`,
        size,
        mtime: new Date(Date.now() - ageMs),
        ctime: null,
        isFile: () => isFile,
        isDirectory: () => !isFile,
    };
}

function coverName(fill: string): string {
    return `localCover_${fill.repeat(32)}.jpg`;
}

beforeEach(() => {
    mockExtract.mockClear();
    mockExists.mockReset().mockResolvedValue(false);
    mockReadDir.mockReset();
    mockTouch.mockReset().mockResolvedValue(undefined);
    mockUnlink.mockReset().mockResolvedValue(undefined);
});

describe('resolveCover 缓存文件名', () => {
    it('不同平台的同一 id 落到不同缓存文件', async () => {
        await resolveCover(JSON.stringify(['a', '1']), '/music/a.mp3');
        await resolveCover(JSON.stringify(['b', '1']), '/music/b.mp3');

        const [first, second] = mockExtract.mock.calls.map(([, dest]) => dest);
        expect(first).not.toBe(second);
    });

    it('键里的路径分隔符不改变落盘位置：文件名是定长 hex', async () => {
        await resolveCover('../../evil/id', '/music/a.mp3');

        const [[, dest]] = mockExtract.mock.calls as [[string, string]];
        expect(dest).toMatch(/^\/cache\/localCover_[0-9a-f]{32}\.jpg$/);
    });

    it('命中缓存时刷新 mtime，修剪按最后使用时间淘汰', async () => {
        mockExists.mockResolvedValue(true);

        await resolveCover('key', '/music/a.mp3', false);

        expect(mockTouch).toHaveBeenCalledWith(
            expect.stringMatching(/^\/cache\/localCover_[0-9a-f]{32}\.jpg$/),
        );
    });
});

describe('本地封面缓存清理', () => {
    it('先删过期文件，再按总量从旧到新删，只碰 localCover_*.jpg', async () => {
        const old = cover(coverName('a'), 31 * DAY, 10);
        const mid = cover(coverName('b'), 2 * DAY, 20 * MIB);
        const fresh = cover(coverName('c'), DAY, 20 * MIB);
        const newest = cover(coverName('d'), 0, 20 * MIB);
        const unrelated = cover('other.png', 0, 20 * MIB);
        mockReadDir.mockResolvedValue([old, mid, fresh, newest, unrelated]);

        await pruneLocalCoverCache();

        expect(mockUnlink.mock.calls.map(([path]) => path)).toEqual([
            old.path,
            fresh.path,
            mid.path,
        ]);
        expect(mockUnlink).not.toHaveBeenCalledWith(unrelated.path);
        expect(mockUnlink).not.toHaveBeenCalledWith(newest.path);
    });

    it('清空图片缓存时删掉全部本地封面，不动其它文件', async () => {
        const first = cover(coverName('e'), 0, 1);
        const second = cover(coverName('f'), 0, 1);
        const directory = cover(coverName('g'), 0, 1, false);
        const unrelated = cover('other.png', 0, 1);
        mockReadDir.mockResolvedValue([first, second, directory, unrelated]);

        await clearLocalCoverCache();

        expect(mockUnlink.mock.calls.map(([path]) => path)).toEqual([
            first.path,
            second.path,
        ]);
    });

    it('读不了缓存目录时直接返回，不抛错', async () => {
        mockReadDir.mockRejectedValue(new Error('no dir'));

        await expect(pruneLocalCoverCache()).resolves.toBeUndefined();
        await expect(clearLocalCoverCache()).resolves.toBeUndefined();
        expect(mockUnlink).not.toHaveBeenCalled();
    });
});
