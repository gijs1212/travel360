package com.travel360

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.util.concurrent.TimeUnit

class DayMessaging : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val uid = data["uid"] ?: return
        val event = data["deliveryId"] ?: return
        if (data["kind"] != "day" || status(this, uid) != "on" || SessionVault(this).read() == null) return
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Nieuwe reisdagen", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val open = PendingIntent.getActivity(this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Nieuwe reisdag")
            .setContentText("Iemand die je volgt heeft een nieuwe reisdag gepubliceerd.")
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .build()
        try { manager.notify(event, NOTIFICATION, notification) }
        catch (_: SecurityException) { /* Android can revoke notification access at any time. */ }
    }

    override fun onNewToken(token: String) {
        val uid = preferences(this).getString("uid", null) ?: return
        runCatching { register(this, uid, token) }
    }

    companion object {
        private const val CHANNEL = "travel360_new_days"
        private const val NOTIFICATION = 360
        private fun preferences(context: Context) = context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)
        private fun allowed(context: Context): Boolean {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
            val channel = context.getSystemService(NotificationManager::class.java).getNotificationChannel(CHANNEL)
            return channel?.importance != NotificationManager.IMPORTANCE_NONE
        }

        fun status(context: Context, uid: String): String {
            if (FirebaseApp.getApps(context).isEmpty()) return "unavailable"
            return if (preferences(context).getString("uid", null) == uid && allowed(context)) "on" else "off"
        }

        fun clear(context: Context) {
            preferences(context).edit().clear().apply()
            if (FirebaseApp.getApps(context).isNotEmpty()) FirebaseMessaging.getInstance().isAutoInitEnabled = false
            val manager = context.getSystemService(NotificationManager::class.java)
            for (notification in manager.activeNotifications) {
                if (notification.id == NOTIFICATION) manager.cancel(notification.tag, NOTIFICATION)
            }
        }

        fun configure(context: Context, uid: String, enabled: Boolean, refresh: Boolean = false): String {
            val previous = preferences(context)
            val active = previous.getString("uid", null) == uid
            val oldToken = previous.getString("token", null)
            if (refresh && !active) return status(context, uid)
            if (!enabled || !allowed(context)) {
                if (active && oldToken != null) {
                    updateServer(context, oldToken, false)
                }
                clear(context)
                return status(context, uid)
            }
            check(FirebaseApp.getApps(context).isNotEmpty()) { "Pushmeldingen zijn nog niet geconfigureerd in deze app." }
            val token = Tasks.await(FirebaseMessaging.getInstance().token, 10, TimeUnit.SECONDS)
            updateServer(context, token, true)
            previous.edit().putString("uid", uid).putString("token", token).apply()
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            if (oldToken != null && oldToken != token) runCatching { updateServer(context, oldToken, false) }
            return status(context, uid)
        }

        private fun register(context: Context, uid: String, token: String) {
            val previous = preferences(context)
            if (status(context, uid) != "on") return
            val oldToken = previous.getString("token", null)
            updateServer(context, token, true)
            if (previous.getString("uid", null) != uid) return
            previous.edit().putString("token", token).apply()
            if (oldToken != null && oldToken != token) runCatching { updateServer(context, oldToken, false) }
        }

        private fun updateServer(context: Context, token: String, enabled: Boolean) {
            val session = SessionVault(context).read() ?: error("Log opnieuw in om meldingen aan te passen.")
            val connection = URI.create(BuildConfig.TRAVEL_API + "/notifications/device").toURL().openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "PUT"
                connection.connectTimeout = 8000
                connection.readTimeout = 8000
                connection.instanceFollowRedirects = false
                connection.setRequestProperty("X-Travel360-Native", "1")
                connection.setRequestProperty("Authorization", "Bearer $session")
                connection.setRequestProperty("Content-Type", "application/json")
                connection.doOutput = true
                connection.outputStream.use { it.write(JSONObject().put("token", token).put("enabled", enabled).toString().toByteArray()) }
                if (connection.responseCode !in 200..299) {
                    val body = connection.errorStream?.bufferedReader()?.use { it.readText() }
                    error(runCatching { JSONObject(body ?: "").getString("error") }.getOrDefault("Meldingen konden niet worden bijgewerkt."))
                }
            } finally { connection.disconnect() }
        }
    }
}
