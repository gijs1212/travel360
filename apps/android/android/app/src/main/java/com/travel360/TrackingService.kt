package com.travel360

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.os.PowerManager
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Handler
import android.os.Looper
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
    private var balanced = false
    private val main = Handler(Looper.getMainLooper())
    private val networkListener = LocationListener { location -> onLocationChanged(location) }
    private var networkFallbackActive = false
    private var lastGpsAt = 0L
    private var moving = false
    private val requestFallback = object : Runnable {
        override fun run() {
            if (paused || trip == null) return
            val gpsReady = lastGpsAt != 0L && manager.isProviderEnabled(LocationManager.GPS_PROVIDER) &&
                SystemClock.elapsedRealtime() - lastGpsAt < 120000L
            if (gpsReady && networkFallbackActive) {
                manager.removeUpdates(networkListener)
                networkFallbackActive = false
            } else if (!gpsReady && !networkFallbackActive && manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                networkFallbackActive = runCatching {
                    manager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 60000L, 20f, networkListener)
                }.isSuccess
            }
            main.postDelayed(this, 60000L)
        }
    }
    @Volatile private var last: Location? = null
    private var lastWrite = 0L
    private val syncExecutor = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var firstPending = false
    @Volatile private var deferred = false
    @Volatile private var syncingUid: String? = null
    @Volatile private var waitingForInternet = false
    @Volatile private var retryAt = 0L
    private lateinit var connectivity: ConnectivityManager
    private val powerChange = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (trip != null && !paused) beginSampling()
        }
    }
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) { if (GpsUploadSync.network(this@TrackingService) == null) { waitingForInternet = true; retryAt = 0L } }
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            if (!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                waitingForInternet = true; retryAt = 0L
            } else if (waitingForInternet && !syncExecutor.isShutdown) {
                runCatching { syncExecutor.execute { runCatching { syncPending() } } }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        manager = getSystemService(LocationManager::class.java)
        store = TrackStore(this)
        connectivity = getSystemService(ConnectivityManager::class.java)
        connectivity.registerDefaultNetworkCallback(networkCallback)
        androidx.core.content.ContextCompat.registerReceiver(this, powerChange, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        syncExecutor.scheduleWithFixedDelay({ runCatching { syncPending() } }, 10, 30, TimeUnit.SECONDS)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "Travel360 GPS", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val state = getSharedPreferences(PREFS, MODE_PRIVATE)
        val command = intent ?: state.getString("trip", null)?.let { saved ->
            Intent(this, TrackingService::class.java).setAction(START)
                .putExtra("trip", saved).putExtra("uid", state.getString("uid", null))
                .putExtra("share", state.getBoolean("share", false)).putExtra("deferred", state.getBoolean("deferred", false))
                .putExtra("paused", state.getBoolean("paused", false)).putExtra("restored", true)
        }
        when (command?.action) {
            STOP -> stopRecording()
            MODE -> if (trip != null && !paused) beginSampling()
            READY -> {
                if (deferred && trip == command.getStringExtra("trip")) {
                    deferred = false
                    saveState()
                    firstPending = true
                    awaitingFirst = true
                    retryAt = 0L
                    runCatching { syncExecutor.execute { runCatching { syncPending() } } }
                }
            }
            PAUSE -> {
                if (trip != null) {
                    paused = true
                    main.removeCallbacks(requestFallback)
                    manager.removeUpdates(this)
                    manager.removeUpdates(networkListener)
                    networkFallbackActive = false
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
                val newUid = command.getStringExtra("uid")
                val newTrip = command.getStringExtra("trip")
                if (newUid == null || newTrip == null || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    stopRecording()
                    return START_NOT_STICKY
                }
                val fresh = !command.getBooleanExtra("restored", false) && (trip != newTrip || uid != newUid)
                manager.removeUpdates(this)
                manager.removeUpdates(networkListener)
                networkFallbackActive = false
                uid = newUid
                syncingUid = newUid
                firstPending = fresh || GpsUploadSync.lastUpload(this, newUid) == 0L
                awaitingFirst = firstPending
                deferred = command.getBooleanExtra("deferred", false)
                waitingForInternet = GpsUploadSync.network(this) == null
                retryAt = 0L
                trip = newTrip
                share = command.getBooleanExtra("share", false)
                paused = command.getBooleanExtra("paused", false)
                last = null
                lastWrite = 0
                lastGpsAt = 0
                moving = false
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
                    } else startForeground(NOTIFICATION, notification())
                    saveState()
                    if (!paused) beginSampling()
                } catch (_: SecurityException) {
                    stopRecording()
                }
            }
            else -> stopRecording()
        }
        return if (trip != null) START_STICKY else START_NOT_STICKY
    }

    private fun beginSampling() {
        try {
            main.removeCallbacks(requestFallback)
            manager.removeUpdates(this)
            manager.removeUpdates(networkListener)
            networkFallbackActive = false
            balanced = getSystemService(PowerManager::class.java).isPowerSaveMode ||
                getSharedPreferences(PREFS, MODE_PRIVATE).getString("accuracy", "balanced") == "balanced"
            if (manager.isProviderEnabled(LocationManager.GPS_PROVIDER))
                manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, if (moving) 15000L else if (balanced) 60000L else 30000L, 10f, this)
            main.post(requestFallback)
            val recent = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .filter { manager.isProviderEnabled(it) }.mapNotNull { manager.getLastKnownLocation(it) }
                .filter { System.currentTimeMillis() - it.time in 0..60000L && it.hasAccuracy() && it.accuracy <= if (it.provider == LocationManager.GPS_PROVIDER) 80f else 200f }
                .minByOrNull { it.accuracy }
            if (last == null && recent != null) onLocationChanged(recent)
            saveState()
            if (deferred && getSharedPreferences(PREFS, MODE_PRIVATE).getString("readyTrip", null) == trip) {
                deferred = false
                saveState()
                runCatching { syncExecutor.execute { runCatching { syncPending() } } }
            }
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification())
        } catch (_: SecurityException) {
            stopRecording()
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
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("trip", trip).putString("uid", uid)
            .putBoolean("share", share).putBoolean("deferred", deferred).putBoolean("paused", paused).apply()
    }

    private fun stopRecording() {
        trip = null
        uid = null
        paused = false
        saveState()
        stopSelf()
    }

    override fun onLocationChanged(location: Location) {
        val activeUid = uid ?: return
        val activeTrip = trip ?: return
        val accuracyLimit = if (location.provider == LocationManager.GPS_PROVIDER) 80f else 200f
        if (paused || !location.hasAccuracy() || location.accuracy > accuracyLimit ||
            System.currentTimeMillis() - location.time !in -30000L..120000L) return
        if (location.provider == LocationManager.GPS_PROVIDER) lastGpsAt = SystemClock.elapsedRealtime()
        else if (lastGpsAt != 0L && manager.isProviderEnabled(LocationManager.GPS_PROVIDER) && SystemClock.elapsedRealtime() - lastGpsAt < 120000L) return
        val previous = last
        val seconds = (location.time - lastWrite) / 1000.0
        if (previous != null) {
            if (seconds <= 0) return
            val meters = previous.distanceTo(location).toDouble()
            val noise = maxOf(8.0, minOf(250.0, (previous.accuracy + location.accuracy) / 2.0))
            if (seconds < 30 && meters < noise) return
            if (meters / seconds > 100 || location.hasSpeed() && location.speed < 2f && meters / seconds > 15 && seconds < 300) return
        }
        store.insert(activeUid, activeTrip, share, location)
        lastWrite = location.time
        last = Location(location)
        if (location.provider == LocationManager.GPS_PROVIDER && location.hasSpeed()) {
            val nowMoving = if (moving) location.speed >= 2f else location.speed >= 5f
            if (nowMoving != moving) { moving = nowMoving; beginSampling() }
        }
        val network = GpsUploadSync.network(this)
        if (network == null) waitingForInternet = true
        if (!deferred && network != null && (firstPending || waitingForInternet || GpsUploadSync.remaining(this, activeUid, network) == 0L))
            runCatching { syncExecutor.execute { runCatching { syncPending() } } }
    }

    private fun syncPending() {
        val account = syncingUid ?: return
        if (deferred || (firstPending && last == null) || !store.hasPending(account)) return
        val capabilities = GpsUploadSync.network(this)
        if (capabilities == null) {
            waitingForInternet = true
            GpsUploadJob.schedule(this, account)
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (now < retryAt || (!firstPending && !waitingForInternet && GpsUploadSync.remaining(this, account, capabilities) > 0L)) return
        when (GpsUploadSync.flush(this, account, firstPending || waitingForInternet, trip) { syncingUid == account }) {
            GpsUploadSync.Result.COMPLETE -> { firstPending = false; awaitingFirst = false; waitingForInternet = false; retryAt = 0L }
            GpsUploadSync.Result.WAIT -> { firstPending = false; awaitingFirst = false; waitingForInternet = false }
            GpsUploadSync.Result.MORE -> { waitingForInternet = true; retryAt = 0L }
            GpsUploadSync.Result.OFFLINE -> { waitingForInternet = true; retryAt = 0L; GpsUploadJob.schedule(this, account) }
            GpsUploadSync.Result.RETRY -> { waitingForInternet = true; retryAt = now + 30000L; GpsUploadJob.schedule(this, account) }
            GpsUploadSync.Result.UNASSIGNED -> main.post { if (syncingUid == account) stopRecording() }
            GpsUploadSync.Result.AUTH -> { waitingForInternet = true; retryAt = now + 60000L }
        }
    }

    override fun onProviderDisabled(provider: String) {
        if (trip != null && !paused) beginSampling()
    }
    override fun onProviderEnabled(provider: String) { if (trip != null && !paused) beginSampling() }
    @Deprecated("Compatibility with older Android versions")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onDestroy() {
        val account = syncingUid
        syncingUid = null
        connectivity.unregisterNetworkCallback(networkCallback)
        unregisterReceiver(powerChange)
        syncExecutor.shutdownNow()
        main.removeCallbacks(requestFallback)
        manager.removeUpdates(this)
        manager.removeUpdates(networkListener)
        stopForeground(STOP_FOREGROUND_REMOVE)
        store.close()
        isRunning = false
        awaitingFirst = false
        if (account != null) GpsUploadJob.schedule(this, account)
        super.onDestroy()
    }

    companion object {
        @Volatile var awaitingFirst = false
            private set
        @Volatile var isRunning = false
            private set
        const val MODE = "com.travel360.TRACKING_MODE"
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

