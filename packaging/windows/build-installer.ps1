# build-installer.ps1 — the Windows installer (.exe) from a standalone
# package folder, with Inno Setup 6 (preinstalled on GitHub's Windows
# runners; elsewhere: winget install JRSoftware.InnoSetup).
#
#   ./packaging/windows/build-installer.ps1 -Version v0.13.0-preview.1 `
#       -Source dist\OxideFox-v0.13.0-preview.1-windows-x64 -Out dist
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$Source,
  [string]$Out = "dist"
)
$ErrorActionPreference = 'Stop'
# PowerShell names ignore case: `$version` would be `$Version` itself, and
# the tag passed as /DTag below lost its "v" (0.14.0-preview.1's installer).
$plain = $Version -replace '^v', ''
# 0.13.0-preview.1 -> 0.13.0.1 (the numeric file version Windows shows).
if ($plain -match '^(\d+)\.(\d+)\.(\d+)(?:-[A-Za-z]+\.(\d+))?') {
  $numeric = "$($Matches[1]).$($Matches[2]).$($Matches[3]).$(if ($Matches[4]) { $Matches[4] } else { 0 })"
} else {
  $numeric = '0.0.0.0'
}
$iscc = (Get-Command iscc.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) {
  foreach ($dir in "${env:ProgramFiles(x86)}\Inno Setup 6", "$env:ProgramFiles\Inno Setup 6", "$env:LOCALAPPDATA\Programs\Inno Setup 6") {
    if (Test-Path "$dir\ISCC.exe") { $iscc = "$dir\ISCC.exe"; break }
  }
}
if (-not $iscc) { Write-Error 'Inno Setup 6 (ISCC.exe) not found'; exit 1 }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$script = Join-Path $PSScriptRoot 'oxidefox.iss'
# The file is named after the tag, like the zip: OxideFox-<tag>-windows-x64-setup.exe.
& $iscc /Q "/DAppVersion=$plain" "/DTag=$Version" "/DNumericVersion=$numeric" "/DSourceDir=$((Resolve-Path $Source).Path)" "/DOutputDir=$((Resolve-Path $Out).Path)" $script
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$expected = Join-Path $Out "OxideFox-$Version-windows-x64-setup.exe"
if (-not (Test-Path $expected)) { Write-Error "expected $expected"; exit 1 }
Get-ChildItem (Join-Path $Out '*-setup.exe') | ForEach-Object { "installer: $($_.FullName) ($([math]::Round($_.Length / 1MB, 1)) MB)" }
