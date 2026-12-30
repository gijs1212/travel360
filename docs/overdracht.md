# Travel360 weboverdracht

## Schermen en bediening

| Scherm | Hoofdtaak |
| --- | --- |
| Reisoverzicht | Open nieuwe dagen in de verhaalspeler of ga naar eigen reizen. |
| Mijn reizen | Filter op reistoestand en open een dagboek. |
| Bibliotheek | Open, bekijk, download of verwijder een lokaal reisbestand. |
| Reisdetail | Bekijk hostnamen, tijdlijn, activiteiten, foto’s en route. Open reacties en beheeracties vanuit de reis. |
| Reiseditor | Bewerk reisgegevens, dagen, activiteiten, teksten, covers, media, GPX en publicatie. |
| Verhaalspeler | Kijk op volgorde, spring naar een hoofdstuk, bedien timer, vergroting, video en 360°. |
| Zoeken | Zoek naar reizen, bestemmingen of gebruikers. |
| Account | Registratie, login, herstel, verificatie, naam, afmelden en weergavevoorkeuren. |

De website gebruikt lokaal gebundeld DM Sans onder de OFL-licentie. De vormgeving is sober en bevat geen eigen sfeerfoto's. Covers, avatars en QR-codes zijn functionele gebruikersinhoud.

## Rechten en gegevens

| Handeling | Eigenaar | Host | Reisgenoot | Wederzijdse vriend | Overig |
| --- | --- | --- | --- | --- | --- |
| Privéreis lezen | Ja | Ja | Ja | | |
| Vriendenreis lezen | Ja | Ja | Ja | Als er geen blokkade is | |
| Openbare gepubliceerde reis lezen | Ja | Ja | Ja | Ja | Ja, ook anoniem |
| Reis bewerken, publiceren of exporteren | Ja | Ja | Eigen activiteiten | | |
| Een lid tot host benoemen of verwijderen | Ja | | | | |
| Reageren of liken | Met eigen account en leestoegang | Met eigen account en leestoegang | Met eigen account en leestoegang | Met eigen account en leestoegang | Met eigen account en leestoegang |

De server-API gebruikt een basispad `/api/v1`. Reizen bevatten een revisie en stabiele IDs voor leden, dagen, activiteiten en media. De API controleert lidmaatschap en wederzijdse relaties bij het uitleveren. Cloud-bestanden staan in private Appwrite-buckets. Afspeel-URL’s voor media en HLS lopen via dezelfde reistoestemming. De mediaworker gebruikt maximaal twee videoprofielen voor clips tot tien minuten. Voor langere clips en wanneer er nog geen adaptieve variant is, ondersteunt de speler een MP4-afspeelvariant.

Kijkvoortgang, relaties, reacties, uitnodigingen, mediajobs en ruwe GPS-batches hebben hun eigen records. Het schema maakt alle tabellen zonder clientrechten aan. Stel server- en setupsleutels afzonderlijk in en zet CORS, toegestane hosts en mailretourlinks per omgeving. Trek oude sleutels na installatie van de vervanger in.

### Reisdagmeldingen en accountmail

Configureer `RESEND_API_KEY` als secret op de Travel360 API-server. Gebruik een nieuwe verzendsleutel die beperkt is tot het geverifieerde domein `mail.travel360.gijsoverweel.nl`. Standaard verzendt Travel360 vanaf `meldingen@mail.travel360.gijsoverweel.nl`. Stel `WEB_ORIGIN` in op de publieke Travel360-website voor de reislink en de link naar Instellingen. Geef `APPWRITE_NOTIFICATION_KEY` de scope `users.read` in hetzelfde Appwrite-project voor actuele adressen, verificatiestatus en Android-sessies. Test verzending eerst met `delivered@resend.dev`. [Resend-domeinen](https://resend.com/docs/dashboard/domains/introduction) · [Resend-tests](https://resend.com/docs/dashboard/emails/send-test-emails)

Een directe of geplande publicatie van een nieuwe dag maakt een taak in dezelfde transactie aan. De API controleert vóór levering of de volger de reis en de dag mag zien. E-mail gaat naar een geverifieerd adres en is uit te zetten bij **Instellingen → Meldingen**. Een actieve Android-pushregistratie heeft voorrang. De in-app melding blijft beschikbaar. Tijdelijke fouten worden opnieuw geprobeerd binnen twintig uur.

Voor accountverificatie en wachtwoordherstel gebruikt zelfgehost Appwrite SMTP. Gebruik op staging `smtp.resend.com`, poort `587`, STARTTLS, gebruikersnaam `resend` en een beperkte Resend-sleutel als wachtwoord. Stel het afzenderadres in op het geverifieerde subdomein. De Appwrite SMTP-instellingen kunnen ook andere projecten op die instantie raken. Controleer in staging dat de accountlinks op `WEB_ORIGIN` terugkomen. [Appwrite SMTP](https://appwrite.io/docs/advanced/self-hosting/configuration/email) · [Resend SMTP](https://resend.com/docs/send-with-smtp)

Lever Android-push via Firebase Cloud Messaging HTTP v1. Registreer `com.travel360` in het Firebase-project en plaats het bijbehorende `google-services.json` in `apps/android/android/app/` vóór het bouwen. Zet `FIREBASE_SERVICE_ACCOUNT_FILE` op de API-server naar een afgeschermd bestand met de serviceaccountgegevens voor hetzelfde project. Geef de serviceaccount de Firebase Cloud Messaging API Admin-rol in dat project. Verifieer een nieuwe publicatie terwijl de app op de achtergrond staat, gevolgd door uitloggen en intrekken van de sessie. [Firebase Android](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

## Draagbaar reisformaat

Een .travel360-bestand is een ZIP64-container met `manifest.json`, individuele kijkbestanden onder `media/` en optionele originelen onder `originals/`. Het manifest bevat `schemaVersion: 1`, het reisobject, bestands-ID, pad, lengte en SHA-256 per bestand. Afbeeldingen gebruiken JPEG, PNG of WebP. Video’s zijn MP4. Het reisobject bevat volgorde, lokale datums, IANA-tijdzone, GPS-coördinaten en projectietype.

De browser controleert paden, lengtes, checksums, bestandsinhoud en vrije opslag voordat het archief in IndexedDB komt. Deze versie accepteert maximaal 1 GB per archief, 256 MB per bestand en 2.000 kijkbestanden. Een browser kan een kleiner opslagquotum toepassen. Het bekijken van een lokaal archief maakt geen cloudreis of uploadtaak aan. Downloaden geeft de ontvanger een lokale kopie die na intrekking van cloudtoegang beschikbaar blijft.

### Offline op een iPhone of iPad

Open de HTTPS-website in Safari en kies **Deel → Zet op beginscherm → Open als webapp**. Open Travel360 vanaf het beginscherm terwijl je online bent. In **Bibliotheek → Travel360 offline op iPhone of iPad** staat wanneer de webapp offline klaar is. [Apple-handleiding](https://support.apple.com/nl-nl/guide/iphone/iphea86e5236/ios)

De reis zelf kun je later zonder internet of account toevoegen. Zet het `.travel360`-bestand in **Bestanden → Op mijn iPhone** of **Op mijn iPad**, bijvoorbeeld via AirDrop. Kies in Travel360 **Bibliotheek → Reisbestand openen** en selecteer het bestand. Bewaar het originele bestand om de reis opnieuw te kunnen importeren als iOS ruimte vrijmaakt. [Opslagbeleid van WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/)

Voor de eerste installatie volstaat ook een lokaal netwerk zonder internet. Bouw op de computer met `npm run build` of gebruik een eerder gemaakte `dist/web`. Stel `TRAVEL360_PREVIEW_CERT` en `TRAVEL360_PREVIEW_KEY` in op de PEM-bestanden van een HTTPS-certificaat dat past bij het lokale IP-adres of de lokale hostnaam. Start met `npm run preview -- --host <lokaal-ip> --port 4173 --strictPort`. Open op de iPhone `https://<lokaal-ip>:4173/bibliotheek` via hetzelfde netwerk. Safari moet het certificaat vertrouwen. Gebruik bij een eigen lokale CA alleen een certificaat dat je zelf beheert. [Certificaatvertrouwen op iPhone](https://support.apple.com/nl-nl/102390)

De lokale HTTPS-installatie heeft haar eigen bibliotheek. Gebruik hetzelfde adres en dezelfde poort als je later opnieuw verbinding maakt. Als je overstapt naar Netlify, kun je de originele reisbestanden daar opnieuw importeren.

### Een reisdag online of offline opslaan

Open je gedeelde reis en kies bij **Tijdlijn → Dag toevoegen**. Vul de dag in, voeg foto’s toe en kies **Dag opslaan**. Zodra de toegestane verbinding beschikbaar is, synchroniseert Travel360 automatisch. Zonder verbinding blijven de dag en foto’s lokaal beschikbaar bij **Instellingen → Klaargezette uploads**. Je kunt meerdere dagen achter elkaar opslaan. Een nieuwe dag in een gepubliceerde reis staat standaard op **Dag publiceren**. De gekozen reisprivacy blijft gelden.

Open de webapp op de iPhone zodra de verbinding terug is. Met **Wifi en mobiele data** begint de wachtrij automatisch. Met **Alleen wifi** kan de iPhone wachten omdat de browser het verbindingstype niet doorgeeft. Kies dan op een bekende wifi-verbinding **Upload nu via deze verbinding**. [Beschikbaarheid van netwerkdetectie](https://developer.mozilla.org/en-US/docs/Web/API/NetworkInformation/type) · [Beschikbaarheid van achtergrondsynchronisatie](https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API)

## Uitrol en herstel

De webbuild kan ook op dezelfde Docker-host als de API worden geserveerd. De webcontainer bouwt met npm en dient de SPA en `/api/v1` via hetzelfde adres op. Stel in `.env` `TRAVEL360_WEB_BIND_HOST` in op het LAN-adres van de server en `TRAVEL360_WEB_PORT` op `8788` of een andere vrije poort. Start de webcontainer met `docker compose --env-file .env -f infra/compose.yml build web` en `docker compose --env-file .env -f infra/compose.yml up -d --no-deps web`. In Nginx Proxy Manager verwijs je het publieke HTTPS-domein naar deze interne HTTP-host en poort. Controleer dat de publieke homepage, de bibliotheekroute en de API-readiness werken met `npm run check:deployment -- https://travel360.gijsoverweel.nl`.

Op een server met weinig geheugen bouw je dezelfde Git-versie met `npm ci` en `npm run build` op een andere machine. Kopieer de complete map `dist/web` naar de server, zet `TRAVEL360_WEB_DOCKERFILE=infra/Web-prebuilt.Dockerfile` in de serverconfiguratie en bouw en herstart de webcontainer. Bij iedere volgende webupdate moet ook die webbuild worden vervangen.

Maak op de API-host een `.env` op basis van `.env.example` met de servergeheimen en de exacte publieke `WEB_ORIGIN`. Gebruik eerst een geïsoleerd Appwrite-project met het ingerichte schema. Start de API en mediaworker vanaf de hoofdmap van het project.

```sh
docker compose --env-file .env -f infra/compose.yml build api
docker compose --env-file .env -f infra/compose.yml up -d
curl --fail http://127.0.0.1:8787/api/v1/health/ready
```

Zodra Netlify en de reverse proxy zijn gekoppeld, controleer je de publieke HTTPS-URL met `npm run check:deployment -- https://voorbeeld.nl`. De homepage, de directe link naar de bibliotheek en de API moeten alle drie slagen. De API-controle probeert maximaal één rij uit de Appwrite-reistabel te lezen en geeft `503` terug bij een ontbrekende configuratie of een storing. Gebruik bij iedere Compose-opdracht `--env-file .env`; anders valt de webpoort terug op `127.0.0.1` en kan Nginx Proxy Manager op een andere machine de site niet bereiken. Bekijk bij een fout de servicestatus en logs met `docker compose --env-file .env -f infra/compose.yml ps` en `docker compose --env-file .env -f infra/compose.yml logs --tail 100 api worker`.

Netlify bouwt de PWA met `npm run build` en publiceert `dist/web` via HTTPS. `netlify.toml` regelt directe links naar pagina’s, reizen, profielen en lokale bibliotheekitems, plus de cache voor de serviceworker en gehashte bestanden. De Node-API en FFmpeg-worker draaien als aparte processen. Stel `WEB_ORIGIN` in op de exacte publieke website-origin en gebruik aparte Appwrite-projecten, sleutels en Storage-buckets per omgeving.

Routeer op het publieke domein `/api/v1/*` naar de Node-API en de webpaden naar Netlify. Geef cookies, `Origin`, `Range` en `If-Range` door en laat server-events doorstromen. Netlify-proxyrewrites hebben een timeout van 26 seconden. Gebruik voor ongewijzigde lange exports en server-events een reverse proxy op het publieke domein die die verzoeken rechtstreeks naar de Node-API routeert. Valideer vóór publicatie via het publieke domein de sessiecookie, HLS, een grote upload, een hervatte export en server-events. [Netlify rewrites en proxybeperkingen](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/#limitations)

De [Caddy-configuratie](../infra/Caddyfile) serveert beide onderdelen onder één adres. Gebruik Caddy 2.11 of hoger. Zet `TRAVEL360_SITE_ADDRESS` op de publieke hostnaam en `TRAVEL360_NETLIFY_UPSTREAM` op het HTTPS-adres van de Netlify-site, bijvoorbeeld `https://voorbeeld.netlify.app`. Zet `TRAVEL360_API_UPSTREAM` op het interne adres van de Travel360 API of gebruik standaard `127.0.0.1:8787`. Zet `WEB_ORIGIN` op het bijbehorende publieke HTTPS-adres. Bij een Node-proces dat de reverse proxy rechtstreeks via loopback bereikt, ondersteunt `TRAVEL360_TRUST_LOCAL_PROXY=1` verzoeklimieten per bezoeker. Laat de publieke DNS naar Caddy wijzen na goedkeuring. Caddy geeft sessiecookies alleen door aan de API. [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Maak voor schema-aanpassingen een database- en bucketback-up volgens de Appwrite-procedure. Versleutel back-ups en bewaar sleutels apart. Test herstel op een afzonderlijk project met een private reis, een publieke reis, de bijbehorende media en een geëxporteerd reisbestand. Voor een applicatierollback behoud je de vorige webbuild en serverversie en zet je de proxy terug. Plan databaserollbacks afzonderlijk op basis van de gemaakte back-up en geïnspecteerde wijzigingen.

De lokale herstelproef is reproduceerbaar met `node --env-file=work/appwrite-dev/travel360.env --experimental-strip-types infra/rehearse-development-backup.ts`. Gebruik hiervoor uitsluitend het lokale Docker-project `travel360dev`. Het script herstelt PostgreSQL naar een tijdelijke database en vergelijkt het aantal tabellen. Het herstelt ook het uploadvolume naar een tijdelijk volume en vergelijkt de SHA-256-controlesommen van de bestanden. Voor acceptatie op staging blijft een herstelproef nodig waarbij Appwrite met de teruggezette database, Storage en configuratie opstart en een sessie en mediabestand levert. [Appwrite-back-uphandleiding](https://appwrite.io/docs/advanced/self-hosting/production/backups)

Vóór productie: bevestig het webdomein en de uitroltoestemming, stel HTTPS en proxy/routering in, vervang de eerder gedeelde sleutel, configureer externe mail en een toegestane kaartstijl, en voer acceptatietests tegen staging uit. Controleer daar ook private bestanden en HLS na toegangsintrekking, één echte verificatiemail, één wachtwoordherstel en een teruggezette reis met media.

## Status per onderdeel

| Onderdeel | Status |
| --- | --- |
| Webontwerp, lichte en donkere modus, mobiele navigatie | Gebouwd. Gecontroleerd in browser op desktop en mobiel. |
| Lokale reis, editor, verhaal, export en import | Gebouwd. Browseracceptatie controleert een echt archief met foto en afspelen zonder netwerk. |
| Wachtrij, privacyregels, timer en archiefvalidatie | Geautomatiseerde tests voor domeinlogica. |
| Appwrite-API, uploadworker, afgeschermde HLS, sociale functies en cloudexport | Geïntegreerd met een eigen lokale Appwrite 2.4.0-omgeving. De integratietest doorloopt registratie, rechten, bijdragen, mediaverwerking, downloadbereik en export. |
| Native Android | Gepland na de webfase. Voorbereidende broncode valt buiten de weblevering. |
| Fase 2 en 3 | Later. Onder meer uitgebreid routebeheer, gezamenlijk kijken en extra exportformaten. |

