$ErrorActionPreference = 'Stop'
$version = '0.12.0-preview.1'
$toolsDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Install-ChocolateyZipPackage -PackageName 'oxidefox' `
  -Url64bit "https://github.com/Pineapple-Dev-s/oxidefox/releases/download/v$version/OxideFox-v$version-windows-x64.zip" `
  -Checksum64 '3f0f59245237e6b110452268d2c776dd9c52abe2ff33ef9d9af304aeb0bc2717' -ChecksumType64 'sha256' `
  -UnzipLocation $toolsDir
$app = Join-Path $toolsDir "OxideFox-v$version-windows-x64"
# Only the CLI gets a shim; the browser gets a Start-menu shortcut.
Get-ChildItem -Path $app -Recurse -Filter *.exe |
  Where-Object { $_.Name -ne 'oxidefox-cli.exe' } |
  ForEach-Object { New-Item -ItemType File -Path "$($_.FullName).ignore" -Force | Out-Null }
Install-BinFile -Name 'oxidefox' -Path (Join-Path $app 'oxidefox-cli.exe')
Install-ChocolateyShortcut -ShortcutFilePath "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\OxideFox.lnk" `
  -TargetPath (Join-Path $app 'OxideFox.exe') -WorkingDirectory $app
