# Travel360 voor Google Play

## Bouw en ondertekening

- Pakketnaam `com.travel360`, versie 1.2 en versiecode 3, Android 7.0 of hoger, target SDK 36.
- Lokale releasebundel `apps/android/android/app/build/outputs/bundle/release/app-release.aab`. De bundel is gebouwd met de publieke Travel360-URL. De ZIP-integriteit en de 16 KiB ELF-uitlijning van alle 26 64-bits native bibliotheken zijn gecontroleerd. De bundel heeft nog geen uploadhandtekening.
- Maak in Android Studio of met de eigen beveiligde workflow een upload-key aan. Bewaar het keystore-bestand en wachtwoorden buiten de repository. Google Play App Signing gebruikt deze sleutel voor uploads.
- Configureer voor een ondertekende build de omgevingsvariabelen `TRAVEL360_ANDROID_API`, `TRAVEL360_ANDROID_VERSION_CODE`, `TRAVEL360_ANDROID_VERSION_NAME`, `TRAVEL360_UPLOAD_STORE_FILE`, `TRAVEL360_UPLOAD_STORE_PASSWORD`, `TRAVEL360_UPLOAD_KEY_ALIAS` en `TRAVEL360_UPLOAD_KEY_PASSWORD`. Bouw vanuit `apps/android/android` met `gradlew.bat :app:bundleRelease`. Zonder de vier upload-keyvariabelen wordt een ongetekende bundel gemaakt.
- Verhoog de versiecode voor iedere volgende Google Play-release. Laat de Play Console de uiteindelijke signing, pakketnaam en manifest controleren.

[Android app signing](https://developer.android.com/studio/publish/app-signing)
[Google Play target API](https://support.google.com/googleplay/android-developer/answer/11926878)

## Concept winkelvermelding

**Naam:** Travel360

**Korte beschrijving:** Leg samen je reis vast met foto's, video's, 360°-beelden en GPS-routes.

**Volledige beschrijving**

Maak je eigen reisdagboek en deel je belevenissen met reisgenoten, vrienden of iedereen. Voeg foto's, video's en 360°-media toe aan reisdagen en kijk later terug in de interactieve verhaalspeler. Bekijk routes en gedeelde locaties, bepaal zelf de zichtbaarheid en sla reizen op in de offline bibliotheek. Met toestemming kan de Android-app tijdens een reis GPS vastleggen terwijl het scherm uit staat. Uploads worden bij een onderbreking bewaard voor een volgende poging.

Categorie: Reizen en lokaal. Het bestaande 512-pixel app-icoon staat in `apps/web/public/icon-512.png`. Voorlopige winkelassets staan in `work/play-store`: drie screenshots van de echte webinterface met fictieve reisgegevens (1080 × 1920), app-icoon (512 × 512) en feature graphic (1024 × 500). Controleer de screenshots op een fysiek toestel voor de uiteindelijke inzending. Bevestig het supportadres en de contactgegevens voordat de vermelding wordt ingediend.

## Appinhoud voor de Play Console

- Privacybeleid: `https://travel360.gijsoverweel.nl/privacy`.
- Accountverwijdering: `https://travel360.gijsoverweel.nl/account-verwijderen`. Deze pagina bevat een rechtstreekse login en de bestaande accountverwijderingsprocedure.
- Accountgegevens: e-mailadres, weergavenaam, profielgegevens, authenticatiegegevens. Reisinformatie: door gebruikers aangeleverde tekst, media, reacties, uitnodigingen en gedeelde GPS-locaties. Pushregistratie gebruikt een apparaatgebonden token. Controleer deze categorieën en verwerkingsdoelen tegen de productieconfiguratie in de Data Safety-vragenlijst; de uiteindelijke verklaring moet door de beheerder worden bevestigd.
- GPS: een door de reiziger gestarte locatie-foregroundservice met permanente melding en pauze/stop. Vul de locatie-foregroundservicedeclaratie in en lever zo nodig een video van de toestemmings- en opnameflow. Geen stilzwijgende GPS-start.
- App-toegang voor review: verstrek een afzonderlijk reviewaccount met een voorbeeldreis. Gebruik geen persoonlijke productieaccountgegevens.
- Test minimaal de login, accountverwijderingsflow, GPS met scherm uit, offline downloaden en de webverbinding op een fysiek toestel. Voer de interne test uit voordat de productie-uitrol wordt aangevraagd.

## Nog nodig vóór indienen

Het Play Console-account, de ondertekende AAB, bevestigde privacy- en supportcontactgegevens, acceptatie van de winkelassets en de daadwerkelijke fysieke toestel- en Play Console-acceptatietests. Voor pushmeldingen is de Firebase-configuratie nog vereist. Er is geen winkelpublicatie uitgevoerd.
