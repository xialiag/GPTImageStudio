package com.gptimage.studio

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLDecoder
import kotlin.concurrent.thread

/**
 * 本地调试服务器: 同一 WiFi 下浏览器访问 http://<手机IP>:19866/ 实时查看运行日志。
 *  - /json          状态 JSON
 *  - /logs?tail=N   最近 N 条日志(JSON)
 *  - /logs?after=S  增量日志(S 之后)
 *  - /logs?clear=1  清空日志
 *  - /              HTML 页面(自动刷新)
 */
object DebugServer {
    // 19864 被 DDTVAndroid 占用、19865 被 BBDownAndroid 占用 → 本项目用 19866, 避免同机多 app 抢端口
    private const val PORT = 19866
    @Volatile private var running = false
    private var serverSocket: ServerSocket? = null
    @Volatile private var acceptThread: Thread? = null

    private val startLock = Any()

    @Volatile private var webViewRef: android.webkit.WebView? = null

    fun start(context: android.content.Context, webView: android.webkit.WebView) {
        // release 版不启动: 日志里有 prompt / API 响应片段 / 图片 base64 片段,
        // 局域网内任何设备都能直接 GET /logs 拿到。调试能力只给 debug 包。
        if (!BuildConfig.DEBUG) return
        webViewRef = webView
        // 幂等: Activity 重建/重复调用会再进来, 旧实现在后台线程里才置 running,
        // 检查与置位之间有窗口 → 两次 start 抢同一端口 (EADDRINUSE)
        synchronized(startLock) {
            if (running) return
            running = true // 先占位, 避免并发重入
        }
        Logger.init(context.getExternalFilesDir(null)?.resolve("logs"))
        acceptThread = thread(isDaemon = true, name = "DebugServer") {
            try {
                val ss = ServerSocket()
                ss.reuseAddress = true
                ss.bind(java.net.InetSocketAddress(PORT))
                serverSocket = ss
                Logger.i("DebugServer", "启动于 http://${getIp()}:$PORT/")
                // 每连接一个线程且无上限: 连续发几十个 /eval(每个最多阻塞 5s)就会把
                // 进程线程数拉满, 新建线程时 ART 的栈保护页安装失败 → 整个进程 SIGSEGV,
                // 表现为"app 莫名其妙被杀"。改成固定小池 + 有界队列, 超出的连接直接关掉。
                val worker = java.util.concurrent.ThreadPoolExecutor(
                    2, 2, 30, java.util.concurrent.TimeUnit.SECONDS,
                    java.util.concurrent.LinkedBlockingQueue<Runnable>(8),
                    { r -> Thread(r, "dbgsrv-conn").apply { isDaemon = true } },
                    java.util.concurrent.ThreadPoolExecutor.DiscardPolicy()
                )
                try {
                    while (running) {
                        try {
                            val sock = ss.accept()
                            try {
                                worker.execute { handle(sock) }
                            } catch (e: Exception) {
                                runCatching { sock.close() }
                            }
                        } catch (e: Exception) {
                            if (running) Logger.w("DebugServer", "accept: ${e.message}")
                        }
                    }
                } finally {
                    worker.shutdownNow()
                }
            } catch (e: Exception) {
                synchronized(startLock) { running = false; serverSocket = null }
                Logger.e("DebugServer", "start: ${e.message}")
            }
        }
    }

    fun stop() {
        // 别长期持有 Activity 的 WebView(它持有 Activity 引用, 配置变更/销毁时会泄漏)
        webViewRef = null
        val ss = synchronized(startLock) {
            running = false
            val s = serverSocket
            serverSocket = null
            s
        }
        runCatching { ss?.close() }
        // 等 accept 线程真正退出再返回: 否则紧接着的 start() 可能 bind 到尚未释放的端口(EADDRINUSE)
        runCatching { acceptThread?.join(500) }
        acceptThread = null
    }

    fun isRunning(): Boolean = running

    private fun handle(sock: java.net.Socket) {
        try {
            sock.soTimeout = 3000
            val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
            val requestLine = reader.readLine() ?: return
            // 读掉剩余请求头直到空行
            while (true) {
                val h = reader.readLine() ?: break
                if (h.isEmpty()) break
            }
            val (path, query) = parseRequest(requestLine)
            val body = when {
                path == "/json" -> statusJson()
                path == "/logs" -> logsJson(query)
                // 真机 DOM/状态诊断: 在 WebView 主线程执行一段 JS 并把结果原样返回。
                // 只在不方便的场合用(UI 自动化点不到、需要看闭包内部状态);
                // release 版进不来(上面的 BuildConfig.DEBUG 门禁)。
                // 同时接受 code / js: 两个客户端参数名历史上不一致, 只认一个会让另一方静默拿到空串
                path == "/eval" -> evalScript(query["code"] ?: query["js"] ?: "")
                else -> statusHtml(query)
            }
            val ct = if (path == "/logs" && !query.containsKey("view")) "application/json" else "text/html"
            val bodyBytes = body.toByteArray()   // 只编码一次: /logs?tail=1000 可达 2MB, 双份拷贝明显
            val out = sock.getOutputStream()
            // 不设 Access-Control-Allow-Origin: *  —— 之前任意网页都能跨域读走本机日志
            // (日志里常有 API Key 片段、prompt、图片 base64), 也对局域网内其它设备完全开放。
            // 调试用 curl / 浏览器直接打开不受影响(同源不需要 CORS)。
            val headerBytes = ("HTTP/1.1 200 OK\r\nContent-Type: $ct; charset=utf-8\r\n" +
                "Cache-Control: no-store\r\nContent-Length: ${bodyBytes.size}\r\n" +
                "Connection: close\r\n\r\n").toByteArray()
            out.write(headerBytes)
            out.write(bodyBytes)
            out.flush()
        } catch (e: Exception) {
            Logger.w("DebugServer", "handle: ${e.message}")
        } finally {
            runCatching { sock.close() }
        }
    }

    /** 在 WebView 主线程执行 JS 并同步等待结果(最多 5s)。返回值是 JSON 编码后的结果。 */
    private fun evalScript(code: String): String {
        if (code.isBlank()) return JSONObject.quote("")
        val wv = webViewRef ?: return JSONObject.quote("no webview")
        val latch = java.util.concurrent.CountDownLatch(1)
        val out = java.util.concurrent.atomic.AtomicReference("null")
        wv.post {
            try {
                wv.evaluateJavascript(code) { r ->
                    out.set(r ?: "null")
                    latch.countDown()
                }
            } catch (e: Exception) {
                out.set(JSONObject.quote("eval error: " + (e.message ?: "")))
                latch.countDown()
            }
        }
        if (!latch.await(2500, java.util.concurrent.TimeUnit.MILLISECONDS)) return JSONObject.quote("timeout")
        return out.get()
    }

    fun parseRequest(line: String): Pair<String, Map<String, String>> {
        val parts = line.split(" ")
        if (parts.size < 2) return "/" to emptyMap()
        val target = parts[1]
        val path = target.substringBefore('?')
        val q = target.substringAfter('?', "")
        val params = q.split("&").filter { it.contains("=") }.associate {
            val kv = it.split("=", limit = 2)
            URLDecoder.decode(kv[0], "UTF-8") to URLDecoder.decode(kv[1], "UTF-8")
        }
        return path to params
    }

    private fun statusJson(): String {
        val o = JSONObject()
        o.put("ok", true)
        o.put("running", running)
        o.put("logs", Logger.recent(100).map { it.toString() })
        return o.toString()
    }

    /** 清空类操作需要一个 token, 避免"随手打开一个网页就把日志清掉"(破坏取证) */
    private const val CLEAR_TOKEN = "gptimage-clear"

    private fun logsJson(query: Map<String, String>): String {
        if (query["clear"] == "1") {
            if (query["token"] != CLEAR_TOKEN) {
                return "[{\"seq\":0,\"t\":\"\",\"l\":\"E\",\"tag\":\"DebugServer\",\"m\":\"clear 需要 token 参数\"}]"
            }
            Logger.clear(); return "[]"
        }
        val tail = query["tail"]?.toIntOrNull() ?: 200
        val after = query["after"]?.toLongOrNull()
        val lines = if (after != null) Logger.after(after) else Logger.recent(tail)
        val arr = JSONArray()
        lines.forEach { arr.put(JSONObject().put("seq", it.seq).put("t", it.time).put("l", it.level).put("tag", it.tag).put("m", it.msg)) }
        return arr.toString()
    }

    private fun getIp(): String {
        return try {
            val interfaces = java.net.NetworkInterface.getNetworkInterfaces()
            while (interfaces.hasMoreElements()) {
                val addrs = interfaces.nextElement().inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement() as InetAddress
                    if (!addr.isLoopbackAddress && addr is java.net.Inet4Address) return addr.hostAddress
                }
            }
            "127.0.0.1"
        } catch (e: Exception) { "127.0.0.1" }
    }

    /** 完整访问地址, 供前端显示 */
    fun getUrl(): String = "http://${getIp()}:$PORT/"

    private fun statusHtml(query: Map<String, String>): String {
        val tail = query["tail"]?.toIntOrNull() ?: 200
        val logsHtml = Logger.recent(tail).joinToString("") { "<div class=\"lg\">${esc(it.toString())}</div>" }
        return """<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GPTImage Studio Debug</title><style>
body{background:#0e0a1a;color:#d4d0e0;font:13px/1.6 monospace;padding:16px;max-width:900px;margin:auto}
h1{color:#a78bfa;font-size:18px}.sub{color:#7a7290;font-size:12px;margin-bottom:12px}
.lg{white-space:pre-wrap;border-bottom:1px solid #2a2040;padding:2px 0}
.lg[data-l="E"]{color:#fb7185}.lg[data-l="W"]{color:#fbbf24}.lg[data-l="I"]{color:#6ee7a0}
a{color:#a78bfa}button{background:#a78bfa;color:#fff;border:0;padding:6px 12px;border-radius:6px;cursor:pointer}
</style></head><body>
<h1>GPTImage Studio 调试日志</h1>
<div class="sub">端口 ${PORT} · 自动每 2 秒刷新 · <a href="/json">/json</a> <a href="/logs?tail=$tail">/logs</a></div>
<button onclick="fetch('/logs?clear=1').then(()=>location.reload())">清空日志</button>
<div id="log">$logsHtml</div>
<script>
let seq=0;
async function pull(){try{const r=await fetch('/logs?after='+seq,'');const a=await r.json();for(const x of a){const d=document.createElement('div');d.className='lg';d.dataset.l=x.l;d.textContent='['+x.t+']['+x.l+']['+x.tag+'] '+x.m;document.getElementById('log').appendChild(d);if(x.seq>seq)seq=x.seq;}const l=document.getElementById('log');while(l.children.length>400)l.removeChild(l.firstChild);}catch(e){}}
pull();setInterval(pull,2000);
</script></body></html>"""
    }

    private fun esc(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
