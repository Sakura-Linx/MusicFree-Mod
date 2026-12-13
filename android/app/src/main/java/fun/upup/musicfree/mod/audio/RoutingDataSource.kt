package `fun`.upup.musicfree.mod.audio

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import java.io.IOException

/**
 * 按 scheme 分流的上游 DataSource：
 * - http(s)：cacheEnabled 且未标记 BYPASS_CACHE 时走 CacheDataSource（边下边播缓存），否则直连 OkHttp；
 * - file/content/asset/rawresource 等本地：走 DefaultDataSource，不进缓存。
 * open() 时按 dataSpec.uri.scheme 选 delegate（此时 URI 已被 ResolvingDataSource 改写成真实地址）。
 * 另把上游的 RuntimeException 降级成 IOException：loader 只认 IOException，异常 scheme / 畸形 URL 抛出的
 * 运行时异常会直接掀掉加载线程、无日志闪退（见 AudioEngine.sanitizeSourceUrl 的第一层校验）。
 */
@OptIn(UnstableApi::class)
class RoutingDataSource private constructor(
    private val cacheHttp: DataSource,
    private val directHttp: DataSource,
    private val local: DataSource,
    private val cacheEnabled: () -> Boolean,
) : DataSource {

    private var delegate: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
        cacheHttp.addTransferListener(transferListener)
        directHttp.addTransferListener(transferListener)
        local.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val d = when (dataSpec.uri.scheme?.lowercase()) {
            "http", "https" ->
                if (cacheEnabled() && dataSpec.customData !== BYPASS_CACHE) cacheHttp else directHttp
            else -> local
        }
        delegate = d
        return try {
            d.open(dataSpec)
        } catch (e: IOException) {
            throw e
        } catch (e: RuntimeException) {
            delegate = null
            closeQuietly(d)
            throw IOException("unexpected source failure: ${e.message}", e)
        }
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        val d = delegate ?: throw IllegalStateException("read before open")
        return try {
            d.read(buffer, offset, length)
        } catch (e: IOException) {
            throw e
        } catch (e: RuntimeException) {
            throw IOException("unexpected read failure: ${e.message}", e)
        }
    }

    private fun closeQuietly(d: DataSource) {
        try {
            d.close()
        } catch (_: Exception) {
            // 打开已失败，关闭异常没有额外信息，不能让它在 catch 里再抛一次
        }
    }

    override fun getUri(): Uri? = delegate?.uri

    override fun getResponseHeaders(): Map<String, List<String>> =
        delegate?.responseHeaders ?: emptyMap()

    override fun close() {
        val d = delegate ?: return
        delegate = null
        try {
            d.close()
        } catch (e: IOException) {
            throw e
        } catch (e: RuntimeException) {
            throw IOException("unexpected close failure: ${e.message}", e)
        }
    }

    companion object {
        /** 放在 DataSpec.customData 上：这次请求不读写字节缓存、直连 */
        val BYPASS_CACHE = Any()
    }

    /** 每次 createDataSource 造一套 delegate；cacheEnabled 由 provider 动态读（setup 可切）。 */
    @OptIn(UnstableApi::class)
    class Factory(
        context: Context,
        private val cache: Cache,
        private val httpFactory: DataSource.Factory,
        private val cacheEnabled: () -> Boolean,
    ) : DataSource.Factory {
        private val appContext = context.applicationContext

        override fun createDataSource(): DataSource {
            val cacheHttp = CacheDataSource.Factory()
                .setCache(cache)
                .setUpstreamDataSourceFactory(httpFactory)
                .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(cache))
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
                .createDataSource()
            val directHttp = httpFactory.createDataSource()
            val local = DefaultDataSource.Factory(appContext).createDataSource()
            return RoutingDataSource(cacheHttp, directHttp, local, cacheEnabled)
        }
    }
}

/**
 * 不进缓存的上游（HLS/DASH、缓存关闭）也要同样兜 RuntimeException：
 * 上游对畸形地址抛 IllegalArgumentException / UnsupportedOperationException，loader 只认 IOException，
 * 不降级就会掀掉加载线程、无日志闪退
 */
internal class GuardedDataSourceFactory(private val delegate: DataSource.Factory) : DataSource.Factory {
    override fun createDataSource(): DataSource = GuardedDataSource(delegate.createDataSource())
}

@OptIn(UnstableApi::class)
private class GuardedDataSource(private val delegate: DataSource) : DataSource by delegate {
    override fun open(dataSpec: DataSpec): Long = try {
        delegate.open(dataSpec)
    } catch (e: IOException) {
        throw e
    } catch (e: RuntimeException) {
        throw IOException("unexpected source failure: ${e.message}", e)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = try {
        delegate.read(buffer, offset, length)
    } catch (e: IOException) {
        throw e
    } catch (e: RuntimeException) {
        throw IOException("unexpected read failure: ${e.message}", e)
    }

    override fun close() {
        try {
            delegate.close()
        } catch (e: IOException) {
            throw e
        } catch (e: RuntimeException) {
            throw IOException("unexpected close failure: ${e.message}", e)
        }
    }
}
