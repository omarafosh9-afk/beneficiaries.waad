# Consistent full server backup. Stops only beneficiaries briefly, then starts it again.
param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
function Check($what){if($LASTEXITCODE -ne 0){throw "فشل: $what"}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$dir=Join-Path $root 'outputs\backup-before-sort'
New-Item -ItemType Directory -Force $dir | Out-Null
$backupTool=Join-Path $dir 'beneficiaries-full-backup.mjs'
Copy-Item -LiteralPath (Join-Path $root 'scripts\create-full-backup.mjs') -Destination $backupTool -Force
$script=Join-Path $dir 'beneficiaries-backup-before-sort.sh'
$remote=@'
set -euo pipefail
image=$(docker inspect --format '{{.Image}}' beneficiaries)
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
target="/opt/beneficiaries-data/backups/before-sort-$stamp"
mkdir -p "$target"
chmod 700 "$target"
restart_app() { code=$?; trap - EXIT; docker start beneficiaries >/dev/null || true; exit "$code"; }
trap restart_app EXIT
docker stop beneficiaries
docker run --rm --user 0 --volumes-from beneficiaries:ro -v "$target:/backup" -v /tmp/beneficiaries-full-backup.mjs:/tmp/beneficiaries-full-backup.mjs:ro --entrypoint node "$image" --no-warnings /tmp/beneficiaries-full-backup.mjs --db /data/app.db --storage /storage --out /backup --application-stopped < /dev/null
docker start beneficiaries
status=starting
for attempt in $(seq 1 20); do
  status=$(docker inspect --format '{{.State.Health.Status}}' beneficiaries)
  if [ "$status" = healthy ]; then break; fi
  if [ "$status" = unhealthy ]; then echo 'Application health check failed'; exit 1; fi
  sleep 3
done
if [ "$status" != healthy ]; then echo 'Application health check timeout'; exit 1; fi
curl --fail --silent --show-error --output /dev/null http://127.0.0.1:3102/login
trap - EXIT
echo "Verified full backup: $target"
echo 'Database and photos were backed up. No sorting was applied.'
'@
[IO.File]::WriteAllText($script,($remote -replace "`r",'')+"`n",[Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز أمر النسخ الاحتياطي دون الاتصال بالسيرفر: $dir";exit 0}
scp $backupTool $script "${Server}:/tmp/"
Check 'رفع أداة النسخ الاحتياطي'
Write-Host 'سيُوقف تطبيق المستفيدين مؤقتًا لضمان تطابق قاعدة البيانات والصور، ثم يعاد تشغيله.'
ssh $Server 'bash /tmp/beneficiaries-backup-before-sort.sh'
Check 'النسخ الاحتياطي وإعادة التشغيل'
