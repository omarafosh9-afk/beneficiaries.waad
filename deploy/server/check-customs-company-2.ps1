param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
$probe=@'
set -eu
echo '=== CUSTOMS CHECK ==='
docker inspect -f 'container={{.State.Status}} image={{.Image}}' beneficiaries
docker image inspect -f 'latest={{.Id}}' beneficiaries:latest
curl -sS -o /dev/null -w 'login=%{http_code}\n' --max-time 8 http://127.0.0.1:3102/login || true
latest=$(ls -td /opt/beneficiaries-data/backups/customs-company-2-*/ 2>/dev/null | head -1)
echo "last_attempt=$latest"
if [ -n "$latest" ]; then
  if [ -s "${latest}backup/manifest.json" ]; then echo 'backup_manifest=present'; else echo 'backup_manifest=missing'; fi
fi
df -h /opt/beneficiaries-data | tail -1
image=$(docker inspect -f '{{.Image}}' beneficiaries)
docker run --rm -i --user 0 --volumes-from beneficiaries:ro --entrypoint node "$image" --no-warnings --input-type=module - <<'NODE'
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const file='/data/app.db';
console.log('appSupportsCompany2='+fs.readFileSync('/app/lib/db-node.js','utf8').includes('SCHEMA_V12'));
let db;
try {
  db=new DatabaseSync(file,{readOnly:true});
  db.exec('BEGIN');
  db.prepare('SELECT count(*) FROM sqlite_master').get();
} catch(e) {
  console.log('readonly_error='+e.message);
  db?.close();
  if(fs.existsSync(file+'-wal') && fs.statSync(file+'-wal').size) throw e;
  fs.copyFileSync(file,'/tmp/check.db');
  db=new DatabaseSync('/tmp/check.db');
  console.log('source=temporary copy, no active WAL at copy start');
}
const has=table=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
const count=table=>has(table)?db.prepare('SELECT count(*) n FROM '+table+' WHERE entity_id=3').get().n:null;
console.log(JSON.stringify({
  schema:db.prepare('PRAGMA user_version').get().user_version,
  setup:count('customs_card_setup'),
  counter:has('card_numbering_state')?db.prepare('SELECT next_number,revision FROM card_numbering_state WHERE entity_id=3').get()??null:null,
  families:count('card_families'),batches:count('print_batches'),
  ...db.prepare("SELECT count(issued_card) issued, sum(review_status IN ('forwarded','printed','delivered')) locked FROM beneficiaries WHERE entity_id=3").get()
},null,2));
db.close();
NODE
echo '=== END CHECK ==='
# end
'@
if($PrepareOnly){ return $probe }
if ($Server -notmatch '^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$') { throw 'Invalid SSH host' }
# Discard the transport header together with any BOM added by Windows PowerShell.
$payload = "header`n" + $probe.TrimEnd().Replace("`r",'')
$payload | ssh -T $Server 'tail -n +2 | bash -s'
if($LASTEXITCODE -ne 0){throw "Customs check failed (exit $LASTEXITCODE)."}
