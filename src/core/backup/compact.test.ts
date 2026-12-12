import { serializeCompactEnvelope } from './compact';

import type { BackupChunkSink } from './serialize';
import type { CompactBackupEnvelope } from './types';

// 信封序列化不碰设备能力；compact.ts 只为 origin 取版本，测试里 mock 掉原生依赖
jest.mock('@/infra/device', () => ({ os: 'android', appVersion: '1.2.3' }));
jest.mock('@/infra/installationId', () => ({
    getInstallationId: () => 'install-xyz',
}));

function memorySink(): BackupChunkSink & { text(): string } {
    const chunks: string[] = [];
    return {
        text: () => chunks.join(''),
        write(chunk) {
            chunks.push(chunk);
            return Promise.resolve();
        },
    };
}

const envelope: CompactBackupEnvelope = {
    format: 'musicfree-backup',
    version: 3,
    createdAt: 1700000000000,
    origin: {
        platform: 'android',
        appVersion: '1.2.3',
        installationId: 'install-xyz',
    },
    sections: {
        musicSheets: [
            {
                title: '我的歌单',
                platform: '本地',
                musicList: [
                    { title: '甲', artist: 'A', interval: 123 },
                    { title: '乙', artist: 'B', interval: 0 },
                ],
            },
        ],
    },
};

describe('精简信封序列化', () => {
    it('只写出歌单标题、平台与歌曲三件套', async () => {
        const sink = memorySink();

        await serializeCompactEnvelope(envelope, sink);

        expect(JSON.parse(sink.text())).toEqual(envelope);
    });

    it('定时长非有限数时回落 0', async () => {
        const sink = memorySink();

        await serializeCompactEnvelope(
            {
                ...envelope,
                sections: {
                    musicSheets: [
                        {
                            title: '歌单',
                            platform: '本地',
                            musicList: [
                                {
                                    title: '甲',
                                    artist: 'A',
                                    interval: Number.NaN,
                                },
                            ],
                        },
                    ],
                },
            },
            sink,
        );

        expect(JSON.parse(sink.text()).sections.musicSheets[0].musicList[0])
            .toEqual({ title: '甲', artist: 'A', interval: 0 });
    });
});
