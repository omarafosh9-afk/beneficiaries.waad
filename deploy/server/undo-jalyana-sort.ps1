param([string]$Server='root@102.203.201.227',[string]$Release='/opt/beneficiaries-data/backups/jalyana-sort-20261210T114122-3507449',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step؛ أرسل النتيجة قبل إعادة المحاولة."}}
if($Release -notmatch '^/opt/beneficiaries-data/backups/jalyana-sort-[0-9TZ-]+$'){throw 'مسار إصدار غير صالح.'}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\jalyana-undo'
New-Item -ItemType Directory -Force $out|Out-Null
$shell=Join-Path $out 'undo-jalyana-sort.sh'
$script=@'
set -euo pipefail
release=RELEASE_PATH
test -f "$release/result.json"
test -f "$release/backup/manifest.json"
target="/opt/beneficiaries-data/backups/before-undo-jalyana-$(date -u +%Y%m%dT%H%M%S)-$$"
mkdir -p "$target"
chmod 700 "$target"
image=$(docker inspect --format '{{.Image}}' beneficiaries)
recover(){ code=$?; trap - EXIT; for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file" || true; fi; done; docker start beneficiaries || true; if [ "$code" -ne 0 ]; then echo "FAILED. Before-undo backup: $target"; fi; exit "$code"; }
trap recover EXIT
docker stop beneficiaries
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/undo-backup" --entrypoint node "$image" --no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /undo-backup/backup --application-stopped < /dev/null
docker run --rm --user 0 -v /opt/beneficiaries-data/data:/data -v "$release:/release:ro" -v /tmp/undo-jalyana-reorder.mjs:/app/scripts/undo-jalyana-reorder.mjs:ro --entrypoint node "$image" --no-warnings scripts/undo-jalyana-reorder.mjs --db /data/app.db --release /release --application-stopped < /dev/null
for file in /opt/beneficiaries-data/data/app.db /opt/beneficiaries-data/data/app.db-wal /opt/beneficiaries-data/data/app.db-shm; do if [ -f "$file" ]; then chown 1000:1000 "$file"; fi; done
docker start beneficiaries
ready=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3102/login > /dev/null; then ready=1; break; fi
  sleep 3
done
test "$ready" = 1
trap - EXIT
printf '\nSUCCESS: Jalyana previous sequence restored. Before-undo backup: %s/backup\n' "$target"
'@
$script=$script.Replace('RELEASE_PATH',"'$Release'")
[IO.File]::WriteAllText($shell,($script -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز سكربت التراجع: $shell";exit 0}
scp (Join-Path $root 'scripts\undo-jalyana-reorder.mjs') $shell "${Server}:/tmp/"
Check 'رفع سكربت التراجع'
ssh $Server 'bash /tmp/undo-jalyana-sort.sh'
Check 'التراجع عن تنظيم جليانة'
Write-Host 'تمت استعادة التسلسل السابق. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green
