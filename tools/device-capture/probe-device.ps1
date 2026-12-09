<#
.SYNOPSIS
  Phase 0 — read-only ISAPI probe of a Hikvision face terminal (DS-K1T342MFWX-E1).

.DESCRIPTION
  Queries device info, time/NTP, push (HTTP listening) capabilities, access-control and
  face-library capabilities, person count, and the most recent access events.
  Makes NO configuration changes. Every response is saved under
  tools/device-capture/probe/<timestamp>/ for analysis.

  You are prompted for the device's admin username/password (digest auth); they are
  only held in memory for this run.

.EXAMPLE
  pwsh -File tools/device-capture/probe-device.ps1 -DeviceIp 172.20.10.5
  pwsh -File tools/device-capture/probe-device.ps1 -DeviceIp 172.20.10.5 -Https
#>
param(
  [Parameter(Mandatory)] [string] $DeviceIp,
  [int]    $Port,
  [switch] $Https,
  [int]    $EventDays = 7
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Run with PowerShell 7+ (pwsh).' }

$scheme = if ($Https) { 'https' } else { 'http' }
if (-not $Port) { $Port = if ($Https) { 443 } else { 80 } }
$base   = "${scheme}://${DeviceIp}:${Port}"
$cred   = Get-Credential -Message "Admin login for the terminal at $DeviceIp" -UserName 'admin'

$outDir = Join-Path $PSScriptRoot ('probe/' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$common = @{
  Credential                      = $cred
  AllowUnencryptedAuthentication  = $true
  SkipCertificateCheck            = $true
  TimeoutSec                      = 20
  SkipHttpErrorCheck              = $true
}

$results = [System.Collections.Generic.List[object]]::new()

function Invoke-Probe([string]$Name, [string]$Path, [string]$Method = 'GET', [string]$Body = $null) {
  $file = Join-Path $outDir $Name
  try {
    $req = @{ Uri = "$base$Path"; Method = $Method } + $common
    if ($Body) { $req.Body = $Body; $req.ContentType = 'application/json' }
    $r = Invoke-WebRequest @req
    $status = [int]$r.StatusCode
    $ext = if ($r.Headers['Content-Type'] -match 'json') { 'json' } elseif ($r.Headers['Content-Type'] -match 'xml') { 'xml' } else { 'txt' }
    Set-Content -Path "$file.$ext" -Value $r.Content -Encoding utf8
  } catch {
    $status = 'ERR'
    Set-Content -Path "$file.error.txt" -Value $_.Exception.Message -Encoding utf8
  }
  $results.Add([pscustomobject]@{ Probe = $Name; Status = $status; Path = "$Method $Path" })
  Write-Host ("{0,-28} {1,-4} {2} {3}" -f $Name, $status, $Method, $Path)
}

Write-Host "Probing $base  ->  $outDir`n"

Invoke-Probe '01_deviceInfo'            '/ISAPI/System/deviceInfo'
Invoke-Probe '02_time'                  '/ISAPI/System/time'
Invoke-Probe '03_ntpServers'            '/ISAPI/System/time/ntpServers'
Invoke-Probe '04_httpHosts_caps'        '/ISAPI/Event/notification/httpHosts/capabilities'
Invoke-Probe '05_httpHosts_current'     '/ISAPI/Event/notification/httpHosts'
Invoke-Probe '06_acs_caps'              '/ISAPI/AccessControl/capabilities'
Invoke-Probe '07_acsEvent_caps'         '/ISAPI/AccessControl/AcsEvent/capabilities?format=json'
Invoke-Probe '08_acsEventTotal_caps'    '/ISAPI/AccessControl/AcsEventTotalNum/capabilities?format=json'
Invoke-Probe '09_userInfo_caps'         '/ISAPI/AccessControl/UserInfo/capabilities?format=json'
Invoke-Probe '10_userInfo_count'        '/ISAPI/AccessControl/UserInfo/Count?format=json'
Invoke-Probe '11_fdlib_caps'            '/ISAPI/Intelligent/FDLib/capabilities?format=json'
Invoke-Probe '12_fdlib_count'           '/ISAPI/Intelligent/FDLib/Count?format=json'
Invoke-Probe '13_acsCfg'                '/ISAPI/AccessControl/AcsCfg?format=json'
Invoke-Probe '14_attendanceMode'        '/ISAPI/AccessControl/AttendanceStatusModeCfg?format=json'
Invoke-Probe '15_attendanceRule'        '/ISAPI/AccessControl/AttendanceStatusRuleCfg?format=json'
Invoke-Probe '16_isup_caps'             '/ISAPI/System/Network/Ehome/capabilities'
Invoke-Probe '17_network_interfaces'    '/ISAPI/System/Network/interfaces'

# Recent access events (read-only search of the on-device log).
$tz    = (Get-Date).ToString('zzz')
$end   = (Get-Date).ToString("yyyy-MM-dd'T'HH:mm:ss") + $tz
$start = (Get-Date).AddDays(-$EventDays).ToString("yyyy-MM-dd'T'HH:mm:ss") + $tz
$cond  = @{ AcsEventCond = @{
  searchID = 'smartattend-probe'; searchResultPosition = 0; maxResults = 30
  major = 5; minor = 0; startTime = $start; endTime = $end; timeReverseOrder = $true
} } | ConvertTo-Json -Depth 5
Invoke-Probe '18_acsEvent_recent_major5' '/ISAPI/AccessControl/AcsEvent?format=json' 'POST' $cond

$condAll = ($cond | ConvertFrom-Json)
$condAll.AcsEventCond.major = 0
Invoke-Probe '19_acsEvent_recent_all'    '/ISAPI/AccessControl/AcsEvent?format=json' 'POST' ($condAll | ConvertTo-Json -Depth 5)

$results | Export-Csv -NoTypeInformation -Path (Join-Path $outDir '_index.csv')
Write-Host "`nDone. Saved $($results.Count) responses to $outDir"
Write-Host "401 on every probe = wrong credentials. 404 on a few = that feature isn't on this firmware (expected)."
