# Travel360 voor Android

Gebruik JDK 17, Android SDK 36 en NDK 27.1.12297006. Android 7.0 (API 24) is de minimale versie.

Start de lokale webserver en API met npm run dev:local in de hoofdmap. Installeer de Android-afhankelijkheden met npm ci in apps/android.

## Lokaal testen

Bouw met ./gradlew.bat :app:assemblePreview vanuit apps/android/android. Gebruik ./gradlew op Linux. De APK in app/build/outputs/apk/preview/app-preview.apk bevat de JavaScript-bundel en gebruikt de debughandtekening. De standaardverbindingsroute is http://10.0.2.2:8787/api/v1 voor de emulator.

Voor een toestel via USB voer je adb reverse tcp:8787 tcp:8787 uit. Zet TRAVEL360_ANDROID_DEV_API vóór de build op http://127.0.0.1:8787/api/v1. Installeer met adb install -r app/build/outputs/apk/preview/app-preview.apk.

De preview bevat inloggen, een reislijst, conceptdagen, media, de lokale bibliotheek en de native speler. GPS vraagt toestemming in de app, registreert via een foregroundservice en bewaart batches in SQLite. Synchronisatie wordt vanuit de geopende app hervat. Test het opnemen met vergrendeld scherm, ingetrokken toestemming, herstart en herstel na wegvallend netwerk op een fysiek toestel.

Gebruik voor een release TRAVEL360_ANDROID_API met het definitieve HTTPS-adres en /api/v1. Bouw de bundel met :app:bundleRelease en gebruik externe signing voor distributie.

## Meldingen voor nieuwe reisdagen

Voeg het Firebase-bestand `google-services.json` voor `com.travel360` toe aan `android/app/` om de pushknop te activeren. Configureer Firebase Cloud Messaging op de API-server volgens de [overdracht](../../docs/overdracht.md). Zet de pushmeldingen na het inloggen aan en geef Android toestemming. Het meldingskanaal heet **Nieuwe reisdagen**.
