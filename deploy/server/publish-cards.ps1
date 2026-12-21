# Upload only code required for the Jalyana card/export release; never uploads local data or photos.
param([string]$Server = 'root@102.203.201.227', [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "فشل: $what (رمز $LASTEXITCODE)" } }
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$releaseDir = Join-Path $root 'outputs\cards-release'
New-Item -ItemType Directory -Force $releaseDir | Out-Null
$archive = Join-Path $releaseDir 'beneficiaries-cards-release.tgz'
$remoteScript = Join-Path $releaseDir 'beneficiaries-cards-release.sh'
$files = @(
  '.dockerignore', '.gitignore', 'next.config.mjs', 'proxy.js', 'db/schema.sql',
  'lib/schema.js', 'lib/db-node.js', 'lib/derive.js', 'lib/entities.js', 'lib/beneficiaries.js', 'lib/cards.js', 'lib/review-export.js', 'lib/sequence-trial.js', 'lib/family-order.js',
  'app/api/cards/route.js', 'app/api/review/route.js', 'app/api/review/export/route.js',
  'app/photos/[entity]/[file]/route.js',
  'app/review/ReviewBoard.js', 'app/review/ui.js', 'app/review/actions.js', 'app/review/ExportDialog.js', 'app/review/CardNumberingDialog.js',
  'app/review/MoveFamily.js',
  'app/review/EditDrawer.js', 'app/review/AddDrawer.js',
  'app/companies/CompaniesClient.js', 'app/companies/actions.js', 'app/printer/PhotoImport.js',
  'scripts/fill-missing-sequences.mjs', 'scripts/cleanup-jalyana-cards.mjs', 'scripts/prepare-jalyana-release.mjs'
)
foreach ($file in $files) { if (-not (Test-Path -LiteralPath (Join-Path $root $file))) { throw "ملف الإصدار غير موجود: $file" } }
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
Write-Host 'تجهيز ملفات البرنامج فقط...'
& $tar -czf $archive -C $root @files
Check 'تجهيز الحزمة'
$remote = @'
set -euo pipefail
cd /opt/beneficiaries
mkdir -p /opt/beneficiaries-data/data/backups
chown 1000:1000 /opt/beneficiaries-data/data/backups
stamp=$(date -u +%Y%m%dT%H%M%S)-$$
tar -czf "/opt/beneficiaries-data/data/backups/code-before-cards-$stamp.tgz" --exclude=.git --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=outputs --exclude=data --exclude=public/storage .
tar -xzf /tmp/beneficiaries-cards-release.tgz -C /opt/beneficiaries
cd deploy/server
docker compose -f docker-compose.server.yml build beneficiaries
docker compose -f docker-compose.server.yml stop beneficiaries
recover() { code=$?; trap - EXIT; if [ "$code" -ne 0 ]; then echo 'Release failed. Attempting to start the existing container. This is not an image rollback; inspect the error and saved code/database backups before retrying.'; docker start beneficiaries || true; fi; exit "$code"; }
trap recover EXIT
# Do not let the one-off container consume the remaining Bash/SSH input.
docker compose -f docker-compose.server.yml run --rm --no-deps beneficiaries node --no-warnings scripts/prepare-jalyana-release.mjs --apply < /dev/null
docker compose -f docker-compose.server.yml up -d --no-build beneficiaries
status=starting
for attempt in $(seq 1 20); do
  status=$(docker inspect --format '{{.State.Health.Status}}' beneficiaries)
  if [ "$status" = healthy ]; then break; fi
  if [ "$status" = unhealthy ]; then echo 'Application health check failed'; exit 1; fi
  sleep 3
done
if [ "$status" != healthy ]; then echo 'Application did not become healthy within 60 seconds'; exit 1; fi
docker compose -f docker-compose.server.yml ps
echo 'Release completed. Refresh with Ctrl+F5 and open the numbering preview.'
'@
# Avoid PowerShell's native pipeline encoding/BOM changing Bash's first command.
[System.IO.File]::WriteAllText($remoteScript, ($remote -replace "`r", '') + "`n", [System.Text.UTF8Encoding]::new($false))
if ($PrepareOnly) { Write-Host "تم تجهيز الحزمة والسكربت دون رفع: $archive"; exit 0 }
scp $archive $remoteScript "${Server}:/tmp/"
Check 'رفع الحزمة والسكربت'
Write-Host 'بناء الإصدار، ثم نسخة احتياطية وإصلاح بيانات جليانة وتشغيله...'
ssh $Server 'bash /tmp/beneficiaries-cards-release.sh'
Check 'نشر الإصدار'
Write-Host 'تم النشر. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green
