# Beheermenu

Beheerders met het Appwrite-label `travel360admin` openen **Beheer** via hun accountmenu of Instellingen. De eigen pagina is `/beheer`; tabs krijgen een deelbare URL met `?onderdeel=`. De API controleert het label opnieuw bij ieder `/api/v1/admin/*`-verzoek. Een gewone reiziger ziet de pagina niet en krijgt op de API HTTP 403.

## Onderdelen

- **Overzicht:** aantallen gebruikers, openbare/vrienden-/privéreizen, concepten, uploads en meldingen; API- en Appwrite-readiness, geheugen en laatste workerhartslag.
- **Meldingen:** privacyverzoeken en gerapporteerde profielen of reacties afhandelen; gerapporteerde reacties kunnen worden verborgen. Iedere afhandeling komt in het auditlog.
- **Gebruikers:** zoeken, accountstatus bekijken en een gewoon account met verplichte reden uitschakelen of activeren. Eigen account en andere beheerders worden via de API beschermd. Voor statuswijzigingen is een Appwrite-beheersleutel met beperkte gebruikersrechten nodig.
- **Openbare reizen:** alleen gepubliceerde openbare reizen doorzoeken. Zoekresultaten bevatten alleen een samenvatting; privéreizen en ongepubliceerde dagen worden niet aan beheerders getoond. Een openbare reis kan met reden en actuele revisie offline worden gehaald. Dit schrijft geschiedenis en een auditregel. De eigenaar kan later opnieuw publiceren.
- **Taken en exports:** mislukte uploads staan bovenaan en kunnen opnieuw worden verwerkt. Het scherm toont archiefcache, actieve archief- en tv-filmtaken met voortgang. Een beheerder kan een actieve voorbereiding met reden stoppen; inhoud van privéreizen is niet zichtbaar.
- **Sociale media:** toont eerlijk dat de koppeling nog ontbreekt. Er is nog geen Meta Developers-app voor de vaste Travel360-accounts; publiceren en toestemmingsbeheer zijn daarom niet actief.
- **Logboek:** recente beheeracties met actor, doel en reden.

JPG-export wordt op het apparaat gemaakt en heeft daarom geen centrale taakstatus. De status van directe MP4-downloads wordt momenteel evenmin als achtergrondtaak opgeslagen; het taakoverzicht toont de tv-filmtaken. De losse Appwrite-integratietests moeten nog in het geïsoleerde project worden uitgevoerd voordat beheerdersacties met echte testaccounts worden geaccepteerd.
