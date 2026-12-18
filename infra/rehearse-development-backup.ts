import {execFileSync} from 'node:child_process';
import {isolatedDevelopment} from '../backend/appwrite.ts';

if(!isolatedDevelopment)throw new Error('Gebruik de lokale Appwrite-configuratie.');
const container='travel360dev-postgresql-1';
const project=execFileSync('docker',['inspect','--format','{{index .Config.Labels "com.docker.compose.project"}}',container],{encoding:'utf8'}).trim();
if(project!=='travel360dev')throw new Error('De container is niet van het lokale Travel360-project.');

const name='travel360_restore_'+crypto.randomUUID().replaceAll('-','');
const script=`
target="$1"
case "$target" in travel360_restore_*) ;; *) exit 2 ;; esac
test "$target" != "$POSTGRES_DB"
export PGPASSWORD="$POSTGRES_PASSWORD"
dump="/tmp/$target.pgdump"
createdb --username="$POSTGRES_USER" --template=template0 "$target"
trap 'dropdb --if-exists --username="$POSTGRES_USER" "$target"; rm -f "$dump"' EXIT
pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom --file="$dump"
pg_restore --exit-on-error --no-owner --no-acl --username="$POSTGRES_USER" --dbname="$target" "$dump"
query="SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') AND table_type='BASE TABLE'"
source_count=$(psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --tuples-only --no-align --command="$query")
restored_count=$(psql --username="$POSTGRES_USER" --dbname="$target" --tuples-only --no-align --command="$query")
test "$source_count" = "$restored_count"
test "$restored_count" -gt 0
printf 'PostgreSQL-herstelproef geslaagd: %s tabellen.\\n' "$restored_count"
`;
execFileSync('docker',['exec',container,'sh','-ec',script,'travel360-backup',name],{stdio:'inherit'});

const app='travel360dev-appwrite-1';
const [details]=JSON.parse(execFileSync('docker',['inspect',app],{encoding:'utf8'}));
const uploads=details.Mounts.find((mount:{Destination:string;Type:string})=>mount.Destination==='/storage/uploads'&&mount.Type==='volume');
if(details.Config.Labels['com.docker.compose.project']!=='travel360dev'||!uploads?.Name.startsWith('travel360dev_'))
  throw new Error('Gebruik uitsluitend het uploadvolume van het lokale Travel360-project.');
const volume='travel360_restore_uploads_'+crypto.randomUUID().replaceAll('-','');
const storageScript=`
cd /source
tar -cf /tmp/uploads.tar .
tar -xf /tmp/uploads.tar -C /restore
find . -type f -exec sha256sum {} + | sort > /tmp/source.sha
cd /restore
find . -type f -exec sha256sum {} + | sort > /tmp/restored.sha
test -s /tmp/source.sha
cmp /tmp/source.sha /tmp/restored.sha
printf 'Storage-herstelproef geslaagd: %s bestanden met dezelfde SHA-256.\\n' "$(wc -l < /tmp/restored.sha)"
`;
execFileSync('docker',['volume','create',volume],{stdio:'ignore'});
try{
  execFileSync('docker',['run','--rm','--network','none','--entrypoint','sh','--mount',`type=volume,source=${uploads.Name},target=/source,readonly`,
    '--mount',`type=volume,source=${volume},target=/restore`,details.Image,'-ec',storageScript],{stdio:'inherit'});
}finally{
  execFileSync('docker',['volume','rm',volume],{stdio:'ignore'});
}
