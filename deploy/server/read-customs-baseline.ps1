param([string]$Server='root@102.203.201.227')
$ErrorActionPreference='Stop'
function Check($step){if($LASTEXITCODE -ne 0){throw "فشل $step"}}
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$out=Join-Path $root 'outputs\customs-review-20261211'
New-Item -ItemType Directory -Force $out|Out-Null
$stamp=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff')
$name="customs-production-$stamp.json"
scp (Join-Path $root 'scripts\read-customs-baseline.mjs') "${Server}:/tmp/read-customs-baseline.mjs"
Check 'رفع أداة القراءة'
ssh $Server "docker cp /tmp/read-customs-baseline.mjs beneficiaries:/tmp/read-customs-baseline.mjs && docker exec -u node beneficiaries node --no-warnings /tmp/read-customs-baseline.mjs --db /data/app.db --storage /storage --out /tmp/$name && docker cp beneficiaries:/tmp/$name /tmp/$name && chmod 600 /tmp/$name"
Check 'قراءة بيانات الجمارك الحالية'
scp "${Server}:/tmp/$name" (Join-Path $out $name)
Check 'تنزيل لقطة المقارنة'
Write-Host "تم تنزيل بيانات الجمارك للمقارنة دون تعديل: $(Join-Path $out $name)" -ForegroundColor Green
