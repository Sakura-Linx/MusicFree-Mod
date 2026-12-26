package `fun`.upup.musicfree.mod

import android.app.Application
import android.content.res.Configuration
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import `fun`.upup.musicfree.mod.BuildConfig
import `fun`.upup.musicfree.mod.appWidget.NativeAppWidgetPackage
import `fun`.upup.musicfree.mod.appWidget.PlaybackWidgets
import `fun`.upup.musicfree.mod.archive.NativeArchivePackage
import `fun`.upup.musicfree.mod.audio.AudioEngine
import `fun`.upup.musicfree.mod.audio.NativeAudioPackage
import `fun`.upup.musicfree.mod.cast.NativeCastPackage
import `fun`.upup.musicfree.mod.download.NativeDownloadPackage
import `fun`.upup.musicfree.mod.floatingLyric.NativeFloatingLyricPackage
import `fun`.upup.musicfree.mod.mediaScanner.NativeMediaScannerPackage
import `fun`.upup.musicfree.mod.pluginrt.PluginRuntimePlatform
import `fun`.upup.musicfree.mod.sharedStorage.NativeSharedStoragePackage
import `fun`.upup.musicfree.mod.system.NativeSystemPackage
import `fun`.upup.musicfree.mod.tags.NativeAudioTagsPackage
import `fun`.upup.musicfree.mod.timer.NativeTimerPackage
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(NativeAudioPackage())
          add(NativeDownloadPackage())
          add(NativeSystemPackage())
          add(NativeTimerPackage())
          add(NativeAudioTagsPackage())
          add(NativeFloatingLyricPackage())
          add(NativeMediaScannerPackage())
          add(NativeSharedStoragePackage())
          add(NativeAppWidgetPackage())
          add(NativeArchivePackage())
          add(NativeCastPackage())
        },
      // 云端分发的 debug 包内置了 JS（-PstandaloneDebug），须关掉 dev support 才会读它，而不是去连 Metro
      useDevSupport = BuildConfig.DEBUG && !BuildConfig.STANDALONE_DEBUG,
    )
  }

  override fun onCreate() {
    super.onCreate()
    PluginRuntimePlatform.attach(this)
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
    // 进程新起时 JS 尚未接上引擎：小部件先画成快照态（按钮打开 App），接上后自会重画
    PlaybackWidgets.refresh(this)
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    // 系统内存压力：清通知封面等非必要位图缓存，不碰播放缓冲
    AudioEngine.onTrimMemory(level)
  }

  override fun onLowMemory() {
    super.onLowMemory()
    // RN 在安卓上不发这个事件；JS 侧见 infra/memoryWarning
    reactHost.currentReactContext?.emitDeviceEvent("memoryWarning")
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
    // 深浅色 / 语言 / 字号变化：低版本的颜色与文案是渲染时解析的，S+ 的尺寸取舍也依赖字号
    PlaybackWidgets.refresh(this)
  }
}
