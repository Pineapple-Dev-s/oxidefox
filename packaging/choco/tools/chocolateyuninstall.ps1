$ErrorActionPreference = 'Stop'
# Profiles in %LOCALAPPDATA%\OxideFox are kept; delete that folder to remove them too.
Uninstall-BinFile -Name 'oxidefox'
$link = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\OxideFox.lnk"
if (Test-Path $link) { Remove-Item $link -Force }
