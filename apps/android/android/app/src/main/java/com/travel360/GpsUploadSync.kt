package com.travel360

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object GpsUploadSync {
    enum class Result { COMPLETE, MORE, OFFLINE, RETRY, AUTH }

    fun network(context: Context): NetworkCapabilities? {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val capabilities = manager.activeNetwork?.let(manager::getNetworkCapabilities) ?: return null
        return capabilities.takeIf { it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) }
    }

    private fun connection(path: String, token: String): HttpURLConnection = (URL(BuildConfig.TRAVEL_API.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15000
        readTimeout = 30000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("X-Travel360-Native", "1")
    }

    @Synchronized fun flush(context: Context, uid: String, active: () -> Boolean = { true }): Result {
        if (network(context) == null) return Result.OFFLINE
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
                    if (network(context) == null) return Result.OFFLINE
                    if (SessionVault(context).read() != token) return Result.AUTH
                    val batch = store.nextBatch(uid) ?: return Result.COMPLETE
                    val data = JSONObject().put("batchId", batch.id).put("trackId", "android")
                        .put("share", batch.share).put("points", batch.points)
                    val request = connection("/trips/${batch.trip}/gps", token)
                    try {
                        request.requestMethod = "POST"; request.doOutput = true
                        request.setRequestProperty("Content-Type", "application/json")
                        request.outputStream.use { it.write(data.toString().toByteArray(Charsets.UTF_8)) }
                        when (request.responseCode) {
                            401 -> return Result.AUTH
                            403, 404, 410 -> { store.deferTrip(uid, batch.trip); return@repeat }
                            400, 422 -> { store.deferBatch(uid, batch.id); return@repeat }
                            200 -> Unit
                            else -> return Result.RETRY
                        }
                        store.confirm(uid, batch.ids)
                    } finally { request.disconnect() }
                }
                return if (store.hasPending(uid)) Result.MORE else Result.COMPLETE
            }
        } catch (_: Exception) { return if (network(context) == null) Result.OFFLINE else Result.RETRY }
    }
}
