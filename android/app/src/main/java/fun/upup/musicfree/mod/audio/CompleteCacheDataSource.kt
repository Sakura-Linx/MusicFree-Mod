package `fun`.upup.musicfree.mod.audio

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import java.io.IOException
import java.util.Locale

/**
 * 完整缓存录制层：包在 progressive 上游之外，流式播放经过的真实字节同时写入完整缓存 `.part`。
 * 只录制精确的 http(s) 源（resolved.cacheByKey=true 时 resolver 才会设 key；不精确源带 BYPASS_CACHE）；
 * 本地文件、HLS/DASH 不经过 / 不带 key，自然跳过。录制异常绝不影响正常播放。
 */
@OptIn(UnstableApi::class)
internal class CompleteCacheDataSourceFactory(
    private val delegate: DataSource.Factory,
    private val cacheKey: String,
    private val completeCache: () -> CompleteAudioCache?,
    private val cacheEnabled: () -> Boolean,
) : DataSource.Factory {
    override fun createDataSource(): DataSource =
        CompleteCacheDataSource(delegate.createDataSource(), cacheKey, completeCache, cacheEnabled)
}

@OptIn(UnstableApi::class)
private class CompleteCacheDataSource(
    private val inner: DataSource,
    private val cacheKey: String,
    private val completeCache: () -> CompleteAudioCache?,
    private val cacheEnabled: () -> Boolean,
) : DataSource {
    private var writer: CompleteAudioCache.Writer? = null
    private var readOffset = 0L

    override fun addTransferListener(transferListener: androidx.media3.datasource.TransferListener) {
        inner.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        finishWriter()
        val length = inner.open(dataSpec)
        try {
            if (!isRecordable(dataSpec)) return length
            val cache = completeCache() ?: return length
            val byteKey = dataSpec.key ?: return length
            val created = cache.beginWriter(cacheKey, byteKey) ?: return length
            created.onOpen(
                offset = dataSpec.position,
                dataSpecLength = dataSpec.length,
                responseHeaders = inner.responseHeaders,
                returnedLength = length,
            )
            writer = created
            readOffset = dataSpec.position
        } catch (_: Exception) {
            finishWriter()
        }
        return length
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        val count = try {
            inner.read(buffer, offset, length)
        } catch (e: IOException) {
            finishWriter()
            throw e
        }
        if (count > 0) {
            val active = writer
            if (active != null) {
                try {
                    active.write(readOffset, buffer, offset, count)
                } catch (_: Exception) {
                    finishWriter()
                }
                readOffset += count
            }
        }
        return count
    }

    override fun getUri() = inner.uri

    override fun getResponseHeaders(): Map<String, List<String>> = inner.responseHeaders

    override fun close() {
        try {
            inner.close()
        } finally {
            finishWriter()
        }
    }

    private fun finishWriter() {
        val active = writer
        writer = null
        if (active != null) {
            try {
                active.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun isRecordable(dataSpec: DataSpec): Boolean {
        if (!cacheEnabled()) return false
        if (dataSpec.customData === RoutingDataSource.BYPASS_CACHE) return false
        val scheme = dataSpec.uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return false
        // 清单 URL 不进完整文件缓存（HLS/DASH 只播不落盘）
        val path = dataSpec.uri.path?.lowercase(Locale.ROOT).orEmpty()
        if (path.endsWith(".m3u8") || path.endsWith(".mpd")) return false
        val key = dataSpec.key
        return !key.isNullOrEmpty()
    }
}
