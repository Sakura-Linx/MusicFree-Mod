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

/** 单次 HTTP 探测拿到的可达性与响应头元数据 */
export interface HttpProbeMeta {
    reachable: boolean;
    /** 完整资源字节数；仅能从 Content-Length（非 206 片段）或 Content-Range 总长确定 */
    contentLength?: number;
    /** 去掉 charset 等参数后的小写 MIME 类型 */
    contentType?: string;
}

/**
 * 探测 URL 并尽量带回文件大小 / 类型，供 VIP、试听候选判断使用
 * headers 原样带上（Referer / UA 等防盗链参数来自插件，探测必须与播放时一致）
 */
export async function probeHttpSourceMeta(
    url: string,
    headers: Record<string, string> | undefined,
    { timeoutMs = HTTP_PROBE_TIMEOUT_MS, signal }: ProbeHttpSourceOptions = {},
): Promise<HttpProbeMeta> {
    if (signal?.aborted) {
        return { reachable: false };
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
        // 只要响应头；不把整段音频拉进内存（部分运行时没有 cancel 或同步抛错，不能因此判不可达）
        try {
            const body = response.body as
                | { cancel?: () => unknown }
                | null
                | undefined;
            if (typeof body?.cancel === 'function') {
                Promise.resolve(body.cancel()).catch(() => undefined);
            }
        } catch {
            // 取消响应体失败不影响已拿到的响应头
        }
        const contentType = parseContentType(
            response.headers.get('content-type'),
        );
        return {
            reachable: REACHABLE_STATUS.has(response.status),
            contentLength: parseContentLength(
                response.status,
                response.headers.get('content-length'),
                response.headers.get('content-range'),
            ),
            contentType,
        };
    } catch {
        return { reachable: false };
    } finally {
        signal?.removeEventListener('abort', onAbort);
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}

/**
 * URL 是否可访问；网络错误、超时、非 2xx/206/416 一律 false
 * headers 原样带上（Referer / UA 等防盗链参数来自插件，探测必须与播放时一致）
 */
export async function probeHttpSource(
    url: string,
    headers: Record<string, string> | undefined,
    options: ProbeHttpSourceOptions = {},
): Promise<boolean> {
    const meta = await probeHttpSourceMeta(url, headers, options);
    return meta.reachable;
}

function parseContentType(raw: string | null): string | undefined {
    const value = raw?.split(';')[0]?.trim().toLowerCase();
    return value ? value : undefined;
}

/** 206 的 Content-Length 只是片段长度，优先从 Content-Range 的 /total 取完整大小 */
function parseContentLength(
    status: number,
    contentLength: string | null,
    contentRange: string | null,
): number | undefined {
    const totalMatch = contentRange?.match(/\/(\d+)\s*$/);
    if (totalMatch?.[1]) {
        const total = Number(totalMatch[1]);
        if (Number.isFinite(total) && total > 0) {
            return total;
        }
    }
    if (status === 206) {
        return undefined;
    }
    if (!contentLength) {
        return undefined;
    }
    const size = Number(contentLength);
    return Number.isFinite(size) && size > 0 ? size : undefined;
}

/** 某 header 是否已存在（大小写不敏感） */
function hasHeader(headers: Record<string, string>, name: string): boolean {
    const lower = name.toLowerCase();
    return Object.keys(headers).some(key => key.toLowerCase() === lower);
}
