# Targeted code-only update: family suggestions/labels and year-only review forms.
# No trial dataset, no renumbering, no cleanup or database replacement.
param([string]$Server = 'root@102.203.201.227', [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "فشل: $what (رمز $LASTEXITCODE)" } }
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$dir=Join-Path $root 'outputs\link-fix-release'
New-Item -ItemType Directory -Force $dir | Out-Null
$archive=Join-Path $dir 'beneficiaries-link-fix.tgz'
$script=Join-Path $dir 'beneficiaries-link-fix.sh'
$files=@('proxy.js','lib/beneficiaries.js','lib/derive.js','lib/family-order.js','lib/sequence-trial.js','lib/cards.js','app/review/actions.js','app/review/MoveFamily.js','app/review/ui.js','app/review/EditDrawer.js','app/review/AddDrawer.js')
foreach($file in $files){if(-not(Test-Path -LiteralPath (Join-Path $root $file))){throw "ملف مفقود: $file"}}
& (Join-Path $env:SystemRoot 'System32\tar.exe') -czf $archive -C $root @files
Check 'تجهيز ملفات الإصلاح'
$remote=@'
set -euo pipefail
cd /opt/beneficiaries
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
mkdir -p /opt/beneficiaries-data/data/backups
tar -czf "/opt/beneficiaries-data/data/backups/code-before-link-fix-$stamp.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/beneficiaries-link-fix.tgz -C /opt/beneficiaries
cd deploy/server
previous_image=$(docker inspect --format '{{.Image}}' beneficiaries)
docker compose -f docker-compose.server.yml build beneficiaries
rollback() {
  code=$?
  trap - EXIT
  if [ "$code" -ne 0 ]; then
    echo 'Update failed; restoring the previous application image. Database was not replaced.'
    docker image tag "$previous_image" beneficiaries:latest
    docker compose -f docker-compose.server.yml up -d --no-build beneficiaries || true
  fi
  exit "$code"
}
trap rollback EXIT
docker compose -f docker-compose.server.yml up -d --no-build beneficiaries
status=starting
for attempt in $(seq 1 20); do
  status=$(docker inspect --format '{{.State.Health.Status}}' beneficiaries)
  if [ "$status" = healthy ]; then break; fi
  if [ "$status" = unhealthy ]; then echo 'Health check failed'; exit 1; fi
  sleep 3
done
if [ "$status" != healthy ]; then echo 'Health check timeout'; exit 1; fi
curl --fail --silent --show-error --output /dev/null http://127.0.0.1:3102/login
docker compose -f docker-compose.server.yml ps
echo 'Family-link fix is live. Refresh the browser with Ctrl+F5.'
'@
[System.IO.File]::WriteAllText($script,($remote -replace "`r",'')+"`n",[System.Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "الحزمة جاهزة دون رفع: $archive";exit 0}
scp $archive $script "${Server}:/tmp/"
Check 'رفع الإصلاح'
ssh $Server 'bash /tmp/beneficiaries-link-fix.sh'
Check 'تحديث الربط'
Write-Host 'تم تحديث الربط. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green
