param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\print-handoff-release'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'print-handoff-release.tgz'
$shell=Join-Path $out 'print-handoff-release.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/photos.js','lib/beneficiaries.js','lib/review-filters.js','lib/review-export.js','lib/print-handoff.js','lib/print-snapshots.js','app/api/printer/batches/route.js','app/api/review/export/route.js','app/review/ReviewBoard.js','app/review/ExportDialog.js','app/review/ui.js','app/printer/PrintWorkspace.js','app/printer/page.js','app/printer/PhotoImport.js','app/components/AppHeader.js','scripts/create-full-backup.mjs')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز تحديث المطبعة'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
target="/opt/beneficiaries-data/backups/before-print-handoff-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/print-handoff-release.tgz
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Backup: $target"; docker image tag "$old_image" beneficiaries:latest; docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then docker logs --tail 50 beneficiaries; exit 1; fi
trap - EXIT
printf '\nSUCCESS: Ready-only printing handoff deployed. No records forwarded automatically. Backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع تحديث المطبعة'
ssh $Server 'bash /tmp/print-handoff-release.sh'
Check 'نشر تحديث المطبعة'
Write-Host 'نجح تحديث المطبعة. حدّث المتصفح Ctrl+F5 ثم افتح ترحيل الجاهزين للمطبعة.' -ForegroundColor Green
