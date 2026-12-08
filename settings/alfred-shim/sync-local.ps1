#requires -Version 5
<#
.SYNOPSIS
  Re-copie le shim ALFRED (dev) vers l'install locale, apres chaque modif.

.DESCRIPTION
  claude-devin.js -> %LOCALAPPDATA%\TurningTrade\alfred-shim\
  claude.exe      -> %USERPROFILE%\bin\  (seulement si present a cote du script)
  Le shim est relu a chaque spawn par hfq : pas de redemarrage requis.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File sync-local.ps1
#>
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$dest = Join-Path $env:LOCALAPPDATA "TurningTrade\alfred-shim"
New-Item -ItemType Directory -Force -Path "$dest\cwd-vide" | Out-Null
Copy-Item (Join-Path $here "claude-devin.js") (Join-Path $dest "claude-devin.js") -Force
Write-Host "[ok] claude-devin.js -> $dest" -ForegroundColor Green

$exe = Join-Path $here "claude.exe"
$binDir = Join-Path $env:USERPROFILE "bin"
if ((Test-Path $exe) -and (Test-Path (Join-Path $binDir "claude.exe"))) {
    Copy-Item $exe (Join-Path $binDir "claude.exe") -Force
    Write-Host "[ok] claude.exe -> $binDir" -ForegroundColor Green
}
