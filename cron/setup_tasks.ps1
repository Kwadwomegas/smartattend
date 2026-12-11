# ============================================================
# SmartAttend - Windows Task Scheduler Setup
# Run this script ONCE as Administrator to register all three
# automated jobs.  After that they run automatically every day.
#
# Usage (from an elevated PowerShell prompt):
#   cd "C:\xampp\htdocs\Attendance\cron"
#   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
#   .\setup_tasks.ps1
# ============================================================

$php    = "C:\xampp\php\php.exe"
$cronDir = "C:\xampp\htdocs\Attendance\cron"

# Verify php.exe exists before doing anything
if (-not (Test-Path $php)) {
    Write-Error "php.exe not found at $php - update the `$php variable and re-run."
    exit 1
}

# -- Helper --------------------------------------------------
function Register-SmartAttendTask {
    param(
        [string]$TaskName,
        [string]$Script,
        [string]$Argument,
        [string]$Time,
        [string]$Description
    )

    # Remove any existing task with the same name so we can re-register cleanly
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

    $action  = New-ScheduledTaskAction  -Execute $php -Argument "$Script $Argument" -WorkingDirectory $cronDir
    $trigger = New-ScheduledTaskTrigger -Daily -At $Time
    $settings = New-ScheduledTaskSettingsSet `
        -ExecutionTimeLimit  (New-TimeSpan -Minutes 10) `
        -StartWhenAvailable  `
        -RunOnlyIfNetworkAvailable:$false

    Register-ScheduledTask `
        -TaskName   $TaskName `
        -Action     $action `
        -Trigger    $trigger `
        -Settings   $settings `
        -Description $Description `
        -RunLevel   Highest `
        -Force | Out-Null

    Write-Host "  [OK]  $TaskName  @ $Time" -ForegroundColor Green
}

Write-Host ""
Write-Host "  SmartAttend - Registering Scheduled Tasks" -ForegroundColor Cyan
Write-Host "  ===========================================" -ForegroundColor Cyan

# 1. Clock-in reminder - 10:00 AM
#    Emails every active employee who hasn't clocked in yet and is not on leave.
Register-SmartAttendTask `
    -TaskName   "SmartAttend - Clock-In Reminder" `
    -Script     "$cronDir\attendance_reminder.php" `
    -Argument   "checkin" `
    -Time       "10:00" `
    -Description "SmartAttend: email staff who have not clocked in by 10 AM"

# 2. Clock-out reminder - 5:30 PM
#    Emails every employee who clocked in today but hasn't clocked out yet.
Register-SmartAttendTask `
    -TaskName   "SmartAttend - Clock-Out Reminder" `
    -Script     "$cronDir\attendance_reminder.php" `
    -Argument   "checkout" `
    -Time       "17:30" `
    -Description "SmartAttend: email staff who have not clocked out by 5:30 PM"

# 3. Auto absent marker - 6:00 PM
#    Marks every active employee as absent if they never clocked in today
#    (skips weekends and public holidays automatically). Runs after 6 PM -
#    past the org min clock-out (16:00) and clock-out reminder (17:30) - and
#    while the machine is realistically still on (a 23:59 run was missed when
#    the host was asleep). StartWhenAvailable catches up a missed run.
Register-SmartAttendTask `
    -TaskName   "SmartAttend - Mark Absent" `
    -Script     "$cronDir\mark_absent.php" `
    -Argument   "" `
    -Time       "18:00" `
    -Description "SmartAttend: mark absent employees after 6 PM"

# 4. Approved-leave attendance healer - 6:05 PM
#    Fills missing on_leave attendance rows for approved leaves (idempotent,
#    non-destructive). Belt-and-suspenders for any drift from manual edits.
Register-SmartAttendTask `
    -TaskName   "SmartAttend - Heal Leave Attendance" `
    -Script     "$cronDir\backfill_on_leave.php" `
    -Argument   "" `
    -Time       "18:05" `
    -Description "SmartAttend: ensure approved leaves have on_leave attendance rows"

# 4b. Terminal scan photos - 2:30 AM
#     Deletes face photos older than each terminal's retention period.
Register-SmartAttendTask `
    -TaskName   "SmartAttend - Purge Terminal Photos" `
    -Script     "$cronDir\purge_device_snapshots.php" `
    -Argument   "" `
    -Time       "02:30" `
    -Description "SmartAttend: delete terminal scan photos past their retention period"

# 5. Attendance terminal health - every 15 minutes
#    Tells HR once per outage when a face terminal has been silent for 2 h
#    during working hours. Repeating trigger, so not via the daily helper.
$healthTask = "SmartAttend - Terminal Health"
Unregister-ScheduledTask -TaskName $healthTask -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask `
    -TaskName    $healthTask `
    -Action      (New-ScheduledTaskAction -Execute $php -Argument "$cronDir\device_health.php" -WorkingDirectory $cronDir) `
    -Trigger     (New-ScheduledTaskTrigger -Once -At "00:00" -RepetitionInterval (New-TimeSpan -Minutes 15)) `
    -Settings    (New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -StartWhenAvailable) `
    -Description "SmartAttend: alert HR when an attendance terminal stops reporting" `
    -RunLevel    Highest `
    -Force | Out-Null
Write-Host "  [OK]  $healthTask  every 15 min" -ForegroundColor Green

# 6. Face recognition service - always on
#    Face registration and every face clock-in need it (face-service/server.js,
#    localhost:4001). Starts at log-on; the 5-minute trigger restarts it if it
#    ever stops (IgnoreNew = no second copy while one is running).
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = "C:\Program Files\nodejs\node.exe" }
$faceDir  = Join-Path (Split-Path $cronDir -Parent) "face-service"
$faceTask = "SmartAttend - Face Service"
$faceTriggers = @(
    (New-ScheduledTaskTrigger -AtLogOn),
    (New-ScheduledTaskTrigger -Once -At "00:00" -RepetitionInterval (New-TimeSpan -Minutes 5))
)
Unregister-ScheduledTask -TaskName $faceTask -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask `
    -TaskName    $faceTask `
    -Action      (New-ScheduledTaskAction -Execute $node -Argument "server.js" -WorkingDirectory $faceDir) `
    -Trigger     $faceTriggers `
    -Settings    (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
                    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) `
    -Description "SmartAttend: face recognition service (needed for face registration and face clock-in)" `
    -Force | Out-Null
Write-Host "  [OK]  $faceTask  at log-on, checked every 5 min" -ForegroundColor Green

# 7. Presence alerts - every minute
#    Sends the phone notification when a presence check opens, and marks
#    checks nobody answered as missed on time (cron/presence_tick.php).
#    php-win.exe = no console window flashing up every minute. Needs no admin
#    rights, so it is registered without -RunLevel Highest.
$phpWin   = Join-Path (Split-Path $php -Parent) "php-win.exe"
$tickTask = "SmartAttend - Presence Alerts"
Unregister-ScheduledTask -TaskName $tickTask -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask `
    -TaskName    $tickTask `
    -Action      (New-ScheduledTaskAction -Execute $phpWin -Argument "presence_tick.php" -WorkingDirectory $cronDir) `
    -Trigger     (New-ScheduledTaskTrigger -Once -At "00:00" -RepetitionInterval (New-TimeSpan -Minutes 1)) `
    -Settings    (New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew `
                    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) `
    -Description "SmartAttend: presence check phone alerts + mark missed checks (every minute)" `
    -Force | Out-Null
Write-Host "  [OK]  $tickTask  every 1 min" -ForegroundColor Green

Write-Host ""
Write-Host "  All tasks registered. Verify in Task Scheduler > Task Scheduler Library." -ForegroundColor Cyan
Write-Host ""

# Show the registered tasks as confirmation
Get-ScheduledTask | Where-Object { $_.TaskName -like "SmartAttend*" } |
    Select-Object TaskName, State |
    Format-Table -AutoSize
