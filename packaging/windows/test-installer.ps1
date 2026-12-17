# test-installer.ps1 — installs the Windows installer silently for the
# current user, checks the copy (bundled engine, Start-menu shortcut,
# Installed apps entry), then uninstalls it and checks it is gone.
#
#   ./packaging/windows/test-installer.ps1 -Setup dist\OxideFox-...-setup.exe
param([Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = 'Stop'
$failures = @()
$script:checks = 0
function Check($ok, $what) { $script:checks++; if ($ok) { "ok: $what" } else { "FAIL: $what"; $script:failures += $what } }
$started = Get-Date
Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/CURRENTUSER', '/NORESTART', '/LOG=installer.log' -Wait
$app = Join-Path $env:LOCALAPPDATA 'Programs\OxideFox'
$menu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\OxideFox.lnk'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{C8457945-B8BB-4880-89D0-4851A822A969}_is1'
Check (Test-Path (Join-Path $app 'OxideFox.exe')) "installed in $app"
Check (Test-Path $menu) 'Start-menu shortcut'
Check (Test-Path $key) 'Installed apps entry'
if (Test-Path (Join-Path $app 'oxidefox-cli.exe')) {
  $plan = (& (Join-Path $app 'oxidefox-cli.exe') launch --dry-run 2>&1) -join ' '
  Check ($plan -match 'bundled OxideFox engine') 'the installed copy starts its bundled engine (dry run)'
}
$uninstaller = Join-Path $app 'unins000.exe'
if (Test-Path $uninstaller) {
  Start-Process $uninstaller -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait
  # The uninstaller hands over to a copy of itself and returns at once.
  for ($i = 0; $i -lt 20 -and (Test-Path (Join-Path $app 'OxideFox.exe')); $i++) { Start-Sleep -Milliseconds 500 }
}
Check (-not (Test-Path (Join-Path $app 'OxideFox.exe'))) 'uninstall removes the program'
Check (-not (Test-Path $menu)) 'uninstall removes the shortcut'
Check (-not (Test-Path $key)) 'uninstall removes the Installed apps entry'
$summary = "$($script:checks - $failures.Count) of $($script:checks) checks passed in $([int]((Get-Date) - $started).TotalSeconds) s. " + ($failures -join '; ')
if ($failures.Count) {
  if (Test-Path installer.log) { Get-Content installer.log -Tail 40 }
  "::error title=windows-installer::$summary"
  exit 1
}
"::notice title=windows-installer::$summary"
