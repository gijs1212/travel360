# Vervolgplan Travel360

Status: 15 december 2026. Werkmap: `E:\chatgpt\travel360`. Eerst de website afronden en accepteren; daarna pas native Android. De bestaande gelijknamige site en het beoogde productieproject blijven buiten de ontwikkel- en testwerkzaamheden.

## Volgorde en opleverpunten

| Stap | Richtduur | Werk | Klaar wanneer |
| --- | --- | --- | --- |
| 1. Bezoekerspreview | Eerst | Volledige bezoekersweergave en directe rechtenproeven voor concepten, leden, media en routes. | De preview komt overeen met de echte bezoekersrechten en schrijft geen kijkvoortgang. |
| 2. Samenwerken | Daarna | Uitnodigingen, afzonderlijke lidrechten, gelijktijdige edits, vergelijking, herstel en toegankelijke editorbediening afronden. | Twee reizigers bewerken tegelijk zonder gegevensverlies; alle rechten en privacystanden slagen via scherm en directe API. |
| 3. Routes | Daarna | Routebewerking, gezamenlijke GPS-route, privacyzones, publicatievertraging en eigen gelicentieerde tegels. | Wandeling, vlucht en datumgrens tonen correcte lijn, vervoer en fallback; verborgen routepunten blijven server-side afgeschermd. |
| 4. Speler, uploads en exports | Daarna | Vier mediatypen en 360°-bediening op apparaten afronden; uploadwachtrij, cachelimieten, grote archieven, HLS en workerherstart belasten. | Een grote reis speelt correct op telefoon, tablet en desktop, ook bij traag netwerk; export bevat alle vereiste bestanden. |
| 5. Offline | Als laatste | Offline bibliotheek, opslagdruk, corrupte archieven en accountloze afspeelproeven afronden. | Een grote reis opent zonder account en netwerk; import faalt veilig bij beschadiging of te weinig ruimte. |

Na elke stap worden de webbuild, relevante tests en [functiestatus](functiestatus.md) bijgewerkt. Na deze vijf stappen volgen webacceptatie en uitrolvoorbereiding: toegankelijkheid, beveiliging, back-up en herstel, externe mail, HTTPS, PWA-installatie, domein en sleutelrotatie. Productie-uitrol volgt alleen na afzonderlijke toestemming.

De actuele resultaten staan in de [functiestatus](functiestatus.md). De resterende functies hieronder komen uit het masterplan en de latere wensen.

## Nog bouwen voor de webkern

- **Accounts en beheer.** Externe verificatie- en herstelmail, uitgebreider gebruikersbeheer, profielrapportages, moderatiebeleid, opslagstatistieken, inzicht in transcode- en exporttaken, foutdiagnostiek, auditweergave en beheer van bewaartermijnen.
- **Samenwerken.** Complexer herstel van dagen en activiteiten, verdere conflictgevallen tussen meerdere reisgenoten en uitgebreidere live updates. Appwrite Realtime en push zijn nog open.
- **Sociaal en zoeken.** Reacties op afzonderlijke dagen, activiteiten en media, inclusief een reactiepaneel in de speler. Eigen reacties wijzigen, grotere gesprekken pagineren, vermeldingen, meldingsvoorkeuren, stille uren en optionele likemeldingen. Favorieten, bookmarks, recent bekeken en zoeken op datum en tags.
- **Media.** Mapimport, herkenning of omzetting van aanvullende formaten zoals HEIC en RAW, opsporen van duplicaten, voorstellen voor dag en activiteit op basis van opnametijd en GPS, eigen alt-tekst, tags, coveruitsnede, videoposter, trimmen en roteren. Instelbare startkijkrichting voor 360°. 180°-media en gyroscoopbediening zijn optioneel.
- **Speler en kijkvoortgang.** Springen naar een specifieke activiteit, een dag handmatig als gezien markeren, geschatte totale speelduur en verdere controle van hervatten tussen apparaten. Uitbreiding van het vooruitladen naar volgende reizen en kaarten, met instellingen voor cachegrootte en wissen.
- **Kaarten.** Gelicentieerde productietegels en kaartstijl, dekkend weg- en spoornet voor andere regio’s, markers die naar een activiteit springen, KML-import, GPX-export, segmenten samenvoegen, stops en een hoogte-, afstands-, snelheids- en tijdsoverzicht. Satelliet- en terreinlagen waar de tegelprovider ze aanbiedt.
- **Offline en exports.** Verdergaande synchronisatie op de achtergrond waar het platform dat ondersteunt, downloadbare kaartlagen met geschikte licentie en een scherm voor voortgang en annuleren van cloudexports. Optioneel een reactie- en likesnapshot, wachtwoordversleuteling en archiefupdates op verzoek.

## Nog bouwen na de webkern

- **Reisplanning.** Kalender en kaart met bestemmingen, verblijf, vervoer en activiteiten. Taken, paklijsten, voorstellen, stemmen, gezamenlijke notities, afgeschermde boekingsdocumenten, gepland tegenover werkelijk en het omzetten van een geplande activiteit naar het dagboek. Optioneel weer via een gekozen bron.
- **Budget.** Begroting en uitgaven, bonnen, meerdere valuta met bron en koersdatum, kostenaandelen per deelnemer en verrekening.
- **Slim dagboek en optionele AI.** Spraaknotities en transcriptie, tekstverbetering, samenvattingen, tags, slimme zoekfunctie en vertaling op verzoek. De gebruiker beoordeelt voorstellen en kiest welke inhoud naar een provider gaat.
- **Uitgebreide speler.** Hoogtepunten, trailers, eigen afspeellijsten, favoriete momenten, herinneringen en jaaroverzichten. TV-, cast- en presentatiemodus, muziek met gebruiksrechten, automatische verlaging van muziek tijdens video, ondertitels, audiobeschrijving en gesynchroniseerd samen kijken.
- **Reisprofiel.** Wereldkaart met bezochte landen en steden, statistieken over reizen, dagen, afstand, vervoer en media. Reizen vergelijken en de zichtbaarheid van statistieken instellen.
- **Andere exportformaten.** PDF-reisboek, gewone MP4 met gekozen kijkrichting voor 360° en een zelfstandige offline HTML-viewer.
- **Android en iOS.** Na webacceptatie volgen de native Android-app, lokale bibliotheek en 360°-speler, GPS-foregroundservice, offline batchsync, toestemmings- en batterijgedrag, inzage en verwijderen van ruwe GPS-punten, toesteltests, debug-APK en getekende releasebundel. Daarna volgt iOS-voorbereiding.

## Nog verifiëren en configureren

- Test de editor, speler, PWA-installatie en netwerkherstel op echte telefoons en tablets, met beide oriëntaties en een schermlezer. Voltooi de proeven voor 5 km wandelen, 1.000 km vliegen, de datumgrens, mediarechten en verwijdering van grote accounts.
- Valideer een volledige terugzetproef van Appwrite en Storage op staging. Configureer het eigen domein, Netlify, de API-routering, externe mail, kaarttegels, Appwrite-platformregistratie en CORS. Vervang de eerder gedeelde sleutel. Test login, HLS, server-events en hervatte exports via de uiteindelijke routering vóór de productie-uitrol.

## Adminaccount in de ontwikkelomgeving

Het gevraagde account bestaat in het geïsoleerde Appwrite-project `travel360-testing` met het server-side label `travel360admin`. Inloggen en de afgeschermde beheerfuncties zijn getest. De lokale mailvanger onderschept verificatiemail; het adres is in deze omgeving nog niet extern geverifieerd. Het account is geen Appwrite Console-beheerder en bestaat niet in het beoogde productieproject.
