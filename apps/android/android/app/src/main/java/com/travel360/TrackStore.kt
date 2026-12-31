package com.travel360

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.location.Location
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

class TrackStore(context: Context) : SQLiteOpenHelper(context, "travel360-track.db", null, 3) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE points (id TEXT PRIMARY KEY, uid TEXT NOT NULL, trip TEXT NOT NULL, share INTEGER NOT NULL, time INTEGER NOT NULL, payload TEXT NOT NULL, batch TEXT, retryAfter INTEGER NOT NULL DEFAULT 0)")
        db.execSQL("CREATE INDEX points_account_time ON points(uid, time)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) db.execSQL("ALTER TABLE points ADD COLUMN batch TEXT")
        if (oldVersion < 3) db.execSQL("ALTER TABLE points ADD COLUMN retryAfter INTEGER NOT NULL DEFAULT 0")
    }

    data class Batch(val id: String, val trip: String, val share: Boolean, val ids: List<String>, val points: JSONArray)

    fun nextBatch(uid: String, preferredTrip: String? = null): Batch? {
        val db = writableDatabase
        db.beginTransaction()
        try {
            var trip = ""; var share = false; var batchId: String? = null
            val ids = mutableListOf<String>(); val points = JSONArray()
            db.rawQuery("SELECT trip, share, batch FROM points WHERE uid = ? AND retryAfter <= ? ORDER BY CASE WHEN trip = ? THEN 0 ELSE 1 END, time ASC, id ASC LIMIT 1", arrayOf(uid, System.currentTimeMillis().toString(), preferredTrip ?: "")).use { cursor ->
                if (!cursor.moveToFirst()) return null
                trip = cursor.getString(0); share = cursor.getInt(1) != 0; batchId = cursor.getString(2)
            }
            val existing = batchId
            val where = if (existing == null) "uid = ? AND trip = ? AND share = ? AND batch IS NULL AND retryAfter <= ?" else "uid = ? AND batch = ?"
            val args = if (existing == null) arrayOf(uid, trip, if (share) "1" else "0", System.currentTimeMillis().toString()) else arrayOf(uid, existing)
            db.query("points", arrayOf("id", "payload"), where, args, null, null, "time ASC, id ASC", "100").use { cursor ->
                while (cursor.moveToNext()) { ids.add(cursor.getString(0)); points.put(JSONObject(cursor.getString(1))) }
            }
            if (ids.isEmpty()) return null
            val id = existing ?: UUID.randomUUID().toString()
            if (existing == null) {
                val markers = ids.joinToString(",") { "?" }
                db.update("points", ContentValues().apply { put("batch", id) }, "uid = ? AND id IN ($markers)", (listOf(uid) + ids).toTypedArray())
            }
            db.setTransactionSuccessful()
            return Batch(id, trip, share, ids, points)
        } finally { db.endTransaction() }
    }

    fun hasPending(uid: String): Boolean = readableDatabase.query("points", arrayOf("id"), "uid = ? AND retryAfter <= ?", arrayOf(uid, System.currentTimeMillis().toString()), null, null, null, "1").use { it.moveToFirst() }


    fun deferTrip(uid: String, trip: String) {
        writableDatabase.update("points", ContentValues().apply { put("retryAfter", System.currentTimeMillis() + 3600000L) }, "uid = ? AND trip = ?", arrayOf(uid, trip))
    }

    fun deferBatch(uid: String, batch: String) {
        writableDatabase.update("points", ContentValues().apply { put("retryAfter", System.currentTimeMillis() + 3600000L) }, "uid = ? AND batch = ?", arrayOf(uid, batch))
    }

    fun insert(uid: String, trip: String, share: Boolean, location: Location) {
        val id = UUID.randomUUID().toString()
        val point = JSONObject()
            .put("id", id)
            .put("coordinates", JSONArray().put(location.longitude).put(location.latitude))
            .put("time", Instant.ofEpochMilli(location.time).toString())
            .put("zone", ZoneId.systemDefault().id)
        if (location.hasAccuracy()) point.put("accuracy", location.accuracy.toDouble())
        if (location.hasAltitude()) point.put("altitude", location.altitude)
        if (location.hasSpeed()) point.put("speed", location.speed.toDouble())
        if (location.provider in listOf("gps", "network", "passive", "fused")) point.put("provider", location.provider)
        val values = ContentValues().apply {
            put("id", id)
            put("uid", uid)
            put("trip", trip)
            put("share", if (share) 1 else 0)
            put("time", location.time)
            put("payload", point.toString())
        }
        writableDatabase.insertOrThrow("points", null, values)
    }

    fun pending(uid: String): String {
        val results = JSONArray()
        readableDatabase.query("points", arrayOf("trip", "share", "payload"), "uid = ?", arrayOf(uid), null, null, "time ASC, id ASC", "100").use { cursor ->
            while (cursor.moveToNext()) {
                results.put(JSONObject().put("tripId", cursor.getString(0))
                    .put("share", cursor.getInt(1) != 0).put("point", JSONObject(cursor.getString(2))))
            }
        }
        return results.toString()
    }

    fun confirm(uid: String, ids: List<String>) {
        if (ids.isEmpty()) return
        val markers = ids.joinToString(",") { "?" }
        writableDatabase.delete("points", "uid = ? AND id IN ($markers)", (listOf(uid) + ids).toTypedArray())
    }

    fun clear(uid: String) {
        writableDatabase.delete("points", "uid = ?", arrayOf(uid))
    }
}

