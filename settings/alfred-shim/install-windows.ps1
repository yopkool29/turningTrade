#requires -Version 5
<#
.SYNOPSIS
  Installe le shim "claude" -> Devin pour ALFRED (TurningTrade), sous Windows.

.DESCRIPTION
  ALFRED ne pilote que des CLI nommes (claude, codex...) trouves sur le PATH.
  Ce script pose un vrai claude.exe (lanceur Go) dans %USERPROFILE%\bin,
  le traducteur claude-devin.js dans %LOCALAPPDATA%\TurningTrade\alfred-shim\,
  puis verifie les sondes de detection (auth status, --version).

  Prerequis : devin CLI installe et logge (%APPDATA%\devin\credentials.toml)
  et le wrapper devin-acp.js de TT Agent en place
  (%LOCALAPPDATA%\TurningTrade\tt-agent\devin-acp.js).

  Idempotent : peut etre relance sans risque.

.PARAMETER BinDir
  Dossier de destination de claude.exe (defaut : %USERPROFILE%\bin,
  ajoute au PATH utilisateur si absent).

.PARAMETER SkipBuild
  Saute la compilation Go : exige un claude.exe prebuil a cote du script.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install-windows.ps1
#>
param(
    [string]$BinDir = "$env:USERPROFILE\bin",
    [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Ok($m)   { Write-Host "  [ok] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "  [x]  $m" -ForegroundColor Red; exit 1 }

Write-Host "== Shim claude -> devin pour ALFRED ==" -ForegroundColor Cyan

# ---------- 1. Prerequis ----------------------------------------------------

$wrapper = Join-Path $env:LOCALAPPDATA "TurningTrade\tt-agent\devin-acp.js"
if (Test-Path $wrapper) {
    Ok "wrapper devin-acp.js trouve"
} else {
    Die "wrapper absent : $wrapper`n     installe d'abord l'integration devin dans TT Agent (docs/devin-dans-tt-agent.md)"
}

$creds = Join-Path $env:APPDATA "devin\credentials.toml"
if (Test-Path $creds) { Ok "credentials devin presents" } else {
    Warn "credentials devin introuvables : $creds — verifie 'devin login'"
}

# ---------- 2. claude.exe : build ou binaire fourni --------------------------

$exe = Join-Path $here "claude.exe"
if (-not $SkipBuild -and (Get-Command go -ErrorAction SilentlyContinue)) {
    Push-Location $here
    try {
        go build -o claude.exe claude.go
        if ($LASTEXITCODE -ne 0) { Die "echec de 'go build claude.go'" }
        Ok "claude.exe compile (go)"
    } finally { Pop-Location }
} elseif (Test-Path $exe) {
    Ok "claude.exe prebuil utilise"
} else {
    Die "ni Go installe ni claude.exe prebuil — installe Go ou fournis claude.exe dans $here"
}

# ---------- 3. Installation -------------------------------------------------

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$shimDir = Join-Path $env:LOCALAPPDATA "TurningTrade\alfred-shim"
New-Item -ItemType Directory -Force -Path "$shimDir\cwd-vide" | Out-Null

Copy-Item $exe (Join-Path $BinDir "claude.exe") -Force
Copy-Item (Join-Path $here "claude-devin.js") (Join-Path $shimDir "claude-devin.js") -Force
Ok "claude.exe  -> $BinDir"
Ok "claude-devin.js -> $shimDir"

# ---------- 4. PATH utilisateur ---------------------------------------------

$userPath = [Environment]::GetEnvironmentVariable("PATH", "User")
if (($userPath -split ";") -notcontains $BinDir) {
    [Environment]::SetEnvironmentVariable("PATH", "$userPath;$BinDir", "User")
    $env:PATH = "$env:PATH;$BinDir"   # session courante aussi
    Ok "$BinDir ajoute au PATH utilisateur (redemarrer hfq pour propagation)"
} else {
    Ok "$BinDir deja dans le PATH"
}

# ---------- 5. Verification des sondes ---------------------------------------

$probe = Join-Path $BinDir "claude.exe"
$v = & $probe --version 2>$null
if ($v -match "Claude Code") { Ok "sonde --version : $v" } else { Die "sonde --version muette : '$v'" }

$a = & $probe auth status --json 2>$null
if ($a -match '"loggedIn":true') { Ok "sonde auth status : loggedIn" } else { Die "sonde auth status muette : '$a'" }

# ---------- 6. Fin -----------------------------------------------------------

Write-Host ""
Write-Host "Installe. Relance TurningTrade Terminal, puis :" -ForegroundColor Cyan
Write-Host "  IA et agents > Connexion  ->  Claude Code doit apparaitre"
Write-Host "  installe et connecte (devin@shim.local)."
Write-Host "Log du shim : `$env:TEMP`\claude-devin-shim.log"
