package com.gptimage.studio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * 生成期间的后台保活。
 *
 * 出图/出视频要跑几十秒到几分钟, 用户切后台等结果是最常见的用法。切后台后 Android 会:
 *   1) 冻结 App 进程的 CPU 调度(Doze / App Standby), 网络回调迟迟不执行;
 *   2) 国产 ROM 更激进, 直接杀进程 —— 生成任务连同已完成的图一起消失。
 * 前台服务 + PARTIAL_WAKE_LOCK 是唯一不依赖"设置里手动放行"的解法:
 *   前台服务给进程 foreground 优先级(不被低内存回收), WAKE_LOCK 保证 CPU 不休眠
 *   (只有网络在活跃时也会被 suspend, 回调就停在半路)。
 *
 * 只在生成期间存在: 走 startForegroundService / stopService, 任务结束立刻停,
 * 不做常驻 —— 常驻前台服务会一直挂通知, 且被 ROM 判为耗电。
 */
class KeepAliveService : Service() {

    companion object {
        private const val TAG = "KeepAlive"
        private const val CHANNEL_ID = "gpt_gen"
        private const val NOTIF_ID = 0x6A70
        private const val ACTION_START = "com.gptimage.studio.KEEPALIVE_START"
        private const val ACTION_STOP = "com.gptimage.studio.KEEPALIVE_STOP"
        private const val EXTRA_TEXT = "text"

        /** 任务进行中(前台服务活着)。JS 侧据此判断"后台会不会被断"。 */
        @Volatile
        var running: Boolean = false
            private set

        fun start(ctx: Context, text: String = "正在生成，完成后可在通知栏查看") {
            val i = Intent(ctx, KeepAliveService::class.java).setAction(ACTION_START)
                .putExtra(EXTRA_TEXT, text)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i)
                else ctx.startService(i)
            } catch (e: Exception) {
                // Android 12+ 后台启动前台服务会被拒(ForegroundServiceStartNotAllowedException)。
                // 生成任务是用户在前台点的, 正常不会走到这里; 拦到就只记日志, 不影响生成本身。
                Logger.w(TAG, "start failed: ${e.message}")
            }
        }

        fun stop(ctx: Context) {
            try { ctx.stopService(Intent(ctx, KeepAliveService::class.java)) } catch (e: Exception) { }
            running = false
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        // startForeground 必须在 5s 内调用, 否则 ANR/被杀
        val text = intent?.getStringExtra(EXTRA_TEXT) ?: "正在生成…"
        ensureChannel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, buildNotification(text), ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE)
        } else {
            startForeground(NOTIF_ID, buildNotification(text))
        }
        acquireWakeLock()
        running = true
        Logger.i(TAG, "started")
        // START_STICKY: 被系统回收后重建(此时任务早已结束, 重建只为保证 stopService 能被调用到)
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        releaseWakeLock()
        Logger.i(TAG, "stopped")
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GPTImage:generate").apply {
                setReferenceCounted(false)
                acquire(30 * 60 * 1000L)   // 兜底上限 30 分钟: 万一 stop 没走到也不会永久持锁
            }
            Logger.i(TAG, "wake lock acquired")
        } catch (e: Exception) {
            Logger.w(TAG, "wake lock failed: ${e.message}")
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (e: Exception) { }
        wakeLock = null
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(CHANNEL_ID, "生成任务", NotificationManager.IMPORTANCE_LOW)
        ch.description = "生成图片/视频时保持后台运行"
        ch.setShowBadge(false)
        ch.enableVibration(false)
        ch.setSound(null, null)
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        @Suppress("DEPRECATION")
        return builder
            .setContentTitle("GPTImage Studio")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .build()
    }
}
