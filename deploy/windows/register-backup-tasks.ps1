param(
  [string]$BackupTime = "02:30",
  [ValidateSet("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")]
  [string]$CheckDay = "Sunday",
  [string]$CheckTime = "03:30",
  [string]$User = "SYSTEM"
)
$ErrorActionPreference = "Stop"

$script = Join-Path $PSScriptRoot "run-backup.ps1"
if (-not (Test-Path $script)) { throw "run-backup.ps1 not found next to this script" }

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 3) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew

if ($User -eq "SYSTEM") {
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
} else {
  $credential = Get-Credential -UserName $User -Message "Password of the account that runs the backups"
}

function Register-JournalTask([string]$name, [string]$command, $trigger, [string]$description) {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Command $command"
  if ($User -eq "SYSTEM") {
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
      -Description $description -Force | Out-Null
  } else {
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
      -User $credential.UserName -Password $credential.GetNetworkCredential().Password -RunLevel Highest `
      -Description $description -Force | Out-Null
  }
  Write-Host "Registered: $name"
}

Register-JournalTask "Elektron jurnal - gecelik ehtiyat nusxe" "backup" `
  (New-ScheduledTaskTrigger -Daily -At $BackupTime) `
  "pg_dump of the journal's database into BACKUP_DIR (and BACKUP_COPY_DIR), old backups pruned."
Register-JournalTask "Elektron jurnal - berpa yoxlamasi" "verify" `
  (New-ScheduledTaskTrigger -Weekly -DaysOfWeek $CheckDay -At $CheckTime) `
  "The newest backup restored into RESTORE_CHECK_DATABASE_URL and compared with its manifest."

Write-Host "Run the first backup now with: Start-ScheduledTask -TaskName 'Elektron jurnal - gecelik ehtiyat nusxe'"
