# Travel360 voor Android

Gebruik JDK 17, Android SDK 36 en NDK 27.1.12297006. Android 7.0 (API 24) is de minimale versie.

Start de lokale webserver en API met npm run dev:local in de hoofdmap. Installeer de Android-afhankelijkheden met npm ci in apps/android.

## Lokaal testen

Bouw met ./gradlew.bat :app:assemblePreview vanuit apps/android/android. Gebruik ./gradlew op Linux. De APK in app/build/outputs/apk/preview/app-preview.apk bevat de JavaScript-bundel en gebruikt de debughandtekening. Gebruik voor de preview `TRAVEL360_ANDROID_DEV_API=https://travel360.gijsoverweel.nl/api/v1`, of een lokaal webadres dat zowel de website als /api/v1 serveert.

Voor een toestel via USB voer je adb reverse tcp:8787 tcp:8787 uit. Zet TRAVEL360_ANDROID_DEV_API vóór de build op http://127.0.0.1:8787/api/v1. Installeer met adb install -r app/build/outputs/apk/preview/app-preview.apk.

De preview toont de webversie in een WebView. De knop Offline reizen opent de native bibliotheek en speler. Downloads lopen via de native archiefimport. GPS-opname staat standaard geselecteerd bij een nieuwe huidige reis in de telefoonapp. GPS vraagt toestemming in de zichtbare app, registreert via een foregroundservice en bewaart batches in SQLite. Het eerste beschikbare punt wordt direct verzonden zodra de reis op de server is opgeslagen. Daarna synchroniseert de service iedere vijf minuten via wifi en iedere vijftien minuten via mobiele data, ook wanneer het scherm uit is. Bij netwerkherstel worden alle opgeslagen batches zonder de normale wachttijd ingehaald. Een aan het netwerk gekoppelde, persistente Android-taak synchroniseert ook na het stoppen van de opname. Bevestigde punten worden pas na HTTP 200 uit SQLite verwijderd. Test het opnemen met vergrendeld scherm, ingetrokken toestemming, herstart en herstel na wegvallend netwerk op een fysiek toestel.

Gebruik voor een release TRAVEL360_ANDROID_API met het definitieve HTTPS-adres en /api/v1. Bouw de bundel met :app:bundleRelease en gebruik externe signing voor distributie.

## Telefoon en Android TV

Dezelfde preview-APK (pakket com.travel360) bevat beide startactiviteiten. Android TV en Google TV openen de Travel360-tv-ontvanger vanaf het tv-startscherm. Een telefoon opent de gewone app. De tv-ontvanger gebruikt de zescijferige code van de telefoon, heeft geen GPS of touchscreen nodig en gebruikt dezelfde webspeler.

## Meldingen voor nieuwe reisdagen

Voeg het Firebase-bestand `google-services.json` voor `com.travel360` toe aan `android/app/` om de pushknop te activeren. Configureer Firebase Cloud Messaging op de API-server volgens de [overdracht](../../docs/overdracht.md). Zet de pushmeldingen na het inloggen aan en geef Android toestemming. Het meldingskanaal heet **Nieuwe reisdagen**.
