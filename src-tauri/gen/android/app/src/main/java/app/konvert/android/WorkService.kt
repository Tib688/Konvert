package app.konvert.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

// Shown while Konvert downloads or converts: thanks to this notification, the phone
// lets the work go on with another app in front or the screen off
class WorkService : Service() {
  private var wake: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val n = build(this, intent?.getStringExtra("text") ?: "Konvert", intent?.getIntExtra("percent", -1) ?: -1)
      ServiceCompat.startForeground(this, ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      running = true
      if (wake == null) {
        wake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
          .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "konvert:work")
          .apply { acquire(6 * 60 * 60 * 1000L) }
      }
    } catch (e: Exception) {
      Log.w("Konvert", "service", e)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  // Android limits this kind of work to 6 hours a day: it must stop when told to
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    running = false
    wake?.let { if (it.isHeld) it.release() }
    wake = null
    super.onDestroy()
  }

  companion object {
    private const val ID = 7
    private const val CHANNEL = "work"

    @Volatile
    private var running = false

    private fun build(c: Context, text: String, percent: Int): Notification {
      val manager = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Konvert", NotificationManager.IMPORTANCE_LOW))
      val open = PendingIntent.getActivity(
        c, 0,
        Intent(c, KonvertActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      return NotificationCompat.Builder(c, CHANNEL)
        .setSmallIcon(R.drawable.ic_stat_konvert)
        .setColor(0xFFC6F45C.toInt())
        .setContentTitle(text)
        .setProgress(100, percent.coerceIn(0, 100), percent < 0)
        .setContentIntent(open)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .build()
    }

    // Already shown: only its text changes. false: must be started
    fun update(c: Context, text: String, percent: Int): Boolean {
      if (!running) return false
      (c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(ID, build(c, text, percent))
      return true
    }
  }
}
