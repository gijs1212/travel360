# Vervolgplan Travel360

Stand op 15 december 2026 in `E:\chatgpt\travel360`. De webacceptatie bepaalt wanneer Travel360 naar Netlify kan. De Android-preview kan intussen lokaal worden getest.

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

- **Accounts en beheer.** Configureer externe verificatie- en herstelmail en test accountblokkades met de afzonderlijke beheersleutel. Werk bewaartermijnen en moderatiebeleid uit.
- **Samenwerken en meldingen.** Test meer herstel- en conflictgevallen tussen reisgenoten. Appwrite Realtime en push staan open.
- **Media.** Test HEIC-import via de fotokiezer op een echte iPhone. RAW-conversie en ordeningsvoorstellen op basis van opnametijd en GPS staan open. Onderzoek 180° en gyroscoopbediening.
- **Speler en kijkvoortgang.** Verifieer hervatten tussen apparaten. Breid het vooruitladen uit naar volgende reizen en kaarten, met instelbare cachegrenzen en wissen.
- **Kaarten.** Configureer gelicentieerde productietegels, weg- en spoorgegevens voor meerdere regio’s, hoogte- en snelheidsoverzichten en optionele terreinlagen.
- **Offline en exports.** Test achtergronduploads wanneer het tabblad gesloten is. Werk downloadbare kaartlagen, versleutelde archieven, updates en optionele reactiesnapshots uit.

## Nog bouwen na de webkern

- **Uitgebreide speler.** Trailers, herinneringen, cast, muziek met gebruiksrechten en audiobeschrijving. Test de WebVTT-ondertitels op fysieke telefoons. De eerste versie van samen kijken laat gasten de dia’s van de host volgen.
- **Reisprofiel.** Voeg bezochte landen en steden en vergelijkingen tussen reizen toe aan de wereldkaart en jaarstatistieken.
- **Andere exportformaten.** Breid de MP4 met daghoofdstukken uit met teksten en routekaarten. Interactieve 360° in een onafhankelijk HTML-bestand blijft open.
- **Android en iOS.** Test de Android-preview op een echt toestel, vooral GPS met scherm uit, offline herstel en toestemmingswijzigingen. Voeg beheer van ruwe GPS-punten en externe releasesigning toe. Voor iOS is de PWA beschikbaar en staat de native port open.

## Nog verifiëren en configureren

- Test de editor, speler, PWA-installatie en netwerkherstel op echte telefoons en tablets, met beide oriëntaties en een schermlezer. Voltooi de proeven voor 5 km wandelen, 1.000 km vliegen, de datumgrens, mediarechten en verwijdering van grote accounts.
- Valideer een volledige terugzetproef van Appwrite en Storage op staging. Configureer het eigen domein, Netlify, de API-routering, externe mail, kaarttegels, Appwrite-platformregistratie en CORS. Vervang de eerder gedeelde sleutel. Test login, HLS, server-events en hervatte exports via de uiteindelijke routering vóór de productie-uitrol.

## Adminaccount in de ontwikkelomgeving

Het gevraagde account bestaat in het geïsoleerde Appwrite-project `travel360-testing` met het server-side label `travel360admin`. Inloggen en de afgeschermde beheerfuncties zijn getest. De lokale mailvanger onderschept verificatiemail; het adres is in deze omgeving nog niet extern geverifieerd. Het account is geen Appwrite Console-beheerder en bestaat niet in het beoogde productieproject.
