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

## Draagbaar reisformaat

Een .travel360-bestand is een ZIP64-container met `manifest.json`, individuele kijkbestanden onder `media/` en optionele originelen onder `originals/`. Het manifest bevat `schemaVersion: 1`, het reisobject, bestands-ID, pad, lengte en SHA-256 per bestand. Afbeeldingen gebruiken JPEG, PNG of WebP. Video’s zijn MP4. Het reisobject bevat volgorde, lokale datums, IANA-tijdzone, GPS-coördinaten en projectietype.

De browser controleert paden, lengtes, checksums, bestandsinhoud en vrije opslag voordat het archief in IndexedDB komt. Deze versie accepteert maximaal 1 GB per archief, 256 MB per bestand en 2.000 kijkbestanden. Een browser kan een kleiner opslagquotum toepassen. Het bekijken van een lokaal archief maakt geen cloudreis of uploadtaak aan. Downloaden geeft de ontvanger een lokale kopie die na intrekking van cloudtoegang beschikbaar blijft.

## Uitrol en herstel

Netlify bouwt de PWA met `npm run build` en publiceert `dist/web` via HTTPS. `netlify.toml` regelt directe links naar pagina’s, reizen, profielen en lokale bibliotheekitems, plus de cache voor de serviceworker en gehashte bestanden. De Node-API en FFmpeg-worker draaien als aparte processen. Stel `WEB_ORIGIN` in op de exacte publieke website-origin en gebruik aparte Appwrite-projecten, sleutels en Storage-buckets per omgeving.

Routeer op het publieke domein `/api/v1/*` naar de Node-API en de webpaden naar Netlify. Geef cookies, `Origin`, `Range` en `If-Range` door en laat server-events doorstromen. Netlify-proxyrewrites hebben een timeout van 26 seconden. Gebruik voor ongewijzigde lange exports en server-events een reverse proxy op het publieke domein die die verzoeken rechtstreeks naar de Node-API routeert. Valideer vóór publicatie via het publieke domein de sessiecookie, HLS, een grote upload, een hervatte export en server-events. [Netlify rewrites en proxybeperkingen](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/#limitations)

Maak voor schema-aanpassingen een database- en bucketback-up volgens de Appwrite-procedure. Versleutel back-ups en bewaar sleutels apart. Test herstel op een afzonderlijk project met een private reis, een publieke reis, de bijbehorende media en een geëxporteerd reisbestand. Voor een applicatierollback behoud je de vorige webbuild en serverversie en zet je de proxy terug. Plan databaserollbacks afzonderlijk op basis van de gemaakte back-up en geïnspecteerde wijzigingen.

De lokale PostgreSQL-proef is reproduceerbaar met `node --env-file=work/appwrite-dev/travel360.env --experimental-strip-types infra/rehearse-development-backup.ts`. Die moet uitsluitend draaien tegen het lokale Docker-project `travel360dev`. Het script herstelt zijn eigen databasekopie in een tijdelijk doel en controleert het aantal tabellen en de aanwezigheid van de Texel-testreis. De proef controleert databaseherstel. Een volledige staged restore omvat ook de Storage-volumes, configuratie en login in een aparte Appwrite-installatie. [Appwrite-back-uphandleiding](https://appwrite.io/docs/advanced/self-hosting/production/backups)

Vóór productie: bevestig het webdomein en de uitroltoestemming, stel HTTPS en proxy/routering in, vervang de eerder gedeelde sleutel, configureer externe mail en een toegestane kaartstijl, en voer acceptatietests tegen staging uit. Controleer daar ook private bestanden en HLS na toegangsintrekking, één echte verificatiemail, één wachtwoordherstel en een teruggezette reis met media.

## Status per onderdeel

| Onderdeel | Status |
| --- | --- |
| Webontwerp, lichte en donkere modus, mobiele navigatie | Gebouwd. Gecontroleerd in browser op desktop en mobiel. |
| Lokale reis, editor, verhaal, export en import | Gebouwd. Browseracceptatie controleert een echt archief met foto en afspelen zonder netwerk. |
| Wachtrij, privacyregels, timer en archiefvalidatie | Geautomatiseerde tests voor domeinlogica. |
| Appwrite-API, uploadworker, afgeschermde HLS, sociale functies en cloudexport | Geïntegreerd met een eigen lokale Appwrite 2.4.0-omgeving. De integratietest doorloopt registratie, rechten, bijdragen, mediaverwerking, downloadbereik en export. |
| Native Android | Gepland na de webfase. Voorbereidende broncode valt buiten de weblevering. |
| Fase 2 en 3 | Later. Onder meer offline cloudbewerking, uitgebreid routebeheer, planning, budget, AI, gezamenlijk kijken en extra exportformaten. |

