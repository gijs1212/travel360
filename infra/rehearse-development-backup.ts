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
probe=$(cat <<'SQL'
WITH candidates AS MATERIALIZED (
  SELECT table_schema,table_name FROM information_schema.columns
  WHERE table_schema NOT IN ('pg_catalog','information_schema') AND column_name='data'
)
SELECT count(*) FROM candidates AS col
WHERE (xpath('/table/row/n/text()',query_to_xml(
    format('SELECT count(*) AS n FROM %I.%I WHERE position(%L in data::text)>0',
      col.table_schema,col.table_name,'demo-texel-drie-dagen'),
    false,false,'')))[1]::text::integer>0;
SQL
)
hits=$(psql --username="$POSTGRES_USER" --dbname="$target" --tuples-only --no-align --command="$probe")
test "$hits" -gt 0
printf 'PostgreSQL-herstelproef geslaagd: %s tabellen, testreis in %s tabellen teruggevonden.\\n' "$restored_count" "$hits"
`;
execFileSync('docker',['exec',container,'sh','-ec',script,'travel360-backup',name],{stdio:'inherit'});
