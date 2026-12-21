package com.travel360

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.fragment.app.FragmentActivity
import androidx.mediarouter.app.MediaRouteChooserDialogFragment
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.MediaInfo
import com.google.android.gms.cast.MediaLoadRequestData
import com.google.android.gms.cast.MediaSeekOptions
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.CastState
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.RemoteMediaClient

class TravelCastOptions : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions = CastOptions.Builder()
        .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
        .build()
    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}

object TravelCast {
    fun command(activity: FragmentActivity, action: String, value: String, promise: Promise) {
        activity.runOnUiThread {
            try {
                val cast = CastContext.getSharedInstance(activity)
                val manager = cast.sessionManager
                val session = manager.currentCastSession
                val media = session?.remoteMediaClient
                when (action) {
                    "connect" -> {
                        if (session?.isConnected == true) { promise.resolve(null); return@runOnUiThread }
                        val dialog = MediaRouteChooserDialogFragment()
                        dialog.routeSelector = requireNotNull(cast.mergedSelector) { "Google Cast is nog niet beschikbaar." }
                        dialog.show(activity.supportFragmentManager, "travel360-cast")
                        val handler = Handler(Looper.getMainLooper())
                        var elapsed = 0
                        var closed = 0
                        val poll = object : Runnable {
                            override fun run() {
                                if (manager.currentCastSession?.isConnected == true) { promise.resolve(null); return }
                                elapsed += 500
                                closed = if (!dialog.isAdded && cast.castState != CastState.CONNECTING) closed + 500 else 0
                                if (elapsed >= 60000 || closed >= 2500 || activity.isFinishing) {
                                    dialog.dismissAllowingStateLoss()
                                    promise.reject("CAST", "Geen televisie verbonden. Controleer of beide apparaten op hetzelfde wifi-netwerk staan.")
                                    return
                                }
                                handler.postDelayed(this, 500)
                            }
                        }
                        handler.postDelayed(poll, 500)
                    }
                    "position" -> {
                        if (media == null || media.mediaInfo == null || session?.isConnected != true) { promise.resolve(null); return@runOnUiThread }
                        promise.resolve(Arguments.createMap().apply {
                            putBoolean("paused", media.isPaused)
                            putDouble("seconds", media.approximateStreamPosition / 1000.0)
                            putDouble("duration", media.streamDuration / 1000.0)
                        })
                    }
                    "stop" -> { manager.endCurrentSession(true); promise.resolve(null) }
                    else -> {
                        require(media != null && session?.isConnected == true) { "Geen televisie verbonden." }
                        val result = when (action) {
                            "load" -> {
                                val origin = java.net.URI(BuildConfig.TRAVEL_API)
                                val url = java.net.URI(value)
                                require(url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port &&
                                    Regex("/api/v1/tv/movie/[A-Za-z0-9_-]{43}\\.mp4").matches(url.path) && url.query == null && url.fragment == null) { "Ongeldige reisfilm." }
                                val info = MediaInfo.Builder(value).setContentType("video/mp4").setStreamType(MediaInfo.STREAM_TYPE_BUFFERED).build()
                                media.load(MediaLoadRequestData.Builder().setMediaInfo(info).setAutoplay(true).build())
                            }
                            "play" -> media.play()
                            "pause" -> media.pause()
                            "seek" -> media.seek(MediaSeekOptions.Builder().setPosition((value.toDouble() * 1000).toLong().coerceAtLeast(0)).build())
                            else -> throw IllegalArgumentException("Onbekende Cast-opdracht.")
                        }
                        result.setResultCallback { response: RemoteMediaClient.MediaChannelResult ->
                            if (response.status.isSuccess) promise.resolve(null)
                            else promise.reject("CAST", "De televisie kon de opdracht niet uitvoeren.")
                        }
                    }
                }
            } catch (error: Exception) { promise.reject("CAST", error.message ?: "Google Cast is niet beschikbaar.") }
        }
    }
}
