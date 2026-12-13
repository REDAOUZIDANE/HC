﻿# EquiLigne - partage : démarre le serveur et crée un lien public HTTPS (Cloudflare Tunnel, sans compte).
# Avec l'adresse GitHub configurée dans tools\lien-github.json (https://<compte>.github.io/<dépôt>/),
# le lien permanent renvoie toujours vers le lien en cours, même quand le lien Cloudflare change.
# Le lien est protégé par l'identifiant et le mot de passe de l'application.
# Fermez cette fenêtre (ou arreter_partage.bat) pour arrêter le partage.

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Root = $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Python = Join-Path $Backend ".venv\Scripts\python.exe"
$Tools = Join-Path $Root "tools"
$Cloudflared = Join-Path $Tools "cloudflared.exe"
$LinkFile = Join-Path $Root "LIEN_PARTAGE.txt"
$GithubConfig = Join-Path $Tools "lien-github.json"
$PageTemplate = Join-Path $Tools "page-lien\index.html"
$LogDir = Join-Path $Backend "instance"
$Port = 5000
$LocalUrl = "http://127.0.0.1:$Port"
$server = $null
$tunnel = $null

$Host.UI.RawUI.WindowTitle = "EquiLigne - partage en cours (fermez cette fenêtre pour arrêter)"

function Say([string]$Text, [string]$Color = "Gray") { Write-Host "  $(Get-Date -Format 'HH:mm')  $Text" -ForegroundColor $Color }

function Read-Shared([string]$Path) {
    # read a log file that another process is still writing
    if (-not (Test-Path $Path)) { return "" }
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try { return (New-Object System.IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
}

function Test-Url([string]$Url, [int]$Timeout = 6) {
    try { return (Invoke-WebRequest -UseBasicParsing -Uri "$Url/api/auth/me" -TimeoutSec $Timeout).StatusCode -eq 200 }
    catch { return $false }
}

function Test-Server { return (Test-Url $LocalUrl 4) }

function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    # Windows PowerShell 5.1 turns the stderr of native programs into errors: run them leniently
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & $Exe @Arguments 2>$null
        return @{ Ok = ($LASTEXITCODE -eq 0); Out = ($out -join "`n") }
    } finally { $ErrorActionPreference = $old }
}

function Test-Waitress { return (Invoke-Native $Python @("-c", "import waitress")).Ok }

function Start-Server {
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    $p = Start-Process -FilePath $Python -ArgumentList "app.py" -WorkingDirectory $Backend -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $LogDir "server.log") -RedirectStandardError (Join-Path $LogDir "server-erreurs.log")
    for ($i = 0; $i -lt 200; $i++) {
        if (Test-Server) { return $p }
        if ($p.HasExited) { break }
        Start-Sleep -Milliseconds 750
    }
    throw "Le serveur EquiLigne n'a pas démarré. Détails : $(Join-Path $LogDir 'server-erreurs.log')"
}

function Get-Cloudflared {
    if (Test-Path $Cloudflared) { return }
    Say "Téléchargement de cloudflared (outil officiel Cloudflare, ~55 Mo)..."
    New-Item -ItemType Directory -Force -Path $Tools | Out-Null
    $tmp = Join-Path $Tools "cloudflared-nouveau.exe"
    Invoke-WebRequest -UseBasicParsing -OutFile $tmp `
        -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    $sig = Get-AuthenticodeSignature $tmp
    if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notlike '*O="Cloudflare, Inc."*') {
        Remove-Item $tmp -Force
        throw "Signature numérique de cloudflared invalide : fichier supprimé."
    }
    Move-Item $tmp $Cloudflared
}

function Start-Tunnel {
    $log = Join-Path $Tools "cloudflared.log"
    $out = Join-Path $Tools "cloudflared-sortie.log"
    Remove-Item $log, $out -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $Cloudflared -ArgumentList @("tunnel", "--no-autoupdate", "--url", $LocalUrl) `
        -NoNewWindow -PassThru -RedirectStandardError $log -RedirectStandardOutput $out
    $url = $null
    for ($i = 0; $i -lt 90 -and -not $url; $i++) {
        Start-Sleep -Seconds 1
        $m = [regex]::Match((Read-Shared $log), "https://[a-z0-9-]+\.trycloudflare\.com")
        if ($m.Success) { $url = $m.Value }
        if ($p.HasExited) { break }
    }
    if (-not $url) {
        if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
        throw "Impossible de créer le lien Cloudflare (connexion internet ?). Détails : $log"
    }
    # the link answers a few seconds after its creation
    for ($i = 0; $i -lt 40; $i++) {
        if (Test-Url $url 8) { break }
        Start-Sleep -Seconds 2
    }
    return @{ Process = $p; Url = $url }
}

# ------------------------------------------------------------------ permanent GitHub address
function Get-GithubConfig {
    if (-not (Test-Path $GithubConfig)) { return $null }
    try { return (Get-Content $GithubConfig -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

function Get-Gh {
    $cmd = Get-Command gh -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $default = Join-Path $env:ProgramFiles "GitHub CLI\gh.exe"
    if (Test-Path $default) { return $default }
    return $null
}

function Get-GithubBranch($Cfg) { if ($Cfg.branch) { return [string]$Cfg.branch } else { return "main" } }

function Set-GithubFile($Gh, $Cfg, [string]$Path, [string]$Content) {
    # the page lives on its own branch (gh-pages) so its automatic updates never touch the code on main
    $branch = Get-GithubBranch $Cfg
    $api = "repos/$($Cfg.owner)/$($Cfg.repo)/contents/$Path"
    $sha = Invoke-Native $Gh @("api", "$($api)?ref=$branch", "--jq", ".sha")
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Content))
    $ghArgs = @("api", "-X", "PUT", $api, "-f", "message=Lien EquiLigne mis à jour", "-f", "content=$b64", "-f", "branch=$branch")
    if ($sha.Ok -and $sha.Out) { $ghArgs += @("-f", "sha=$($sha.Out.Trim())") }
    $r = Invoke-Native $Gh $ghArgs
    if (-not $r.Ok) { throw "GitHub a refusé la mise à jour de $Path." }
}

function Publish-Github([string]$Url) {
    # returns $true when the permanent address now leads to $Url (or when GitHub is not configured)
    $cfg = Get-GithubConfig
    if (-not $cfg) { return $true }
    $gh = Get-Gh
    if (-not $gh) { Say "GitHub CLI introuvable : adresse permanente non mise à jour." "Yellow"; return $true }
    try {
        $when = Get-Date -Format "dd/MM/yyyy HH:mm"
        $json = (@{ url = $Url; updated = (Get-Date).ToString("s") } | ConvertTo-Json -Compress)
        Set-GithubFile $gh $cfg "lien.json" $json
        $page = (Get-Content $PageTemplate -Raw -Encoding UTF8).Replace("{{URL}}", $Url).Replace("{{DATE}}", $when)
        $page = $page.Replace("{{OWNER}}", $cfg.owner).Replace("{{REPO}}", $cfg.repo).Replace("{{BRANCH}}", (Get-GithubBranch $cfg))
        Set-GithubFile $gh $cfg "index.html" $page
        Say "Adresse permanente mise à jour : $($cfg.pages_url)" "Green"
        return $true
    } catch {
        Say "Adresse permanente non mise à jour ($($_.Exception.Message)) : nouvel essai dans 1 min." "Yellow"
        return $false
    }
}

function Show-Link([string]$Url) {
    $when = Get-Date -Format "dd/MM/yyyy HH:mm"
    $cfg = Get-GithubConfig
    $main = if ($cfg) { $cfg.pages_url } else { $Url }
    $lines = @("Lien EquiLigne à partager : $main", "")
    if ($cfg) {
        $lines += @("Adresse permanente (GitHub) : elle renvoie toujours vers le lien en cours.",
                    "Lien en cours (Cloudflare, change au redémarrage du PC) : $Url", "")
    }
    $lines += @("Mis à jour le $when. Fonctionne tant que ce PC est allumé et connecté à internet",
                "(le partage démarre tout seul à l'ouverture de la session Windows si lien_permanent.bat a été lancé).",
                "Accès protégé par identifiant et mot de passe.")
    Set-Content -Path $LinkFile -Encoding UTF8 -Value $lines
    try { Set-Clipboard -Value $main } catch { }
    Write-Host ""
    Write-Host "  ======================================================================" -ForegroundColor DarkCyan
    Write-Host "   EquiLigne est partagé  ($when)" -ForegroundColor White
    Write-Host ""
    Write-Host "   Lien à envoyer :  " -NoNewline
    Write-Host $main -ForegroundColor Green
    if ($cfg) { Write-Host "   (lien permanent ; lien du moment : $Url)" -ForegroundColor Gray }
    Write-Host "   (copié dans le presse-papiers et enregistré dans LIEN_PARTAGE.txt)" -ForegroundColor Gray
    Write-Host ""
    Write-Host "   Accès protégé : identifiant + mot de passe demandés à l'ouverture." -ForegroundColor Gray
    Write-Host "   Sur ce PC     : $LocalUrl" -ForegroundColor Gray
    Write-Host ""
    Write-Host "   Laissez cette fenêtre ouverte (elle peut rester réduite)." -ForegroundColor Yellow
    Write-Host "  ======================================================================" -ForegroundColor DarkCyan
    Write-Host ""
}

function Set-KeepAwake {
    # keep the PC from going to sleep while this window is open (released automatically when it closes)
    try {
        Add-Type -Namespace EquiLigne -Name Power -MemberDefinition `
            '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
        [EquiLigne.Power]::SetThreadExecutionState([uint32]2147483649) | Out-Null  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    } catch { }
}

function Confirm-Server {
    if (Test-Server) { return }
    if ($script:server -and -not $script:server.HasExited) {
        Start-Sleep -Seconds 5
        if (Test-Server) { return }
        Stop-Process -Id $script:server.Id -Force -ErrorAction SilentlyContinue
    }
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
        Start-Sleep -Seconds 5  # another EquiLigne window (run_app.bat) is starting or answering slowly
        if (Test-Server) { return }
        throw "Le port $Port est occupé par une autre application qui ne répond pas. Fermez-la."
    }
    Say "Démarrage du serveur EquiLigne..."
    $script:server = Start-Server
    Say "Serveur EquiLigne prêt sur $LocalUrl" "Green"
}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Write-Host ""
Say "EquiLigne - préparation du partage..." "White"
try {
    if (-not (Test-Path $Python)) { throw "Environnement Python absent : lancez d'abord run_app.bat une fois." }
    if (-not (Test-Path (Join-Path $Root "frontend\dist\index.html"))) { throw "Interface non construite : lancez d'abord run_app.bat une fois." }
    if (-not (Test-Waitress)) {
        Say "Installation du serveur web (waitress)..."
        & $Python -m pip install -q "waitress>=3.0"
    }
    Get-Cloudflared
} catch {
    Say "ERREUR : $($_.Exception.Message)" "Red"
    Read-Host "  Appuyez sur Entrée pour fermer"
    exit 1
}
Set-KeepAwake

$publishedKey = ""   # "<compte>/<dépôt>|<lien>" last written to GitHub
$fails = 0
$lastCheck = Get-Date
try {
    # runs until the window is closed: the server and the link are re-created whenever they stop
    while ($true) {
        try {
            Confirm-Server
            if (-not $tunnel -or $tunnel.Process.HasExited -or $fails -ge 3) {
                if ($tunnel -and -not $tunnel.Process.HasExited) { Stop-Process -Id $tunnel.Process.Id -Force -ErrorAction SilentlyContinue }
                Say "Création du lien sécurisé (Cloudflare)..."
                $tunnel = Start-Tunnel
                $fails = 0
                Show-Link $tunnel.Url
                $lastCheck = (Get-Date).AddMinutes(-2)  # publish the new link right away
            }
            if (((Get-Date) - $lastCheck).TotalSeconds -ge 60) {
                $lastCheck = Get-Date
                if (Test-Url $tunnel.Url 10) { $fails = 0 } else { $fails++; if ($fails -ge 3) { Say "Le lien ne répond plus : création d'un nouveau lien..." "Yellow" } }
                # GitHub address: written when the link changes, or once lien_permanent.bat has configured it
                $cfg = Get-GithubConfig
                $key = if ($cfg) { "$($cfg.owner)/$($cfg.repo)|$($tunnel.Url)" } else { "" }
                if ($key -and $key -ne $publishedKey -and $fails -eq 0) {
                    if (Publish-Github $tunnel.Url) { $publishedKey = $key; Show-Link $tunnel.Url }
                }
            }
            Start-Sleep -Seconds 5
        } catch {
            Say "ERREUR : $($_.Exception.Message) — nouvel essai dans 30 s." "Red"
            Start-Sleep -Seconds 30
        }
    }
}
finally {
    if ($tunnel -and -not $tunnel.Process.HasExited) { Stop-Process -Id $tunnel.Process.Id -Force -ErrorAction SilentlyContinue }
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
