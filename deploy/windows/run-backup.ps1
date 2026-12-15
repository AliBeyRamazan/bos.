param(
  [ValidateSet("backup", "verify")]
  [string]$Command = "backup"
)
$ErrorActionPreference = "Stop"

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$backendRoot = Join-Path $projectRoot "backend"
$logRoot = "C:\Apache24\logs"
$log = Join-Path $logRoot "elektron-jurnal-backup.log"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

try {
  Set-Location $backendRoot
  $output = & node "scripts\database-backup.mjs" $Command 2>&1
  $code = $LASTEXITCODE
  Add-Content -Path $log -Value ($output | ForEach-Object { "$_" }) -Encoding UTF8
  exit $code
} catch {
  Add-Content -Path $log -Value "$(Get-Date -Format s) $Command FAILED: $($_.Exception.Message)" -Encoding UTF8
  exit 1
}
