# Travel360 exporteren en delen

Reizigers kunnen een hele reis of zelfgekozen dagen bewaren als beelden of film. Beheerders kunnen vanuit Travel360 publiceren op Instagram en Facebook.

## Binnen de opdracht

- Bied export bij elke reis en bij elke dag aan. Houd rekening met bestaande exportrechten.
- Laat de gebruiker één dag, meerdere dagen of de hele reis selecteren. Combineer de gekozen dagen in één MP4 en maak onder meer de fotoduur instelbaar.
- Geef JPG-afbeeldingen dezelfde uitstraling als het verhaal op de website, zonder animaties.
- Maak JPG én MP4 zonder internet op het apparaat, ook vanuit een geïmporteerd reisarchief. Gebruik alleen lokale bestanden en de lokale routeweergave. Upload het archief nooit automatisch.
- Laat uitsluitend beheerders een reis of geselecteerde dagen publiceren als video of als reeks foto's waar je doorheen bladert. Maak het koppelen van de accounts zo eenvoudig mogelijk.

## Taal

**Nederlands en Engels.** Bij registratie kiest de gebruiker verplicht een taal. Bewaar die per account en gebruik de keuze voor menu’s, knoppen, foutmeldingen, datums, e-mails, meldingen en vaste teksten in de verhaalspeler en exports. Behoud de [bestaande profielkeuze](../packages/profile.ts) en laat gebruikers die in de instellingen wijzigen.

**Originele reisteksten.** Zelfgeschreven titels, beschrijvingen en bijschriften blijven in hun oorspronkelijke taal, ook in exports. Een Engelse kijker ziet bijvoorbeeld ‘Day 1 – Onze aankomst’. Er is geen externe vertaaldienst nodig.

Bouw pas een nieuwe APK op uitdrukkelijk verzoek.

## Accounts en publicatierechten

**Vaste Travel360-accounts.** De beheerder koppelt de Facebook-pagina en het Instagram-account van Travel360 eenmalig in het beheermenu. Bij het publiceren hoeft de beheerder die accounts niet opnieuw te kiezen.

**Voorstel voor inloggen.** Gebruik één Facebook-aanmelding voor de pagina en het gekoppelde professionele Instagram-account. Controleer bij het koppelen of de beheerder voor beide mag publiceren. Zie de [Instagram API van Meta](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api).

**Eigen reizen en reizen met toestemming.** Een beheerder mag eigen reizen rechtstreeks publiceren. Bij reizen van anderen ontvangt de eigenaar eerst een verzoek met een voorbeeld van de gekozen inhoud en kanalen. Publicatie mag pas na goedkeuring. Openbare zichtbaarheid of het bestaande [exportrecht](../backend/movie.ts) alleen is onvoldoende.

**Gewone fotoberichten.** Publiceer de fotoreeks als blijvende berichten op Instagram en Facebook. Als de gekozen dia’s niet in één bericht passen, vraag dan of de beheerder de reeks over meerdere berichten wil verdelen. Publiceer niets voordat die keuze is gemaakt. Bij bevestiging blijven alle dia’s in verhaalvolgorde en krijgt elk bijschrift op de laatste regel automatisch ‘Deel 1’, ‘Deel 2’ enzovoort. De beheerder ziet en bevestigt de verdeling vooraf.

De [actuele Instagram-documentatie](https://developers.facebook.com/documentation/instagram-platform/content-publishing) noemt maximaal 20 beelden per carrousel. Controleer dit bij het koppelen en voor publicatie opnieuw. Voor een gewoon fotobericht accepteert [Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) JPEG met een verhouding van 4:5 tot 1,91:1. Behoud de 9:16-JPG in de download en maak voor het Instagram-bericht een aparte 4:5-versie met zwarte ruimte rond het volledige beeld, zodat niets wordt afgesneden.

**Te lange video's.** Toon de filmduur en de maximale lengte per gekozen kanaal. Vraag de beheerder vóór publicatie om de video in te korten of over meerdere berichten te splitsen. Toon bij inkorten welke beelden en hoeveel tijd verdwijnen. Splits bij voorkeur tussen dagen of activiteiten, nummer de delen en laat de beheerder de fragmenten vooraf bekijken en bevestigen. Bewaar de volledige MP4 voor de download.

## JPG-export

**Eén JPG per dia.** Download de afbeeldingen als één ZIP met genummerde bestanden in verhaalvolgorde. De [verhaalspeler](../packages/story.ts) verdeelt lange teksten al over meerdere dia’s.

**Voorstel voor bewegende inhoud.** Toon de volledige toegestane route op een stilstaande kaart, een stilstaand beeld voor video en een gekozen kijkrichting voor 360°-media. Laat de bediening weg.

## MP4-export

De [huidige filmexport](../backend/movie.ts) verwerkt maximaal 80 foto's en video's, twaalf minuten film en 512 MiB aan bronmedia. Voorstel voor langere reizen is om de film op de achtergrond in stukken te verwerken en samen te voegen tot één download. Controleer los daarvan of de film per gekozen sociaal kanaal in één bericht past.

**Onderdelen kiezen.** De gebruiker kan covers, beschrijvingen, GPS-animaties, activiteiten, foto's en video's afzonderlijk aan- en uitzetten. Dezelfde selectie geldt voor de film die een beheerder op sociale media wil plaatsen.

**Filmmodi.** Toon vier duidelijke keuzes: volledig verhaal, zonder GPS-route, zonder beschrijvingen en alleen foto’s (ook 360°-foto’s). Bij ‘zonder beschrijvingen’ blijven reisnaam, dagnamen en activiteitnamen zichtbaar; bij ‘alleen foto’s’ verdwijnen covers, namen, route, tekst en video’s. In alle modi behalve ‘alleen foto’s’ kan de gebruiker de overige onderdelen afzonderlijk aan- of uitzetten. Dezelfde modus en vlaggen vormen het contract voor een latere sociale publicatieopdracht. De routefilm gebruikt nu een lokaal getekende schematische lijn met voortschrijdende marker, zonder kaarttegels.

**Activiteiten uitzetten.** Verberg de activiteitstitel, locatie en beschrijving, ook als de titel op een mediadia staat. Behoud foto's en video's op hun oorspronkelijke plek zolang hun eigen opties aanstaan.

**Vast staand formaat van 9:16.** Volg de [vormgeving van de verhaalspeler](../apps/web/src/style.css). Centreer foto's en video's op zwart, behoud het volledige beeld en de oorspronkelijke verhoudingen en rond de vier hoeken van het zichtbare beeld af. Dit geldt ook voor de film voor sociale media.

**Instellingen per film.** Toon de fotoduur (2–60 seconden) direct. Zet leestempo, draaisnelheid van 360°-foto’s, snelheid van de routeanimatie en overgangen onder ‘Meer instellingen’. Begin waar mogelijk met de waarden van de speler. Toon een voorbeeld en de geschatte speelduur. Aanpassingen gelden alleen voor deze film.

**Voorbeeld.** Een reiziger kiest dag 1 en 3, stelt de fotoduur in op vier seconden en zet activiteiten uit. De film bevat de geselecteerde media van beide dagen in volgorde, zonder activiteitstitels of beelden van dag 2.

## Voorgestelde technische bouwvolgorde

### 1. Offline film en gedeelde selectie beproeven

Test eerst een korte lokale film met een foto, een kaart en een videoclip met geluid op iPhone, Android WebView en desktop. Controleer of het apparaat beeld en audio kan coderen en de MP4 kan opslaan en terugspelen. [WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API) vereist aanvullende verwerking om beeld en geluid samen in een afspeelbaar bestand te schrijven. Beproef een lokaal meegeleverde softwareoplossing als ingebouwde ondersteuning ontbreekt. Leg per apparaat vast wat werkt en of een native wijziging nodig is.

Voeg in het [reisscherm](../apps/web/src/main.tsx) dezelfde exportknop toe aan reis en dag. Open vanuit een dag met die dag aangevinkt. Gebruik de bestaande verhaalvolgorde en selecteer met dag-ID’s. Bewaar bij de opdracht de reisversie, taal, selectie, onderdelen en filmopties. Laat de server zelf de toegestane dia’s samenstellen en controleer bij downloaden opnieuw de rechten.

Test met dag 1 en 3 met dezelfde naam. Controleer dat dag 2 nergens verschijnt, ook niet via covers of de overzichtskaart. De huidige speler voegt bij een dagselectie nog een reiscover toe. Gebruik bij een selectie alleen de gekozen dagcovers. Controleer ook een ingetrokken exportrecht en een gewijzigde reisversie.

### 2. Nederlands en Engels doorvoeren

Sluit registratie en de API aan op de bestaande profieltaal. Laat de speler, het voorbeeld en de export dezelfde vaste teksten gebruiken. Test een taalwissel, opnieuw aanmelden, offline openen en een Engelstalige export met Nederlandse reisinhoud.

### 3. JPG per dia

Maak eerst een stilstaand voorbeeld met de opmaak van de speler. Gebruik diezelfde weergave voor de genummerde JPG’s en schrijf ze achtereenvolgens in de ZIP. Vergelijk tekstpagina’s, staande en liggende foto’s, video, 360° en privacyzones op de kaart met het voorbeeld.

### 4. Lokale en online filmverwerking

**Offline.** Gebruik de selectie uit stap 1 met lokaal opgeslagen media, lettertypen en exportsoftware. Controleer vooraf of de selectie compleet is en of er genoeg opslag is. Verwerk in kleine stukken, toon voortgang en ruim tijdelijke bestanden op na annuleren. Laat bij een onderbreking zien wat hervat kan worden. Test met geblokkeerd netwerk vanaf het openen van de app tot het afspelen van het resultaat. Controleer ook een archief zonder account, beide 360°-formaten, lage opslag en ontbrekende bestanden.

**Online voor cloudreizen.** Gebruik de bestaande FFmpeg-verwerking voor clips en geluid. Voeg de overige dia’s, overgangen en ingestelde tijden toe. Bewaar voortgang op de server zodat de gebruiker na het sluiten van het scherm terug kan komen. Houd de download gescheiden van de tijdelijke tv-stream.

Test een film voorbij de huidige grenzen, controleer de werkelijke speelduur, het geluid en de laatste videoseconde. Controleer ook annuleren, hervatten na een serverherstart, opruimen van tijdelijke bestanden en afspelen op tv. Pas de grenzen aan op basis van gemeten opslag en verwerkingstijd.

### 5. Koppeling en toestemming

Controleer vroeg met de vaste Meta-accounts of de vereiste rechten beschikbaar zijn. Bewaar toegangssleutels alleen op de server. Koppel een verzoek aan de exacte publicatieversie met voorbeeld, bijschrift, delen en kanalen. Vraag opnieuw toestemming als het goedgekeurde bericht verandert. Test weigering en intrekking vóór verzending.

### 6. Publiceren en controleren

Controleer de kanaallimieten voordat de beheerder bevestigt. Toon bij een te lange video de keuze tussen inkorten en splitsen. Vraag bij een te grote fotoreeks of de beheerder meerdere berichten wil maken. Verstuur niets zolang die keuze en de voorvertoning niet zijn bevestigd. Bewaar per deel en kanaal de status en het externe berichtnummer. Controleer bij een onduidelijk antwoord eerst of het bericht al bestaat. Test met afgeschermde testbestemmingen dat een mislukte Facebook-publicatie geen tweede Instagram-bericht veroorzaakt.

## Beheermenu

Het [beheerpaneel](../apps/web/src/AdminPanel.tsx) heeft een eigen pagina `/beheer`. Gebruikersbeheer, meldingen, uploadherstel en het logboek zijn behouden. Zie [de actuele beheerfuncties](beheer.md). De Meta-koppeling kan pas worden afgemaakt nadat een Meta Developers-app voor de vaste accounts bestaat.

- Gebouwd: dashboard met gebruiksstatistieken en links naar taken, openbare reizen en meldingen.
- Gebouwd: openbare reizen zoeken en met reden offline halen; beheeracties in het logboek.
- Gebouwd: archief- en tv-filmtaken volgen en actieve voorbereidingen annuleren. Mislukte media opnieuw verwerken.
- Nog nodig: centrale voortgang voor directe MP4-downloads; JPG blijft een lokale taak op het apparaat.
- Nog nodig: na het maken van de Meta-app de vaste accounts koppelen, toestemmingen verwerken en publicatiestatus per kanaal tonen.
- Gebouwd: API- en Appwrite-status, workerhartslag en schijfgebruik van tijdelijk opgeslagen archieven. Een totaal voor Appwrite Storage is nog niet beschikbaar. Privéreizen blijven afgeschermd.

