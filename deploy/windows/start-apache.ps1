$ErrorActionPreference = "Stop"

$apacheExe = "C:\Apache24\bin\httpd.exe"
$logRoot = "C:\Apache24\logs"
$outLog = Join-Path $logRoot "elektron-jurnal-apache-task.out.log"

New-Item -ItemType Directory -Force -Path $logRoot | Out-Null

$existing = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -eq 80 } |
  Select-Object -First 1

if ($existing) {
  Add-Content -Path $outLog -Value "$(Get-Date -Format s) Apache already listening on port 80 (PID $($existing.OwningProcess))."
  exit 0
}

Start-Process -FilePath $apacheExe -WindowStyle Hidden
Add-Content -Path $outLog -Value "$(Get-Date -Format s) Apache start requested."
