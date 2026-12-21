param([int]$Port = 3311, [switch]$Development)
$ErrorActionPreference = 'Stop'
$root=(Resolve-Path "$PSScriptRoot\..").Path
$configFile=Join-Path $root 'outputs\jalyana-alpha-trial\active.json'
if(-not(Test-Path -LiteralPath $configFile)){throw 'حضّر العينة أولًا باستخدام prepare-jalyana-alpha-trial.mjs.'}
$config=Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
$env:DATA_DIR=$config.dataDir
$env:STORAGE_DIR=$config.storageDir
$env:ENABLE_JALYANA_TRIAL='1'
Push-Location $root
try {
  Write-Host "تجربة محلية: http://localhost:$Port/tpa?entity=2&trial=jalyana40"
  if($Development){npm run dev -- --port $Port}else{npm run start -- --port $Port}
}
finally { Pop-Location }
