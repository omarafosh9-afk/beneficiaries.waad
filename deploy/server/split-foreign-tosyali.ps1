# عزل الأجانب في شركة «توسيالي صلب أجانب» (TOSYCO). بدون -Apply يعرض الخطة فقط.
# التجربة:  powershell -ExecutionPolicy Bypass -File deploy\server\split-foreign-tosyali.ps1
# التنفيذ:  powershell -ExecutionPolicy Bypass -File deploy\server\split-foreign-tosyali.ps1 -Apply
# استعادة تسلسل وأرقام من نُقلوا سابقًا:  -Extra '--restore-numbers'  (تجربة) ثم مع -Apply
# خيارات إضافية: -Extra '--with-families --company=4 --accept-fuzzy'
param([string]$Server='root@102.203.201.227',[switch]$Apply,[string]$Extra='')
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
scp (Join-Path $root 'scripts\split-foreign-tosyali.mjs') "${Server}:/tmp/split-foreign-tosyali.mjs"
if($LASTEXITCODE -ne 0){throw 'فشل رفع السكربت.'}
$flags="--db /data/app.db --storage /storage $Extra"
if($Apply){$flags="$flags --apply"}
ssh $Server "docker cp /tmp/split-foreign-tosyali.mjs beneficiaries:/tmp/split-foreign-tosyali.mjs && docker exec -u node beneficiaries node --no-warnings /tmp/split-foreign-tosyali.mjs $flags"
if($LASTEXITCODE -ne 0){throw 'توقف السكربت؛ لم يتغير شيء (راجع الرسالة أعلاه).'}
if($Apply){
  ssh $Server 'docker restart beneficiaries'
  if($LASTEXITCODE -ne 0){throw 'فشلت إعادة تشغيل التطبيق.'}
  Write-Host 'تم العزل وإعادة التشغيل. حدّث المتصفح Ctrl+F5.' -ForegroundColor Green
}else{Write-Host 'كانت تجربة فقط. أضف -Apply للتنفيذ.' -ForegroundColor Yellow}
