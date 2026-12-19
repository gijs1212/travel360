import {useState} from 'react';
import {api} from './api.ts';
export function PrivacyPage({deleteAccount}:{deleteAccount:()=>void}){
  return <section className="surface privacy-page"><h1>Privacy bij Travel360</h1><p>Travel360 verwerkt gegevens om je reisdagboek, reisgenoten, gedeelde reizen en lokale bibliotheek te laten werken.</p>
    <h2>Gegevens die we gebruiken</h2><p>Je account bevat je e-mailadres, weergavenaam en gekozen profielgegevens. Je kunt reizen, teksten, foto's, video's, reacties en uitnodigingen opslaan. Als je GPS voor een reis inschakelt, worden locatie en tijd vastgelegd en gesynchroniseerd. De Android-app neemt ook op wanneer het scherm uit is, zolang je de opname actief laat.</p>
    <h2>Wie kan je gegevens zien?</h2><p>Je bepaalt per reis en profiel de zichtbaarheid. Openbare reizen zijn zichtbaar voor bezoekers. GPS-delen kan worden gepauzeerd of gestopt. Hosts kunnen GPS-privacyzones en publicatievertragingen instellen.</p>
    <h2>Externe diensten</h2><p>Appwrite bewaart account-, reis- en mediagegevens. OpenStreetMap verwerkt locatiezoekopdrachten en kaartverzoeken. Resend verzorgt e-mailmeldingen en Firebase kan Android-pushmeldingen leveren. De meldingsinstellingen vind je bij je account.</p>
    <h2>Bewaren en verwijderen</h2><p>Je kunt eigen reizen naar de prullenbak verplaatsen en daar definitief verwijderen. Je accountgegevens kunnen worden geëxporteerd of verwijderd. Een reisarchief dat iemand al heeft gedownload kan op diens apparaat beschikbaar blijven.</p>
    <p>Voor vragen over je gegevens kun je via Account bewerken een privacyverzoek indienen.</p><button className="button outline" onClick={deleteAccount}>Account en gegevens verwijderen</button>
  </section>;
}
export function DeleteAccountPage({account,signIn,signedOut}:{account:boolean;signIn:()=>void;signedOut:()=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  return <section className="surface privacy-page"><h1>Account verwijderen</h1><p>Log in op je Travel360-account. Draag eigen reizen eerst over of verwijder die definitief in de prullenbak. Daarna kun je je account en bijbehorende persoonsgegevens verwijderen.</p>
    {!account?<button className="button primary" onClick={signIn}>Inloggen om account te verwijderen</button>:<form onSubmit={event=>{
      event.preventDefault();setBusy(true);setError('');const data=Object.fromEntries(new FormData(event.currentTarget));
      void api('/account/delete','POST',data).then(signedOut).catch(error=>setError(error.message)).finally(()=>setBusy(false));
    }}><label>Huidig wachtwoord<input name="password" type="password" autoComplete="current-password" required/></label><label>Typ VERWIJDER MIJN ACCOUNT<input name="confirmation" pattern="VERWIJDER MIJN ACCOUNT" required/></label><button className="button outline" disabled={busy}>Account definitief verwijderen</button></form>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
