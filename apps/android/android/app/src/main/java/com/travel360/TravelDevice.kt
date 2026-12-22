package com.travel360

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.provider.DocumentsContract
import android.webkit.CookieManager
import org.json.JSONObject
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

class TravelDevice(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val vault = SessionVault(context)
    private val executor = Executors.newSingleThreadExecutor()
    private val library = LocalLibrary(context)
    private var picker: Promise? = null
    private var movieTrip: String? = null
    private var movieYaw = ""
    private val permittedId = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,35}")

    init {
        context.addActivityEventListener(object : BaseActivityEventListener() {
            override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
                if (requestCode != OPEN_ARCHIVE && requestCode != OPEN_MEDIA && requestCode != SAVE_MOVIE) return
                val result = picker ?: return
                picker = null
                val trip = movieTrip
                val yaw = movieYaw
                movieTrip = null
                movieYaw = ""
                val uri = data?.data
                if (resultCode != Activity.RESULT_OK || uri == null) {
                    result.resolve(null)
                    return
                }
                execute(result) {
                    if (requestCode == SAVE_MOVIE) saveMovie(uri, trip ?: throw IllegalStateException("Onbekende reis."), yaw)
                    else if (requestCode == OPEN_MEDIA) mediaInfo(uri)
                    else {
                        val input = context.contentResolver.openInputStream(uri) ?: throw IllegalArgumentException("Bestand onleesbaar.")
                        input.use(library::open)
                    }
                }
            }
        })
    }

    override fun getName() = "TravelDevice"

    private fun execute(promise: Promise, run: () -> Any?) {
        executor.execute {
            try { promise.resolve(run()) }
            catch (error: Exception) { promise.reject("TRAVEL360", error.message ?: "Bewerking mislukt.") }
        }
    }

    @ReactMethod fun cast(action: String, value: String, promise: Promise) {
        val activity = context.currentActivity as? androidx.fragment.app.FragmentActivity
        if (activity == null) { promise.reject("CAST", "Open Travel360 opnieuw."); return }
        TravelCast.command(activity, action, value, promise)
    }

    @ReactMethod fun checkUpdate() { context.currentActivity?.let { TravelUpdater.check(it, true) } }

    @ReactMethod fun apiBase(promise: Promise) = promise.resolve(BuildConfig.TRAVEL_API)
    @ReactMethod fun uuid(promise: Promise) = promise.resolve(UUID.randomUUID().toString())
    @ReactMethod fun session(promise: Promise) = execute(promise) { vault.read() }
    @ReactMethod fun storeSession(token: String?, promise: Promise) = execute(promise) {
        if (token == null) DayMessaging.clear(context)
        vault.write(token)
        null
    }
    @ReactMethod fun syncWebSession(promise: Promise) = execute(promise) {
        val token = CookieManager.getInstance().getCookie(BuildConfig.TRAVEL_API.trimEnd('/') + "/account")
            ?.split(';')?.map { it.trim() }?.firstOrNull { it.startsWith("travel360_session=") }?.substringAfter('=')
            ?: throw IllegalStateException("Log eerst in op de website.")
        val identity = context.getSharedPreferences("verified_web_account", Context.MODE_PRIVATE)
        val cached = identity.getString("uid", null)
        if (GpsUploadSync.network(context) == null && token == vault.read() && cached != null) return@execute cached
        val connection = URL(BuildConfig.TRAVEL_API.trimEnd('/') + "/account").openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("X-Travel360-Native", "1")
            require(connection.responseCode == 200) { "Log opnieuw in." }
            val account = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
            vault.write(token)
            val uid = account.getString("id")
            identity.edit().putString("uid", uid).apply()
            GpsUploadJob.schedule(context, uid)
            uid
        } finally { connection.disconnect() }
    }

    @ReactMethod fun dayPush(uid: String, enabled: Boolean, refresh: Boolean, promise: Promise) =
        execute(promise) { DayMessaging.configure(context, uid, enabled, refresh) }
    @ReactMethod fun localTrips(promise: Promise) = execute(promise) { library.list() }
    @ReactMethod fun deleteLocal(key: String, promise: Promise) = execute(promise) { library.delete(key); null }

    @ReactMethod fun openLocal(promise: Promise) = select(OPEN_ARCHIVE, promise)
    @ReactMethod fun selectMedia(promise: Promise) = select(OPEN_MEDIA, promise)
    @ReactMethod fun exportMovie(trip: String, title: String, yaw: String, promise: Promise) {
        if (!permittedId.matches(trip) || (yaw.isNotBlank() && (yaw.toDoubleOrNull() ?: 999.0) !in -180.0..180.0)) {
            promise.reject("MOVIE", "Ongeldige reis of kijkrichting."); return
        }
        val activity = context.currentActivity
        if (activity == null || picker != null) { promise.reject("UNAVAILABLE", "De bestandskiezer is niet beschikbaar."); return }
        picker = promise
        movieTrip = trip
        movieYaw = yaw
        try {
            val name = title.replace(Regex("[^\\p{L}\\p{N} -]"), "").trim().take(80).ifBlank { "Reis" }
            activity.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "video/mp4"
                putExtra(Intent.EXTRA_TITLE, "$name.mp4")
            }, SAVE_MOVIE)
        } catch (_: Exception) {
            picker = null; movieTrip = null
            promise.reject("UNAVAILABLE", "De bestandskiezer kon niet worden geopend.")
        }
    }

    private fun saveMovie(uri: Uri, trip: String, yaw: String): Boolean {
        val token = vault.read() ?: throw IllegalStateException("Log eerst in.")
        val endpoint = URL(BuildConfig.TRAVEL_API.trimEnd('/') + "/trips/$trip/export/movie" + if (yaw.isBlank()) "" else "?yaw=$yaw")
        val response = endpoint.openConnection() as HttpURLConnection
        try {
            response.instanceFollowRedirects = false
            response.connectTimeout = 15000
            response.readTimeout = 660000
            response.setRequestProperty("Authorization", "Bearer $token")
            response.setRequestProperty("X-Travel360-Native", "1")
            require(response.responseCode == 200) { "De reisfilm kon niet worden gemaakt. Controleer je exportrechten en probeer opnieuw." }
            val output = context.contentResolver.openOutputStream(uri, "w") ?: throw IllegalStateException("Het gekozen bestand is niet schrijfbaar.")
            output.use { response.inputStream.use { input -> input.copyTo(it) } }
            return true
        } catch (error: Exception) {
            try { DocumentsContract.deleteDocument(context.contentResolver, uri) } catch (_: Exception) { }
            throw error
        } finally { response.disconnect() }
    }

    private fun select(requestCode: Int, promise: Promise) {
        val activity = context.currentActivity
        if (activity == null || picker != null) {
            promise.reject("UNAVAILABLE", "De bestandskiezer is niet beschikbaar.")
            return
        }
        picker = promise
        try {
            activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                if (requestCode == OPEN_MEDIA) {
                    putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/jpeg", "image/png", "image/webp", "video/mp4"))
                }
            }, requestCode)
        } catch (error: Exception) {
            picker = null
            promise.reject("UNAVAILABLE", "De bestandskiezer kon niet worden geopend.")
        }
    }

    private fun mediaInfo(uri: Uri): com.facebook.react.bridge.WritableMap {
        val mime = context.contentResolver.getType(uri) ?: ""
        require(mime in setOf("image/jpeg", "image/png", "image/webp", "video/mp4")) { "Gebruik JPEG, PNG, WebP of MP4." }
        val metadata = context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE, OpenableColumns.DISPLAY_NAME),
            null, null, null)?.use { cursor -> if (cursor.moveToFirst()) Pair(cursor.getLong(0), cursor.getString(1)) else null }
        require(metadata != null && metadata.first in 1..(256L * 1024 * 1024)) { "De bestandsgrootte is onbekend of groter dan 256 MB." }
        return com.facebook.react.bridge.Arguments.createMap().apply {
            putString("uri", uri.toString())
            putString("mime", mime)
            putString("name", metadata.second)
            putDouble("bytes", metadata.first.toDouble())
        }
    }

    @ReactMethod
    fun uploadMedia(trip: String, id: String, selection: String, promise: Promise) = execute(promise) {
        require(permittedId.matches(trip) && permittedId.matches(id)) { "Onbekende reis of media." }
        val uri = Uri.parse(selection)
        require(uri.scheme == "content") { "Kies eerst een mediabestand." }
        val info = mediaInfo(uri)
        val total = info.getDouble("bytes").toLong()
        val mime = info.getString("mime")
        val token = vault.read() ?: throw IllegalStateException("Log eerst in.")
        val endpoint = URL(BuildConfig.TRAVEL_API.trimEnd('/') + "/trips/$trip/uploads/$id")
        val buffer = ByteArray(5 * 1024 * 1024)
        val status = endpoint.openConnection() as HttpURLConnection
        val offset = try {
            status.instanceFollowRedirects = false
            status.connectTimeout = 15000
            status.readTimeout = 15000
            status.setRequestProperty("Authorization", "Bearer $token")
            status.setRequestProperty("X-Travel360-Native", "1")
            when (status.responseCode) {
                200 -> status.inputStream.bufferedReader().use { org.json.JSONObject(it.readText()).getLong("received") }
                404 -> 0L
                else -> throw IllegalStateException("De uploadstatus kon niet worden opgehaald.")
            }
        } finally { status.disconnect() }
        require(offset in 0..total && (offset == total || offset % buffer.size == 0L)) { "De opgeslagen upload is ongeldig." }
        val stream = context.contentResolver.openInputStream(uri) ?: throw IllegalArgumentException("Mediabestand onleesbaar.")
        stream.use { input ->
            var skipped = 0L
            while (skipped < offset) {
                val count = input.read(buffer, 0, minOf(buffer.size.toLong(), offset - skipped).toInt())
                require(count > 0) { "Het mediabestand is gewijzigd." }
                skipped += count
            }
            var start = offset
            while (start < total) {
                val chunkSize = minOf(buffer.size.toLong(), total - start).toInt()
                var buffered = 0
                while (buffered < chunkSize) {
                    val count = input.read(buffer, buffered, chunkSize - buffered)
                    require(count > 0) { "Onvolledig mediabestand." }
                    buffered += count
                }
                val response = endpoint.openConnection() as HttpURLConnection
                try {
                    response.instanceFollowRedirects = false
                    response.requestMethod = "PUT"
                    response.connectTimeout = 15000
                    response.readTimeout = 35000
                    response.doOutput = true
                    response.setFixedLengthStreamingMode(chunkSize)
                    response.setRequestProperty("Authorization", "Bearer $token")
                    response.setRequestProperty("X-Travel360-Native", "1")
                    response.setRequestProperty("Content-Type", mime)
                    response.setRequestProperty("Content-Range", "bytes $start-${start + chunkSize - 1}/$total")
                    response.outputStream.use { it.write(buffer, 0, chunkSize) }
                    require(response.responseCode == 200) { "Upload mislukt. Sla de reis opnieuw op om verder te gaan." }
                } finally { response.disconnect() }
                start += chunkSize
            }
        }
        null
    }

    @ReactMethod
    fun downloadTrip(id: String, promise: Promise) = execute(promise) {
        require(permittedId.matches(id)) { "Onbekende reis." }
        val token = vault.read() ?: throw IllegalStateException("Log eerst in.")
        val endpoint = URL(BuildConfig.TRAVEL_API.trimEnd('/') + "/trips/$id/export")
        val response = endpoint.openConnection() as HttpURLConnection
        try {
            response.instanceFollowRedirects = false
            response.connectTimeout = 15000
            response.readTimeout = 180000
            response.setRequestProperty("Authorization", "Bearer $token")
            response.setRequestProperty("X-Travel360-Native", "1")
            require(response.responseCode == 200) { "De reis is niet beschikbaar om te downloaden." }
            response.inputStream.use(library::open)
        } finally { response.disconnect() }
    }

    @ReactMethod
    fun startTracking(uid: String, trip: String, share: Boolean, promise: Promise) = startTrackingInternal(uid, trip, share, false, promise)

    @ReactMethod
    fun startTrackingPending(uid: String, trip: String, share: Boolean, promise: Promise) = startTrackingInternal(uid, trip, share, true, promise)

    @ReactMethod
    fun readyTracking(trip: String, promise: Promise) {
        try {
            require(permittedId.matches(trip))
            val shared = context.getSharedPreferences(TrackingService.PREFS, Context.MODE_PRIVATE)
            shared.edit().putString("readyTrip", trip).apply()
            val current = shared.getString("trip", null)
            if (current == trip) context.startService(Intent(context, TrackingService::class.java).setAction(TrackingService.READY).putExtra("trip", trip))
            promise.resolve(null)
        } catch (_: Exception) { promise.reject("GPS", "GPS-synchronisatie kon niet starten.") }
    }

    private fun startTrackingInternal(uid: String, trip: String, share: Boolean, deferred: Boolean, promise: Promise) {
        try {
            require(permittedId.matches(uid) && permittedId.matches(trip)) { "Onbekende reis." }
            val locations = context.getSystemService(android.location.LocationManager::class.java)
            require(locations.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) || locations.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)) { "Zet locatievoorzieningen aan." }
            ContextCompat.startForegroundService(context, Intent(context, TrackingService::class.java).setAction(TrackingService.START)
                .putExtra("uid", uid).putExtra("trip", trip).putExtra("share", share).putExtra("deferred", deferred))
            promise.resolve(null)
        } catch (error: Exception) { promise.reject("GPS", error.message ?: "GPS kon niet starten. Controleer je locatiemachtiging en GPS-instellingen.") }
    }

    @ReactMethod
    fun controlTracking(control: String, promise: Promise) {
        val intent = Intent(context, TrackingService::class.java)
        try {
            when (control) {
                "stop" -> {
                    context.getSharedPreferences(TrackingService.PREFS, Context.MODE_PRIVATE).edit().remove("trip").remove("uid").putBoolean("paused", false).apply()
                    context.stopService(intent)
                }
                "pause" -> context.startService(intent.setAction(TrackingService.PAUSE))
                "resume" -> context.startService(intent.setAction(TrackingService.RESUME))
                else -> throw IllegalArgumentException("Onbekende handeling.")
            }
            promise.resolve(null)
        } catch (error: Exception) { promise.reject("GPS", "GPS-opname kon niet worden aangepast.") }
    }

    @ReactMethod fun trackingAccuracy(mode: String, promise: Promise) {
        try {
            require(mode == "balanced" || mode == "high")
            val state = context.getSharedPreferences(TrackingService.PREFS, Context.MODE_PRIVATE)
            state.edit().putString("accuracy", mode).apply()
            if (state.getString("trip", null) != null) context.startService(Intent(context, TrackingService::class.java).setAction(TrackingService.MODE))
            promise.resolve(null)
        } catch (error: Exception) { promise.reject("GPS", "GPS-instelling kon niet worden aangepast.") }
    }

    @ReactMethod fun trackingState(promise: Promise) {
        val shared = context.getSharedPreferences(TrackingService.PREFS, Context.MODE_PRIVATE)
        val trip = shared.getString("trip", null)
        val state = com.facebook.react.bridge.Arguments.createMap().apply {
            putString("trip", trip)
            putBoolean("paused", shared.getBoolean("paused", false))
            val network=GpsUploadSync.network(context)
            val owner=shared.getString("uid", null)
            if(trip!=null&&owner!=null&&network!=null&&!TrackingService.awaitingFirst){
                putDouble("nextUploadAt", (System.currentTimeMillis()+GpsUploadSync.remaining(context,owner,network)).toDouble())
                putDouble("lastUploadAt", GpsUploadSync.lastUpload(context,owner).toDouble())
            }
            putBoolean("awaitingFirst", TrackingService.awaitingFirst)
            putString("networkType", when {
                network==null -> "none"
                network.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                network.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                network.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                else -> "unknown-native"
            })
        }
        promise.resolve(state)
    }
    @ReactMethod fun pendingPoints(uid: String, promise: Promise) = execute(promise) {
        TrackStore(context).use { it.pending(uid) }
    }
    @ReactMethod fun confirmPoints(uid: String, ids: ReadableArray, promise: Promise) = execute(promise) {
        val values = (0 until ids.size()).mapNotNull { ids.getString(it) }.filter { permittedId.matches(it) }.take(100)
        TrackStore(context).use { it.confirm(uid, values) }; null
    }
    @ReactMethod fun clearPoints(uid: String, promise: Promise) = execute(promise) {
        TrackStore(context).use { it.clear(uid) }; null
    }

    companion object {
        private const val OPEN_ARCHIVE = 3601
        private const val OPEN_MEDIA = 3602
        private const val SAVE_MOVIE = 3603
    }
}

