param([string]$Server='root@102.203.201.227')
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
scp (Join-Path $root 'scripts\check-handoff-sequences.mjs') "${Server}:/tmp/check-handoff-sequences.mjs"
if($LASTEXITCODE -ne 0){throw 'فشل رفع أداة الفحص.'}
ssh $Server 'docker cp /tmp/check-handoff-sequences.mjs beneficiaries:/tmp/check-handoff-sequences.mjs && docker exec -u node beneficiaries node --no-warnings /tmp/check-handoff-sequences.mjs --db /data/app.db'
if($LASTEXITCODE -ne 0){throw 'فشل فحص التسلسل.'}
