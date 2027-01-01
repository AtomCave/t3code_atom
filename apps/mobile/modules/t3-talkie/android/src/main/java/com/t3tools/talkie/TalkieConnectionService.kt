package com.t3tools.talkie

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.util.Log

/** Keep the existing BLE owner in this process alive while the paired button is enabled. */
class TalkieConnectionService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  @Suppress("DEPRECATION")
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, "AI Talkie", NotificationManager.IMPORTANCE_LOW)
      )
      Notification.Builder(this, CHANNEL)
    } else Notification.Builder(this)
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      builder.setContentIntent(PendingIntent.getActivity(
        this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      ))
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
      .setContentTitle("AI Talkie")
      .setContentText("ESP32 ↔ T3 Code")
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_SERVICE)
      .build()
    try {
      startForeground(0x7433, notification)
    } catch (error: RuntimeException) {
      // A Bluetooth grant can be revoked between the handshake and service promotion.
      Log.w(CHANNEL, "Unable to keep the Bluetooth connection in the foreground", error)
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  companion object {
    private const val CHANNEL = "t3-talkie"

    fun start(app: Context) {
      val intent = Intent(app, TalkieConnectionService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(intent)
        else app.startService(intent)
      } catch (error: RuntimeException) {
        Log.w(CHANNEL, "Unable to start the Bluetooth service", error)
      }
    }

    fun stop(app: Context) {
      app.stopService(Intent(app, TalkieConnectionService::class.java))
    }
  }
}
