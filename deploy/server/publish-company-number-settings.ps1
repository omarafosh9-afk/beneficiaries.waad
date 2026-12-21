param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ لا تعتبر التحديث مطبقًا قبل ظهور نتيجة النجاح."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\company-number-settings'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'company-number-settings.tgz'
$shell=Join-Path $out 'company-number-settings.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/entities.js','lib/beneficiaries.js','app/companies/CompaniesClient.js','app/companies/actions.js','lib/cards.js','lib/customs-cards.js','app/review/CardNumberingDialog.js','scripts/create-full-backup.mjs')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز الحزمة'
$script=@'
set -Eeuo pipefail
stage=preparation
trap 'echo "FAILED stage=$stage line=$LINENO exit=$?" >&2' ERR
cd /opt/beneficiaries
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
target="/opt/beneficiaries-data/backups/company-number-settings-$stamp"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/company-number-settings.tgz
stage=build
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
stage=preflight
docker run --rm --entrypoint timeout beneficiaries:latest 10s node --version
stopped=0
apply_started=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Saved diagnostics and backups: $target"; if [ "$stopped" = 1 ]; then for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; if [ "$apply_started" = 1 ]; then docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; else docker start beneficiaries || true; fi; fi; fi; exit "$code"; }
trap recover EXIT
stage=stop
stopped=1
docker stop beneficiaries
test "$(docker inspect -f '{{.State.Running}}' beneficiaries)" = false
stage=backup
echo 'Starting full backup (5 minute timeout).'
docker run --rm --init --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint timeout beneficiaries:latest -k 5s 300s node --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
test -s "$target/backup/manifest.json"
test -s "$target/backup/app.db"
test -s "$target/backup/photos.tgz"
apply_started=1
stage=migration
docker run --rm --init -i --user 1000:1000 -v /opt/beneficiaries-data/data:/data --entrypoint timeout beneficiaries:latest -k 5s 60s node --no-warnings --input-type=module - <<'NODE'
import {openDb} from './lib/db-node.js';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const file='/data/app.db';
const previous=new DatabaseSync(file,{readOnly:true});
const version=previous.prepare('PRAGMA user_version').get().user_version;
assert.ok([12,13,14].includes(version),'Unexpected database version');
const counters='SELECT * FROM card_numbering_state ORDER BY entity_id';
const people='SELECT id,seq,issued_card,photo_file FROM beneficiaries ORDER BY id';
const before=previous.prepare(counters).all();
const priorNumbers=version>=13?previous.prepare('SELECT entity_id,number FROM company_numbers ORDER BY entity_id').all():null;
const records=previous.prepare(people).all();
previous.close();
const db=openDb(file);
assert.deepEqual(db.prepare(counters).all(),before);
assert.deepEqual(db.prepare(people).all(),records);
const numbers=db.prepare('SELECT entity_id,number FROM company_numbers ORDER BY entity_id').all();
assert.equal(db.prepare('PRAGMA user_version').get().user_version,14);
if(priorNumbers)assert.deepEqual(numbers,priorNumbers);
if(version===12){
  assert.equal(numbers.find(x=>x.entity_id===2)?.number,1);
  assert.equal(numbers.find(x=>x.entity_id===3)?.number,2);
}
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
console.log({numbers,verifiedRecords:records.length});
db.close();
NODE
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do
  if [ -f "$file" ]; then chown 1000:1000 "$file"; fi
done
stage=restart
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
stopped=0
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then echo 'Application did not respond. Company settings migration ran; inspect container logs before retrying.'; docker logs --tail 50 beneficiaries; exit 1; fi

printf '\nSUCCESS: Company number settings deployed. Full verified backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع ملفات البرنامج'
ssh $Server 'bash /tmp/company-number-settings.sh'
Check 'تحديث إعدادات أرقام الشركات'
Write-Host 'نجح تحديث إعدادات أرقام الشركات. افتح الجهات والاستيراد ثم تعديل. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green





