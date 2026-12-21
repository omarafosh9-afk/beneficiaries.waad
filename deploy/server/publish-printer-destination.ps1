param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\printer-destination-release'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'printer-destination-release.tgz'
$shell=Join-Path $out 'printer-destination-release.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/printer-access.js','lib/users.js','lib/beneficiaries.js','lib/print-handoff.js','app/api/printer/batches/route.js','app/printer/PrintWorkspace.js','app/review/ReviewBoard.js','scripts/create-full-backup.mjs','scripts/migrate-printer-destination.mjs')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز اختيار المطبعة'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
target="/opt/beneficiaries-data/backups/before-printer-destination-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/printer-destination-release.tgz
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
migrated=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Backup: $target"; for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; if [ "$migrated" = 0 ]; then docker image tag "$old_image" beneficiaries:latest; else echo 'Keeping recipient-aware application image; inspect logs before retrying.'; fi; docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
# Keep the recipient-aware image if migration commits but a later check fails.
migrated=1
docker run --rm --user 0 -v /opt/beneficiaries-data/data:/data --entrypoint node beneficiaries:latest --no-warnings scripts/migrate-printer-destination.mjs --db /data/app.db < /dev/null
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file"; fi; done
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then docker logs --tail 50 beneficiaries; exit 1; fi
trap - EXIT
printf '\nSUCCESS: Explicit authorized printer selection deployed. No records forwarded automatically. Backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع اختيار المطبعة'
ssh $Server 'bash /tmp/printer-destination-release.sh'
Check 'نشر اختيار المطبعة'
Write-Host 'نجح التحديث. حدّث المتصفح Ctrl+F5 ثم اختر المطبعة من معاينة الترحيل.' -ForegroundColor Green
