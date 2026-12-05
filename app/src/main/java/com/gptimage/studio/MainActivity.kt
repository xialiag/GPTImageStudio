package com.gptimage.studio

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var bridge: ImageBridge

    private var filePickerCallback: ValueCallback<Array<Uri>>? = null
    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = result.data?.let { data ->
            data.data?.let { singleUri -> arrayOf(singleUri) }
                ?: data.clipData?.let { clip ->
                    Array(clip.itemCount) { clip.getItemAt(it).uri }
                }
        }
        filePickerCallback?.onReceiveValue(uris)
        filePickerCallback = null
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) openImagePicker()
    }

    // 目录选择: SAF 的 OPEN_DOCUMENT_TREE, 拿到 Uri 后交给 ImageBridge 列目录内图片。
    // 系统相册里几千张图根本找不到要复用的那张, 按目录浏览才是可用的组织方式。
    private var dirPickerCallback: ((android.net.Uri?) -> Unit)? = null
    private val dirPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val tree = result.data?.data
        val cb = dirPickerCallback
        dirPickerCallback = null
        cb?.invoke(if (result.resultCode == android.app.Activity.RESULT_OK) tree else null)
    }

    fun pickDirectory(cb: (android.net.Uri?) -> Unit) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        dirPickerCallback = cb
        try {
            dirPickerLauncher.launch(intent)
        } catch (e: Exception) {
            dirPickerCallback = null
            cb(null)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Manual edge-to-edge (replaces enableEdgeToEdge from activity-ktx 1.8+)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = android.graphics.Color.TRANSPARENT
        window.navigationBarColor = android.graphics.Color.TRANSPARENT
        // 冷启动 window 背景深色 (消除 WebView 就绪前的白屏闪)
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.parseColor("#0E0A1A")))

        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webview)

        // 不直接给 WebView 加 padding: #app 用 100dvh, 不受 view padding 影响,
        // 原生 padding 会让 #app 超出内容区 → 底栏被推出可视区(真机只露出 5px)。
        // 改为把 insets 注入 CSS 变量, 由页面自己用 --safe-top/--safe-bottom 布局。
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            // --inset-bottom 只能是"手势条/导航栏"安全区, 绝不能放进 IME 高度:
            // 否则输入框获焦时底栏高度变成 56+IME(≈380px), 整个底部导航撑成半屏色块。
            lastInsetTop = maxOf(bars.top, insets.getInsets(WindowInsetsCompat.Type.displayCutout()).top)
            lastInsetBottom = bars.bottom
            lastImeBottom = ime.bottom
            // insets 监听早于页面加载, 此时 evaluateJavascript 会丢; 由 onPageFinished 兜底重放
            if (pageLoaded) injectInsets()
            insets
        }
        webView.isFocusableInTouchMode = true

        bridge = ImageBridge(this, webView)
        Logger.init(getExternalFilesDir(null)?.resolve("logs"))
        // 启动调试服务器(设置页可开关)
        DebugServer.start(this, webView)

        setupWebView()
        onBackPressedDispatcher.addCallback(this, backCallback)
        backCallback.isEnabled = true
        webView.addJavascriptInterface(bridge, "NativeBridge")
        webView.loadUrl("file:///android_asset/index.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            databaseEnabled = true
            setSupportZoom(false)
            displayZoomControls = false
            builtInZoomControls = false
        }

        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        // 深色背景: 避免 WebView 加载 assets 期间默认白屏闪烁
        webView.setBackgroundColor(Color.parseColor("#0E0A1A"))

        // Disable WebView auto-darkening to let CSS handle theming
        if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)) {
            @Suppress("DEPRECATION")
            WebSettingsCompat.setForceDark(webView.settings, WebSettingsCompat.FORCE_DARK_OFF)
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(cm: ConsoleMessage?): Boolean {
                cm?.let {
                    Log.d("GPTImage", "${it.messageLevel()}: ${it.message()} @ ${it.sourceId()}:${it.lineNumber()}")
                }
                return super.onConsoleMessage(cm)
            }

            // target="_blank" 的链接默认不会触发 shouldOverrideUrlLoading, 而是走 onCreateWindow;
            // 不实现它 → 关于页的「OpenAI 文档 / GitHub」点了毫无反应
            override fun onCreateWindow(
                view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                // 用一个临时 WebView 承接新窗口请求, 拿到 URL 后用系统浏览器打开
                val tmp = WebView(this@MainActivity)
                tmp.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: android.webkit.WebResourceRequest?): Boolean {
                        val url = req?.url?.toString()
                        if (!url.isNullOrEmpty()) {
                            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                        }
                        v?.destroy()
                        return true
                    }
                }
                transport.webView = tmp
                resultMsg.sendToTarget()
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePickerCallback?.onReceiveValue(null)
                filePickerCallback = callback
                openImagePicker()
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageLoaded = true
                injectInsets() // 页面就绪后才注入, 否则 evaluateJavascript 无效
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    return true
                }
                return false
            }
        }
    }

    @Volatile private var lastInsetTop = 0
    @Volatile private var lastInsetBottom = 0
    @Volatile private var lastImeBottom = 0
    @Volatile private var pageLoaded = false

    /** 把系统栏高度写进 CSS 变量, 由页面自己控制安全区(避免与原生 padding 双重计算)
     *  注意单位: getInsets 返回物理像素, 而 CSS 里的 px 是 CSS 像素 → 必须除以 density,
     *  否则高 DPR 屏上安全区被放大 2.5~3 倍, 顶部出现大片空白。 */
    private fun injectInsets() {
        val d = resources.displayMetrics.density
        val topCss = lastInsetTop / d
        val bottomCss = lastInsetBottom / d
        val imeCss = lastImeBottom / d
        val js = "document.documentElement.style.setProperty('--inset-top','${topCss}px');" +
            "document.documentElement.style.setProperty('--inset-bottom','${bottomCss}px');" +
            "document.documentElement.style.setProperty('--ime-bottom','${imeCss}px');"
        webView.post { webView.evaluateJavascript(js, null) }
    }

    private fun openImagePicker() {
        // UI 文案写的是"支持多图", 但 ACTION_PICK 默认只回单张 → 必须显式要求多选
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
                putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 8)   // PhotoPicker 多选上限
            }
        } else {
            @Suppress("DEPRECATION")
            Intent(Intent.ACTION_GET_CONTENT).apply {
                type = "image/*"
                addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)     // 旧系统走 GET_CONTENT 才支持多选
            }
        }
        try {
            filePickerLauncher.launch(intent)
        } catch (_: Exception) {
            val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                type = "image/*"
                addCategory(Intent.CATEGORY_OPENABLE)
            }
            filePickerLauncher.launch(docIntent)
        }
    }

    // 返回键: 先问 JS 是否有关闭浮层(抽屉/预览/对话框/画布), 没有才真正退出
    private val backCallback = object : androidx.activity.OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            bridge.requestBackPress { handled ->
                if (!handled) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // 旋转/字体/密度变化后系统栏 insets 可能变(例如横屏刘海挪到侧边而 top 不变),
        // insets listener 不一定再次触发 → 主动重注入一次, 避免顶部沿用竖屏的留白
        webView.post { injectInsets() }
        webView.post {
            webView.evaluateJavascript(
                """
                (() => {
                    window.dispatchEvent(new Event('resize'));
                    if (window.visualViewport) {
                        window.visualViewport.dispatchEvent(new Event('resize'));
                    }
                })();
                """.trimIndent(), null
            )
        }
    }

    override fun onDestroy() {
        // 挂起的文件选择必须先取消: Activity 重建后新实例的 filePickerCallback 是 null,
        // 系统仍会投递选择结果, 但没人接 -> 用户选了图片却什么都没发生(也看不到任何错误)
        try { filePickerCallback?.onReceiveValue(null) } catch (e: Exception) { }
        filePickerCallback = null
        // 先释放桥(取消所有 OkHttp/关闭 IO 线程池), 再销毁 WebView.
        // 反序会让仍在跑的读图任务 postResult 到已 destroy 的 WebView.
        bridge.release()
        webView.removeJavascriptInterface("NativeBridge")
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }
}
