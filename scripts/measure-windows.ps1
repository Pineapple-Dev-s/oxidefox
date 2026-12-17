<#
.SYNOPSIS
  Measure OxideFox's memory on a real Windows 10/11 PC with the Memory lab's
  protocol, beside Brave, Edge and Chrome when they are installed.

.DESCRIPTION
  For each browser and each run: start it with a fresh, temporary profile on
  the same sites as the lab (scripts/browser-e2e.mjs, one tab per site), wait
  for it to settle, then add up the private working set of all its processes
  (the figure the lab compares on Windows, docs/MEMORY-LAB.md), count them,
  and measure their CPU over 30 seconds of idle. The browser is then closed
  and its temporary profile deleted. Nothing is installed, nothing is sent.

  Close every browser you measure first: a browser already running would be
  counted with it (the script stops with a message when it finds one).

  The report (Markdown) is written next to this script, or to -Out, and can
  be pasted as-is into an issue.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\measure-windows.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\measure-windows.ps1 -Workload twenty -Runs 3 -Browsers OxideFox,Brave
#>
[CmdletBinding()]
param(
  # six: the lab's six everyday sites; twenty: its twenty mixed tabs.
  [ValidateSet("six", "twenty")] [string] $Workload = "six",
  # Runs per browser; the report gives each one and their median.
  [ValidateRange(1, 10)] [int] $Runs = 3,
  # Seconds to wait after the start before measuring (the lab settles too).
  [ValidateRange(15, 600)] [int] $SettleSeconds = 90,
  # Which browsers to measure, when installed.
  [string[]] $Browsers = @("OxideFox", "Brave", "Edge", "Chrome"),
  # OxideFox.exe, when it is not in the usual install folder.
  [string] $OxideFoxPath = "",
  [string] $Out = ""
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"

# The lab's workloads (kept equal to scripts/browser-e2e.mjs by a test).
$SixSites = @(
  "https://en.wikipedia.org/wiki/Firefox",
  "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
  "https://github.com/rust-lang/rust",
  "https://www.rust-lang.org/",
  "https://news.ycombinator.com/",
  "https://www.bbc.com/news"
)
$TwentySites = $SixSites + @(
  "https://www.youtube.com/",
  "https://www.openstreetmap.org/#map=12/16.2650/-61.5510",
  "https://stackoverflow.com/questions/tagged/rust",
  "https://docs.rs/tokio/latest/tokio/",
  "https://crates.io/crates/serde",
  "https://www.npmjs.com/package/react",
  "https://docs.python.org/3/library/asyncio.html",
  "https://www.lemonde.fr/",
  "https://accounts.google.com/",
  "https://github.com/microsoft/vscode/issues",
  "https://learn.microsoft.com/en-us/windows/",
  "https://www.reddit.com/r/rust/",
  "https://caniuse.com/",
  "https://hub.docker.com/_/postgres"
)
$Sites = if ($Workload -eq "twenty") { $TwentySites } else { $SixSites }

function Find-Exe([string[]] $Candidates) {
  foreach ($c in $Candidates) {
    if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return (Resolve-Path -LiteralPath $c).Path }
  }
  return $null
}

$pf = $env:ProgramFiles
$pf86 = ${env:ProgramFiles(x86)}
$local = $env:LOCALAPPDATA
$Known = [ordered]@{
  OxideFox = @{
    Exe = Find-Exe @($OxideFoxPath, "$local\Programs\OxideFox\OxideFox.exe", (Join-Path $PSScriptRoot "..\OxideFox.exe"))
    # Its engine runs as firefox.exe inside the same folder.
    Names = @("OxideFox.exe", "firefox.exe")
  }
  Brave = @{
    Exe = Find-Exe @("$pf\BraveSoftware\Brave-Browser\Application\brave.exe", "$pf86\BraveSoftware\Brave-Browser\Application\brave.exe", "$local\BraveSoftware\Brave-Browser\Application\brave.exe")
    Names = @("brave.exe")
  }
  Edge = @{
    Exe = Find-Exe @("$pf86\Microsoft\Edge\Application\msedge.exe", "$pf\Microsoft\Edge\Application\msedge.exe")
    Names = @("msedge.exe")
  }
  Chrome = @{
    Exe = Find-Exe @("$pf\Google\Chrome\Application\chrome.exe", "$pf86\Google\Chrome\Application\chrome.exe", "$local\Google\Chrome\Application\chrome.exe")
    Names = @("chrome.exe")
  }
}

# The processes of a browser: every process started from its folder.
function Get-BrowserProcesses([string] $Exe) {
  $folder = Split-Path -Parent $Exe
  @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($folder, [StringComparison]::OrdinalIgnoreCase) })
}

# Private working set (MB) and process count, as the lab measures it.
function Measure-Memory([object[]] $Procs) {
  $ids = @{}
  foreach ($p in $Procs) { $ids[[int]$p.ProcessId] = $true }
  $perf = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids.ContainsKey([int]$_.IDProcess) })
  $private = 0.0
  $commit = 0.0
  foreach ($row in $perf) {
    $private += [double]$row.WorkingSetPrivate
    $commit += [double]$row.PrivateBytes
  }
  [pscustomobject]@{
    PrivateMb = [math]::Round($private / 1MB)
    CommitMb = [math]::Round($commit / 1MB)
    Processes = $perf.Count
  }
}

# CPU time (seconds) of these processes, kernel and user.
function Get-CpuSeconds([string] $Exe) {
  $sum = 0.0
  foreach ($p in Get-BrowserProcesses $Exe) { $sum += ([double]$p.KernelModeTime + [double]$p.UserModeTime) / 1e7 }
  $sum
}

function Get-Median([double[]] $Values) {
  $sorted = @($Values | Sort-Object)
  if ($sorted.Count -eq 0) { return $null }
  $mid = [math]::Floor($sorted.Count / 2)
  if ($sorted.Count % 2) { return $sorted[$mid] }
  [math]::Round(($sorted[$mid - 1] + $sorted[$mid]) / 2)
}

function Measure-Browser([string] $Name, [string] $Exe, [int] $Run) {
  $temp = Join-Path $env:TEMP ("oxidefox-measure-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $temp | Out-Null
  try {
    if ($Name -eq "OxideFox") {
      # A fresh OxideFox data folder: default settings, nothing of yours.
      $env:OXIDEFOX_HOME = $temp
      Start-Process -FilePath $Exe -ArgumentList $Sites
    } else {
      $arguments = @("--user-data-dir=`"$temp`"", "--no-first-run", "--no-default-browser-check", "--start-maximized") + $Sites
      Start-Process -FilePath $Exe -ArgumentList $arguments
    }
    Write-Host ("  {0} run {1}: started, settling {2} s..." -f $Name, $Run, $SettleSeconds)
    Start-Sleep -Seconds $SettleSeconds
    $memory = Measure-Memory @(Get-BrowserProcesses $Exe)
    $cpuStart = Get-CpuSeconds $Exe
    Start-Sleep -Seconds 30
    $cpuPercent = ((Get-CpuSeconds $Exe) - $cpuStart) / 30 * 100
    [pscustomobject]@{
      Browser = $Name
      Run = $Run
      PrivateMb = $memory.PrivateMb
      CommitMb = $memory.CommitMb
      Processes = $memory.Processes
      IdleCpu = [math]::Round($cpuPercent, 1)
    }
  } finally {
    Remove-Item Env:OXIDEFOX_HOME -ErrorAction SilentlyContinue
    foreach ($p in Get-BrowserProcesses $Exe) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 5
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# --- which browsers, and are they closed? ----------------------------------
$todo = @()
foreach ($browserName in $Browsers) {
  if (-not $Known.Contains($browserName)) { throw "Unknown browser '$browserName' (OxideFox, Brave, Edge or Chrome)." }
  $browserExe = $Known[$browserName].Exe
  if (-not $browserExe) { Write-Host "  $browserName is not installed: skipped."; continue }
  if (@(Get-BrowserProcesses $browserExe).Count -gt 0) {
    throw "$browserName is running ($browserExe). Close it (and its background apps, for Edge: Settings > System > Startup boost off) and run the script again."
  }
  $todo += [pscustomobject]@{ Name = $browserName; Exe = $browserExe }
}
if ($todo.Count -eq 0) { throw "No browser to measure." }

# --- the PC ---------------------------------------------------------------
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1).Name.Trim()
$gpu = (@(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join ", ")
$ramGb = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
$oxVersion = ""
if ($Known["OxideFox"].Exe) {
  $oxVersion = (Get-Item -LiteralPath $Known["OxideFox"].Exe).VersionInfo.ProductVersion
}

Write-Host ("Measuring {0} sites, {1} run(s) each, {2} s to settle: about {3} minutes." -f $Sites.Count, $Runs, $SettleSeconds, [math]::Ceiling($todo.Count * $Runs * ($SettleSeconds + 40) / 60))
$results = @()
for ($round = 1; $round -le $Runs; $round++) {
  # Browsers take turns within each run, so a change on the PC (an update,
  # an antivirus scan) falls on all of them alike.
  foreach ($b in $todo) { $results += Measure-Browser $b.Name $b.Exe $round }
}

# --- the report ---------------------------------------------------------------
$lines = @()
$lines += "# OxideFox on a real Windows PC"
$lines += ""
$lines += ("- Date: {0:yyyy-MM-dd HH:mm} (local)" -f (Get-Date))
$lines += ("- Windows: {0} (build {1})" -f $os.Caption, $os.BuildNumber)
$lines += "- CPU: $cpu; RAM: $ramGb GB; GPU: $gpu"
$lines += "- OxideFox: $oxVersion"
$lines += ("- Workload: {0} ({1} tabs, fresh profiles), {2} s to settle, idle CPU over 30 s" -f $Workload, $Sites.Count, $SettleSeconds)
$lines += "- Measure: private working set of all the browser's processes (MB), as in docs/MEMORY-LAB.md"
$lines += ""
$lines += "| Browser | Run | Private working set (MB) | Commit (MB) | Processes | Idle CPU (% of one core) |"
$lines += "|---|---|---|---|---|---|"
foreach ($r in $results) { $lines += "| $($r.Browser) | $($r.Run) | $($r.PrivateMb) | $($r.CommitMb) | $($r.Processes) | $($r.IdleCpu) |" }
$lines += ""
$lines += "| Browser | Median (MB) | Against OxideFox |"
$lines += "|---|---|---|"
$oxMedian = Get-Median @($results | Where-Object { $_.Browser -eq "OxideFox" } | ForEach-Object { [double]$_.PrivateMb })
foreach ($b in $todo) {
  $m = Get-Median @($results | Where-Object { $_.Browser -eq $b.Name } | ForEach-Object { [double]$_.PrivateMb })
  $ratio = if ($oxMedian -and $m) { "{0:N2}x" -f ($oxMedian / $m) } else { "-" }
  $lines += "| $($b.Name) | $m | $ratio |"
}
$lines += ""
$lines += "Ratio: OxideFox's median divided by this browser's (under 1: OxideFox uses less)."

if (-not $Out) { $Out = Join-Path (Get-Location) ("oxidefox-measure-{0:yyyyMMdd-HHmm}.md" -f (Get-Date)) }
$lines -join "`r`n" | Set-Content -LiteralPath $Out -Encoding UTF8
Write-Host ""
$lines | ForEach-Object { Write-Host $_ }
Write-Host ""
Write-Host "Report written to $Out"
