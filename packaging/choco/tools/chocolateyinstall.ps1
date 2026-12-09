$ErrorActionPreference = 'Stop'
$version = '0.11.0-preview.1'
$toolsDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Install-ChocolateyZipPackage -PackageName 'oxidefox' `
  -Url64bit "https://github.com/Pineapple-Dev-s/oxidefox/releases/download/v$version/OxideFox-v$version-windows-x64.zip" `
  -Checksum64 '70942b55ea43aaed3c9eac364b5c19b99e901729fb6100312e6081cdb0d20ed3' -ChecksumType64 'sha256' `
  -UnzipLocation $toolsDir
$app = Join-Path $toolsDir "OxideFox-v$version-windows-x64"
# Only the CLI gets a shim; the browser gets a Start-menu shortcut.
Get-ChildItem -Path $app -Recurse -Filter *.exe |
  Where-Object { $_.Name -ne 'oxidefox-cli.exe' } |
  ForEach-Object { New-Item -ItemType File -Path "$($_.FullName).ignore" -Force | Out-Null }
Install-BinFile -Name 'oxidefox' -Path (Join-Path $app 'oxidefox-cli.exe')
Install-ChocolateyShortcut -ShortcutFilePath "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\OxideFox.lnk" `
  -TargetPath (Join-Path $app 'OxideFox.exe') -WorkingDirectory $app
