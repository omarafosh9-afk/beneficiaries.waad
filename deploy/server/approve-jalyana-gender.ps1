param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\jalyana-gender-approval'
New-Item -ItemType Directory -Force $out|Out-Null
$archive=Join-Path $out 'jalyana-gender-approval.tgz'
$shell=Join-Path $out 'jalyana-gender-approval.sh'
& "$env:SystemRoot\System32\tar.exe" -czf $archive -C $root 'lib/gender.js' 'scripts/approve-jalyana-gender.mjs' 'scripts/create-full-backup.mjs'
Check 'تجهيز اعتماد الحالتين'
$script=@'
set -euo pipefail
cd /opt/beneficiaries
target="/opt/beneficiaries-data/backups/gender-approval-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
old_image=$(docker inspect --format '{{.Image}}' beneficiaries)
tar -czf "$target/code-before.tgz" lib/gender.js
tar -xzf /tmp/jalyana-gender-approval.tgz
docker compose -f deploy/server/docker-compose.server.yml build beneficiaries
stopped=0
recover(){ code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo "FAILED. Backup: $target"; docker image tag "$old_image" beneficiaries:latest; for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries || true; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
stopped=1
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/release" --entrypoint node beneficiaries:latest --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped < /dev/null
docker run --rm --user 0 -v /opt/beneficiaries-data/data:/data --entrypoint node beneficiaries:latest --no-warnings scripts/approve-jalyana-gender.mjs --db /data/app.db --apply < /dev/null
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file"; fi; done
docker compose -f deploy/server/docker-compose.server.yml up -d --no-build beneficiaries
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
test "$ready" = 1
trap - EXIT
printf '\nSUCCESS: Two approved relations preserved and excluded from gender guesses. Backup: %s/backup\n' "$target"
'@
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الحزمة فقط: $archive";exit 0}
scp $archive $shell "${Server}:/tmp/"
Check 'رفع اعتماد الحالتين'
ssh $Server 'bash /tmp/jalyana-gender-approval.sh'
Check 'اعتماد الحالتين'
Write-Host 'تم اعتماد الحالتين. حدّث المتصفح وأعد فتح معاينة الترقيم.' -ForegroundColor Green
