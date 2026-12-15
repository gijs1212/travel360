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

De bezoekerspreview filtert nu conceptdagen en onafgewerkte media, weigert onbevoegden en gebruikt de verhaalspeler zonder kijkvoortgang te wijzigen. Bij samenwerken zijn afzonderlijke route- en publicatierechten getest. De routefallback tekent lijn en positie zonder tegels. Speler, uploadwachtrij en kleine offline archieven hebben gerichte controles; de volledige acceptatiepunten in de tabel zijn nog niet bereikt. Platformbeheer, externe mail en grote verwijderproeven blijven ook open.

## Daarna

De Android-app start na webacceptatie met login, lokale bibliotheek, verhaalspeler en Kotlin-GPS-service. Planning helpt reizigers vóór vertrek met dagen, taken en reserveringen. Budget houdt begrote en werkelijke kosten per reis en deelnemer bij. Optionele AI kan met toestemming media ordenen, teksten voorstellen en vertalen; verwerking van privé-inhoud vereist vooraf duidelijke keuze en afscherming. Deze uitbreidingen krijgen pas een bouwplanning nadat de webkern is geaccepteerd.

## Adminaccount in de ontwikkelomgeving

Het gevraagde account bestaat in het geïsoleerde Appwrite-project `travel360-testing` met het server-side label `travel360admin`. Inloggen en de afgeschermde beheerfuncties zijn getest. De lokale mailvanger onderschept verificatiemail; het adres is in deze omgeving nog niet extern geverifieerd. Het account is geen Appwrite Console-beheerder en bestaat niet in het beoogde productieproject.
