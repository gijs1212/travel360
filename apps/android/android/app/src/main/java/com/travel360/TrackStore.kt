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

class TrackStore(context: Context) : SQLiteOpenHelper(context, "travel360-track.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE points (id TEXT PRIMARY KEY, uid TEXT NOT NULL, trip TEXT NOT NULL, share INTEGER NOT NULL, time INTEGER NOT NULL, payload TEXT NOT NULL)")
        db.execSQL("CREATE INDEX points_account_time ON points(uid, time)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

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

