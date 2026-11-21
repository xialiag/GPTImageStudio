package com.gptimage.studio

import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedDeque
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/** 一条带全局自增 seq 的日志(seq 供调试服务器增量拉取) */
data class LogLine(
    val seq: Long,
    val time: String,
    val level: String,
    val tag: String,
    val msg: String,
) {
    override fun toString(): String = "[$time][$level][$tag] $msg"
}

/**
 * 调试日志系统，记录应用运行日志，供 DebugServer 实时查看。
 * - 内存环形缓冲区(自动裁剪旧日志)
 * - 同时输出到 logcat 便于 adb 调试
 * - 自动落盘到日期文件(保留 7 天)
 */
object Logger {
    private val logs = ConcurrentLinkedDeque<LogLine>()
    private val seqGen = AtomicLong(1)
    private const val MAX_LOGS = 1000
    private const val QUEUE_CAPACITY = 4096
    private const val FLUSH_INTERVAL_MS = 200L
    private const val FLUSH_MAX_LINES = 200
    private val timeFormat = object : ThreadLocal<SimpleDateFormat>() {
        override fun initialValue() = SimpleDateFormat("HH:mm:ss.SSS", Locale.getDefault())
    }
    private val fileTimeFormat = object : ThreadLocal<SimpleDateFormat>() {
        override fun initialValue() = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.getDefault())
    }
    private val dayFormat = object : ThreadLocal<SimpleDateFormat>() {
        override fun initialValue() = SimpleDateFormat("yyyy-MM-dd", Locale.getDefault())
    }

    @Volatile private var logDir: File? = null
    private val fileLock = Any()

    // 异步落盘: 同步 appendText 每行都要 open/write/close 磁盘 IO, 历史页批量读图与 HTTP 日志
    // 叠加时会拖住调用线程(主线程)造成卡顿/ANR。改单消费者线程 + 批量 flush。
    private val writeQueue = LinkedBlockingQueue<String>(QUEUE_CAPACITY)
    @Volatile private var writer: Thread? = null

    /** 初始化日志目录(应用启动时调用; 清理 7 天前日志) */
    fun init(dir: File?) {
        if (dir == null) return
        try {
            dir.mkdirs()
            synchronized(fileLock) { logDir = dir }
            ensureWriter()
            val cutoff = System.currentTimeMillis() - 7L * 24 * 3600 * 1000
            Thread {
                dir.listFiles { f -> f.name.startsWith("debug_") && f.name.endsWith(".log") && f.lastModified() < cutoff }
                    ?.forEach { runCatching { it.delete() } }
            }.apply { isDaemon = true }.start()
        } catch (_: Exception) {}
    }

    fun d(tag: String, msg: String) = append("D", tag, msg, Log.DEBUG)
    fun i(tag: String, msg: String) = append("I", tag, msg, Log.INFO)
    fun w(tag: String, msg: String) = append("W", tag, msg, Log.WARN)
    fun e(tag: String, msg: String) = append("E", tag, msg, Log.ERROR)

    private fun append(level: String, tag: String, msg: String, lc: Int) {
        // 单条兜底截断: 1000 条 × 无上限的 msg 足以吃掉几十 MB 堆(JS 侧偶尔会把整个
        // 响应体/state 塞进日志), 也会让当天 log 文件暴涨
        val text = if (msg.length > 4000) msg.substring(0, 4000) + "…[截断 ${msg.length - 4000}]" else msg
        val line = LogLine(seqGen.getAndIncrement(), timeFormat.get().format(System.currentTimeMillis()), level, tag, text)
        logs.addLast(line)
        while (logs.size > MAX_LOGS) logs.pollFirst()
        Log.println(lc, "GPTImage/$tag", text)
        // 队列满时丢弃而非阻塞调用线程(日志绝不能拖慢 UI)。
        // 但必须计数并在恢复后补一条警告, 否则排障时会分不清"没发生"和"丢了"。
        if (logDir != null) {
            val ok = writeQueue.offer("${fileTimeFormat.get().format(System.currentTimeMillis())} [$line]\n")
            if (!ok) dropped.incrementAndGet()
        }
    }

    private val dropped = AtomicLong(0)

    /** 队列积压导致的丢弃条数(供 DebugServer / 设置页展示) */
    fun droppedCount(): Long = dropped.get()

    private fun ensureWriter() {
        if (writer != null) return
        synchronized(this) {
            if (writer != null) return
            val t = Thread({ drainLoop() }, "LoggerWriter")
            t.isDaemon = true
            t.start()
            writer = t
        }
    }

    private fun drainLoop() {
        val batch = ArrayList<String>(FLUSH_MAX_LINES)
        while (!Thread.currentThread().isInterrupted) {
            try {
                val first = writeQueue.poll(60, TimeUnit.SECONDS) ?: continue
                batch.add(first)
                val deadline = System.currentTimeMillis() + FLUSH_INTERVAL_MS
                while (batch.size < FLUSH_MAX_LINES) {
                    val remain = deadline - System.currentTimeMillis()
                    if (remain <= 0) break
                    val next = writeQueue.poll(remain, TimeUnit.MILLISECONDS) ?: break
                    batch.add(next)
                }
                flush(batch)
            } catch (_: InterruptedException) {
                flush(batch)
                return
            } catch (_: Throwable) {
                batch.clear()
            }
        }
    }

    private fun flush(batch: ArrayList<String>) {
        // 有丢弃就补一条汇总(直接进 batch, 不再走 append 以免递归)
        val d = dropped.getAndSet(0)
        if (d > 0) {
            batch.add("${fileTimeFormat.get().format(System.currentTimeMillis())} [[--][W][Logger] 日志队列积压, 已丢弃 $d 条\n")
        }
        if (batch.isEmpty()) return
        try {
            val dir = logDir
            if (dir != null) {
                val file = File(dir, "debug_${dayFormat.get().format(System.currentTimeMillis())}.log")
                val text = batch.joinToString("")
                synchronized(fileLock) { file.appendText(text) }
            }
        } catch (_: Exception) {
        } finally {
            batch.clear()
        }
    }

    /** 取最近 N 条 */
    fun recent(n: Int): List<LogLine> {
        val list = logs.toList()
        if (list.size <= n) return list
        return list.takeLast(n)
    }

    /** 取 seq 之后的增量日志 */
    fun after(seq: Long): List<LogLine> {
        return logs.filter { it.seq > seq }
    }

    fun clear() { logs.clear() }

    /** 导出全部日志文本(按时间顺序) */
    fun dump(): String {
        return logs.joinToString("\n") { it.toString() }
    }
}
