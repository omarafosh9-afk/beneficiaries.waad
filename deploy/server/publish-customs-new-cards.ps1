param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ لا تعتبر الفرز مطبقًا قبل ظهور نتيجة النجاح."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\customs-new-cards'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'customs-new-cards.tgz'
$shell=Join-Path $out 'customs-new-cards.sh'
$files=@('.dockerignore','next.config.mjs','proxy.js','db/schema.sql','lib/schema.js','lib/db-node.js','lib/derive.js','lib/entities.js','lib/beneficiaries.js','lib/operations.js','lib/cards.js','lib/review-export.js','lib/sequence-trial.js','lib/family-order.js','lib/review-filters.js','lib/printer-access.js','lib/print-handoff.js','lib/print-snapshots.js','lib/users.js','lib/photos.js','app/api/cards/route.js','app/api/review/route.js','app/api/review/export/route.js','app/api/printer/batches/route.js','app/api/printer/upload/route.js','app/photos/[entity]/[file]/route.js','app/review/ReviewBoard.js','app/review/ui.js','app/review/actions.js','app/review/ExportDialog.js','app/review/CardNumberingDialog.js','app/review/MoveFamily.js','app/review/EditDrawer.js','app/review/AddDrawer.js','app/users/UsersClient.js','app/users/page.js','app/printer/PrintWorkspace.js','app/printer/page.js','app/printer/actions.js','app/printer/PhotoImport.js','app/components/AppHeader.js','scripts/create-full-backup.mjs','scripts/apply-customs-sequence.mjs','scripts/prepare-customs-new-cards.mjs','lib/customs-cards.js')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز الحزمة'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
target="/opt/beneficiaries-data/backups/customs-new-cards-$stamp"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/customs-new-cards.tgz
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
# Read-only preview; existing family links are preserved and warnings are reported.
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/prepare-customs-new-cards.mjs --db /data/app.db --out /release/plan.json < /dev/null
stopped=0
apply_started=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Saved diagnostics and backups: $target"; if [ "$stopped" = 1 ]; then for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; if [ "$apply_started" = 1 ]; then docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; else docker start beneficiaries || true; fi; fi; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
stopped=1
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
apply_started=1
docker run --rm --user 0 -v /opt/beneficiaries-data/data:/data -v /opt/beneficiaries-data/storage:/storage:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/prepare-customs-new-cards.mjs --db /data/app.db --backup /release/backup --plan /release/plan.json --out /release/result.json --application-stopped --apply < /dev/null
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do
  if [ -f "$file" ]; then chown 1000:1000 "$file"; fi
done
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
stopped=0
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then echo 'Application did not respond. Reorder result is saved; inspect container logs before retrying.'; docker logs --tail 50 beneficiaries; exit 1; fi
cat "$target/result.json"
printf '\nSUCCESS: Customs new-card setup applied. No cards issued or records forwarded. Full verified backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع ملفات البرنامج'
ssh $Server 'bash /tmp/customs-new-cards.sh'
Check 'تجهيز ترقيم الجمارك'
Write-Host 'نجح تجهيز ترقيم الجمارك. افتح زر ترقيم البطاقات لمعاينة الأرقام الجديدة. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green
