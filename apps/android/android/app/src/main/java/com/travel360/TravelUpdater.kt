package com.travel360

import android.app.Activity
import android.app.AlertDialog
import android.app.Application
import android.app.ProgressDialog
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Installs a verified, newer universal APK using the system package installer. */
object TravelUpdater : Application.ActivityLifecycleCallbacks {
    private val worker = Executors.newSingleThreadExecutor()
    private val releaseApi = "https://api.github.com/repos/gijs1212/travel360/releases?per_page=20"
    private val versionPattern = Regex("[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}")
    private val maxBytes = 250L * 1024 * 1024
    private var checking = false
    private var downloading = false
    private var lastCheck = 0L
    private var pendingInstall: File? = null

    private data class Release(val name: String, val url: String, val size: Long, val sha: String)
    private fun version(name: String): Long = name.split('.').fold(0L) { total, part -> total * 100000 + part.toLong() }
    private fun current(activity: Activity) = !activity.isFinishing && !activity.isDestroyed

    private fun connection(address: String): HttpURLConnection {
        var url = URL(address)
        repeat(5) {
            require(url.protocol == "https" && (url.host == "api.github.com" || url.host == "github.com" || url.host.endsWith(".githubusercontent.com"))) { "Onveilige downloadlocatie." }
            val response = url.openConnection() as HttpURLConnection
            response.instanceFollowRedirects = false
            response.connectTimeout = 15000
            response.readTimeout = 30000
            response.setRequestProperty("User-Agent", "Travel360-Android/" + BuildConfig.VERSION_NAME)
            if (response.responseCode in 300..399) {
                val next = response.getHeaderField("Location") ?: error("Downloadverwijzing ontbreekt.")
                response.disconnect()
                url = URL(url, next)
            } else {
                if (response.responseCode != 200) { response.disconnect(); error("GitHub is tijdelijk niet bereikbaar.") }
                return response
            }
        }
        error("Te veel downloadverwijzingen.")
    }

    private fun newest(): Release? {
        val response = connection(releaseApi)
        val releases = try { JSONArray(response.inputStream.bufferedReader().use { it.readText() }) } finally { response.disconnect() }
        val choices = mutableListOf<Release>()
        for (i in 0 until releases.length()) {
            val release = releases.getJSONObject(i)
            val name = release.optString("tag_name").removePrefix("v")
            if (release.optBoolean("draft") || !versionPattern.matches(name) || version(name) <= version(BuildConfig.VERSION_NAME)) continue
            val assets = release.getJSONArray("assets")
            for (j in 0 until assets.length()) {
                val asset = assets.getJSONObject(j)
                val expected = "Travel360-$name.apk"
                val sha = asset.optString("digest").removePrefix("sha256:")
                val size = asset.optLong("size")
                val url = "https://github.com/gijs1212/travel360/releases/download/v$name/$expected"
                if (asset.optString("name") == expected && asset.optString("browser_download_url") == url && size in 1..maxBytes && Regex("[0-9a-f]{64}").matches(sha))
                    choices.add(Release(name, url, size, sha))
            }
        }
        return choices.maxByOrNull { version(it.name) }
    }

    fun check(activity: Activity, manual: Boolean = false) {
        activity.runOnUiThread {
            if (checking || downloading || !current(activity)) return@runOnUiThread
            if (!manual && System.currentTimeMillis() - lastCheck < 4 * 60 * 60 * 1000L) return@runOnUiThread
            checking = true
            worker.execute {
                val result = runCatching { newest() }
                activity.runOnUiThread {
                    checking = false
                    if (!current(activity)) return@runOnUiThread
                    if (result.isSuccess) lastCheck = System.currentTimeMillis()
                    val release = result.getOrNull()
                    when {
                        release != null -> AlertDialog.Builder(activity).setTitle("Travel360 ${release.name} beschikbaar")
                            .setMessage("Download de update (${release.size / 1000000} MB) en installeer hem rechtstreeks. Je reizen en instellingen blijven behouden.")
                            .setPositiveButton("Downloaden") { _, _ -> download(activity, release) }
                            .setNegativeButton("Later", null).show()
                        manual -> AlertDialog.Builder(activity).setTitle("Travel360-update")
                            .setMessage(if (result.isSuccess) "Je hebt de nieuwste versie (${BuildConfig.VERSION_NAME})." else "Controleren mislukt. Probeer het opnieuw met internet.")
                            .setPositiveButton("OK", null).show()
                    }
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun verify(activity: Activity, file: File, release: Release) {
        require(file.length() == release.size) { "De APK-download is onvolledig." }
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input -> val buffer = ByteArray(65536); while (true) { val count = input.read(buffer); if (count < 0) break; digest.update(buffer, 0, count) } }
        require(digest.digest().joinToString("") { "%02x".format(it) } == release.sha) { "De APK-controlesom klopt niet." }
        val flag = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val pm = activity.packageManager
        val installed = pm.getPackageInfo(activity.packageName, flag)
        val update = pm.getPackageArchiveInfo(file.absolutePath, flag) ?: error("Ongeldig APK-bestand.")
        fun code(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
        fun signatures(info: PackageInfo) = (if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures)?.toSet()
        require(update.packageName == installed.packageName && update.versionName == release.name && code(update) > code(installed)) { "De APK is geen geldige Travel360-update." }
        require(!signatures(installed).isNullOrEmpty() && signatures(installed) == signatures(update)) { "De APK-handtekening komt niet overeen." }
    }

    @Suppress("DEPRECATION")
    private fun download(activity: Activity, release: Release) {
        if (downloading) return
        downloading = true
        val progress = ProgressDialog(activity).apply {
            setTitle("Travel360 downloaden"); setProgressStyle(ProgressDialog.STYLE_HORIZONTAL); max = 100; setCancelable(false); show()
        }
        worker.execute {
            val directory = File(activity.cacheDir, "updates").apply { mkdirs() }
            val file = File(directory, "Travel360-${release.name}.apk")
            val result = runCatching {
                if (file.exists() && runCatching { verify(activity, file, release) }.isSuccess) return@runCatching
                file.delete()
                require(directory.usableSpace > release.size * 2) { "Onvoldoende opslagruimte voor de update." }
                val response = connection(release.url)
                try {
                    response.inputStream.use { input -> file.outputStream().use { output ->
                        val buffer = ByteArray(65536); var total = 0L; var percent = -1
                        while (true) {
                            val count = input.read(buffer); if (count < 0) break
                            total += count; require(total <= release.size) { "De APK is groter dan verwacht." }; output.write(buffer, 0, count)
                            val next = (total * 100 / release.size).toInt()
                            if (next != percent) { percent = next; activity.runOnUiThread { progress.progress = next } }
                        }
                    } }
                } finally { response.disconnect() }
                verify(activity, file, release)
                directory.listFiles()?.filter { it != file }?.forEach { it.delete() }
            }
            if (result.isFailure) file.delete()
            activity.runOnUiThread {
                downloading = false
                if (!current(activity)) return@runOnUiThread
                progress.dismiss()
                if (result.isSuccess) install(activity, file)
                else AlertDialog.Builder(activity).setTitle("Update mislukt").setMessage(result.exceptionOrNull()?.message ?: "Probeer het opnieuw.").setPositiveButton("OK", null).show()
            }
        }
    }

    private fun install(activity: Activity, file: File) {
        try {
            if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
                pendingInstall = file
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
                return
            }
            pendingInstall = null
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".updates", file)
            activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (_: Exception) {
            pendingInstall = null
            AlertDialog.Builder(activity).setTitle("Installatie niet gestart").setMessage("Controleer of Android installatie vanuit Travel360 toestaat.").setPositiveButton("OK", null).show()
        }
    }

    override fun onActivityResumed(activity: Activity) {
        val file = pendingInstall
        if (file != null && Build.VERSION.SDK_INT >= 26 && activity.packageManager.canRequestPackageInstalls()) { install(activity, file); return }
        if (file == null) check(activity)
    }
    override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}
