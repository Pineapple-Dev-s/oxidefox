$ErrorActionPreference = 'Stop'
$version = '0.13.0-preview.1'
$toolsDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Install-ChocolateyZipPackage -PackageName 'oxidefox' `
  -Url64bit "https://github.com/Pineapple-Dev-s/oxidefox/releases/download/v$version/OxideFox-v$version-windows-x64.zip" `
  -Checksum64 '807e5d92f5bd0ef6f16bf13e6afc14780ab509c21759a675b8f89692272d9fbe' -ChecksumType64 'sha256' `
  -UnzipLocation $toolsDir
$app = Join-Path $toolsDir "OxideFox-v$version-windows-x64"
# Only the CLI gets a shim; the browser gets a Start-menu shortcut.
Get-ChildItem -Path $app -Recurse -Filter *.exe |
  Where-Object { $_.Name -ne 'oxidefox-cli.exe' } |
  ForEach-Object { New-Item -ItemType File -Path "$($_.FullName).ignore" -Force | Out-Null }
Install-BinFile -Name 'oxidefox' -Path (Join-Path $app 'oxidefox-cli.exe')
Install-ChocolateyShortcut -ShortcutFilePath "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\OxideFox.lnk" `
  -TargetPath (Join-Path $app 'OxideFox.exe') -WorkingDirectory $app
