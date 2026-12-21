param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ لا تعتبر التحديث مطبقًا قبل ظهور نتيجة النجاح."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\customs-company-2'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'customs-company-2.tgz'
$shell=Join-Path $out 'customs-company-2.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/cards.js','lib/customs-cards.js','app/review/CardNumberingDialog.js','scripts/create-full-backup.mjs')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز الحزمة'
$script=@'
set -Eeuo pipefail
stage=preparation
trap 'echo "FAILED stage=$stage line=$LINENO exit=$?" >&2' ERR
cd /opt/beneficiaries
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
target="/opt/beneficiaries-data/backups/customs-company-2-$stamp"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/customs-company-2.tgz
stage=build
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
check_counter(){
  docker run --rm -i --user 0 --volumes-from beneficiaries:ro --entrypoint node beneficiaries:latest --no-warnings --input-type=module - "$1" <<'NODE'
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const db=new DatabaseSync('/data/app.db',{readOnly:true});
assert.equal(db.prepare('SELECT code FROM entities WHERE id=3').get()?.code,'Jamarek');
assert.ok(db.prepare('SELECT 1 FROM customs_card_setup WHERE entity_id=3').get(),'Customs setup missing');
const state=db.prepare('SELECT * FROM card_numbering_state WHERE entity_id=3').get();
console.log(state);
if(process.argv[2]==='after'){
  assert.equal(state.next_number,200001);
} else {
  assert.ok([100001,200001].includes(state.next_number) && state.revision===0,'Counter already used');
}
assert.equal(db.prepare("SELECT count(*) n FROM beneficiaries WHERE entity_id=3 AND (issued_card IS NOT NULL OR review_status IN ('forwarded','printed','delivered'))").get().n,0);
for(const table of ['card_families','print_batches'])assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE entity_id=3').get().n,0);
db.close();
NODE
}
stage=counter_check
check_counter before
stopped=0
apply_started=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Saved diagnostics and backups: $target"; if [ "$stopped" = 1 ]; then for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; if [ "$apply_started" = 1 ]; then docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; else docker start beneficiaries || true; fi; fi; fi; exit "$code"; }
trap recover EXIT
stage=stop
docker stop beneficiaries
stopped=1
stage=backup
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
stage=counter_check
check_counter before
apply_started=1
stage=migration
docker run --rm -i --user 1000:1000 -v /opt/beneficiaries-data/data:/data --entrypoint node beneficiaries:latest --no-warnings --input-type=module - <<'NODE'
import {openDb} from './lib/db-node.js';
const db=openDb('/data/app.db');
db.close();
NODE
stage=verify_counter
check_counter after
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
if [ "$ready" != 1 ]; then echo 'Application did not respond. Counter migration ran; inspect container logs before retrying.'; docker logs --tail 50 beneficiaries; exit 1; fi

printf '\nSUCCESS: Customs first card JMR2026200001. No cards issued or records forwarded. Full verified backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع ملفات البرنامج'
ssh $Server 'bash /tmp/customs-company-2.sh'
Check 'ضبط رقم شركة الجمارك'
Write-Host 'نجح ضبط رقم شركة الجمارك. افتح زر ترقيم البطاقات لمعاينة الأرقام الجديدة. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green



