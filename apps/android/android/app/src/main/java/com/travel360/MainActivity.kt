package com.travel360

import android.app.UiModeManager
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import com.travel360.tv.TvActivity
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Some TV launchers send the ordinary phone launcher intent.
    val mode = getSystemService(UiModeManager::class.java).currentModeType
    if (mode == Configuration.UI_MODE_TYPE_TELEVISION) {
      startActivity(Intent(this, TvActivity::class.java))
      finish()
    }
  }


  override fun onResume() {
    super.onResume()
    if (TrackingService.isRunning || checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) return
    val state = getSharedPreferences(TrackingService.PREFS, MODE_PRIVATE)
    val trip = state.getString("trip", null) ?: return
    val uid = state.getString("uid", null) ?: return
    runCatching {
      androidx.core.content.ContextCompat.startForegroundService(this, Intent(this, TrackingService::class.java).setAction(TrackingService.START)
        .putExtra("restored", true).putExtra("trip", trip).putExtra("uid", uid).putExtra("share", state.getBoolean("share", false))
        .putExtra("deferred", state.getBoolean("deferred", false)).putExtra("paused", state.getBoolean("paused", false)))
    }
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "Travel360"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
