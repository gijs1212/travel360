package com.travel360

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.opengl.GLES20.*
import android.opengl.GLSurfaceView
import android.opengl.GLUtils
import android.view.MotionEvent
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.PI

class PanoramaView(context: Context, url: String, headers: Map<String, String>, private val event: (String) -> Unit) : GLSurfaceView(context) {
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var image: Bitmap? = null
    @Volatile private var yaw = 0f
    @Volatile private var pitch = 0f
    @Volatile private var phase = 0f
    private var lastX = 0f
    private var lastY = 0f
    @Volatile private var closed = false
    private val viewRenderer = Projection()

    init {
        contentDescription = "360 graden foto. Sleep om rond te kijken."
        setEGLContextClientVersion(2)
        setRenderer(viewRenderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        worker.execute {
            try {
                val downloaded = if (url.startsWith("file:")) {
                    BitmapFactory.decodeFile(android.net.Uri.parse(url).path)
                } else {
                    val response = URL(url).openConnection() as HttpURLConnection
                    try {
                        response.instanceFollowRedirects = false
                        response.connectTimeout = 15000
                        response.readTimeout = 15000
                        headers.forEach { (key, value) -> response.setRequestProperty(key, value) }
                        response.inputStream.use(BitmapFactory::decodeStream)
                    } finally { response.disconnect() }
                } ?: throw IllegalArgumentException("Panorama ontbreekt.")
                if (closed) downloaded.recycle()
                else {
                    image = downloaded
                    requestRender()
                    post { if (!closed) event("topTravelMediaReady") }
                }
            } catch (_: Exception) { post { if (!closed) event("topTravelMediaError") } }
        }
    }

    fun setRotationPhase(value: Float) {
        phase = value
        requestRender()
    }

    fun release() {
        closed = true
        worker.shutdownNow()
        queueEvent {
            image?.recycle()
            image = null
        }
    }

    override fun onTouchEvent(input: MotionEvent): Boolean {
        when (input.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                parent.requestDisallowInterceptTouchEvent(true)
                lastX = input.x
                lastY = input.y
                event("topTravelMediaTouchStart")
            }
            MotionEvent.ACTION_MOVE -> {
                yaw -= (input.x - lastX) / 190f
                pitch = (pitch + (input.y - lastY) / 190f).coerceIn(-1.45f, 1.45f)
                lastX = input.x
                lastY = input.y
                requestRender()
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                parent.requestDisallowInterceptTouchEvent(false)
                event("topTravelMediaTouchEnd")
                if (input.actionMasked == MotionEvent.ACTION_UP) performClick()
            }
        }
        return true
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    private inner class Projection : Renderer {
        private var texture = 0
        private var program = 0
        private var aspect = 1f
        private val vertices = ByteBuffer.allocateDirect(8 * Float.SIZE_BYTES).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f))
            position(0)
        }

        private fun shader(type: Int, code: String) = glCreateShader(type).also {
            glShaderSource(it, code)
            glCompileShader(it)
        }

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            glClearColor(.06f, .09f, .08f, 1f)
            texture = 0
            program = glCreateProgram()
            glAttachShader(program, shader(GL_VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main(){ uv=p; gl_Position=vec4(p,0.,1.); }"))
            glAttachShader(program, shader(GL_FRAGMENT_SHADER, """
                precision mediump float;
                uniform sampler2D image;
                uniform vec3 view;
                varying vec2 uv;
                void main() {
                  vec3 ray=normalize(vec3(uv.x*view.z*.72, uv.y*.72, 1.));
                  float s=sin(view.y), c=cos(view.y);
                  vec3 d=vec3(ray.x,c*ray.y+s*ray.z,-s*ray.y+c*ray.z);
                  float u=fract(.5+(atan(d.x,d.z)+view.x)/6.2831853);
                  float v=.5-asin(clamp(d.y,-1.,1.))/3.14159265;
                  gl_FragColor=texture2D(image,vec2(u,v));
                }
            """.trimIndent()))
            glLinkProgram(program)
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            glViewport(0, 0, width, height)
            aspect = width.toFloat() / height.coerceAtLeast(1)
        }

        override fun onDrawFrame(gl: GL10?) {
            glClear(GL_COLOR_BUFFER_BIT)
            val bitmap = image ?: return
            if (texture == 0) {
                val handles = IntArray(1)
                glGenTextures(1, handles, 0)
                texture = handles[0]
                glBindTexture(GL_TEXTURE_2D, texture)
                glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR)
                glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
                glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
                glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
                val limit = IntArray(1).also { glGetIntegerv(GL_MAX_TEXTURE_SIZE, it, 0) }[0].coerceAtLeast(1)
                val scale = minOf(1f, limit.toFloat() / bitmap.width, limit.toFloat() / bitmap.height)
                val upload = if (scale < 1f) Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt().coerceAtLeast(1),
                    (bitmap.height * scale).toInt().coerceAtLeast(1), true) else bitmap
                GLUtils.texImage2D(GL_TEXTURE_2D, 0, upload, 0)
                if (upload !== bitmap) upload.recycle()
            }
            glUseProgram(program)
            glActiveTexture(GL_TEXTURE0)
            glBindTexture(GL_TEXTURE_2D, texture)
            glUniform1i(glGetUniformLocation(program, "image"), 0)
            glUniform3f(glGetUniformLocation(program, "view"), yaw + phase * (2 * PI).toFloat(), pitch, aspect)
            val position = glGetAttribLocation(program, "p")
            glEnableVertexAttribArray(position)
            glVertexAttribPointer(position, 2, GL_FLOAT, false, 0, vertices)
            glDrawArrays(GL_TRIANGLE_STRIP, 0, 4)
        }
    }
}

