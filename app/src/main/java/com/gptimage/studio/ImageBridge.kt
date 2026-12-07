package com.gptimage.studio

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.res.Configuration
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class ImageBridge(
    private val activity: Activity,
    private val webView: WebView
) {
    private val prefs = activity.getSharedPreferences("gpt_image_studio", Context.MODE_PRIVATE)
    private val TAG = "ImageBridge"

    // 落盘/读图走有界线程池: 历史页一次会并发请求 40+ 张图, 每张 new Thread 会瞬间把
    // 进程线程数打到几百并同时持有整份字节+Base64 副本, 是卡顿与 OOM 的直接来源
    // 进行中的 OkHttp Call 登记表: 供 cancelRequest 真正中断(旧实现是空函数, 取消后请求照常跑完并计费)
    private val activeCalls = ConcurrentHashMap<String, Call>()

    /**
     * 用户明确授权过的 SAF 目录 tree(由 pickImageDirectory 写入)。
     * readImageUriAsync 只允许读取这些 tree 下的 URI —— 原来它对任意 content:// 直接
     * openInputStream, 任何 HTML 注入点都能借它把同一 provider 下别的文件(甚至已落盘的
     * 私有图)读成 dataURL 外发, 是全仓唯一无守卫的读文件通道。
     */
    private val grantedTrees = java.util.concurrent.CopyOnWriteArraySet<String>()

    // WebView 销毁后不能再 evaluateJavascript; 后台任务(可能正在写盘, 不可中断)完成时会走到 postResult
    @Volatile private var released = false

    // 拒绝策略必须是「抛异常」而不是 CallerRuns:
    // CallerRuns 会把任务丢回调用者线程, 而调用者正是 WebView 的 JS 桥线程 —— 队列满时
    // Base64.decode + FileOutputStream 直接在 JS 线程同步跑(ANR), 且让 submitIo 的
    // RejectedExecutionException 兜底永远不触发。用有界队列 + AbortPolicy 让 submitIo 能兜。
    private val fileIo = ThreadPoolExecutor(
        3, 3, 15, TimeUnit.SECONDS,
        java.util.concurrent.LinkedBlockingQueue<Runnable>(64),
        { r -> Thread(r, "gpt-file-io").apply { isDaemon = true } },
        java.util.concurrent.ThreadPoolExecutor.AbortPolicy()
    ).apply {
        allowCoreThreadTimeOut(true)
    }

    // HTTP 请求发起用的线程池: 原来每次 httpRequest 都 thread{} 新建 OS 线程(无上限、无复用)。
    // n>1 并发 + 视频 5s 轮询下线程数持续累积。Cached 池空闲 30s 回收, 峰值有界。
    private val networkIo = Executors.newCachedThreadPool { r ->
        Thread(r, "gpt-http").apply { isDaemon = true }
    }

    /** 统一网络池提交(带 release 守卫, 同 submitIo) */
    private fun submitNet(requestId: String?, task: () -> Unit) {
        try {
            networkIo.execute { if (!released) runCatching { task() } }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
            Logger.w(TAG, "网络池已关闭, 丢弃任务: ${e.message}")
            if (requestId != null) runCatching { postError(requestId, "应用正在退出，请求已取消") }
        }
    }

    /**
     * 统一的 IO 线程池提交入口。
     * release() 里 fileIo.shutdown() 之后, 直接 fileIo.execute{} 会抛 RejectedExecutionException
     * —— 而这些都是 @JavascriptInterface 方法, 异常会穿到 WebView 的 JS 线程直接崩掉应用
     * (Activity 重建/旋转屏期间最容易触发)。这里吞掉并回一个失败结果。
     */
    private fun submitIo(requestId: String?, task: () -> Unit) {
        try {
            fileIo.execute { if (!released) runCatching { task() } }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
            Logger.w(TAG, "IO 池已关闭, 丢弃任务: ${e.message}")
            if (requestId != null) runCatching { postError(requestId, "应用正在退出，任务已取消") }
        }
    }

    @JavascriptInterface
    fun httpRequest(requestId: String, url: String, method: String, headersJson: String, bodyJson: String) {
        submitNet(requestId) {
            try {
                assertHttpUrl(url)
                Logger.i(TAG, "HTTP $method $url")
                if (bodyJson.isNotEmpty() && bodyJson.length < 500) Logger.i(TAG, "BODY $bodyJson")
                val client = getOkHttpClient()
                val headers = JSONObject(headersJson)
                val body = if (method == "POST" && bodyJson.isNotEmpty()) {
                    bodyJson.toRequestBody("application/json".toMediaType())
                } else {
                    null
                }

                val requestBuilder = Request.Builder().url(url).method(method, body)
                headers.keys().forEach { key ->
                    requestBuilder.addHeader(key, headers.getString(key))
                }

                val call = client.newCall(requestBuilder.build())
                activeCalls[requestId] = call
                call.enqueue(object : Callback {
                    override fun onFailure(call: Call, e: java.io.IOException) {
                        activeCalls.remove(requestId)
                        Logger.e(TAG, "HTTP ${url} fail: ${e.message}")
                        postError(requestId, e.message ?: "Network error")
                    }

                    override fun onResponse(call: Call, response: Response) {
                        activeCalls.remove(requestId)
                        try {
                            val responseBody = response.body?.string() ?: ""
                            val isVision = bodyJson.contains("\"image_url\"") || bodyJson.contains("\"image\"")
                            if (response.code >= 400) {
                                Logger.e(TAG, "HTTP ${response.code} ${url}\n$responseBody")
                            } else if (isVision) {
                                Logger.i(TAG, "HTTP ${response.code} ${url} (vision) RESP: ${responseBody.take(1200)}")
                            } else {
                                Logger.i(TAG, "HTTP ${response.code} ${url}")
                            }
                            val result = JSONObject().apply {
                                put("status", response.code)
                                put("headers", JSONObject().apply {
                                    response.headers.forEach { (k, v) -> put(k, v) }
                                })
                                put("body", responseBody)
                            }
                            postResult(requestId, result.toString())
                        } catch (e: Exception) {
                            postError(requestId, e.message ?: "Parse error")
                        }
                    }
                })
            } catch (e: Exception) {
                postError(requestId, e.message ?: "Unknown error")
            }
        }
    }

    @JavascriptInterface
    fun cancelRequest(requestId: String) {
        activeCalls.remove(requestId)?.let { call ->
            try { call.cancel() } catch (e: Exception) { Log.w(TAG, "cancelRequest failed: ${e.message}") }
            Logger.i(TAG, "请求已取消: $requestId")
        }
    }

    // multipart 请求(edits 图生图用; WebView fetch 有 CORS, 走原生绕开)
    // multipartJson: {"fields": {k:v}, "files": [{name, filename, b64, mime}]}
    @JavascriptInterface
    fun httpRequestMultipart(requestId: String, url: String, method: String, headersJson: String, multipartJson: String) {
        submitNet(requestId) {
            try {
                assertHttpUrl(url)
                Logger.i(TAG, "HTTP(multipart) $method $url")
                val client = getOkHttpClient()
                val mp = JSONObject(multipartJson)
                val fields = mp.optJSONObject("fields") ?: JSONObject()
                val filesArr = mp.optJSONArray("files") ?: JSONArray()
                val builder = okhttp3.MultipartBody.Builder()
                    .setType(okhttp3.MultipartBody.FORM)
                fields.keys().forEach { k ->
                    builder.addFormDataPart(k, fields.optString(k))
                }
                for (i in 0 until filesArr.length()) {
                    val f = filesArr.getJSONObject(i)
                    val name = f.optString("name", "file")
                    val filename = f.optString("filename", name + ".png")
                    val b64 = f.optString("b64", "")
                    val mime = f.optString("mime", "image/png")
                    val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                    builder.addFormDataPart(name, filename, okhttp3.RequestBody.create(mime.toMediaType(), bytes))
                }
                val body = builder.build()
                val reqBuilder = Request.Builder().url(url).method(method, body)
                val headers = JSONObject(headersJson)
                headers.keys().forEach { k -> reqBuilder.addHeader(k, headers.optString(k)) }
                val mpCall = client.newCall(reqBuilder.build())
                activeCalls[requestId] = mpCall
                mpCall.enqueue(object : Callback {
                    override fun onFailure(call: Call, e: java.io.IOException) {
                        activeCalls.remove(requestId)
                        Logger.e(TAG, "HTTP(multipart) ${url} fail: ${e.message}")
                        postError(requestId, e.message ?: "Network error")
                    }
                    override fun onResponse(call: Call, response: Response) {
                        activeCalls.remove(requestId)
                        try {
                            val responseBody = response.body?.string() ?: ""
                            if (response.code >= 400) Logger.e(TAG, "HTTP(multipart) ${response.code} $url\n$responseBody")
                            else Logger.i(TAG, "HTTP(multipart) ${response.code} $url")
                            postResult(requestId, JSONObject().apply {
                                put("status", response.code)
                                put("body", responseBody)
                            }.toString())
                        } catch (e: Exception) { postError(requestId, e.message ?: "Parse error") }
                    }
                })
            } catch (e: Exception) {
                Log.e(TAG, "httpRequestMultipart failed", e)
                postError(requestId, e.message ?: "Multipart error")
            }
        }
    }

    @JavascriptInterface
    fun saveImage(base64Data: String, filename: String): Boolean {
        return try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            // 直接写原始字节: 原实现先 decode 成 Bitmap 再以 PNG 100 重编码,
            // 用户选 JPEG/WebP 存进相册却变成更大的 PNG, 格式选择形同虚设
            val mime = mimeOf(File(filename))
            val saved = saveBytesToMediaStore(bytes, filename, mime)
            if (saved) {
                Logger.i(TAG, "Image saved to gallery: $filename ($mime, ${bytes.size}B)")
                true
            } else {
                saveToAppDir(bytes, filename) != null
            }
        } catch (e: Exception) {
            Log.e(TAG, "Save image failed", e)
            false
        }
    }

    /** 异步版保存 base64 图片到相册。同步版在 JS 线程上做 Base64 解码 + 写盘,
     *  3MB 图约 200-500ms, 连续保存时明显卡顿。 */
    @JavascriptInterface
    fun saveImageAsync(requestId: String, base64Data: String, filename: String) {
        submitIo(requestId) {
            try {
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                val mime = mimeOf(File(filename))
                val ok = saveBytesToMediaStore(bytes, filename, mime) ||
                    saveToAppDir(bytes, filename) != null
                postResult(requestId, JSONObject().apply { put("result", ok) }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "saveImageAsync failed", e)
                postError(requestId, e.message ?: "save error")
            }
        }
    }

    /** 按原始字节写 MediaStore(保留原格式/画质), 失败时删除 pending 条目避免图库孤儿 */
    private fun saveBytesToMediaStore(bytes: ByteArray, filename: String, mime: String): Boolean {
        return try {
            val outputDir = prefs.getString("save_dir", defaultSaveDir) ?: defaultSaveDir
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, filename)
                put(MediaStore.Images.Media.MIME_TYPE, mime)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Images.Media.RELATIVE_PATH, outputDir)
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
            }
            val resolver = activity.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
            try {
                resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw Exception("openOutputStream null")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.clear()
                    values.put(MediaStore.Images.Media.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                }
                true
            } catch (e: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                throw e
            }
        } catch (e: Exception) {
            Log.e(TAG, "MediaStore bytes save failed", e)
            false
        }
    }

    // ===== 目录选图: 系统相册几千张图里找一张要复用的太难, 按目录浏览 =====

    /** 弹系统目录选择器, 选中后回调 JS(传 null 表示取消)。 */
    @JavascriptInterface
    fun pickImageDirectory(requestId: String) {
        (activity as? MainActivity)?.pickDirectory { uri ->
            if (uri == null) { postResult(requestId, "null"); return@pickDirectory }
            // 持久化读权限: 否则下次启动 manifest 里的权限失效, 目录里的图读不到
            runCatching {
                activity.contentResolver.takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            // 记下来: readImageUriAsync 只放行这些 tree 下的 URI
            grantedTrees.add(uri.toString())
            postResult(requestId, JSONObject.quote(uri.toString()))
        }
    }

    /**
     * 列出目录下的图片(含一层子目录), 返回 [{uri, name, size, mtime}]。
     * 只返回元数据, 不带图片字节 —— 缩略图由 JS 侧按需逐张读取, 避免一次性读几百 MB。
     */
    @JavascriptInterface
    fun listImagesInDirectory(requestId: String, treeUriStr: String) {
        submitIo(requestId) {
            val out = JSONArray()
            try {
                val tree = Uri.parse(treeUriStr)
                val docId = android.provider.DocumentsContract.getTreeDocumentId(tree)
                // 用 DocumentsContract 遍历: 比 DocumentFile 快且能拿到 size/mtime
                val childrenUri = android.provider.DocumentsContract.buildChildDocumentsUriUsingTree(
                    tree, docId
                )
                val resolver = activity.contentResolver
                val pageSizeHint = 200
                resolver.query(
                    childrenUri,
                    arrayOf(
                        android.provider.DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        android.provider.DocumentsContract.Document.COLUMN_MIME_TYPE,
                        android.provider.DocumentsContract.Document.COLUMN_SIZE,
                        android.provider.DocumentsContract.Document.COLUMN_LAST_MODIFIED
                    ),
                    null, null, null
                )?.use { c ->
                    while (c.moveToNext() && out.length() < pageSizeHint) {
                        val mime = c.getString(2) ?: ""
                        if (!mime.startsWith("image/")) continue
                        val docIdChild = c.getString(0)
                        out.put(JSONObject().apply {
                            put("uri", android.provider.DocumentsContract.buildDocumentUriUsingTree(tree, docIdChild).toString())
                            put("name", c.getString(1) ?: "")
                            put("mime", mime)
                            put("size", if (c.isNull(3)) 0L else c.getLong(3))
                            put("mtime", if (c.isNull(4)) 0L else c.getLong(4))
                        })
                    }
                }
                postResult(requestId, out.toString())
            } catch (e: Exception) {
                Logger.w(TAG, "listImagesInDirectory failed: ${e.message}")
                postResult(requestId, "[]")
            }
        }
    }

    /**
     * 该 URI 是否允许被 readImageUriAsync 读取。
     * 唯一合法来源是 listImagesInDirectory 列出的文件, 而它只接受 pickImageDirectory
     * 授权过的 tree —— 所以这里做前缀匹配即可。
     */
    private fun isUriReadable(uriStr: String): Boolean {
        if (uriStr.isBlank()) return false
        if (grantedTrees.isEmpty()) return false
        val uri = runCatching { Uri.parse(uriStr) }.getOrNull() ?: return false
        // 只接受 content:// 或 file://, 且必须是已授权 tree 下的文档
        val scheme = uri.scheme ?: return false
        if (scheme != "content") return false
        val docId = runCatching {
            android.provider.DocumentsContract.getDocumentId(uri)
        }.getOrNull()
        if (docId.isNullOrBlank()) return false
        // tree id 是 document id 的前缀(子文件 id 形如 "primary:DCIM/xxx.jpg",
        // tree id 形如 "primary:DCIM"), 逐个已授权 tree 比对。
        // 集合 = 本会话 pickImageDirectory 记录的 + 系统持久授权(重启后仍在, 不依赖内存态)
        val allTrees = grantedTrees +
            activity.contentResolver.persistedUriPermissions.map { it.uri.toString() }
        return allTrees.any { treeStr ->
            val treeId = runCatching {
                android.provider.DocumentsContract.getTreeDocumentId(Uri.parse(treeStr))
            }.getOrNull()
            !treeId.isNullOrBlank() && (docId == treeId || docId.startsWith("$treeId/"))
        }
    }

    /** 按 uri 读一张图, 返回 dataURL(供 JS 侧缩略图/参考图使用)。 */
    @JavascriptInterface
    fun readImageUriAsync(requestId: String, uriStr: String) {
        // 只允许读两类内容: (1) 用户在本会话里通过 pickImageDirectory 授权过的 tree 下文件;
        // (2) 应用自己的 file provider 目录(SAF 选图后由系统给的临时读权限也在此列)。
        // 其余一律拒绝 —— 见 grantedTrees 字段上的说明。
        if (!isUriReadable(uriStr)) {
            Logger.w(TAG, "readImageUriAsync 拒绝未授权 URI: ${uriStr.take(80)}")
            postResult(requestId, JSONObject.quote(""))
            return
        }
        submitIo(requestId) {
            val url = try {
                val uri = Uri.parse(uriStr)
                val bytes = activity.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                if (bytes == null || bytes.isEmpty()) {
                    ""
                } else {
                    // 超过 10MB 直接拒绝: 参考图上限就是这个量级, 读进来也没用
                    if (bytes.size > 10 * 1024 * 1024) { "" }
                    else {
                        val mime = activity.contentResolver.getType(uri) ?: "image/png"
                        "data:$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
                    }
                }
            } catch (e: Exception) {
                Logger.w(TAG, "readImageUriAsync failed: ${e.message}")
                ""
            }
            postResult(requestId, JSONObject.quote(url))
        }
    }

    @JavascriptInterface
    fun saveImageFromUrl(imageUrl: String, filename: String): Boolean {
        return try {
            val bytes = downloadBytes(imageUrl)
            // 同样直接写原始字节(URL 上的图本身就是完整编码), mime 按文件名推断
            val mime = mimeOf(File(filename))
            val saved = saveBytesToMediaStore(bytes, filename, mime)
            if (saved) { Logger.i(TAG, "Image saved to gallery: $filename ($mime, ${bytes.size}B)"); true }
            else { saveToAppDir(bytes, filename) != null }
        } catch (e: Exception) {
            Log.e(TAG, "saveImageFromUrl failed", e)
            false
        }
    }

    /** 异步版保存 URL 图片: 同步版在 @JavascriptInterface 里整段下载, 大图会冻结 JS 线程 */
    @JavascriptInterface
    fun saveImageFromUrlAsync(requestId: String, imageUrl: String, filename: String) {
        submitIo(requestId) {
            val ok = try {
                val bytes = downloadBytes(imageUrl)
                val mime = mimeOf(File(filename))
                val saved = saveBytesToMediaStore(bytes, filename, mime)
                if (saved) { Logger.i(TAG, "Image saved to gallery: $filename ($mime, ${bytes.size}B)"); true }
                else saveToAppDir(bytes, filename) != null
            } catch (e: Exception) {
                Log.e(TAG, "saveImageFromUrlAsync failed", e)
                false
            }
            postResult(requestId, JSONObject().apply { put("result", ok) }.toString())
        }
    }

    /** 保存 URL 视频到相册 (MediaStore.Video, MP4) */
    @JavascriptInterface
    fun saveVideoFromUrl(videoUrl: String, filename: String): Boolean {
        return try {
            val bytes = downloadBytes(videoUrl)
            saveVideoToMediaStore(bytes, filename)
        } catch (e: Exception) {
            Log.e(TAG, "saveVideoFromUrl failed", e)
            false
        }
    }

    /** 异步版视频保存到相册。同步版在 @JavascriptInterface 里整段下载 10MB+ 视频,
     *  会冻结 WebView 的 JS 线程数分钟 → 全界面按钮失灵 → 系统弹 ANR。 */
    @JavascriptInterface
    fun saveVideoFromUrlAsync(requestId: String, videoUrl: String, filename: String) {
        submitIo(requestId) {
            try {
                val bytes = downloadBytes(videoUrl)
                val ok = saveVideoToMediaStore(bytes, filename)
                postResult(requestId, JSONObject().apply { put("result", ok) }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "saveVideoFromUrlAsync failed", e)
                postError(requestId, e.message ?: "video save error")
            }
        }
    }

    /** 下载 URL 视频到应用私有目录 (避免外链过期), 返回绝对路径 */
    @JavascriptInterface
    fun saveVideoToPrivateDir(videoUrl: String, filename: String): String {
        return try {
            val bytes = downloadBytes(videoUrl)
            val file = saveToAppDir(bytes, filename) ?: return ""
            Logger.i(TAG, "视频落盘: ${file.absolutePath} bytes=${bytes.size}")
            file.absolutePath
        } catch (e: Exception) {
            Log.e(TAG, "saveVideoToPrivateDir failed", e)
            ""
        }
    }

    /** 异步版视频落盘。上面的同步版会被 JS 用 bridgeInvoke(requestId, ...) 调用 ——
     *  那会让 WebView 多传一个 requestId 参数并期待 postResult 回调, 而同步版从不回调,
     *  导致 Promise 只能等 60s 超时 reject, 视频 savedPath 恒为空(外链过期后视频彻底丢失)。 */
    @JavascriptInterface
    fun saveVideoToPrivateDirAsync(requestId: String, videoUrl: String, filename: String) {
        submitIo(requestId) {
            try {
                val bytes = downloadBytes(videoUrl)
                val file = saveToAppDir(bytes, filename)
                val result = if (file != null) {
                    Logger.i(TAG, "视频落盘(async): ${file.absolutePath} bytes=${bytes.size}")
                    file.absolutePath
                } else ""
                postResult(requestId, JSONObject().apply { put("result", result) }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "saveVideoToPrivateDirAsync failed", e)
                postError(requestId, e.message ?: "video save error")
            }
        }
    }

    private fun saveVideoToMediaStore(bytes: ByteArray, filename: String): Boolean {
        return try {
            val outputDir = prefs.getString("save_dir", defaultSaveDir) ?: defaultSaveDir
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, filename)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Video.Media.RELATIVE_PATH, outputDir)
                    put(MediaStore.Video.Media.IS_PENDING, 1)
                }
            }
            val resolver = activity.contentResolver
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return false
            try {
                resolver.openOutputStream(uri)?.use { os -> os.write(bytes) } ?: throw Exception("openOutputStream null")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.clear()
                    values.put(MediaStore.Video.Media.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                }
                true
            } catch (e: Exception) {
                // 写入失败必须删掉刚才 insert 的 pending 条目, 否则图库里留一条永不显示的孤儿(占空间且用户删不掉)
                runCatching { resolver.delete(uri, null, null) }
                throw e
            }
        } catch (e: Exception) {
            Log.e(TAG, "MediaStore video save failed", e)
            false
        }
    }

    // 下载图片二进制 (保存到目录用)
    private fun downloadBytes(url: String): ByteArray {
        assertHttpUrl(url)
        val client = getOkHttpClient().newBuilder()
            .readTimeout(3, TimeUnit.MINUTES)   // 大图/视频下载需要独立的长读超时
            .build()
        val request = Request.Builder().url(url).build()
        // use{} 确保 Response 关闭, 否则连接池泄漏(多次保存后 OkHttp 连接耗尽)
        return client.newCall(request).execute().use { resp ->
            if (!resp.isSuccessful) throw Exception("HTTP ${resp.code}")
            resp.body?.bytes() ?: throw Exception("Empty response")
        }
    }

    @JavascriptInterface
    fun vibrate(durationMs: Long) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = activity.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.vibrate(
                    VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
                )
            } else {
                @Suppress("DEPRECATION")
                val v = activity.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                v?.vibrate(VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE))
            }
        } catch (_: Exception) { }
    }

    @JavascriptInterface
    fun openImagePicker() {
        activity.runOnUiThread {
            webView.evaluateJavascript("window._nativeBridge.openPicker()", null)
        }
    }

    // --- Internal helpers ---

    // 必须复用同一个 client: 每次 new 一个都会带独立 ConnectionPool + Dispatcher 线程池,
    // 旧 client 不会被回收 -> 生成/轮询频繁发起请求时线程与连接持续泄漏
    @Volatile private var sharedClient: OkHttpClient? = null
    private fun getOkHttpClient(): OkHttpClient {
        sharedClient?.let { return it }
        return synchronized(this) {
            sharedClient ?: OkHttpClient.Builder()
                .connectTimeout(30, TimeUnit.SECONDS)
                .readTimeout(3, TimeUnit.MINUTES)
                .writeTimeout(30, TimeUnit.MINUTES)
                .build()
                .also { sharedClient = it }
        }
    }


    private fun saveToAppDir(bytes: ByteArray, filename: String): File? {
        return try {
            val dir = File(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "GPTImageStudio")
            dir.mkdirs()
            val file = File(dir, safeFileName(filename))
            FileOutputStream(file).use { it.write(bytes) }
            file
        } catch (e: Exception) {
            Log.e(TAG, "App dir save failed", e)
            null
        }
    }


    // ===== 删除落盘文件(用户删除历史时) =====
    @JavascriptInterface
    fun deleteSavedFile(path: String): Boolean {
        if (!isSafeAppFilePath(path)) {
            Logger.w(TAG, "拒绝删除非应用目录文件: $path")
            return false
        }
        return try {
            val f = File(path)
            if (f.exists()) { f.delete(); true } else false
        } catch (e: Exception) {
            Log.e(TAG, "deleteSavedFile failed", e)
            false
        }
    }

    /** 按扩展名推断 mime: 落盘扩展名来自用户选择的格式(jpeg/webp/mp4), 一律当 png 会让历史页裂图 */
    private fun mimeOf(file: File): String = when (file.extension.lowercase()) {
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "mp4" -> "video/mp4"
        "webm" -> "video/webm"
        else -> "image/png"
    }

    // ===== 落盘/读图桥 =====
    fun release() {
        released = true   // 先置位: 之后任何 postResult/postError 直接丢弃, 不再碰已销毁的 WebView
        activeCalls.values.forEach { runCatching { it.cancel() } }
        activeCalls.clear()
        // shutdown 而非 shutdownNow: 让已排队的落盘任务跑完(避免生成图不落盘)。
        // 不在主线程 awaitTermination —— onDestroy 阻塞会造成 ANR, 任务完成时 postResult 已被 released 丢弃。
        fileIo.shutdown()
        networkIo.shutdown()
        // backPressedCallback 是 runOnUiThread + evaluateJavascript 的回调; WebView 已销毁时
        // 评做回调不会触发, 不清空会残留一个持有旧 Activity 的闭包
        backPressedCallback = null
        // OkHttp 的 ConnectionPool 与 Dispatcher 线程池同样需要回收: 单例不 shutdown 会
        // 跨越 Activity 重建一直存活(连接池里的 socket + 空闲线程都算泄漏)
        runCatching {
            sharedClient?.dispatcher?.executorService?.shutdown()
            sharedClient?.connectionPool?.evictAll()
        }
        sharedClient = null
    }

    // ===== 异步落盘/读图桥 (大 base64/大文件走后台线程, 避免同步桥阻塞 JS 主线程) =====
    @JavascriptInterface
    fun saveToPrivateDirAsync(requestId: String, base64Data: String, filename: String) {
        submitIo(requestId) {
            try {
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                val file = saveToAppDir(bytes, filename)
                val result = if (file != null) {
                    Logger.i(TAG, "私有目录落盘(async): ${file.absolutePath}")
                    file.absolutePath
                } else ""
                postResult(requestId, JSONObject().apply { put("result", result) }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "saveToPrivateDirAsync failed", e)
                postError(requestId, e.message ?: "save error")
            }
        }
    }

    @JavascriptInterface
    fun readSavedFileAsync(requestId: String, path: String) {
        submitIo(requestId) {
            try {
                if (!isSafeAppFilePath(path)) {
                    Logger.w(TAG, "拒绝读取非应用目录文件: $path")
                    postResult(requestId, JSONObject().apply { put("result", "") }.toString())
                    return@submitIo
                }
                val f = File(path)
                if (!f.exists()) {
                    postResult(requestId, JSONObject().apply { put("result", "") }.toString())
                    return@submitIo
                }
                val bytes = f.readBytes()
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                Logger.i(TAG, "readSavedFileAsync: ${f.absolutePath} bytes=${bytes.size}")
                postResult(requestId, JSONObject().apply { put("result", "data:${mimeOf(f)};base64,$b64") }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "readSavedFileAsync failed", e)
                postError(requestId, e.message ?: "read error")
            }
        }
    }

    // ===== 保存到指定目录 (BBDown 方式: 直接 File 写) =====
    private val defaultSaveDir = "Pictures/GPTImageStudio"

    /** 规范化保存目录: 有权限用公共路径, 否则回退应用私有目录 */
    private fun normalizeSaveDir(path: String?): File {
        val clean = path?.trim()?.trimStart('/') ?: return defaultSaveDirFile()
        // 路径穿越防护: 只做 trimStart('/') 是不够的 —— "Pictures/../../../data/data/x"
        // 能通过下面的前缀白名单, 之后 File(root, clean) 会跳出目标根目录写到任意位置。
        // 逐段过滤: 丢弃空段与 "." 段, 出现 ".." 直接拒绝(回退默认目录)。
        if (clean.split('/').any { it == ".." }) {
            Log.w(TAG, "拒绝含 .. 的保存路径: $clean")
            return defaultSaveDirFile()
        }
        val norm = clean.split('/').filter { it.isNotEmpty() && it != "." }.joinToString("/")
        if (norm.isEmpty()) return defaultSaveDirFile()

        val isPublic = norm.startsWith("Download/") || norm.startsWith("Pictures/") || norm.startsWith("DCIM/")
            || norm.startsWith("Music/") || norm.startsWith("Movies/") || norm.startsWith("Documents/")
        val root = if (isPublic) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
                Log.w(TAG, "公共存储未授权, 回退应用私有目录: $norm")
                return defaultSaveDirFile()
            }
            Environment.getExternalStorageDirectory()
        } else {
            activity.getExternalFilesDir(null) ?: return defaultSaveDirFile()
        }
        val f = File(root, norm)
        // 二次校验: 规范化后必须仍在 root 之内(防符号链接/异常段绕过)
        return try {
            val rootCanon = root.canonicalFile
            val fCanon = f.canonicalFile
            if (!fCanon.path.startsWith(rootCanon.path + File.separator) && fCanon.path != rootCanon.path) {
                Log.w(TAG, "保存路径越界, 回退默认目录: $norm")
                defaultSaveDirFile()
            } else {
                fCanon.mkdirs()
                fCanon
            }
        } catch (e: Exception) {
            Log.w(TAG, "保存路径解析失败, 回退默认目录: ${e.message}")
            defaultSaveDirFile()
        }
    }

    /**
     * 网络 URL 守卫: 只允许 http/https。
     * 原来 httpRequest / downloadBytes 直接用 JS 传来的 url 建请求, file:// content:// intent://
     * 等 scheme 会交给 OkHttp/系统处理(部分会抛异常暴露路径, 部分有额外语义), 统一挡在入口。
     */
    private fun assertHttpUrl(url: String) {
        val u = url.trim()
        if (!u.startsWith("http://", true) && !u.startsWith("https://", true)) {
            throw IllegalArgumentException("仅支持 http/https 地址: " + u.take(80))
        }
    }

    /**
     * 读/删文件的路径守卫。
     * deleteSavedFile / readSavedFileAsync 原来接受任意绝对路径 —— 只要 JS 侧有一处注入
     * (本项目已知有多个注入面), 就能读走应用私有配置(key/目录), 甚至删掉任意可写文件。
     * 只允许应用私有图片目录与相册缓存目录下的文件。
     */
    private fun isSafeAppFilePath(path: String?): Boolean {
        if (path.isNullOrBlank()) return false
        return try {
            val f = File(path).canonicalFile
            val roots = listOfNotNull(
                File(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "GPTImageStudio"),
                activity.getExternalFilesDir(null)?.resolve("GPTImageStudio"),
                activity.cacheDir
            ).mapNotNull { runCatching { it.canonicalFile }.getOrNull() }
            roots.any { r -> f.path == r.path || f.path.startsWith(r.path + File.separator) }
        } catch (e: Exception) {
            false
        }
    }

    /**
     * 文件名净化: filename 来自 JS, 含 "/" 或 ".." 时 File(dir, filename) 会跳出目标目录
     * (例如 filename="../../shared_prefs/x.xml" 能覆盖应用私有配置)。
     * 只保留最后一段并去掉危险字符。
     */
    private fun safeFileName(name: String?): String {
        val raw = (name ?: "").trim().substringAfterLast('/').substringAfterLast('\\')
        val cleaned = raw.replace(Regex("[\u0000-\u001f]"), "").trim()
        if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") {
            return "GPTImage_" + System.currentTimeMillis() + ".png"
        }
        return cleaned
    }

    private fun defaultSaveDirFile(): File {
        val f = File(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "GPTImageStudio")
        f.mkdirs()
        return f
    }

    // ===== 所有文件访问权限 (公共目录保存需要, 对齐 BBDownAndroid) =====
    @JavascriptInterface
    fun hasAllFilesAccess(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()
    }

    /** 跳转系统"所有文件访问"授权设置页 */
    @JavascriptInterface
    fun requestAllFilesAccess() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                // Android 11+: 打开"所有文件访问"授权页(需 FLAG_ACTIVITY_NEW_TASK, 对齐 BBDown)
                val intent = android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    android.net.Uri.parse("package:" + activity.packageName)
                )
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(intent)
            } else {
                // Android 10及以下: 运行时申请写权限
                val perm = android.Manifest.permission.WRITE_EXTERNAL_STORAGE
                if (activity.checkSelfPermission(perm) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    androidx.core.app.ActivityCompat.requestPermissions(activity, arrayOf(perm), 1001)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "requestAllFilesAccess failed: ${e.message}")
            try {
                // 某些定制ROM不支持带 package 的跳转, 回退到通用授权页
                val intent = android.content.Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(intent)
            } catch (e2: Exception) { Log.e(TAG, "fallback failed: ${e2.message}") }
        }
    }

    /** 版本号从 BuildConfig 读: 避免 build.gradle 与关于页文案长期不同步(曾出现 1.0.0 vs 1.1.0) */
    @JavascriptInterface
    fun getAppVersion(): String {
        return try {
            val pm = activity.packageManager
            val info = pm.getPackageInfo(activity.packageName, 0)
            (info.versionName ?: "") + " (" + (if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()) + ")"
        } catch (e: Exception) { "" }
    }

    @JavascriptInterface
    fun getSaveDir(): String {
        return prefs.getString("save_dir", defaultSaveDir) ?: defaultSaveDir
    }

    @JavascriptInterface
    fun setSaveDir(path: String) {
        val clean = path.trim().trimStart('/')
        // 与 normalizeSaveDir 保持同一套规则: 含 .. 的路径直接丢弃(否则会在设置页显示一个
        // 永远无法使用的路径, 用户以为是保存失败)
        val ok = clean.isNotBlank() && clean.split('/').none { it == ".." }
        prefs.edit().putString("save_dir", if (ok) clean else defaultSaveDir).apply()
    }

    /** 导出文本文件(历史/焚决 JSON)。WebView 里 <a download> + blob 在 file:// 下不会真正下载,
     *  必须由原生落盘。返回保存成功后的绝对路径, 失败返回空串。
     *  优先 Download 目录(用户能找到), 无权限时退回应用私有 files 目录。 */
    @JavascriptInterface
    fun exportTextFile(filename: String, content: String, mime: String): String {
        return try {
            val safeName = filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
            // 优先下载目录
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { "application/json" })
                    put(MediaStore.Downloads.RELATIVE_PATH, "Download")
                }
                val uri = activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    activity.contentResolver.openOutputStream(uri)?.use { it.write(content.toByteArray()) }
                    Logger.i(TAG, "导出文件: Download/$safeName")
                    return "Download/$safeName"
                }
            }
            val dir = File(activity.getExternalFilesDir(null), "export").apply { mkdirs() }
            val f = File(dir, safeName)
            f.writeText(content)
            Logger.i(TAG, "导出文件(私有): ${f.absolutePath}")
            f.absolutePath
        } catch (e: Exception) {
            Log.e(TAG, "exportTextFile failed", e)
            ""
        }
    }

    /** 保存 base64 到指定目录 (用户选择的输出目录) */
    @JavascriptInterface
    fun saveToDir(base64Data: String, filename: String, dir: String): Boolean {
        return try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            val target = normalizeSaveDir(dir)
            target.mkdirs()
            val file = File(target, safeFileName(filename))
            FileOutputStream(file).use { it.write(bytes) }
            Log.i(TAG, "Saved to dir: ${file.absolutePath}")
            true
        } catch (e: Exception) {
            Log.e(TAG, "saveToDir failed", e)
            false
        }
    }

    /** 异步版: 保存 URL(图或视频)到指定目录。同步版会让 JS 线程整段等下载完成。 */
    @JavascriptInterface
    fun saveUrlToDirAsync(requestId: String, imageUrl: String, filename: String, dir: String) {
        submitIo(requestId) {
            try {
                val bytes = downloadBytes(imageUrl)
                val target = normalizeSaveDir(dir)
                target.mkdirs()
                val file = File(target, safeFileName(filename))
                FileOutputStream(file).use { it.write(bytes) }
                Logger.i(TAG, "已保存到目录(async): ${file.absolutePath} ${bytes.size}B")
                postResult(requestId, JSONObject().apply { put("result", true) }.toString())
            } catch (e: Exception) {
                Log.e(TAG, "saveUrlToDirAsync failed", e)
                postError(requestId, e.message ?: "save dir error")
            }
        }
    }

    /** 保存 URL 图片到指定目录 */
    @JavascriptInterface
    fun saveUrlToDir(imageUrl: String, filename: String, dir: String): Boolean {
        return try {
            val bytes = downloadBytes(imageUrl)
            val target = normalizeSaveDir(dir)
            target.mkdirs()
            val file = File(target, safeFileName(filename))
            FileOutputStream(file).use { it.write(bytes) }
            true
        } catch (e: Exception) {
            Log.e(TAG, "saveUrlToDir failed", e)
            false
        }
    }

    private fun postResult(requestId: String, data: String) {
        if (released) return
        // data 可能是任意 API 响应体(含 U+2028/U+2029/裸换行/引号), 直接拼进 JS 会语法报错并使回调静默丢失
        // → 用 JSONObject.quote 生成合法 JS 字符串字面量, 由 JS 侧 JSON.parse
        val jsArg = org.json.JSONObject.quote(data)
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window._nativeBridge.onResult('$requestId', $jsArg)", null
            )
        }
    }

    private fun postError(requestId: String, message: String) {
        if (released) return
        // 同 postResult: 手写转义漏 \r/\t/U+2028, 上游错误体原样透传时会让 evaluateJavascript 语法报错,
        // 导致 Promise 永不 reject(只能等超时)
        val jsArg = org.json.JSONObject.quote(message)
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window._nativeBridge.onError('$requestId', $jsArg)", null
            )
        }
    }




    private fun postCallback(method: String, arg: String) {
        webView.evaluateJavascript("window._nativeBridge.$method($arg)", null)
    }

    // 读取焚决预设数据 (JSON, 独立于 JS 代码)
    @JavascriptInterface
    fun loadFenjuePresets(): String {
        try {
            val input = activity.assets.open("fenjue.json")
            val bytes = input.readBytes()
            input.close()
            return String(bytes, Charsets.UTF_8)
        } catch (e: Exception) {
            Log.e(TAG, "loadFenjuePresets failed: ${e.message}")
            return "[]"
        }
    }

    // 复制文本到系统剪贴板 (可靠, 替代 navigator.clipboard)
    // ===== 返回键: 由 JS 决定是否消费(关闭浮层/抽屉/画布等) =====
    @Volatile private var backPressedCallback: ((Boolean) -> Unit)? = null

    /** JS 侧(window.handleBackPress)返回 true 表示已消费(关闭了某个浮层) */
    fun requestBackPress(onHandled: (Boolean) -> Unit) {
        backPressedCallback = onHandled
        activity.runOnUiThread {
            webView.evaluateJavascript("(function(){try{return !!(window.handleBackPress&&window.handleBackPress());}catch(e){return false;}})()") { raw ->
                val handled = raw == "true"
                backPressedCallback = null
                onHandled(handled)
            }
        }
    }

    @JavascriptInterface
    fun copyToClipboard(text: String): Boolean {
        return try {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            cm.setPrimaryClip(android.content.ClipData.newPlainText("gptimage", text))
            true
        } catch (e: Exception) {
            Log.e(TAG, "copyToClipboard failed: ${e.message}")
            false
        }
    }

    /** 复制 base64 图片到系统剪贴板。WebView 是 file:// 来源(非安全上下文),
     *  navigator.clipboard.write(图片) 必然失败, 只能走原生。 */
    @JavascriptInterface
    fun copyImageToClipboard(base64Data: String, mime: String): Boolean {
        return try {
            copyBytesToClipboard(Base64.decode(base64Data, Base64.DEFAULT), mime)
        } catch (e: Exception) {
            Log.e(TAG, "copyImageToClipboard failed", e)
            false
        }
    }

    /** 异步版: 同步下载大图再复制会冻结 JS 线程 */
    @JavascriptInterface
    fun copyImageFromUrlToClipboardAsync(requestId: String, imageUrl: String, mime: String) {
        submitIo(requestId) {
            val ok = try { copyBytesToClipboard(downloadBytes(imageUrl), mime) }
                     catch (e: Exception) { Log.e(TAG, "copyImageFromUrlToClipboardAsync failed", e); false }
            postResult(requestId, JSONObject().apply { put("result", ok) }.toString())
        }
    }

    /** 从远程 URL 复制图片到剪贴板: WebView(file://) 里 fetch 跨域必失败, 只能原生下载后复制 */
    @JavascriptInterface
    fun copyImageFromUrlToClipboard(imageUrl: String, mime: String): Boolean {
        return try {
            copyBytesToClipboard(downloadBytes(imageUrl), mime)
        } catch (e: Exception) {
            Log.e(TAG, "copyImageFromUrlToClipboard failed", e)
            false
        }
    }

    /** 落 cache 目录 → FileProvider content:// → ClipData.newUri */
    private fun copyBytesToClipboard(bytes: ByteArray, mime: String): Boolean {
        val dir = File(activity.cacheDir, "clipboard").apply { mkdirs() }
        val ext = when (mime) { "image/jpeg" -> "jpg"; "image/webp" -> "webp"; "image/gif" -> "gif" else -> "png" }
        val f = File(dir, "clip_${System.currentTimeMillis()}.$ext")
        // 清掉 60s 前的临时图, 避免 cache 目录堆积
        dir.listFiles()?.forEach { old -> if (old != f && System.currentTimeMillis() - old.lastModified() > 60_000) runCatching { old.delete() } }
        f.writeBytes(bytes)
        val uri = androidx.core.content.FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", f)
        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newUri(activity.contentResolver, "image", uri))
        Logger.i(TAG, "图片已复制到剪贴板: ${f.name} ${bytes.size}B")
        return true
    }

    // 调试服务器开关
    @JavascriptInterface
    fun setDebugServer(on: Boolean) {
        if (on) DebugServer.start(activity, webView) else DebugServer.stop()
        Logger.i(TAG, "DebugServer " + if (on) "开启" else "关闭")
    }

    @JavascriptInterface
    fun isDebugServerRunning(): Boolean = DebugServer.isRunning()

    @JavascriptInterface
    fun getDebugServerUrl(): String = DebugServer.getUrl()

    // JS 日志桥: 让 JS 侧的关键日志写入 Logger(DebugServer 可读)
    // msg 必须截断: JS 侧偶发把整个响应体/状态对象塞进来, 单条几 MB 会同时撑大
    // 内存里的日志队列(1000 条)与当天日志文件, 也会让 DebugServer 的 /logs 响应爆掉
    @JavascriptInterface
    fun log(level: String, tag: String, msg: String) {
        val text = if (msg.length > 2000) msg.substring(0, 2000) + "…[截断 ${msg.length - 2000} 字符]" else msg
        when (level) {
            "E" -> Logger.e(tag, text)
            "W" -> Logger.w(tag, text)
            "D" -> Logger.d(tag, text)
            else -> Logger.i(tag, text)
        }
    }

    // 获取日志文本(日志页面用)
    @JavascriptInterface
    fun getDebugLogs(): String = Logger.dump()

    @JavascriptInterface
    fun clearDebugLogs(): Boolean {
        Logger.clear(); return true
    }

    /** 开始/结束生成时的后台保活。text 显示在通知栏, 让用户切后台也知道任务还在跑。 */
    @JavascriptInterface
    fun startKeepAlive(text: String) {
        KeepAliveService.start(activity, text.ifBlank { "正在生成…" })
    }

    @JavascriptInterface
    fun stopKeepAlive() {
        KeepAliveService.stop(activity)
    }

    @JavascriptInterface
    fun isKeepAliveRunning(): Boolean = KeepAliveService.running
}
