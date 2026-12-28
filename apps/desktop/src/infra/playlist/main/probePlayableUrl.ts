/**
 * 探测音源地址是否可播放（写回前校验，不下载完整内容）。
 * - http/https：Range bytes=0-1，6 秒超时，接受 200/206，拿到响应头即销毁流
 * - file:：校验本地文件存在且为普通文件
 * - 空地址 / 未知协议 / 请求失败：抛错
 */
import axios from 'axios';
import fsp from 'fs/promises';
import type { IncomingMessage } from 'http';
import { fileURLToPath } from 'url';

const PROBE_TIMEOUT_MS = 6000;

export async function probePlayableUrl(input: string): Promise<void> {
    const url = typeof input === 'string' ? input.trim() : '';
    if (!url) throw new Error('Empty media url');

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new Error('Invalid media url');
    }

    if (parsed.protocol === 'file:') {
        let filePath: string;
        try {
            filePath = fileURLToPath(parsed);
        } catch {
            throw new Error('Invalid file url');
        }
        let stat: Awaited<ReturnType<typeof fsp.stat>>;
        try {
            stat = await fsp.stat(filePath);
        } catch {
            throw new Error('Local media file not found');
        }
        if (!stat.isFile()) throw new Error('Local media path is not a file');
        return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Unsupported media url protocol: ${parsed.protocol}`);
    }

    let stream: IncomingMessage | undefined;
    try {
        const response = await axios.request<IncomingMessage>({
            method: 'GET',
            url,
            headers: {
                Range: 'bytes=0-1',
                'Accept-Encoding': 'identity',
            },
            responseType: 'stream',
            decompress: false,
            timeout: PROBE_TIMEOUT_MS,
            validateStatus: (status) => status === 200 || status === 206,
            // 已配置全局代理时不让 axios 再自行读取代理环境变量
            proxy: axios.defaults.httpAgent ? false : undefined,
        });
        stream = response.data;
    } catch (error: any) {
        error?.response?.data?.destroy?.();
        const status = error?.response?.status;
        if (typeof status === 'number') {
            throw new Error(`Media url responded with status ${status}`);
        }
        throw error instanceof Error ? error : new Error(String(error));
    } finally {
        stream?.destroy?.();
    }
}
