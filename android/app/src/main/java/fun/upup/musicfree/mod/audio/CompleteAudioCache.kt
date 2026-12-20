package `fun`.upup.musicfree.mod.audio

import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.Locale

/**
 * 完整音频文件缓存（仅 progressive HTTP 精确源）：
 * - 按歌曲 cacheKey 哈希命名；流式播放时写入同目录 `.part`，校验 [0, total) 全覆盖后原子改名成 `.audio`；
 * - 查询只认最终 `.audio`，`.part` 永不命中；启动时清理上次进程留下的 `.part`；
 * - 计入 LRU 淘汰、缓存大小、清空与按曲删除。目录在 app 私有 cacheDir 下。
 * 所有公开方法串在同一个锁上；文件写读都不抛给播放主路径（失败只放弃这份缓存）。
 */
internal class CompleteAudioCache(
    private val dir: File,
    private val maxBytes: Long,
    /** 其他缓存（SimpleCache）当前占用；与完整缓存/残片一起受同一 maxBytes 预算约束 */
    private val otherBytes: () -> Long = { 0L },
    /** 预算不够时回调 SimpleCache 释放最旧桶（best-effort）；参数为需要释放的字节数 */
    private val trimOther: (Long) -> Unit = {},
) {
    internal data class Range(var start: Long, var end: Long)

    internal class Recording(
        val cacheKey: String,
        var byteKey: String,
        val file: File,
        val ranges: MutableList<Range> = mutableListOf(),
        var totalLength: Long = 0L,
        var raf: RandomAccessFile? = null,
        var activeWriter: Boolean = false,
        var lastEvictCheckedEnd: Long = 0L,
    )

    private val lock = Any()
    private val recordings = HashMap<String, Recording>()

    init {
        try {
            dir.mkdirs()
            // 启动清掉上次进程中断/取消留下的残片，残片永远不会被查询命中
            dir.listFiles()?.forEach { f ->
                if (f.isFile && f.name.endsWith(PART_SUFFIX)) f.delete()
            }
        } catch (_: Exception) {
        }
    }

    /** 完整文件命中返绝对路径并刷新 LRU 访问时间；未命中返 null */
    fun cachedPath(cacheKey: String): String? = synchronized(lock) {
        val file = completeFile(cacheKey)
        if (!file.isFile || file.length() <= 0L) return@synchronized null
        file.setLastModified(System.currentTimeMillis())
        file.absolutePath
    }

    /** 删除某曲的完整文件 / 残片 / 录制状态 */
    fun remove(cacheKey: String) = synchronized(lock) {
        recordings.remove(cacheKey)?.let { rec ->
            closeQuietly(rec.raf)
            rec.raf = null
            rec.activeWriter = false
        }
        completeFile(cacheKey).delete()
        partFile(cacheKey).delete()
    }

    /** 清空整个缓存目录并放弃所有进行中的录制 */
    fun clear() = synchronized(lock) {
        recordings.values.forEach { rec ->
            closeQuietly(rec.raf)
            rec.raf = null
            rec.activeWriter = false
        }
        recordings.clear()
        dir.listFiles()?.forEach { it.delete() }
        dir.mkdirs()
    }

    /** 缓存目录下全部文件字节数（含完整文件与 `.part` 残片） */
    fun totalBytes(): Long = synchronized(lock) {
        dir.listFiles()?.sumOf { if (it.isFile) it.length() else 0L } ?: 0L
    }

    /** 释放引擎：关闭句柄并删掉未完成的残片，保留完整文件供下次启动命中 */
    fun close() = synchronized(lock) {
        recordings.values.forEach { rec ->
            closeQuietly(rec.raf)
            rec.raf = null
            rec.activeWriter = false
            rec.file.delete()
        }
        recordings.clear()
    }

    /**
     * 为一次 HTTP progressive 读写建/复用一个录制器。
     * 该曲已有完整文件、或同一曲已有活跃写入时返 null（不重复录制、不干扰在播读取）。
     */
    fun beginWriter(cacheKey: String, byteKey: String): Writer? = synchronized(lock) {
        if (maxBytes <= 0L) return@synchronized null
        val finalFile = completeFile(cacheKey)
        if (finalFile.isFile && finalFile.length() > 0L) return@synchronized null
        if (finalFile.exists()) finalFile.delete()
        dir.mkdirs()

        var rec = recordings[cacheKey]
        if (rec != null && rec.byteKey != byteKey) {
            abandonLocked(rec)
            rec = null
        }
        if (rec != null) {
            if (rec.activeWriter) return@synchronized null
            if (!rec.file.exists()) {
                // 残片被淘汰/外部删除：旧覆盖记录作废，从头录制
                rec.ranges.clear()
                rec.totalLength = 0L
            }
            if (rec.raf == null) {
                rec.raf = try {
                    RandomAccessFile(rec.file, "rw")
                } catch (_: Exception) {
                    abandonLocked(rec)
                    return@synchronized null
                }
            }
        } else {
            val part = partFile(cacheKey)
            part.delete()
            rec = try {
                val raf = RandomAccessFile(part, "rw")
                raf.setLength(0)
                Recording(cacheKey, byteKey, part, raf = raf)
            } catch (_: Exception) {
                part.delete()
                return@synchronized null
            }
            recordings[cacheKey] = rec
        }
        rec.activeWriter = true
        Writer(rec)
    }

    inner class Writer internal constructor(private val rec: Recording) {
        /** 上游 open 成功后记录响应长度信息；offset 为本次请求起始偏移 */
        fun onOpen(
            offset: Long,
            dataSpecLength: Long,
            responseHeaders: Map<String, List<String>>,
            returnedLength: Long,
        ) = synchronized(lock) {
            if (!isActive(rec)) return@synchronized
            val total = resolveTotalLength(offset, responseHeaders, returnedLength, dataSpecLength)
            if (total <= 0L) {
                // 总长度未知无法校验完整覆盖：不录，避免留下永不完成的残片
                abandonLocked(rec)
                return@synchronized
            }
            if (total > maxBytes) {
                // 单文件超过总预算无法常驻：不录
                abandonLocked(rec)
                return@synchronized
            }
            if (rec.totalLength > 0L && rec.totalLength != total) {
                resetLocked(rec)
            } else if (rec.totalLength == 0L && rec.ranges.any { it.end > total }) {
                resetLocked(rec)
            }
            rec.totalLength = total
        }

        /** 本轮读到 [offset, offset+length) 的真实字节；写到对应偏移并累计覆盖 */
        fun write(offset: Long, buffer: ByteArray, bufferOffset: Int, length: Int) = synchronized(lock) {
            if (!isActive(rec) || length <= 0 || offset < 0L) return@synchronized
            var writeLen = length
            if (rec.totalLength > 0L) {
                if (offset >= rec.totalLength) return@synchronized
                writeLen = minOf(length.toLong(), rec.totalLength - offset).toInt()
            }
            if (writeLen <= 0) return@synchronized
            try {
                val raf = rec.raf ?: RandomAccessFile(rec.file, "rw").also { rec.raf = it }
                raf.seek(offset)
                raf.write(buffer, bufferOffset, writeLen)
                rec.file.setLastModified(System.currentTimeMillis())
            } catch (_: Exception) {
                abandonLocked(rec)
                return@synchronized
            }
            addRange(rec, offset, offset + writeLen)
            if (rec.totalLength > 0L && coversComplete(rec)) {
                finalizeLocked(rec)
            } else if (offset + writeLen - rec.lastEvictCheckedEnd >= EVICT_CHECK_INTERVAL) {
                // 录制过程中持续把总占用压回预算（含 SimpleCache 占用）
                rec.lastEvictCheckedEnd = offset + writeLen
                evictIfNeededLocked(keep = null)
            }
        }

        /** DataSource 关闭：仅收掉句柄，保留残片与覆盖记录，后续同源可续写 */
        fun close() = synchronized(lock) {
            rec.activeWriter = false
            closeQuietly(rec.raf)
            rec.raf = null
            if (recordings[rec.cacheKey] === rec && rec.ranges.isEmpty()) {
                abandonLocked(rec)
            }
        }
    }

    private fun isActive(rec: Recording): Boolean =
        recordings[rec.cacheKey] === rec && rec.activeWriter && rec.file.exists()

    private fun resetLocked(rec: Recording) {
        rec.ranges.clear()
        rec.totalLength = 0L
        rec.lastEvictCheckedEnd = 0L
        try {
            val raf = rec.raf ?: RandomAccessFile(rec.file, "rw").also { rec.raf = it }
            raf.setLength(0L)
        } catch (_: Exception) {
            closeQuietly(rec.raf)
            rec.raf = null
            rec.file.delete()
        }
    }

    private fun abandonLocked(rec: Recording) {
        closeQuietly(rec.raf)
        rec.raf = null
        rec.activeWriter = false
        rec.file.delete()
        if (recordings[rec.cacheKey] === rec) recordings.remove(rec.cacheKey)
    }

    private fun finalizeLocked(rec: Recording) {
        val total = rec.totalLength
        closeQuietly(rec.raf)
        rec.raf = null
        rec.activeWriter = false
        if (total <= 0L || rec.file.length() != total) {
            abandonLocked(rec)
            return
        }
        val finalFile = completeFile(rec.cacheKey)
        if (finalFile.exists()) finalFile.delete()
        if (!rec.file.renameTo(finalFile)) {
            abandonLocked(rec)
            return
        }
        finalFile.setLastModified(System.currentTimeMillis())
        if (recordings[rec.cacheKey] === rec) recordings.remove(rec.cacheKey)
        evictIfNeededLocked(keep = finalFile)
    }

    private fun addRange(rec: Recording, start: Long, end: Long) {
        rec.ranges.add(Range(start, end))
        rec.ranges.sortBy { it.start }
        val merged = ArrayList<Range>(rec.ranges.size)
        for (r in rec.ranges) {
            val last = merged.lastOrNull()
            if (last != null && r.start <= last.end) {
                if (r.end > last.end) last.end = r.end
            } else {
                merged.add(Range(r.start, r.end))
            }
        }
        rec.ranges.clear()
        rec.ranges.addAll(merged)
    }

    private fun coversComplete(rec: Recording): Boolean {
        if (rec.totalLength <= 0L || rec.ranges.isEmpty()) return false
        val first = rec.ranges.first()
        return first.start <= 0L && first.end >= rec.totalLength
    }

    /** 超过上限按最近修改时间从旧到新删；跳过正在写入的 `.part`；同时计入 SimpleCache 占用 */
    private fun evictIfNeededLocked(keep: File?) {
        if (maxBytes <= 0L) return
        val files = dir.listFiles()?.filter { it.isFile } ?: return
        var ownTotal = files.sumOf { it.length() }
        var other = try {
            otherBytes().coerceAtLeast(0L)
        } catch (_: Exception) {
            0L
        }
        if (ownTotal + other <= maxBytes) return
        val activeParts = recordings.values
            .filter { it.activeWriter }
            .map { it.file.absolutePath }
            .toSet()
        val candidates = files
            .filter { it.absolutePath != keep?.absolutePath && it.absolutePath !in activeParts }
            .sortedBy { it.lastModified() }
        for (f in candidates) {
            if (ownTotal + other <= maxBytes) break
            val len = f.length()
            if (f.delete()) {
                ownTotal -= len
                if (f.name.endsWith(PART_SUFFIX)) {
                    val removed = recordings.entries.filter { it.value.file.absolutePath == f.absolutePath }
                    removed.forEach { (_, rec) ->
                        closeQuietly(rec.raf)
                        rec.raf = null
                        rec.activeWriter = false
                        recordings.remove(rec.cacheKey)
                    }
                }
            }
        }
        if (ownTotal + other > maxBytes) {
            val need = ownTotal + other - maxBytes
            try {
                trimOther(need)
            } catch (_: Exception) {
            }
            other = try {
                otherBytes().coerceAtLeast(0L)
            } catch (_: Exception) {
                0L
            }
        }
        if (ownTotal + other > maxBytes && keep != null && keep.exists()) {
            keep.delete()
        }
    }

    private fun resolveTotalLength(
        offset: Long,
        headers: Map<String, List<String>>,
        returnedLength: Long,
        dataSpecLength: Long,
    ): Long {
        val contentRange = headerValue(headers, "content-range")
        if (contentRange != null) {
            val slash = contentRange.lastIndexOf('/')
            if (slash >= 0 && slash + 1 < contentRange.length) {
                val totalStr = contentRange.substring(slash + 1).trim()
                val total = totalStr.toLongOrNull() ?: -1L
                if (total > 0L) return total
            }
        }
        val contentLength = headerValue(headers, "content-length")?.trim()?.toLongOrNull()
        if (contentLength != null && contentLength > 0L) {
            return if (offset <= 0L) contentLength else offset + contentLength
        }
        if (offset <= 0L && returnedLength > 0L) return returnedLength
        if (offset <= 0L && dataSpecLength > 0L) return dataSpecLength
        return -1L
    }

    private fun headerValue(headers: Map<String, List<String>>, name: String): String? =
        headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value?.firstOrNull()

    private fun completeFile(cacheKey: String): File = File(dir, hash(cacheKey) + COMPLETE_SUFFIX)
    private fun partFile(cacheKey: String): File = File(dir, hash(cacheKey) + PART_SUFFIX)

    private fun hash(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { String.format(Locale.ROOT, "%02x", it) }

    private fun closeQuietly(raf: RandomAccessFile?) {
        try {
            raf?.close()
        } catch (_: Exception) {
        }
    }

    companion object {
        const val DIR_NAME = "audio-complete-v1"
        private const val COMPLETE_SUFFIX = ".audio"
        private const val PART_SUFFIX = ".part"
        private const val EVICT_CHECK_INTERVAL = 1024L * 1024L
    }
}
