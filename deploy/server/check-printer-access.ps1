param([string]$Server='root@102.203.201.227')
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
scp (Join-Path $root 'scripts\check-printer-access.mjs') "${Server}:/tmp/check-printer-access.mjs"
if($LASTEXITCODE -ne 0){throw 'فشل رفع أداة الفحص.'}
ssh $Server 'docker cp /tmp/check-printer-access.mjs beneficiaries:/tmp/check-printer-access.mjs && docker exec -u node beneficiaries node --no-warnings /tmp/check-printer-access.mjs --db /data/app.db'
if($LASTEXITCODE -ne 0){throw 'فشل فحص صلاحيات المطبعة.'}
