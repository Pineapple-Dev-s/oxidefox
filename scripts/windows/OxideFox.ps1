<#
.SYNOPSIS
  Launch OxideFox on Windows: hardened profile, Rust daemon, Firefox, HUD.

.DESCRIPTION
  1. Finds Firefox (Developer Edition, Nightly, ESR or release); if none is
     installed, offers to download the official Developer Edition installer
     from mozilla.org.
  2. Writes a hardened, isolated profile with `oxidefox profile-build`
     (default: %LOCALAPPDATA%\OxideFox\profile; your normal Firefox profile
     is never touched).
  3. Starts the OxideFox daemon on 127.0.0.1:<DaemonPort> unless one is
     already answering.
  4. Starts Firefox with --no-remote --profile and a loopback-only debugger
     server on <RdpPort>, then installs the HUD extension over it.
  5. Waits for Firefox to close, then stops the daemon it started.

  Works from a release archive (oxidefox.exe and browser-ui\ next to this
  script) and from a source checkout (target\release or target\debug).

.EXAMPLE
  .\OxideFox.ps1
.EXAMPLE
  .\OxideFox.ps1 -Firefox "D:\Apps\Firefox\firefox.exe" -DryRun
#>
[CmdletBinding()]
param(
  [string]$Firefox = $env:OXIDEFOX_GECKO_BINARY,
  [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA 'OxideFox\profile'),
  [ValidateRange(1, 65535)][int]$DaemonPort = 9477,
  [ValidateRange(1, 65535)][int]$RdpPort = 9478,
  [switch]$NoDaemon,
  [switch]$NoAddon,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
if ($DaemonPort -eq $RdpPort) { throw 'DaemonPort and RdpPort must differ.' }

function Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor DarkYellow }

# --- Locate oxidefox.exe and browser-ui\ ------------------------------------------
$here = $PSScriptRoot
$layouts = @(
  @{ Cli = Join-Path $here 'oxidefox.exe'; Ext = Join-Path $here 'browser-ui' },
  @{ Cli = Join-Path $here '..\..\target\release\oxidefox.exe'; Ext = Join-Path $here '..\..\browser-ui' },
  @{ Cli = Join-Path $here '..\..\target\debug\oxidefox.exe'; Ext = Join-Path $here '..\..\browser-ui' }
)
$layout = $layouts | Where-Object { (Test-Path $_.Cli) -and (Test-Path (Join-Path $_.Ext 'manifest.json')) } | Select-Object -First 1
if (-not $layout) {
  throw "oxidefox.exe and browser-ui\ not found next to this script. Extract the whole release archive, or run 'cargo build --release' in a checkout."
}
$Cli = (Resolve-Path $layout.Cli).Path
$Ext = (Resolve-Path $layout.Ext).Path

# Runs the CLI with stderr folded in (PowerShell 5.1 turns native stderr into
# errors under ErrorActionPreference=Stop) and returns its exit code.
function Invoke-Cli {
  param([string[]]$CliArgs, [switch]$Quiet)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if ($Quiet) { & $Cli @CliArgs *> $null }
    else { & $Cli @CliArgs 2>&1 | ForEach-Object { Write-Host "    $_" } }
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
}

# Quotes one argument for Start-Process, which joins arguments with spaces.
function Quote([string]$Value) {
  if ($Value -match '[\s"]') { return '"' + ($Value -replace '"', '\"') + '"' }
  return $Value
}

# --- Locate Firefox ---------------------------------------------------------------
function Find-Firefox {
  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs')) | Where-Object { $_ }
  $names = @('Firefox Developer Edition', 'Firefox Nightly', 'Mozilla Firefox ESR', 'Mozilla Firefox')
  foreach ($name in $names) {
    foreach ($root in $roots) {
      $candidate = Join-Path $root "$name\firefox.exe"
      if (Test-Path $candidate) { return $candidate }
    }
  }
  foreach ($hive in 'HKCU:', 'HKLM:') {
    $key = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe"
    if (Test-Path $key) {
      $value = (Get-ItemProperty -Path $key).'(default)'
      if ($value -and (Test-Path $value)) { return $value }
    }
  }
  return $null
}

if (-not $Firefox) { $Firefox = Find-Firefox }
if (-not $Firefox -and -not $DryRun) {
  Write-Host 'Firefox is not installed. OxideFox runs on top of Firefox (Developer Edition recommended).' -ForegroundColor Yellow
  $answer = Read-Host 'Download and install Firefox Developer Edition from mozilla.org now? [Y/n]'
  if ($answer -match '^(|y|yes|o|oui)$') {
    $installer = Join-Path $env:TEMP 'Firefox-Developer-Edition-Setup.exe'
    Step 'Downloading the official installer from download.mozilla.org'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://download.mozilla.org/?product=firefox-devedition-latest-ssl&os=win64&lang=fr' -OutFile $installer
    Step 'Running the installer (follow its window)'
    Start-Process -FilePath $installer -Wait
    $Firefox = Find-Firefox
  }
  if (-not $Firefox) { throw 'No Firefox found. Install it, or pass -Firefox "C:\path\to\firefox.exe".' }
}
if (-not $Firefox) { $Firefox = 'firefox.exe' }

$firefoxArgs = @('--no-remote', '--wait-for-browser', '--profile', (Quote $ProfileDir), '--start-debugger-server', "$RdpPort")

if ($DryRun) {
  Write-Host "$Cli profile-build $ProfileDir --extension $Ext --daemon-port $DaemonPort --rdp-port $RdpPort"
  if (-not $NoDaemon) { Write-Host "$Cli serve --port $DaemonPort   (background)" }
  Write-Host "$Firefox $($firefoxArgs -join ' ')"
  if (-not $NoAddon) { Write-Host "$Cli install-addon $Ext --rdp-port $RdpPort --wait 30" }
  exit 0
}

# --- Profile ----------------------------------------------------------------------
Step "Writing the hardened profile to $ProfileDir"
$code = Invoke-Cli @('profile-build', $ProfileDir, '--extension', $Ext, '--daemon-port', "$DaemonPort", '--rdp-port', "$RdpPort")
if ($code -ne 0) { throw "profile-build failed ($code)" }

$daemon = $null
$browser = $null
try {
  # --- Daemon ---------------------------------------------------------------------
  if (-not $NoDaemon) {
    if ((Invoke-Cli @('call', 'ping', '--port', "$DaemonPort") -Quiet) -eq 0) {
      Step "Reusing the daemon already answering on 127.0.0.1:$DaemonPort"
    } else {
      Step "Starting the daemon on 127.0.0.1:$DaemonPort"
      $daemon = Start-Process -FilePath $Cli -ArgumentList @('serve', '--port', "$DaemonPort") -WindowStyle Hidden -PassThru
      if ((Invoke-Cli @('call', 'ping', '--port', "$DaemonPort", '--wait', '5') -Quiet) -ne 0) {
        throw "The daemon did not come up on port $DaemonPort."
      }
    }
  }

  # --- Firefox --------------------------------------------------------------------
  Step "Starting $Firefox"
  $browser = Start-Process -FilePath $Firefox -ArgumentList $firefoxArgs -PassThru

  if (-not $NoAddon) {
    Step 'Installing the OxideFox HUD'
    if ((Invoke-Cli @('install-addon', $Ext, '--rdp-port', "$RdpPort", '--wait', '30')) -ne 0) {
      Write-Host 'The HUD could not be installed automatically. In Firefox, open about:debugging#/runtime/this-firefox,' -ForegroundColor Yellow
      Write-Host "click 'Load Temporary Add-on...' and pick $Ext\manifest.json" -ForegroundColor Yellow
    }
  }

  Write-Host ''
  Write-Host 'OxideFox is running. Alt+K: command bar | Alt+Shift+H: HUD sidebar | Alt+Click: steal an element' -ForegroundColor Green
  Write-Host 'Close Firefox to stop OxideFox.'
  $browser.WaitForExit()
} finally {
  if ($daemon -and -not $daemon.HasExited) {
    Stop-Process -Id $daemon.Id -Force -ErrorAction SilentlyContinue
    Step 'Daemon stopped'
  }
}
