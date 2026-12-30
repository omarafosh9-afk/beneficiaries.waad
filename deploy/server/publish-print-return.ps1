param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\print-return-release'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'print-return-release.tgz'
$shell=Join-Path $out 'print-return-release.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/operations.js','lib/beneficiaries.js','lib/review-export.js','lib/print-return.js','app/api/printer/returns/route.js','app/printer/PrintReturn.js','app/printer/PrintWorkspace.js','app/review/ReviewBoard.js','app/review/actions.js','app/review/ui.js','lib/issues.js','lib/print-snapshots.js','lib/cards.js','lib/derive.js','app/review/CardNumberingDialog.js','lib/entities.js','app/companies/actions.js','app/companies/CompaniesClient.js','app/api/review/export/route.js','app/review/ExportDialog.js','app/printer/actions.js','app/printer/page.js','app/printer/PhotoImport.js','app/api/printer/upload/route.js','lib/photo-import.js','lib/beneficiary-import.js','app/ImportModal.js','app/review/AddDrawer.js','app/review/EditDrawer.js','app/review/CameraCapture.js','app/operations/OperationsClient.js','lib/print-handoff.js','app/api/printer/batches/route.js')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز ملف المطبوع'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
target="/opt/beneficiaries-data/backups/before-print-return-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/print-return-release.tgz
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
printf '\nSUCCESS: Print-return upload deployed (migration v15 applied on start). Backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع ملف المطبوع'
ssh $Server 'bash /tmp/print-return-release.sh'
Check 'نشر ملف المطبوع'
Write-Host 'نجح ملف المطبوع. حدّث المتصفح Ctrl+F5 ثم افتح صفحة المطبعة واختر دفعة.' -ForegroundColor Green
