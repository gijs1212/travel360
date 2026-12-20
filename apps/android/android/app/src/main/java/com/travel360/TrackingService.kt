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
import android.net.Network
import android.net.NetworkCapabilities
import android.os.SystemClock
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
    @Volatile private var firstPending = false
    @Volatile private var deferred = false
    @Volatile private var syncingUid: String? = null
    @Volatile private var waitingForInternet = false
    @Volatile private var retryAt = 0L
    private lateinit var connectivity: ConnectivityManager
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) { waitingForInternet = true; retryAt = 0L }
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                waitingForInternet = true; retryAt = 0L
            } else if (waitingForInternet && !syncExecutor.isShutdown) {
                runCatching { syncExecutor.execute { runCatching { syncPending() } } }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        manager = getSystemService(LocationManager::class.java)
        store = TrackStore(this)
        connectivity = getSystemService(ConnectivityManager::class.java)
        connectivity.registerDefaultNetworkCallback(networkCallback)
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
            READY -> {
                if (deferred && trip == intent.getStringExtra("trip")) {
                    deferred = false
                    firstPending = true
                    retryAt = 0L
                    runCatching { syncExecutor.execute { runCatching { syncPending() } } }
                }
            }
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
                firstPending = true
                deferred = intent.getBooleanExtra("deferred", false)
                waitingForInternet = GpsUploadSync.network(this) == null || store.hasPending(newUid)
                retryAt = 0L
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
            val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .filter { manager.isProviderEnabled(it) }
            if (providers.isEmpty()) { stopSelf(); return }
            for (provider in providers) manager.requestLocationUpdates(provider, 3500L, 3f, this)
            val recent = providers.mapNotNull { manager.getLastKnownLocation(it) }
                .filter { System.currentTimeMillis() - it.time in 0..60000L }
                .minByOrNull { it.accuracy }
            if (last == null && recent != null) onLocationChanged(recent)
            saveState()
            if (deferred && getSharedPreferences(PREFS, MODE_PRIVATE).getString("readyTrip", null) == trip) {
                deferred = false
                runCatching { syncExecutor.execute { runCatching { syncPending() } } }
            }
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
        if (paused || (location.hasAccuracy() && location.accuracy > (if (last == null) 250f else 80f))) return
        val previous = last
        val seconds = (location.time - lastWrite) / 1000.0
        if (previous != null) {
            if (seconds <= 0) return
            val meters = previous.distanceTo(location).toDouble()
            if (seconds < 40 && meters < 8) return
            if (meters / seconds > 370) return
        }
        store.insert(activeUid, activeTrip, share, location)
        if (!deferred && GpsUploadSync.network(this) == null) {
            waitingForInternet = true
            GpsUploadJob.schedule(this, activeUid)
        }
        lastWrite = location.time
        last = Location(location)
        if (firstPending && !deferred) runCatching { syncExecutor.execute { runCatching { syncPending() } } }
    }

    private fun syncPending() {
        val account = syncingUid ?: return
        if (deferred || !store.hasPending(account)) return
        val capabilities = GpsUploadSync.network(this)
        if (capabilities == null) {
            waitingForInternet = true
            GpsUploadJob.schedule(this, account)
            return
        }
        val interval = if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) 300000L else 900000L
        val now = SystemClock.elapsedRealtime()
        if (now < retryAt || (!firstPending && !waitingForInternet && now - lastSync < interval)) return
        when (GpsUploadSync.flush(this, account) { syncingUid == account }) {
            GpsUploadSync.Result.COMPLETE -> { lastSync = now; firstPending = false; waitingForInternet = false; retryAt = 0L }
            GpsUploadSync.Result.MORE -> { waitingForInternet = true; retryAt = 0L }
            GpsUploadSync.Result.OFFLINE -> { waitingForInternet = true; retryAt = 0L; GpsUploadJob.schedule(this, account) }
            GpsUploadSync.Result.RETRY -> { waitingForInternet = true; retryAt = now + 30000L; GpsUploadJob.schedule(this, account) }
            GpsUploadSync.Result.AUTH -> { waitingForInternet = true; retryAt = now + 60000L }
        }
    }

    override fun onProviderDisabled(provider: String) {
        if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER) && !manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) stopSelf()
    }
    override fun onProviderEnabled(provider: String) = Unit
    @Deprecated("Compatibility with older Android versions")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onDestroy() {
        val account = syncingUid
        syncingUid = null
        connectivity.unregisterNetworkCallback(networkCallback)
        syncExecutor.shutdownNow()
        if (account != null) GpsUploadJob.schedule(this, account)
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
        const val READY = "com.travel360.TRACKING_READY"
        const val RESUME = "com.travel360.RESUME_TRACKING"
        const val STOP = "com.travel360.STOP_TRACKING"
        const val PREFS = "tracking_state"
        private const val CHANNEL = "travel360-gps"
        private const val NOTIFICATION = 360
    }
}

