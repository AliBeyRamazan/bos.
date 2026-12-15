$ErrorActionPreference = "Stop"

$projectRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$backendRoot = Join-Path $projectRoot "backend"
$logRoot = "C:\Apache24\logs"
$outLog = Join-Path $logRoot "elektron-jurnal-backend.out.log"
$errLog = Join-Path $logRoot "elektron-jurnal-backend.err.log"

New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

$existing = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -eq 5001 } |
  Select-Object -First 1

if ($existing) {
  try {
    Add-Content -Path $outLog -Value "$(Get-Date -Format s) Backend already listening on port 5001 (PID $($existing.OwningProcess))."
  } catch {
  }
  exit 0
}

Set-Location $backendRoot
$env:PORT = "5001"
$env:NODE_ENV = "production"

while ($true) {
  node dist/server.js 1>> $outLog 2>> $errLog
  if ($LASTEXITCODE -eq 0) { break }
  Add-Content -Path $errLog -Value "$(Get-Date -Format s) Backend exited with code $LASTEXITCODE; starting again in 10 seconds."
  Start-Sleep -Seconds 10
}
