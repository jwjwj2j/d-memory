package com.deepseek.organizer

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback

/**
 * 接管 Android 物理返回键：先让 Web 层处理（关闭设置/抽屉/阅读页），
 * Web 层返回 false 时才交给系统退出应用。
 */
class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    appWebView = webView
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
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
}
