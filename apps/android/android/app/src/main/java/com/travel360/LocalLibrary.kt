package com.travel360

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.ZipFile

class LocalLibrary(private val context: Context) {
    private val directory = File(context.filesDir, "local-travel").apply { mkdirs() }
    private val safeKey = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,35}")
    private val mediaPath = Regex("media/[A-Za-z0-9_-]{1,36}\\.(jpg|png|webp|mp4|mov|webm|mkv|avi|mpg)")
    private val originalPath = Regex("originals/[A-Za-z0-9_-]{1,36}\\.(jpg|png|webp|mp4|mov|webm|mkv|avi|mpg)")
    private val maxTotal = 1024L * 1024 * 1024
    private val maxFile = 256L * 1024 * 1024

    fun open(input: InputStream): String {
        val temp = File.createTempFile("travel360-", ".zip", context.cacheDir)
        val key = UUID.randomUUID().toString()
        val destination = path(key)
        try {
            temp.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    require(total <= maxTotal) { "Dit reisbestand is groter dan 1 GB." }
                    output.write(buffer, 0, count)
                }
            }
            ZipFile(temp).use { zip ->
                val entries = zip.entries().toList()
                require(entries.size <= 4001 && entries.map { it.name }.toSet().size == entries.size) { "Ongeldige archiefstructuur." }
                require(entries.all {
                    !it.isDirectory && (it.name == "manifest.json" || mediaPath.matches(it.name) || originalPath.matches(it.name)) && it.size in 1..maxFile
                }) { "Het archief bevat een ongeldig bestandspad." }
                val total = entries.sumOf { it.size }
                require(total <= maxTotal && total < destination.parentFile!!.usableSpace) { "Er is onvoldoende opslagruimte." }
                val header = zip.getEntry("manifest.json")
                require(header != null && header.size <= 2 * 1024 * 1024) { "Het manifest ontbreekt of is te groot." }
                val headerBytes = zip.getInputStream(header).use { stream ->
                    val buffer = ByteArray(header.size.toInt())
                    var offset = 0
                    while (offset < buffer.size) {
                        val count = stream.read(buffer, offset, buffer.size - offset)
                        require(count > 0) { "Onvolledig manifest." }
                        offset += count
                    }
                    require(stream.read() < 0) { "Het manifest is te groot." }
                    buffer
                }
                val manifest = JSONObject(String(headerBytes, Charsets.UTF_8))
                require(manifest.getInt("schemaVersion") == 1) { "Dit archiefformaat wordt niet ondersteund." }
                val files = manifest.getJSONArray("files")
                val originals = manifest.optJSONArray("originals") ?: JSONArray()
                val metadata = (0 until files.length()).map(files::getJSONObject) + (0 until originals.length()).map(originals::getJSONObject)
                val trip = manifest.getJSONObject("trip")
                val media = mutableMapOf<String, String>()
                trip.optJSONObject("coverAsset")?.let { asset ->
                    require(asset.getString("status") == "ready" && media.put(asset.getString("id"), asset.getString("mime")) == null) { "Ongeldige cover." }
                }
                val days = trip.getJSONArray("days")
                for (dayIndex in 0 until days.length()) {
                    val activities = days.getJSONObject(dayIndex).getJSONArray("activities")
                    for (activityIndex in 0 until activities.length()) {
                        val assets = activities.getJSONObject(activityIndex).getJSONArray("media")
                        for (assetIndex in 0 until assets.length()) {
                            val asset = assets.getJSONObject(assetIndex)
                            require(asset.getString("status") == "ready" && media.put(asset.getString("id"), asset.getString("mime")) == null) { "Ongeldige mediaverwijzing." }
                        }
                    }
                }
                require(media.size == files.length() && metadata.size + 1 == entries.size) { "Het archief bevat ontbrekende of extra media." }
                require(metadata.map { it.getString("path") }.toSet().size == metadata.size) { "Het archief bevat dubbele bestanden." }
                destination.mkdirs()
                for (index in metadata.indices) {
                    val item = metadata[index]
                    val id = item.getString("id")
                    val name = item.getString("path")
                    val ext = name.substringAfterLast('.')
                    val isOriginal = index >= files.length()
                    require(safeKey.matches(id) && media.containsKey(id) &&
                        if (isOriginal) name == "originals/$id.$ext" && originalPath.matches(name)
                        else name == "media/$id.$ext" && mediaPath.matches(name) && mime(ext) == media[id]) {
                        "Ongeldige verwijzing naar media."
                    }
                    val entry = zip.getEntry(name) ?: throw IllegalArgumentException("Mediabestand ontbreekt.")
                    val expected = item.getLong("bytes")
                    require(expected == entry.size && expected in 1..maxFile) { "Berekende bestandslengte klopt niet." }
                    val checksum = MessageDigest.getInstance("SHA-256")
                    val target = File(destination, name)
                    target.parentFile?.mkdirs()
                    val buffer = ByteArray(64 * 1024)
                    var written = 0L
                    zip.getInputStream(entry).use { stream ->
                        target.outputStream().use { output ->
                            while (true) {
                                val count = stream.read(buffer)
                                if (count < 0) break
                                written += count
                                require(written <= expected) { "Dit bestand is groter dan opgegeven." }
                                output.write(buffer, 0, count)
                                checksum.update(buffer, 0, count)
                            }
                        }
                    }
                    val digest = checksum.digest().joinToString("") { "%02x".format(it) }
                    require(written == expected && digest == item.getString("sha256") && validMedia(target, ext)) { "Een mediabestand is beschadigd." }
                }
                File(destination, "manifest.json").writeBytes(headerBytes)
                return record(key, trip).toString()
            }
        } catch (error: Exception) {
            destination.deleteRecursively()
            throw error
        } finally {
            temp.delete()
        }
    }

    private fun record(key: String, trip: JSONObject) =
        JSONObject().put("key", key).put("trip", trip).put("directory", path(key).absolutePath)

    fun list(): String {
        val result = JSONArray()
        directory.listFiles().orEmpty().filter { it.isDirectory && safeKey.matches(it.name) }
            .sortedByDescending { it.lastModified() }.forEach { folder ->
                val header = File(folder, "manifest.json")
                if (header.isFile && header.length() <= 2 * 1024 * 1024) {
                    runCatching { result.put(record(folder.name, JSONObject(header.readText()).getJSONObject("trip"))) }
                }
            }
        return result.toString()
    }

    fun delete(key: String) {
        path(key).deleteRecursively()
    }

    private fun path(key: String): File {
        require(safeKey.matches(key)) { "Ongeldige reissleutel." }
        return File(directory, key)
    }

    private fun mime(ext: String): String? = mapOf("jpg" to "image/jpeg", "png" to "image/png", "webp" to "image/webp", "mp4" to "video/mp4", "mov" to "video/quicktime", "webm" to "video/webm", "mkv" to "video/x-matroska", "avi" to "video/x-msvideo", "mpg" to "video/mpeg")[ext]

    private fun validMedia(file: File, extension: String): Boolean {
        val header = ByteArray(16)
        file.inputStream().use { if (it.read(header) < 12) return false }
        val text = String(header, Charsets.ISO_8859_1)
        return when (extension) {
            "jpg" -> (header[0].toInt() and 255) == 255 && (header[1].toInt() and 255) == 216 && (header[2].toInt() and 255) == 255
            "png" -> (header[0].toInt() and 255) == 137 && text.substring(1, 4) == "PNG"
            "webp" -> text.startsWith("RIFF") && text.substring(8, 12) == "WEBP"
            "mp4" -> text.substring(4, 8) == "ftyp"
            "mov" -> text.substring(4, 8) in setOf("ftyp", "moov", "mdat", "wide", "free")
            "webm", "mkv" -> header.take(4).map { it.toInt() and 255 } == listOf(0x1a,0x45,0xdf,0xa3)
            "avi" -> text.startsWith("RIFF") && text.substring(8,12) == "AVI "
            "mpg" -> header[0] == 0.toByte() && header[1] == 0.toByte() && header[2] == 1.toByte() && (header[3].toInt() and 255) in setOf(0xba,0xb3)
            else -> false
        }
    }
}

