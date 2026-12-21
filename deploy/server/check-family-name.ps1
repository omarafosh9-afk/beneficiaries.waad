param([string]$Server='root@102.203.201.227', [string]$JobNo='34196', [switch]$PrepareOnly)
$ErrorActionPreference='Stop'
if($JobNo -notmatch '^\d{1,10}$'){throw 'الرقم الوظيفي غير صحيح.'}
$code=@'
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(path.join(process.env.DATA_DIR||'/data','app.db'),{readOnly:true});
const job=process.argv[2];
const source=fs.readFileSync(process.argv[3]||'/app/lib/beneficiaries.js','utf8');
const rows=db.prepare(`SELECT b.id,b.family_key,b.name,b.relation,b.employee_name stored_name,
 (SELECT COUNT(*) FROM beneficiaries h WHERE h.entity_id=b.entity_id AND h.family_key=b.family_key AND h.deleted=0 AND h.relation IN ('موظف أساسي','موظف')) heads,
 (SELECT CASE WHEN COUNT(*)=1 THEN MAX(h.name) END FROM beneficiaries h WHERE h.entity_id=b.entity_id AND h.family_key=b.family_key AND h.deleted=0 AND h.relation IN ('موظف أساسي','موظف')) current_employee
 FROM beneficiaries b WHERE b.entity_id=2 AND b.deleted=0 AND b.job_no=? ORDER BY b.seq,b.id`).all(job);
console.log(JSON.stringify({latestColumnFix:source.includes('AS resolved_employee_name'),rows},null,2));
db.close();
'@
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$dir=Join-Path $root 'outputs\family-name-check'
New-Item -ItemType Directory -Force $dir | Out-Null
$file=Join-Path $dir 'beneficiaries-check-family.cjs'
[System.IO.File]::WriteAllText($file,($code -replace "`r",'')+"`n",[System.Text.UTF8Encoding]::new($false))
if($PrepareOnly){Write-Host "تم تجهيز الفحص دون رفع: $file";exit 0}
scp $file "${Server}:/tmp/beneficiaries-check-family.cjs"
if($LASTEXITCODE -ne 0){throw 'تعذر رفع أداة الفحص.'}
ssh $Server "docker cp /tmp/beneficiaries-check-family.cjs beneficiaries:/tmp/beneficiaries-check-family.cjs && docker exec beneficiaries node --no-warnings /tmp/beneficiaries-check-family.cjs $JobNo"
if($LASTEXITCODE -ne 0){throw 'تعذر فحص اسم الموظف.'}
