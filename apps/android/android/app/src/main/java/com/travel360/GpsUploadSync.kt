package com.travel360

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object GpsUploadSync {
    enum class Result { COMPLETE, MORE, OFFLINE, RETRY, AUTH, WAIT, UNASSIGNED }

    fun network(context: Context): NetworkCapabilities? {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val capabilities = manager.activeNetwork?.let(manager::getNetworkCapabilities) ?: return null
        return capabilities.takeIf { it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && it.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) }
    }

    private fun times(context: Context) = context.getSharedPreferences("gps_upload_times", Context.MODE_PRIVATE)
    fun lastUpload(context: Context, uid: String) = times(context).getLong(uid, 0L)
    fun intervalMinutes(capabilities: NetworkCapabilities) = if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) 5 else 15
    fun remaining(context: Context, uid: String, capabilities: NetworkCapabilities): Long {
        val interval = intervalMinutes(capabilities)*60000L
        return (interval - (System.currentTimeMillis() - lastUpload(context, uid)).coerceAtLeast(0L)).coerceAtLeast(0L)
    }

    private fun connection(path: String, token: String): HttpURLConnection = (URL(BuildConfig.TRAVEL_API.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15000
        readTimeout = 30000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("X-Travel360-Native", "1")
    }

    @Synchronized fun flush(context: Context, uid: String, immediate: Boolean = false, preferredTrip: String? = null, active: () -> Boolean = { true }): Result {
        val capabilities = network(context) ?: return Result.OFFLINE
        if (!immediate && remaining(context, uid, capabilities) > 0L) return Result.WAIT
        val token = SessionVault(context).read() ?: return Result.AUTH
        try {
            TrackStore(context).use { store ->
                if (!store.hasPending(uid)) return Result.COMPLETE
                // A background job must never upload a previous account's points with a new session.
                val identity = connection("/account", token)
                try {
                    if (identity.responseCode == 401 || identity.responseCode == 403) return Result.AUTH
                    if (identity.responseCode != 200) return Result.RETRY
                    if (JSONObject(identity.inputStream.bufferedReader().use { it.readText() }).getString("id") != uid) return Result.AUTH
                } finally { identity.disconnect() }
                repeat(20) {
                    if (!active() || Thread.currentThread().isInterrupted) return Result.RETRY
                    val currentNetwork = network(context) ?: return Result.OFFLINE
                    if (SessionVault(context).read() != token) return Result.AUTH
                    val batch = store.nextBatch(uid, preferredTrip) ?: return Result.COMPLETE
                    val data = JSONObject().put("batchId", batch.id).put("trackId", "android")
                        .put("share", batch.share).put("points", batch.points).put("intervalMinutes", intervalMinutes(currentNetwork))
                    val request = connection("/trips/${batch.trip}/gps", token)
                    try {
                        request.requestMethod = "POST"; request.doOutput = true
                        request.setRequestProperty("Content-Type", "application/json")
                        request.outputStream.use { it.write(data.toString().toByteArray(Charsets.UTF_8)) }
                        when (request.responseCode) {
                            401 -> return Result.AUTH
                            403, 404, 410 -> {
                                store.deferTrip(uid, batch.trip)
                                if (batch.trip == preferredTrip && request.responseCode == 403) return Result.UNASSIGNED
                                return@repeat
                            }
                            400, 422 -> { store.deferBatch(uid, batch.id); return@repeat }
                            200 -> Unit
                            else -> return Result.RETRY
                        }
                        store.confirm(uid, batch.ids)
                        times(context).edit().putLong(uid, System.currentTimeMillis()).apply()
                    } finally { request.disconnect() }
                }
                return if (store.hasPending(uid)) Result.MORE else Result.COMPLETE
            }
        } catch (_: Exception) { return if (network(context) == null) Result.OFFLINE else Result.RETRY }
    }
}
