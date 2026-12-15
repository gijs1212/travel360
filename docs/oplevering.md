# Oplevering van de Travel360-webversie

De website heeft een sobere interface met lokaal gebundeld DM Sans, neutrale kleuren, weinig decoratie en geen eigen sfeerfoto's. Covers, foto's, video's, kaarten, avatars en QR-codes tonen uitsluitend inhoud die voor de functie nodig is.

## Gecontroleerd in de geïsoleerde ontwikkelomgeving

- TypeScript-controle, productiebuild en vijftien domein- en uploadtests.
- Acht Edge-browsertests voor desktop en mobiel, accountplicht bij reisaanmaak, beheer, lokale archieven zonder netwerk en zonder ingelogd account, vier mediatypen, routefallback, bulk kopiëren en verplaatsen, cloudpublicatie, bezoekerspreview zonder voortgangsschrijfsels en de wifi-wachtrij.
- Vier integratietests op een lokale Appwrite 2.4.0-installatie voor accounts, rechten, afzonderlijke route- en publicatierechten, bezoekerspreview, uitnodigingen, revisies, media, HLS, bytebereiken, export, afgeschermde profielen, geschiedenis, geplande publicatie, prullenbak, accountverwijdering en beheer van privacyverzoeken en gemelde reacties.
- Verificatie en wachtwoordherstel via een lokale Mailpit-inbox en werkende retourlinks. Externe e-mailbezorging is niet getest.
- De API weigert anonieme `POST /trips` met HTTP 401. De interface toont eerst het inlogscherm als een bezoeker een nieuwe gedeelde reis of een nieuw lokaal concept wil maken.
- De fictieve testreis Weekend op Texel heeft twee openbare dagen, vier synthetische mediavarianten en een afgeschermde conceptdag. Appwrite controleert gerichte en geblokkeerde uitnodigingen. Edge controleert herstel na een videofout en herladen met uitgeschakeld netwerk.

## Grenzen

De wifi-overgang is in de browser gesimuleerd. Automatisch uploaden vraagt een open website; browsers kunnen achtergrondwerk onderbreken. De lokale archiefproef gebruikt een kleine reis. De importlimiet is momenteel 1 GB per archief en 256 MB per bestand. Publicatie op een echt domein, een fysieke Android-GPS-proef, externe mailbezorging, back-up/herstel en belastingtests zijn niet uitgevoerd. Dit is een webbuild voor de geïsoleerde ontwikkelomgeving, geen productievrijgave.

De [functiestatus](functiestatus.md) geeft de volledige indeling. De productiehost, bestaande gelijknamige site, gegevens en DNS zijn ongemoeid gelaten.

De overdrachtstest gebruikt een korte MP4 met een geldige opvulsector om drie uploadstukken en een afgebroken archiefdownload te testen. De tweede download bevat exact de oorspronkelijke bytes. Dit test de overdracht van ruim 12 MiB. Een lange of zware video en een archief dicht bij 1 GB vragen aparte proeven. In de lokale npm-omgeving is ook gecontroleerd dat een gestopte mediaworker opnieuw opstart, dat de API daarbij bereikbaar blijft en dat een opgeslagen HLS-taak wordt voltooid.

De aanvullende stresstest gebruikte een gegenereerde video van 75 seconden en 61.567.733 bytes in een reis met alle vier mediatypen. De afgebroken export kon opnieuw worden gestart en leverde een archief van 130.799.224 bytes. De integratietest controleert ook dat een verwijderde reisgenoot een live intrekking krijgt en dat eerder openbare reisgegevens, bestanden en HLS-segmenten na het omschakelen naar privé verdwijnen uit de API en zoekresultaten.

Het archief van 130,8 MB is in Edge volledig offline geopend en afgespeeld. Annuleren en een gesimuleerd opslagtekort lieten de bibliotheek leeg. Op tabletformaat is gecontroleerd dat toetsenbordfocus binnen de speler blijft en een dia zichtbaar blijft wanneer de volgende foto vertraagd laadt. De lokale databaseherstelproef vond de testreis terug na herstel van 169 tabellen in een tijdelijke PostgreSQL-database. Volledige Storage-herstelacceptatie, externe mail en fysieke apparaten vragen nog staging of apparaten.
