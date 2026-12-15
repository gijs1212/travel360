# Functiestatus web en Android

Status op 15 december 2026. **Volledig** betekent dat de bedoelde webfunctie is gebouwd en met de genoemde lokale controles werkt. Het is geen productievrijgave.

| Functie | Status | Grens of controle |
| --- | --- | --- |
| Accountplicht voor nieuwe gedeelde en lokale reizen | Volledig | Browser en API controleren dit; archiefimport blijft zonder account mogelijk. |
| Platformbeheerder | Gedeeltelijk | Beheerscherm, server-side rechten, afhandeling van privacyverzoeken en verbergen van gemelde reacties werken lokaal; gebruikersbeheer en uitgebreid moderatiebeleid ontbreken. |
| Registratie, login, sessies, naam en profiel | Volledig | Lokaal met twee accounts en afgeschermd profiel getest. |
| E-mailverificatie en wachtwoordherstel | Gedeeltelijk | Retourlinks via lokale Mailpit getest; externe bezorging ontbreekt. |
| Profielbio, avatar, taal, zichtbaarheid, volgen en blokkeren | Gedeeltelijk | Web en API aanwezig; niet alle relaties en zichtbaarheidssituaties hebben browseracceptatie. |
| Accountexport, privacyverzoek en accountverwijdering | Gedeeltelijk | Export, verzoekstatus, adminafhandeling en basisopruiming na verwijdering werken lokaal; grote accounts en alle gekoppelde media zijn nog niet als verwijderproef getest. |
| Reisaanmaak, concept, directe en geplande publicatie | Volledig | Concepten en geplande publicatie lokaal getest. |
| Navigatie, reislinks en QR-code voor eigen profiel | Volledig | Hoofdpagina’s hebben vaste URL’s. Reislinks gebruiken titel en maker met unieke toevoeging bij gelijke namen. Oude links blijven werken. Profielpagina’s hebben een eigen URL en respecteren de zichtbaarheid van het profiel. |
| Bezoekerspreview, revisiegeschiedenis, herstel en prullenbak | Gedeeltelijk | Preview filtert conceptdagen en onafgewerkte media, weigert onbevoegden en slaat geen kijkvoortgang op; complexe revisie- en herstelgevallen vragen nog acceptatie. |
| Ledenrollen, link-/QR- en accountuitnodigingen | Gedeeltelijk | Het hostscherm toont effectieve rechten, uitnodigingstype en verloopdatum. Verlopen en ingetrokken uitnodigingen en ingetrokken toegang tot bestanden en hervatte exports zijn getest op lokaal Appwrite. |
| Gelijktijdige edits en vergelijking | Gedeeltelijk | De vergelijking geeft dagen, activiteiten en media herkenbare namen. Een online verplaatsing of verwijdering tegenover een lokale mediabewerking leidt tot een keuze waarmee een item op hoogstens één plek terugkomt. |
| Offline cloudconcept bewerken en synchroniseren | Gedeeltelijk | Bewaar een reis via **Offline concept bewaren** en open het concept via **Instellingen → Klaargezette uploads**. Offline herladen is getest met een voorbereid concept. In het geïsoleerde Appwrite-project is een titelconflict opgelost met behoud van een onafhankelijke online wijziging. Synchronisatie volgt het ingestelde uploadbeleid en vereist een geopende website. |
| Live wijzigingen | Gedeeltelijk | Beveiligde server-events en periodieke hercontrole; geen Appwrite Realtime of push. |
| Editor voor dagen, activiteiten, locatie, tijd, kopieën en volgorde | Gedeeltelijk | Webbediening aanwezig; volledige toetsenbord- en schermlezerproef ontbreekt. |
| Mediaoverzicht en bulkacties per reis | Volledig | Open het overzicht vanaf de reis of in de editor en filter op dag en mediatype. De Edge-browsertests openen een foto vanuit het overzicht en verplaatsen en kopiëren geselecteerde media. |
| Reizen zoeken en filteren | Gedeeltelijk | Reis-, locatie- en gebruikerszoekfunctie. Mediatypen kun je binnen de reis filteren. |
| Vier mediatypen, verhaalvolgorde, timer en 360°-weergave | Gedeeltelijk | Vier mediatypen zijn getest in Edge, ook met telefoonafmetingen. Tekst en foto's hebben vier ronde hoeken van 16 px. De toetsenbordfocus gaat naar de timerinstellingen en keert na sluiten terug naar de timerknop. Een schermlezerproef en fysieke apparaatproeven staan open. |
| Video vooraf laden met datalimiet | Gedeeltelijk | Stel onder **Timer** 0 tot 8 MiB in, standaard 2 MiB. Dit budget geldt voor vooraf geladen videogegevens per verhaal. Edge hergebruikte het eerste voorgeladen HLS-segment. |
| Hervatbare uploadwachtrij met wifi- of mobiele-data-keuze | Gedeeltelijk | Browser- en unitproeven, plus een Appwrite-proef met een synthetische MP4 van ruim 12 MiB over drie delen. Een ontbrekend of opnieuw verzonden deel is gecontroleerd. De wachtrij vereist een open website en wifi-detectie kan ontbreken. |
| Privémedia, HLS en cloudexport | Gedeeltelijk | Een herstart van de worker en hervatting van een afgebroken download vanaf de laatste byte zijn getest. Een downloadmanager kan het archief maximaal 24 uur hervatten zolang de reisversie en exportrechten geldig blijven. Na toegangswijziging blijven ook losse HLS-segmenten en directe bestanden afgeschermd. Een productieproef via de uiteindelijke routering staat open. |
| Lokaal `.travel360`-archief zonder netwerk | Gedeeltelijk | Een testarchief van 998 MiB is in Edge geïmporteerd en met vier mediatypen offline afgespeeld. De proef controleerde ook annuleren, onvoldoende opslag en netwerkverkeer. De importlimiet is 1 GiB per archief en 256 MiB per bestand. |
| Kaart en GPX-route op web | Gedeeltelijk | De lokale npm-server toont OpenStreetMap-tegels. De kaart beweegt onder een gecentreerd vervoersicoon. Zonder tegels blijft de routefallback beschikbaar. Eigen productietegels vragen configuratie. |
| Gezamenlijke GPS-routes en privacyzones | Gedeeltelijk | Hosts kiezen het hoofdspoor, stellen zones en vertraging in, splitsen segmenten en corrigeren vervoer in de GPS-preview. De preview toont welke route zichtbaar wordt en hoeveel GPS-punten en verbindingen de zones afschermen. Na wijziging van de onderliggende GPS-geometrie kan een correctie opnieuw nodig zijn. De demo en integratietests gebruiken gesimuleerde punten. |
| Native Android-app en GPS-foregroundservice | Niet gebouwd | Android is op verzoek gepauzeerd. Voorbereidende broncode geldt niet als oplevering. |
| Planning, budget en optionele AI | Niet gebouwd | Bedoeling en acceptatiepunten staan in [toelichting](planning-ai-budget.md). |
| Back-up en herstel | Gedeeltelijk | Lokale PostgreSQL-herstelproef met 169 tabellen geslaagd. Volledig herstel van Storage en Appwrite op staging staat open. |
| Productie-uitrol, externe mail en sleutelrotatie | Niet uitgevoerd | Vereisen een stagingomgeving, productieconfiguratie en uitroltoestemming. |
