package com.travel360

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      useDevSupport = BuildConfig.DEBUG,
      packageList =
        PackageList(this).packages.apply {
          add(TravelPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    getSharedPreferences(TrackingService.PREFS, MODE_PRIVATE).edit().clear().apply()
    loadReactNative(this)
  }
}
