package `fun`.upup.musicfree.mod.audio

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import `fun`.upup.musicfree.mod.MainActivity
import `fun`.upup.musicfree.mod.R

/**
 * 前台播放服务，宿主进程级 AudioEngine 的媒体库会话，保活进程与 JS runtime。
 * 以 MediaLibraryService 暴露浏览接口：系统、语音助手与车机据此把本应用识别为音乐应用
 */
class MusicFreeAudioService : MediaLibraryService() {

    private var destroyed = false

    /** 前台启动被系统拒绝（Android 12+ 后台起前台）时退回普通通知，不崩溃；后续回到前台再恢复 */
    @OptIn(UnstableApi::class)
    private val foregroundStartListener = object : MediaSessionService.Listener {
        override fun onForegroundServiceStartNotAllowedException() {
            Log.w(TAG, "foreground service start not allowed; falling back to background notification")
            fallbackBackgroundNotification()
        }
    }

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        destroyed = false
        instance = this
        setListener(foregroundStartListener)
        AudioEngine.init(applicationContext)
        // 自定义通知 provider：重排自定义按钮 + 渠道名「正在播放」+ 应用单色小图标（系统只取 alpha 通道）
        val provider = MusicFreeNotificationProvider(this)
        provider.setSmallIcon(R.drawable.ic_notification)
        setMediaNotificationProvider(provider)
        // JS 直驱引擎，服务生命周期由 AudioEngine 建的进程内 keep-alive controller 绑定钉住；这里显式 addSession 让服务托管通知/前台
        attachSession()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? =
        AudioEngine.mediaSession

    @OptIn(UnstableApi::class)
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!AudioEngine.isControllable()) {
            // 空进程（JS 尚未接入）：不能自动续播，更不能把空服务留在前台；先走完系统对 startForegroundService 的约定
            if (intent != null) {
                try {
                    super.onStartCommand(intent, flags, startId)
                } catch (e: SecurityException) {
                    Log.w(TAG, "onStartCommand failed in empty process", e)
                } catch (e: RuntimeException) {
                    Log.w(TAG, "onStartCommand failed in empty process", e)
                }
            }
            handleEmptyProcessRestart()
            return START_NOT_STICKY
        }
        if (intent != null) {
            return try {
                super.onStartCommand(intent, flags, startId)
            } catch (e: SecurityException) {
                Log.e(TAG, "onStartCommand failed", e)
                fallbackBackgroundNotification()
                START_STICKY
            } catch (e: RuntimeException) {
                Log.e(TAG, "onStartCommand failed", e)
                fallbackBackgroundNotification()
                START_STICKY
            }
        }
        // 进程还在、服务被系统重建：重新挂会话；有播放意图就恢复前台通知
        attachSession()
        if (AudioEngine.isPlaybackActive()) {
            promoteForegroundNow()
            return START_STICKY
        }
        stopSelf()
        return START_NOT_STICKY
    }

    // 划掉最近任务：播放中(含缓冲)继续后台播放；未在播放则解绑 keep-alive 让 bound service 能被销毁 → 停服务撤通知（划掉即退出）
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (AudioEngine.isPlaybackActive()) return
        AudioEngine.releaseKeepAliveController()
        super.onTaskRemoved(rootIntent)
    }

    // 服务销毁前解除本实例对进程级 session 的托管（移除通知 controller + 清 session listener），
    // 避免已销毁实例迟到的 listener 携旧 UID 重启服务被判 stale；不释放 AudioEngine（进程级单例，销毁不应毁播放内核），重绑时新 service 会再 addSession
    @OptIn(UnstableApi::class)
    override fun onDestroy() {
        `fun`.upup.musicfree.mod.cast.CastController.end() // 退出（暂停后划掉任务）即结束投放
        destroyed = true
        if (instance === this) instance = null
        clearListener()
        // 播放中被销毁：进程仍在、service 被系统回收（EMUI/鸿蒙省电策略常见），留下 logcat 依据便于区分「服务被杀」与「整进程被杀」
        if (AudioEngine.isPlaybackActive()) {
            Log.w(TAG, "audio service destroyed while playback active (likely system reclaim)")
        }
        AudioEngine.mediaSession?.let { session ->
            if (isSessionAdded(session)) {
                try {
                    removeSession(session)
                } catch (e: RuntimeException) {
                    Log.w(TAG, "removeSession failed in onDestroy", e)
                }
            }
        }
        super.onDestroy()
    }

    private fun attachSession() {
        val session = AudioEngine.mediaSession ?: return
        try {
            if (!isSessionAdded(session)) addSession(session)
        } catch (e: RuntimeException) {
            Log.w(TAG, "addSession failed", e)
        }
    }

    /** 空进程重启：记录回收待提示；上次在播则发可点击恢复通知，随后停掉空服务（不自动恢复播放） */
    @OptIn(UnstableApi::class)
    private fun handleEmptyProcessRestart() {
        val wasPlaying = try {
            AudioEngine.markPlaybackReclaimed(applicationContext)
        } catch (e: RuntimeException) {
            Log.w(TAG, "markPlaybackReclaimed failed", e)
            false
        }
        if (wasPlaying) {
            Log.w(TAG, "empty service restarted while playback was active; posting recovery notification")
        }
        releaseEmptyEngine()
        try {
            Util.stopForeground(this, true)
        } catch (e: RuntimeException) {
            Log.w(TAG, "stopForeground failed", e)
        }
        if (wasPlaying) {
            postRecoveryNotification()
        } else {
            // 未在播：只停空服务；不取消已发出的恢复通知（否则二次空重启会提前撤掉待点击的通知）
            Log.i(TAG, "no playback to recover; keeping any existing recovery notification")
        }
        stopSelf()
    }

    private fun releaseEmptyEngine() {
        AudioEngine.mediaSession?.let { session ->
            if (isSessionAdded(session)) {
                try {
                    removeSession(session)
                } catch (e: RuntimeException) {
                    Log.w(TAG, "removeSession failed", e)
                }
            }
        }
        try {
            AudioEngine.release()
        } catch (e: RuntimeException) {
            Log.w(TAG, "release engine failed", e)
        }
    }

    private fun postRecoveryNotification() {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (nm.getNotificationChannel(RECOVERY_CHANNEL_ID) == null) {
                    nm.createNotificationChannel(
                        NotificationChannel(
                            RECOVERY_CHANNEL_ID,
                            getString(R.string.playback_recovery_channel_name),
                            NotificationManager.IMPORTANCE_DEFAULT,
                        ),
                    )
                }
            }
            val openApp = PendingIntent.getActivity(
                this,
                RECOVERY_REQUEST_CODE,
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notification = NotificationCompat.Builder(this, RECOVERY_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(getString(R.string.playback_recovery_title))
                .setContentText(getString(R.string.playback_recovery_text))
                .setContentIntent(openApp)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .build()
            nm.notify(RECOVERY_NOTIFICATION_ID, notification)
        } catch (e: SecurityException) {
            Log.w(TAG, "post recovery notification denied", e)
        } catch (e: RuntimeException) {
            Log.w(TAG, "post recovery notification failed", e)
        }
    }

    @OptIn(UnstableApi::class)
    private fun promoteForegroundNow() {
        if (destroyed) return
        val session = AudioEngine.mediaSession ?: return
        if (!isSessionAdded(session)) {
            try {
                addSession(session)
            } catch (e: RuntimeException) {
                Log.w(TAG, "addSession failed before promote", e)
                return
            }
        }
        cancelRecoveryNotification(this)
        try {
            // 开始播放即传 need 前台标志：Media3 构建通知并启动前台；启动被拒由其 future + Listener 收口
            onUpdateNotification(session, true)
        } catch (e: SecurityException) {
            Log.e(TAG, "promote foreground denied", e)
            fallbackBackgroundNotification()
        } catch (e: RuntimeException) {
            Log.e(TAG, "promote foreground failed", e)
            fallbackBackgroundNotification()
        }
    }

    @OptIn(UnstableApi::class)
    private fun fallbackBackgroundNotification() {
        if (destroyed) return
        val session = AudioEngine.mediaSession ?: return
        if (!isSessionAdded(session)) return
        try {
            onUpdateNotification(session, false)
        } catch (e: SecurityException) {
            Log.w(TAG, "fallback notification denied", e)
        } catch (e: RuntimeException) {
            Log.w(TAG, "fallback notification failed", e)
        }
    }

    companion object {
        private const val TAG = "MusicFreeAudioService"
        const val RECOVERY_NOTIFICATION_ID = 1002
        private const val RECOVERY_REQUEST_CODE = 1002
        private const val RECOVERY_CHANNEL_ID = "playback_recovery"
        private val mainHandler = Handler(Looper.getMainLooper())

        @Volatile
        private var instance: MusicFreeAudioService? = null

        /** 开始播放时尽早把服务推上前台；主线程直接执行，其它线程转主线程 */
        fun promoteForeground() {
            val service = instance ?: return
            if (Looper.myLooper() == Looper.getMainLooper()) {
                service.promoteForegroundNow()
            } else {
                mainHandler.post {
                    if (instance === service) service.promoteForegroundNow()
                }
            }
        }

        fun cancelRecoveryNotification(ctx: Context) {
            try {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.cancel(RECOVERY_NOTIFICATION_ID)
            } catch (_: RuntimeException) {
            }
        }
    }
}
