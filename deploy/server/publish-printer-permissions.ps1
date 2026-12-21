param([string]$Server='root@102.203.201.227',[string]$CurrentPrinter='',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
if($CurrentPrinter -and $CurrentPrinter -notmatch '^[A-Za-z0-9._-]{2,32}$'){throw 'اسم مستخدم المطبعة غير صالح.'}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\printer-permissions-release'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'printer-permissions-release.tgz'
$shell=Join-Path $out 'printer-permissions-release.sh'
$files=@('db/schema.sql','lib/schema.js','lib/db-node.js','lib/printer-access.js','lib/users.js','lib/cards.js','lib/photos.js','lib/beneficiaries.js','lib/review-filters.js','lib/review-export.js','lib/print-handoff.js','lib/print-snapshots.js','app/users/UsersClient.js','app/users/page.js','app/api/printer/batches/route.js','app/api/review/export/route.js','app/photos/[entity]/[file]/route.js','app/printer/PrintWorkspace.js','app/review/ExportDialog.js','app/review/ui.js','app/printer/page.js','app/printer/actions.js','app/api/printer/upload/route.js','scripts/configure-current-printer.mjs','scripts/create-full-backup.mjs')
foreach($file in $files){if(!(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root @files
Check 'تجهيز صلاحيات المطابع'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
username=CURRENT_PRINTER
target="/opt/beneficiaries-data/backups/before-printer-permissions-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
printf '%s\n' "$old_image" > "$target/previous-image.txt"
tar -czf "$target/code-before.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/printer-permissions-release.tgz
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
# Stop before deployment if account or excluded entities cannot be identified uniquely.
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/configure-current-printer.mjs --db /data/app.db --username "$username" --out /release/permissions-plan.json < /dev/null
permissions_applied=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Saved plan and backup: $target"; for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; if [ "$permissions_applied" = 0 ]; then docker image tag "$old_image" beneficiaries:latest; else echo 'Permissions were applied. Keeping the new image that enforces them; inspect application logs before retrying.'; fi; docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
docker run --rm --user 0 -v /opt/beneficiaries-data/data:/data -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/configure-current-printer.mjs --db /data/app.db --username "$username" --plan /release/permissions-plan.json --apply < /dev/null | tee "$target/permissions-result.json"
permissions_applied=1
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file"; fi; done
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
if [ "$ready" != 1 ]; then docker logs --tail 50 beneficiaries; exit 1; fi
trap - EXIT
printf '\nSUCCESS: Printer entity permissions deployed. Current account excludes Customs and Tosyali. Password unchanged. Backup: %s/backup\n' "$target"
'@
$script=$script.Replace('CURRENT_PRINTER',"'$CurrentPrinter'")
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع صلاحيات المطابع'
ssh $Server 'bash /tmp/printer-permissions-release.sh'
Check 'نشر صلاحيات المطابع'
Write-Host 'نجح التحديث. حدّث المتصفح Ctrl+F5 ثم أنشئ حساب المطبعة الجديد واختر الجمارك وتوسيالي فقط.' -ForegroundColor Green
