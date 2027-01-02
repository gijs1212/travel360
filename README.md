# Travel360 web

Travel360 is een reisdagboek met een interactieve verhaalspeler en een bibliotheek voor draagbare reisbestanden. De browser heeft een lokale werkruimte voor concepten en geïmporteerde reizen. Met Appwrite krijgt dezelfde website accounts en gedeelde reizen.

De projectmap is `E:\chatgpt\travel360`. Een account is vereist om een nieuwe reis of een nieuw lokaal concept te maken. Een ontvangen `.travel360`-archief kun je zonder account openen.

## Start de website

Gebruik Node.js 24 LTS en npm 11. Voer deze opdrachten uit vanaf de projectmap op Windows PowerShell, Linux of macOS.

De webeditor kan uploads pauzeren en vanaf het serveroffset hervatten. In accountinstellingen beheer je de ingelogde apparaten. Afspeelvoorkeuren worden bij ingelogde gebruikers ook in het account opgeslagen.

Gebruik **Als concept opslaan** om een reis ongepubliceerd te bewaren. Met **Uploads klaarzetten** bewaar je de reis en geselecteerde bestanden in de uploadwachtrij op dit apparaat. Onder **Instellingen → Uploaden** kies je **Alleen wifi** of **Wifi en mobiele data**. Nieuwe media worden eerst in de wachtrij opgeslagen en daarna verzonden. De wachtrij blijft na herladen beschikbaar voor hetzelfde account.

Voor automatisch verzenden moet Travel360 geopend blijven. Bij heropenen gaat de wachtrij verder. Als de browser geen verbindingstype doorgeeft, wacht **Alleen wifi** op een handmatige keuze via **Upload nu via deze verbinding**. Vaste netwerkverbindingen tellen ook als toegestaan. Je kunt taken pauzeren, bewerken of verwijderen. Een geconstateerd revisieconflict bewaart de bestanden en vraagt om controle van de online reis.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Kies **Nieuwe reis**, voeg een dag en activiteit toe en upload JPEG, PNG, WebP of MP4. Kies bij een sferisch bestand handmatig de 360°-projectie. Je kunt een GPX-bestand aan een dag toevoegen. Gebruik **Meer → Downloaden** bij een reis en **Open reisbestand** op het overzicht om de ronde terug naar de lokale bibliotheek te maken.

Het overzicht staat op `/` en de hoofdpagina’s op `/reizen`, `/bibliotheek`, `/zoeken` en `/instellingen`. Gedeelde reislinks gebruiken `/reis/reisnaam_maker`, met streepjes tussen woorden. Bij gelijke links krijgt de tweede reis een korte unieke toevoeging. Oude ID-links en eerdere reisnamen blijven bereikbaar. Profielen hebben een vast adres onder `/profiel/:id` en de eigenaar kan daar een QR-code maken. Een archiefdetail onder `/bibliotheek/:id` verwijst naar de browseropslag van dit apparaat. Bij webhosting moet een directe aanvraag voor deze pagina’s de app via `index.html` laden. Stuur aanvragen onder `/api/v1` door naar de Node API.

Met de bestaande lokale Appwrite-configuratie in `work/appwrite-dev/travel360.env` start je webserver, Node API en mediaworker samen via `npm run dev:local`. Start na het openen van Docker Desktop eerst de lokale Appwrite-containers met `docker compose --env-file work/appwrite-dev/dev.env -f work/appwrite-dev/dev-compose.yml -p travel360dev up -d appwrite appwrite-worker`. De webserver staat op poort 5173 en de API op 8787. Bij een proxyfout kun je de verbinding controleren via [de API-status](http://localhost:5173/api/v1/health).

```sh
npm run build
npm run preview
```

Open [localhost:4173](http://localhost:4173) voor de productiebuild. De serviceworker wordt hier geactiveerd. Laat de app één keer volledig laden voordat je hem offline opent. Lokale reisbestanden blijven in de browseropslag van dit adres en browserprofiel. Neem voor langdurige bewaring ook een download mee.

## Sluit een eigen Appwrite-ontwikkelproject aan

1. Maak een afzonderlijke Appwrite-omgeving. Registreer de webhost van de app en controleer e-mailbezorging, toegestane retour-URL’s, uploadlimieten en HTTPS. Voor lokaal gebruik is het webadres standaard `http://localhost:5173`.
2. Kopieer `.env.example` naar `.env`. Gebruik `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` en `WEB_ORIGIN` voor de eigen omgeving. Configureer `APPWRITE_SETUP_KEY` tijdelijk voor schema- en bucketbeheer en `APPWRITE_API_KEY` apart voor de serveroperaties. Gebruik daarvoor uitsluitend de vereiste scopes. Bewaar sleutels in de serveromgeving. 
3. Bekijk de gewenste resources met `npm run appwrite:setup`. Pas die vervolgens toe met `npm run appwrite:setup -- --apply`. Het script weigert het bekende beoogde productieproject en de productiehost.
4. Start `npm run api` en `npm run worker` in aparte terminals. Houd de webontwikkelserver actief. Installeer FFmpeg en FFprobe en zet hun pad in `.env` als ze niet op het systeempad staan. Start één mediaworker per omgeving.
5. Stel optioneel `MAP_STYLE_URL` in op een toegestane MapLibre-stijl met bronvermelding. De app toont routecoördinaten als kaarttegels ontbreken. De PWA importeert archiefkaarten met deze versie uitsluitend als routecoördinaten.

Netlify is de beoogde host voor de PWA. De build staat in [`netlify.toml`](netlify.toml). De Node-API en mediaworker blijven apart draaien. De [uitrolinstructies](docs/overdracht.md#uitrol-en-herstel) beschrijven de routering en controles vóór publicatie.

Beoogde Travel360-backend is `https://appwrite.gijsoverweel.nl/v1`, project `6b1f0f530004e3c1b4c9`. Publiceer zodra het eigen webdomein en de uitrol zijn goedgekeurd. Roteer de eerder gedeelde sleutel in de Appwrite Console en plaats de vervanger rechtstreeks in de serveromgeving.

## Tests

De openbare [GPS-testreis naar RGO en AV Flakkee](https://travel360.gijsoverweel.nl/reis/lopend-naar-rgo-rijdend-naar-av-flakkee_travel360-gps-testteam) laat 60 gesimuleerde metingen zien: eerst lopen vanaf Christiaan de Vrieslaan naar RGO College, daarna rijden naar AV Flakkee. De referentietrajecten volgen wegen en paden uit [OpenStreetMap via Valhalla](https://valhalla.openstreetmap.de); adressen zijn gecontroleerd met [PDOK Locatieserver](https://www.pdok.nl/pdok-locatieserver). De GPS-simulatie bevat kleine afwijkingen, één grove meting en een ontvangstgat. Dit is geen werkelijk afgelegde rit. De weggegevens staan vast in `data/gps-middelharnis-route.json`; `infra/gps-replay-fixture.ts` maakt de ruis en `tests/gps-replay.test.ts` controleert de verwerking. Het aanmaakscript `infra/seed-gps-replay-trip.ts` gebruikt een afzonderlijk testaccount in het genegeerde `work/gps-replay-account.json`. Alleen de vorige GPS-proefreis met de bekende ID wordt na controle van de nieuwe reis verwijderd.

Maak met draaiende webserver, API en mediaworker de fictieve testreis aan:

```sh
node --experimental-strip-types infra/seed-development-trip.ts
```

Open [Drie dagen op Texel](http://localhost:5173/reis/drie-dagen-op-texel_travel360-testteam). De openbare demo bevat drie dagen, alle vier mediatypen, routes, een excursie, een GPS-privacyzone en een gesprek met antwoord en like. Het script gebruikt de geïsoleerde lokale API en bewaart de inloggegevens van de testeigenaar in `work/testreis-account.json`. Log in als testeigenaar en open **GPS beheren → GPS-preview openen** om de route met privacyzones te bekijken en segmenten te corrigeren. In **Meer → Reisgenoten** staat de openstaande voorbeelduitnodiging. De ontwikkelserver gebruikt OpenStreetMap-kaarttegels als er geen eigen kaartstijl is ingesteld.

De Android-app gebruikt GPS als primaire locatiebron. In de energiezuinige stand vraagt hij iedere minuut een GPS-meting aan, in de stand Hoge nauwkeurigheid iedere 30 seconden. Alleen als twee minuten geen bruikbare GPS-meting binnenkomt, wordt de netwerklocatie als noodoplossing gebruikt. Metingen met een nauwkeurigheid slechter dan 80 meter en onwaarschijnlijke sprongen worden niet in de zichtbare route opgenomen; de eerder ontvangen ruwe punten blijven bewaard. Gedeelde punten vormen automatisch een route op een bestaande conceptdag. Onder **GPS beheren** kan de host per dag een publicatievertraging kiezen. Privacyzones en toegang worden server-side toegepast.

Het automatisch koppelen van GPS en handmatig ingevoerde routes aan wegen staat tijdelijk uit. De kaart toont gemeten punten en laat gaten tussen onbetrouwbare metingen zichtbaar. De bestaande Texelse OpenStreetMap-gegevens blijven als ontwikkelfixture in de repository voor een latere, afzonderlijke wegkoppeling.

De demo gebruikt [Haven van Oudeschild door Rasbak](https://commons.wikimedia.org/wiki/File:Oudeschild,_Texel.jpg) onder [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), [Vuurtoren Eierland door Bj.schoenmakers](https://commons.wikimedia.org/wiki/File:Vuurtoren_Eierland_Texel.jpg) onder CC0 en [Texels strandpanorama door Bert Niehaus](https://commons.wikimedia.org/wiki/File:Texel_(the_Netherlands)_beach,_equirectangular.png) onder [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). De foto's zijn verkleind. De twee demonstratievideo's zijn uit de havenfoto en het panorama gemaakt en behouden hun respectieve licenties. Twee testaccounts leveren gesimuleerde GPS-punten. Op de eerste dag onderbreekt een privacyzone van 130 meter de lijn en verschijnt de omweg van Noor als apart GPS-traject. **Opgenomen** betekent in deze demo dat de route uit gesimuleerde punten komt.

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Voor Microsoft Edge op Windows kun je `$env:PW_BROWSER_CHANNEL='msedge'` instellen. De browsertest maakt een lokaal dagboek, voegt media toe, exporteert een archief, schakelt het netwerk uit en opent het verhaal via de offline app. Testbestanden dragen fictieve namen en staan los van productiegegevens.

Zie [de overdracht](docs/overdracht.md) voor de rechten en het archiefformaat, en [de functiestatus](docs/functiestatus.md) voor wat volledig, gedeeltelijk of nog niet gebouwd is.

De [vervolgplanning](docs/plan-vervolg.md) beschrijft de stappen naar webacceptatie en het latere Android-werk.
