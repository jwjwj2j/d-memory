package com.deepseek.organizer

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Looper
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private const val ANDROID_PICK_REQUEST = 4711
private const val DOWNLOAD_SUB_DIR = "AI记忆中枢"

/**
 * Android 壳层职责：
 * 1. 沉浸式状态栏（让 WebView 能拿到 env(safe-area-inset-*)）
 * 2. 物理返回键先交给 Web 层（window.__handleAndroidBack），Web 层返回 false 才退出
 * 3. 备份桥 AndroidBackup：一键备份到「下载」、系统分享、SAF 选文件恢复
 */
class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    appWebView = webView
    webView.addJavascriptInterface(AndroidBackupBridge(webView), "AndroidBackup")
    // 左缘右滑要交给网页做抽屉，否则会被系统「返回」手势吃掉：
    // 把左侧 32dp 竖条声明为手势排除区域（Android 10+ 生效）。
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      webView.addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
        val w = view.width
        val h = view.height
        if (w > 0 && h > 0) {
          val edge = (32 * resources.displayMetrics.density).toInt().coerceAtMost(w / 3)
          view.systemGestureExclusionRects = listOf(Rect(0, 0, edge, h))
        }
      }
    }
    // 沉浸式后 WebView 不会自己缩，键盘会盖住输入框；改用 ime insets 主动通知网页。
    ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val keyboardBottom = (ime.bottom - bars.bottom).coerceAtLeast(0)
      // Android WebView 的 env(safe-area-inset-bottom) 恒为 0，把导航栏高度同步给网页。
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      val safeBottomDp = String.format(java.util.Locale.US, "%.2f", bars.bottom / density)
      val script =
        "(function(){document.documentElement.style.setProperty('--safe-bottom','${safeBottomDp}px');" +
          "window.__onAndroidInsets && window.__onAndroidInsets(${bars.top}, $keyboardBottom);})()"
      webView.post { webView.evaluateJavascript(script, null) }
      insets
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    applyEdgeToEdge()
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val view = appWebView
          if (view == null) {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
            return
          }
          view.evaluateJavascript(
            "(function(){try{return typeof window.__handleAndroidBack === 'function' && window.__handleAndroidBack() === true}catch(e){return false}})()",
          ) { result ->
            if (result?.trim('"') == "true") return@evaluateJavascript
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      },
    )
  }

  /** 边到边显示：状态栏/导航栏透明，网页里的安全区变量才有值。 */
  private fun applyEdgeToEdge() {
    try {
      WindowCompat.setDecorFitsSystemWindows(window, false)
      window.statusBarColor = Color.TRANSPARENT
      window.navigationBarColor = Color.TRANSPARENT
      WindowInsetsControllerCompat(window, window.decorView).apply {
        isAppearanceLightStatusBars = false
        isAppearanceLightNavigationBars = false
      }
    } catch (error: Exception) {
      // 个别 ROM 不允许修改状态栏，忽略即可，安全区退化为 0。
    }
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode == ANDROID_PICK_REQUEST) {
      emitPicked(if (resultCode == Activity.RESULT_OK) data?.data else null)
      return
    }
    super.onActivityResult(requestCode, resultCode, data)
  }

  private fun emitPicked(uri: Uri?) {
    if (uri == null) {
      emitPickedPath("", "")
      return
    }
    val displayName = queryDisplayName(uri) ?: "backup.zip"
    val target = cacheFile("restore", displayName)
    // 复制整个备份可能几十 MB，绝不能放在 onActivityResult 的 UI 主线程里。
    Thread {
      var copied = false
      try {
        contentResolver.openInputStream(uri)?.use { input ->
          target.outputStream().use { output -> input.copyTo(output) }
          copied = true
        }
      } catch (_: Exception) {
        copied = false
      }
      if (copied) emitPickedPath(target.absolutePath, displayName) else emitPickedPath("", "")
    }.start()
  }

  private fun emitPickedPath(path: String, name: String) {
    val safePath = path.replace("\\", "\\\\").replace("'", "\\'")
    val safeName = name.replace("\\", "\\\\").replace("'", "\\'")
    appWebView?.post {
      appWebView?.evaluateJavascript(
        "window.__onAndroidBackupPicked && window.__onAndroidBackupPicked('$safePath', '$safeName')",
        null,
      )
    }
  }

  private fun queryDisplayName(uri: Uri): String? {
    val projection = arrayOf(android.provider.OpenableColumns.DISPLAY_NAME)
    contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val index = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
        if (index >= 0) return cursor.getString(index)
      }
    }
    return uri.lastPathSegment
  }

  /** 拷贝到应用缓存目录，供 FileProvider 分享 / 恢复使用。 */
  private fun cacheFile(dirName: String, fileName: String): File {
    val safeName = File(fileName).name.ifBlank { "backup.zip" }
    val dir = File(cacheDir, dirName)
    if (!dir.exists()) dir.mkdirs()
    return File(dir, safeName)
  }

  /** 暴露给网页的桥接对象，方法都在 JavaBridge 线程被调用，涉及 UI 的必须切主线程。 */
  inner class AndroidBackupBridge(private val webView: WebView) {
    /**
     * 状态栏高度（px）。Android WebView 的 env(safe-area-inset-top) 恒为 0，
     * 沉浸式（edge-to-edge）之后必须用这个值给网页留出顶部安全区。
     */
    @JavascriptInterface
    fun getStatusBarHeight(): Int {
      val resourceId = resources.getIdentifier("status_bar_height", "dimen", "android")
      return if (resourceId > 0) resources.getDimensionPixelSize(resourceId) else 0
    }

    /**
     * 导航栏高度（物理 px）。inset 回调可能在页面加载完成前就触发，那次写入会随文档替换
     * 丢失，冷启动时 --safe-bottom 停在 0，底部导航压到手势条上；这里从 root insets 现取一次。
     */
    @JavascriptInterface
    fun getNavigationBarHeight(): Int {
      val view = appWebView ?: return 0
      if (Looper.myLooper() == Looper.getMainLooper()) return navigationBarHeightPx(view)
      val height = AtomicInteger(0)
      val latch = CountDownLatch(1)
      val posted = view.post {
        height.set(navigationBarHeightPx(view))
        latch.countDown()
      }
      if (!posted) return 0
      return try {
        if (latch.await(500, TimeUnit.MILLISECONDS)) height.get() else 0
      } catch (_: InterruptedException) {
        0
      }
    }

    private fun navigationBarHeightPx(view: WebView): Int {
      val insets = ViewCompat.getRootWindowInsets(view) ?: return 0
      return insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
    }

    /** 状态栏图标明暗跟随网页主题（亮色主题传 true）。 */
    @JavascriptInterface
    fun setStatusBarLight(light: Boolean) {
      runOnUiThread {
        try {
          WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
          }
        } catch (error: Exception) {
          // 忽略：个别 ROM 不支持
        }
      }
    }

    @JavascriptInterface
    fun saveToDownloads(sourcePath: String, fileName: String): String {
      return try {
        val source = File(sourcePath)
        if (!source.exists()) return "ERR:备份文件不存在"
        val displayName = File(fileName).name.ifBlank { "AIMemory_Backup.zip" }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val resolver = contentResolver
          val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, displayName)
            put(MediaStore.MediaColumns.MIME_TYPE, "application/zip")
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + DOWNLOAD_SUB_DIR)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
          }
          val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: return "ERR:创建下载文件失败"
          resolver.openOutputStream(uri)?.use { output ->
            source.inputStream().use { input -> input.copyTo(output) }
          } ?: return "ERR:写入下载文件失败"
          values.clear()
          values.put(MediaStore.MediaColumns.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
          "下载/$DOWNLOAD_SUB_DIR/$displayName"
        } else {
          val target = cacheFile("downloads", displayName)
          source.copyTo(target, overwrite = true)
          shareLocalFile(target, displayName, "application/zip")
          "应用缓存/${target.name}（已弹出分享）"
        }
      } catch (error: Exception) {
        "ERR:${error.message ?: "保存失败"}"
      }
    }

    @JavascriptInterface
    fun shareFile(sourcePath: String, fileName: String, mimeType: String): String {
      return try {
        val source = File(sourcePath)
        if (!source.exists()) return "ERR:备份文件不存在"
        val displayName = File(fileName).name.ifBlank { "AIMemory_Backup.zip" }
        val target = cacheFile("share", displayName)
        source.copyTo(target, overwrite = true)
        shareLocalFile(target, displayName, mimeType.ifBlank { "application/zip" })
        "opened"
      } catch (error: Exception) {
        "ERR:${error.message ?: "分享失败"}"
      }
    }

    @JavascriptInterface
    fun pickFile(): String {
      runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(
              Intent.EXTRA_MIME_TYPES,
              arrayOf("application/zip", "application/json", "application/octet-stream"),
            )
          }
          @Suppress("DEPRECATION")
          startActivityForResult(Intent.createChooser(intent, "选择备份文件"), ANDROID_PICK_REQUEST)
        } catch (error: Exception) {
          emitPickedPath("", "")
        }
      }
      return "opened"
    }

    private fun shareLocalFile(file: File, displayName: String, mimeType: String) {
      val uri = FileProvider.getUriForFile(this@MainActivity, "${packageName}.fileprovider", file)
      runOnUiThread {
        val send = Intent(Intent.ACTION_SEND).apply {
          type = mimeType
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_TITLE, displayName)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          clipData = ClipData.newRawUri(displayName, uri)
        }
        startActivity(Intent.createChooser(send, "分享备份文件"))
      }
    }
  }
}
