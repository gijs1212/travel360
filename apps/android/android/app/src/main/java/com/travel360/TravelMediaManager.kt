package com.travel360

import android.net.Uri
import android.view.LayoutInflater
import android.widget.FrameLayout
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.RCTEventEmitter

@UnstableApi
class TravelMediaView(private val themed: ThemedReactContext) : FrameLayout(themed) {
    var url: String? = null
    var token: String? = null
    var mode: String? = null
    var playing = false
    var phase = 0f
    private var current: Triple<String?, String?, String?>? = null
    private var video: ExoPlayer? = null
    private var photo: PanoramaView? = null

    private fun send(name: String) {
        themed.getJSModule(RCTEventEmitter::class.java).receiveEvent(id, name, Arguments.createMap())
    }

    fun sync() {
        val key = Triple(url, mode, token)
        if (key != current) {
            clear()
            current = key
            val media = url ?: return
            val headers = token?.let { mapOf("Authorization" to "Bearer $it", "X-Travel360-Native" to "1") }.orEmpty()
            if (mode == "photo360") {
                val view = PanoramaView(themed, media, headers) { event -> send(event) }
                photo = view
                addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            } else {
                val view = LayoutInflater.from(themed).inflate(
                    if (mode == "video360") R.layout.travel_video_spherical else R.layout.travel_video, this, false
                ) as PlayerView
                val http = DefaultHttpDataSource.Factory().setDefaultRequestProperties(headers)
                val engine = ExoPlayer.Builder(themed)
                    .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(themed, http))).build()
                engine.addListener(object : Player.Listener {
                    override fun onPlaybackStateChanged(state: Int) {
                        when (state) {
                            Player.STATE_READY -> send("topTravelMediaReady")
                            Player.STATE_ENDED -> send("topTravelMediaEnded")
                        }
                    }
                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) { send("topTravelMediaError") }
                })
                engine.setMediaItem(MediaItem.fromUri(Uri.parse(media)))
                engine.prepare()
                video = engine
                view.player = engine
                addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            }
        }
        video?.playWhenReady = playing
        photo?.setRotationPhase(phase)
    }

    fun clear() {
        video?.release()
        video = null
        photo?.release()
        photo = null
        removeAllViews()
    }

    override fun onDetachedFromWindow() {
        clear()
        current = null
        super.onDetachedFromWindow()
    }
}

@UnstableApi
class TravelMediaManager : SimpleViewManager<TravelMediaView>() {
    override fun getName() = "TravelMedia"
    override fun createViewInstance(context: ThemedReactContext) = TravelMediaView(context)
    @ReactProp(name = "mediaUrl") fun url(view: TravelMediaView, value: String?) { view.url = value }
    @ReactProp(name = "mediaType") fun mode(view: TravelMediaView, value: String?) { view.mode = value }
    @ReactProp(name = "sessionToken") fun token(view: TravelMediaView, value: String?) { view.token = value }
    @ReactProp(name = "playing") fun play(view: TravelMediaView, value: Boolean) { view.playing = value }
    @ReactProp(name = "phase") fun phase(view: TravelMediaView, value: Float) { view.phase = value }

    override fun onAfterUpdateTransaction(view: TravelMediaView) {
        super.onAfterUpdateTransaction(view)
        view.sync()
    }

    override fun onDropViewInstance(view: TravelMediaView) {
        view.clear()
        super.onDropViewInstance(view)
    }

    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> = mapOf(
        "topTravelMediaReady" to mapOf("registrationName" to "onTravelMediaReady"),
        "topTravelMediaEnded" to mapOf("registrationName" to "onTravelMediaEnded"),
        "topTravelMediaError" to mapOf("registrationName" to "onTravelMediaError"),
        "topTravelMediaTouchStart" to mapOf("registrationName" to "onTravelMediaTouchStart"),
        "topTravelMediaTouchEnd" to mapOf("registrationName" to "onTravelMediaTouchEnd")
    )
}

