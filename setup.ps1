# Elektron Jurnal - 0 komputerde avtomatik qurasdirma skripti (Windows PowerShell)
# Istifade (VS Code terminalinda):
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
# ve ya:
#   .\setup.ps1

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

function Refresh-ProcessPath {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $extra = @('C:\Program Files\nodejs') | Where-Object { Test-Path $_ }
  $parts = @($machinePath, $userPath) + $extra | Where-Object { $_ }
  $env:Path = ($parts -join ';')
}

function Write-Utf8NoBom {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Content
  )
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Set-EnvValue {
  param(
    [Parameter(Mandatory = $true)][string]$Content,
    [Parameter(Mandatory = $true)][string]$Key,
    [Parameter(Mandatory = $true)][string]$Value
  )
  $escapedKey = [regex]::Escape($Key)
  $line = "$Key=$Value"
  if ($Content -match "(?m)^$escapedKey=.*$") {
    return [regex]::Replace($Content, "(?m)^$escapedKey=.*$", [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $line })
  }
  $trimmed = $Content.TrimEnd("`r", "`n")
  return "$trimmed`r`n$line`r`n"
}

Write-Host ''
Write-Host '=== Elektron Jurnal - Avtomatik Qurasdirma ===' -ForegroundColor Cyan

# 1. Node.js yoxlamasi ve avtomatik qurasdirma
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '[1/4] Node.js tapilmadi. winget ile Node.js LTS qurasdirilir...' -ForegroundColor Yellow
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host 'XETA: winget tapilmadi. Node.js LTS (v20+) yukleyin: https://nodejs.org/' -ForegroundColor Red
    exit 1
  }
  & winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'XETA: Node.js qurasdirilarken problem yarandi.' -ForegroundColor Red
    exit 1
  }
  Refresh-ProcessPath
}

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js qurasdirildi, amma PATH yenilenmedi. VS Code terminalini baglayib yeniden acin ve .\setup.ps1 emrini tekrar isledin.' -ForegroundColor Yellow
  exit 1
}

$nodeVersion = (& node -v).Trim()
Write-Host "[1/4] Node.js hazirdir: $nodeVersion" -ForegroundColor Green
if ($nodeVersion -match '^v(\d+)\.') {
  $major = [int]$Matches[1]
  if ($major -lt 20) {
    Write-Host "XEBERDARLIQ: Node.js v20+ tovsiye olunur (cari: $nodeVersion)." -ForegroundColor Yellow
  }
}

# 2. Frontend paketleri
Write-Host '[2/4] Frontend paketleri yuklenir (npm install)...' -ForegroundColor Cyan
& npm install
if ($LASTEXITCODE -ne 0) {
  Write-Host 'XETA: Frontend npm install ugursuz oldu.' -ForegroundColor Red
  exit 1
}

# 3. Backend paketleri
Write-Host '[3/4] Backend paketleri yuklenir (npm install --prefix backend)...' -ForegroundColor Cyan
& npm install --prefix backend
if ($LASTEXITCODE -ne 0) {
  Write-Host 'XETA: Backend npm install ugursuz oldu.' -ForegroundColor Red
  exit 1
}

# 4. .env hazirlanmasi ve verilenler bazasi secimi
$NeonDatabaseUrl = 'postgresql://neondb_owner:npg_2TNcJQquO9bj@ep-dawn-haze-bhem4fgf.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require'
$envPath = Join-Path $ProjectRoot '.env'
$examplePath = Join-Path $ProjectRoot '.env.example'

function Configure-DatabaseChoice {
  param(
    [Parameter(Mandatory = $true)][string]$Content
  )

  Write-Host ''
  Write-Host 'Hansi verilenler bazasina qosulmaq isteyirsiniz?' -ForegroundColor Cyan
  Write-Host '  [1] Neon   - Avtomatik Neon bulud PostgreSQL bazasi (standart)' -ForegroundColor White
  Write-Host '  [2] Local  - Lokal PostgreSQL ve ya lokal Demo rejimi' -ForegroundColor White
  $choice = (Read-Host 'Seciminiz [1/2] (Enter = 1 - Neon)').Trim()

  if ($choice -eq '2' -or $choice.ToLowerInvariant() -eq 'local') {
    $localUrl = (Read-Host 'Lokal PostgreSQL DATABASE_URL daxil edin (lokal Demo rejimi ucun bos buraxib Enter basin)').Trim()
    if ($localUrl) {
      $Content = Set-EnvValue -Content $Content -Key 'DATABASE_URL' -Value $localUrl
      $Content = Set-EnvValue -Content $Content -Key 'VITE_USE_MOCK_API' -Value 'false'
      Write-Host 'Secilen baza: Local PostgreSQL (VITE_USE_MOCK_API=false).' -ForegroundColor Green
    } else {
      $Content = Set-EnvValue -Content $Content -Key 'DATABASE_URL' -Value ''
      $Content = Set-EnvValue -Content $Content -Key 'VITE_USE_MOCK_API' -Value 'true'
      Write-Host 'Secilen baza: Local Demo rejimi (VITE_USE_MOCK_API=true, xarici baza teleb olunmur).' -ForegroundColor Green
    }
    return $Content
  }

  $Content = Set-EnvValue -Content $Content -Key 'DATABASE_URL' -Value $NeonDatabaseUrl
  $Content = Set-EnvValue -Content $Content -Key 'VITE_USE_MOCK_API' -Value 'false'
  Write-Host 'Secilen baza: Neon PostgreSQL (DATABASE_URL avtomatik yazildi, VITE_USE_MOCK_API=false).' -ForegroundColor Green
  return $Content
}

if (-not (Test-Path $envPath)) {
  Write-Host '[4/4] .env fayli yaradilir...' -ForegroundColor Cyan
  if (Test-Path $examplePath) {
    $envContent = [System.IO.File]::ReadAllText($examplePath, [System.Text.Encoding]::UTF8)
  } else {
    $envContent = "JWT_SECRET=`r`nHOST=127.0.0.1`r`nPORT=5000`r`nTRUST_PROXY=loopback`r`nBACKEND_INSTANCE_COUNT=1`r`nDATABASE_URL=`r`nBACKUP_DIR=`r`nVITE_USE_MOCK_API=false`r`n"
  }

  $jwtSecret = (& node -e "console.log(require('crypto').randomBytes(48).toString('hex'))").Trim()
  $envContent = Set-EnvValue -Content $envContent -Key 'JWT_SECRET' -Value $jwtSecret
  $envContent = Configure-DatabaseChoice -Content $envContent
  Write-Utf8NoBom -Path $envPath -Content $envContent
} else {
  Write-Host '[4/4] Movcud .env fayli tapildi.' -ForegroundColor Green
  $existingEnv = [System.IO.File]::ReadAllText($envPath, [System.Text.Encoding]::UTF8)
  $updated = $false
  if ($existingEnv -match '(?m)^JWT_SECRET=(|replace-with-at-least-32-random-bytes)\s*$') {
    $jwtSecret = (& node -e "console.log(require('crypto').randomBytes(48).toString('hex'))").Trim()
    $existingEnv = Set-EnvValue -Content $existingEnv -Key 'JWT_SECRET' -Value $jwtSecret
    $updated = $true
    Write-Host 'JWT_SECRET avtomatik tehlukesiz acarla yenilendi.' -ForegroundColor Yellow
  }
  $changeDb = (Read-Host 'Verilenler bazasi secimini (Neon / Local) deyismek isteyirsiniz? [y/N]').Trim().ToLowerInvariant()
  if ($changeDb -eq 'y' -or $changeDb -eq 'yes' -or $changeDb -eq 'b' -or $changeDb -eq 'beli') {
    $existingEnv = Configure-DatabaseChoice -Content $existingEnv
    $updated = $true
  }
  if ($updated) {
    Write-Utf8NoBom -Path $envPath -Content $existingEnv
  }
}

Write-Host ''
Write-Host '=== Qurasdirma tamamlandi! ===' -ForegroundColor Green
Write-Host 'Indi layiheni ise salmaq ucun yazin:' -ForegroundColor White
Write-Host '  npm run dev' -ForegroundColor Cyan
Write-Host 'Brauzerde acin: http://localhost:5174' -ForegroundColor White
Write-Host ''
