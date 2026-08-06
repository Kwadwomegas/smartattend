# SmartAttend — Presence Integrity maintenance tick.
# Expires overdue presence checks (-> missed + alerts) and runs the daily
# anomaly scan. Registered as a Windows Scheduled Task to run every 5 minutes.
# Safe to run manually:  powershell -ExecutionPolicy Bypass -File presence-run-due.ps1

$ErrorActionPreference = 'SilentlyContinue'
$Url   = 'http://localhost/Attendance/api/index.php?_path=%2Fpresence%2Frun-due'
$Token = 'sa_cron_3f9b1c7a8e2d4655b0a1'   # must match CRON_TOKEN in config/app.php

try {
    $resp = Invoke-RestMethod -Uri $Url -Method Post -Headers @{ 'X-Cron-Token' = $Token } -TimeoutSec 30
    "$(Get-Date -Format s)  OK  expired=$($resp.data.expired) flagged=$($resp.data.anomaly_flagged)" |
        Out-File -FilePath "$PSScriptRoot\presence-run-due.log" -Append -Encoding utf8
} catch {
    "$(Get-Date -Format s)  ERR $($_.Exception.Message)" |
        Out-File -FilePath "$PSScriptRoot\presence-run-due.log" -Append -Encoding utf8
}
