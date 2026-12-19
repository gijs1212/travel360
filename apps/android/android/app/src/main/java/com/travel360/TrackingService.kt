package com.travel360

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import androidx.core.app.NotificationCompat

class TrackingService : Service(), LocationListener {
    private lateinit var manager: LocationManager
    private lateinit var store: TrackStore
    private var uid: String? = null
    private var trip: String? = null
    private var share = false
    private var paused = false
    private var last: Location? = null
    private var lastWrite = 0L
    private val syncExecutor = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var lastSync = 0L
    @Volatile private var syncingUid: String? = null

    override fun onCreate() {
        super.onCreate()
        manager = getSystemService(LocationManager::class.java)
        store = TrackStore(this)
        syncExecutor.scheduleWithFixedDelay({ runCatching { syncPending() } }, 10, 15, TimeUnit.SECONDS)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "Travel360 GPS", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            STOP -> stopSelf()
            PAUSE -> {
                if (trip != null) {
                    paused = true
                    manager.removeUpdates(this)
                    saveState()
                    getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
                }
            }
            RESUME -> {
                if (trip != null) {
                    paused = false
                    beginSampling()
                }
            }
            START -> {
                val newUid = intent.getStringExtra("uid")
                val newTrip = intent.getStringExtra("trip")
                if (newUid == null || newTrip == null || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                manager.removeUpdates(this)
                uid = newUid
                syncingUid = newUid
                lastSync = SystemClock.elapsedRealtime()
                trip = newTrip
                share = intent.getBooleanExtra("share", false)
                paused = false
                last = null
                lastWrite = 0
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
                    } else startForeground(NOTIFICATION, notification())
                    beginSampling()
                } catch (_: SecurityException) {
                    stopSelf()
                }
            }
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun beginSampling() {
        try {
            if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                stopSelf()
                return
            }
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3500L, 3f, this)
            saveState()
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
        } catch (_: SecurityException) {
            stopSelf()
        }
    }

    private fun action(name: String, code: Int) = PendingIntent.getService(
        this, code, Intent(this, TrackingService::class.java).setAction(name),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(if (paused) "Travel360 GPS gepauzeerd" else "Travel360 neemt je route op")
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, if (paused) "Hervatten" else "Pauzeren",
                if (paused) action(RESUME, 4) else action(PAUSE, 2))
            .addAction(0, "Stoppen", action(STOP, 3))
            .build()
    }

    private fun saveState() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("trip", trip).putBoolean("paused", paused).apply()
    }

    override fun onLocationChanged(location: Location) {
        val activeUid = uid ?: return
        val activeTrip = trip ?: return
        if (paused || (location.hasAccuracy() && location.accuracy > 80f)) return
        val previous = last
        val seconds = (location.time - lastWrite) / 1000.0
        if (previous != null) {
            if (seconds <= 0) return
            val meters = previous.distanceTo(location).toDouble()
            if (seconds < 40 && meters < 8) return
            if (meters / seconds > 370) return
        }
        store.insert(activeUid, activeTrip, share, location)
        lastWrite = location.time
        last = Location(location)
    }

    private fun syncPending() {
        val account = syncingUid ?: return
        val token = SessionVault(this).read() ?: return
        val connectivity = getSystemService(ConnectivityManager::class.java)
        val network = connectivity.activeNetwork ?: return
        val capabilities = connectivity.getNetworkCapabilities(network) ?: return
        if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
            !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return
        val interval = if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) 120000L else 900000L
        val now = SystemClock.elapsedRealtime()
        if (now - lastSync < interval) return
        lastSync = now
        TrackStore(this).use { database ->
            // Fixed batches remain in SQLite until the server confirms the deterministic batch ID.
            repeat(8) {
                val samples = JSONArray(database.pending(account))
                if (samples.length() == 0 || syncingUid != account) return
                val first = samples.getJSONObject(0)
                val tripId = first.getString("tripId")
                val share = first.getBoolean("share")
                val points = JSONArray()
                val ids = mutableListOf<String>()
                for (i in 0 until samples.length()) {
                    val sample = samples.getJSONObject(i)
                    if (sample.getString("tripId") != tripId || sample.getBoolean("share") != share) break
                    val point = sample.getJSONObject("point")
                    points.put(point); ids.add(point.getString("id"))
                }
                val batch = JSONObject().put("batchId", ids.first().take(16) + "-" + ids.last().takeLast(16))
                    .put("trackId", "android").put("share", share).put("points", points)
                val connection = URL(BuildConfig.TRAVEL_API.trimEnd('/') + "/trips/$tripId/gps").openConnection() as HttpURLConnection
                try {
                    connection.instanceFollowRedirects = false
                    connection.requestMethod = "POST"
                    connection.connectTimeout = 15000
                    connection.readTimeout = 30000
                    connection.doOutput = true
                    connection.setRequestProperty("Authorization", "Bearer $token")
                    connection.setRequestProperty("X-Travel360-Native", "1")
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.outputStream.use { it.write(batch.toString().toByteArray(Charsets.UTF_8)) }
                    if (connection.responseCode != 200) return
                    database.confirm(account, ids)
                } finally { connection.disconnect() }
            }
        }
    }

    override fun onProviderDisabled(provider: String) = stopSelf()
    override fun onProviderEnabled(provider: String) = Unit
    @Deprecated("Compatibility with older Android versions")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onDestroy() {
        syncingUid = null
        syncExecutor.shutdownNow()
        manager.removeUpdates(this)
        trip = null
        paused = false
        saveState()
        stopForeground(STOP_FOREGROUND_REMOVE)
        store.close()
        super.onDestroy()
    }

    companion object {
        const val START = "com.travel360.START_TRACKING"
        const val PAUSE = "com.travel360.PAUSE_TRACKING"
        const val RESUME = "com.travel360.RESUME_TRACKING"
        const val STOP = "com.travel360.STOP_TRACKING"
        const val PREFS = "tracking_state"
        private const val CHANNEL = "travel360-gps"
        private const val NOTIFICATION = 360
    }
}

