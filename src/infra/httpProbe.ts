/**
 * HTTP 音源可达性探测（播放链接「能不能播」的最低成本判断）
 *
 * 只发一次带 Range 的 GET，拿到响应头即止：200/206 表示服务端愿意返回字节，
 * 416 表示资源存在但请求的区间不合法（同样说明链接有内容）。不读响应体，
 * 不判断内容类型——HLS / DASH / progressive 都走这一条。
 */

/** 探测超时（毫秒）：网络差时宁可判无效，也不能让一首歌的匹配卡住整轮修复 */
export const HTTP_PROBE_TIMEOUT_MS = 8000;

/** 这些状态码说明链接指向的内容存在；3xx 由 fetch 自动跟随，最终状态照此判断 */
const REACHABLE_STATUS = new Set([200, 206, 416]);

/** 探测选项：超时时长与外部取消信号（取消时真正 abort fetch） */
export interface ProbeHttpSourceOptions {
    timeoutMs?: number;
    signal?: AbortSignal;
}

/**
 * URL 是否可访问；网络错误、超时、非 2xx/206/416 一律 false
 * headers 原样带上（Referer / UA 等防盗链参数来自插件，探测必须与播放时一致）
 */
export async function probeHttpSource(
    url: string,
    headers: Record<string, string> | undefined,
    { timeoutMs = HTTP_PROBE_TIMEOUT_MS, signal }: ProbeHttpSourceOptions = {},
): Promise<boolean> {
    if (signal?.aborted) {
        return false;
    }
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const requestHeaders: Record<string, string> = { ...(headers ?? {}) };
        if (!hasHeader(requestHeaders, 'range')) {
            requestHeaders.Range = 'bytes=0-1';
        }
        timer = setTimeout(() => controller.abort(), timeoutMs);
        const response = await fetch(url, {
            method: 'GET',
            headers: requestHeaders,
            signal: controller.signal,
        });
        // 只要响应头；不把整段音频拉进内存
        response.body?.cancel().catch(() => undefined);
        return REACHABLE_STATUS.has(response.status);
    } catch {
        return false;
    } finally {
        signal?.removeEventListener('abort', onAbort);
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}

/** 某 header 是否已存在（大小写不敏感） */
function hasHeader(headers: Record<string, string>, name: string): boolean {
    const lower = name.toLowerCase();
    return Object.keys(headers).some(key => key.toLowerCase() === lower);
}
