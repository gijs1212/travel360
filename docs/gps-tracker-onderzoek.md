# GPS-tracking: rit Middelharnis–Willemstad

## Vaststelling in de bestaande testreis

De ruwe metingen van 23 december bevatten lange onderbrekingen en veel locaties met 100–200 meter nauwkeurigheid. Er is wel een nauwkeurig punt bij Willemstad. De oude routefilter liet vrijwel alle onnauwkeurige metingen en losse punten vallen. Daardoor leek de rit op de kaart grotendeels te ontbreken. De bronmetingen zijn niet gewijzigd of verwijderd.

De reisroute combineert nu betrouwbare trajecten met afzonderlijk gemarkeerde geschatte verbindingen. Grote gaten worden niet als gemeten weg getekend; de speler pauzeert de marker op die plekken. De exacte wegen zijn met deze bronpunten niet te reconstrueren. Wegkoppeling blijft uitgeschakeld zoals eerder gevraagd.

## Werkwijze van andere trackers

- [Polarsteps](https://support.polarsteps.com/hc/en-us/articles/24266585115026-How-does-the-Travel-Tracker-work-Does-it-use-GPS) gebruikt op Android onder andere een nauwkeurige GPS-modus en een zuinigere modus. De getoonde routedetails hangen af van batterijstatus, toestelinstellingen en het aantal ontvangen locaties. Polarsteps synchroniseert niet continu live om de batterij te sparen.
- [FindPenguins](https://support.findpenguins.com/hc/en-us/articles/360014713473-How-does-the-Travel-Tracker-work) registreert op de achtergrond zonder internet. Het scheidt de frequentie van locatiecontroles van het bewaren van punten en gebruikt GPS, wifi en mobiele netwerken.
- [Strava](https://support.strava.com/en-us/articles/15402181-bad-gps-data) beschrijft GPS-drift en signaalverlies als oorzaken van onnauwkeurige routes.
- [Android Developers](https://developer.android.com/develop/sensors-and-location/location/battery) adviseert de nauwkeurigheid en frequentie af te stemmen op de benodigde routekwaliteit en batterijduur.

Travel360 vraagt bij beweging vaker een echte GPS-fix, bewaart een grovere netwerklocatie alleen als er geen recente GPS-fix is, en uploadt in batches. De Android-wijziging staat in de broncode, maar is pas actief op toestellen nadat een nieuwe APK is gebouwd en geïnstalleerd. Voor die stap is een fysieke testrit nodig met scherm uit en batterijbesparing aan.
