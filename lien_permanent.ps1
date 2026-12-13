# EquiLigne - lien permanent (à lancer une seule fois) :
#   1. connexion à votre compte GitHub (page de connexion GitHub dans le navigateur) ;
#   2. création du dépôt public "equiligne" qui contient UNIQUEMENT une page de redirection
#      (aucune donnée de l'usine : ni gammes, ni JES, ni photos) publiée sur GitHub Pages ;
#   3. démarrage automatique du partage à l'ouverture de la session Windows ;
#   4. lancement du partage maintenant.
# L'adresse https://<compte>.github.io/equiligne/ ne change plus jamais : elle renvoie vers le lien
# Cloudflare du moment, mis à jour automatiquement par partager.ps1.

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Root = $PSScriptRoot
$Tools = Join-Path $Root "tools"
$GithubConfig = Join-Path $Tools "lien-github.json"
$Repo = "equiligne"
$Port = 5000
$Host.UI.RawUI.WindowTitle = "EquiLigne - lien permanent (GitHub)"

function Say([string]$Text, [string]$Color = "Gray") { Write-Host "  $Text" -ForegroundColor $Color }

function Invoke-Gh([string[]]$Arguments) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & $script:Gh @Arguments 2>&1
        return @{ Ok = ($LASTEXITCODE -eq 0); Out = (($out | ForEach-Object { "$_" }) -join "`n") }
    } finally { $ErrorActionPreference = $old }
}

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Write-Host ""
    Say "EquiLigne - création du lien permanent GitHub" "White"
    Write-Host ""

    # ---------------------------------------------------------------- GitHub CLI
    $cmd = Get-Command gh -ErrorAction SilentlyContinue
    $script:Gh = if ($cmd) { $cmd.Source } else { Join-Path $env:ProgramFiles "GitHub CLI\gh.exe" }
    if (-not (Test-Path $script:Gh)) {
        Say "Installation de GitHub CLI (outil officiel GitHub)..."
        winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements
        $script:Gh = Join-Path $env:ProgramFiles "GitHub CLI\gh.exe"
        if (-not (Test-Path $script:Gh)) { throw "GitHub CLI n'a pas pu être installé : https://cli.github.com" }
    }

    # ---------------------------------------------------------------- sign in
    if (-not (Invoke-Gh @("auth", "status", "--hostname", "github.com")).Ok) {
        Say "Connexion à GitHub : un code à 8 caractères va s'afficher, puis votre navigateur s'ouvrira." "Yellow"
        Say "Collez le code dans la page GitHub et validez (créez un compte gratuit si vous n'en avez pas)." "Yellow"
        Write-Host ""
        $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
        & $script:Gh auth login --hostname github.com --git-protocol https --web --scopes "repo"
        $ErrorActionPreference = $old
        if (-not (Invoke-Gh @("auth", "status", "--hostname", "github.com")).Ok) { throw "Connexion GitHub non terminée." }
    }
    $who = Invoke-Gh @("api", "user", "--jq", ".login")
    if (-not $who.Ok) { throw "Compte GitHub illisible : $($who.Out)" }
    $Owner = $who.Out.Trim()
    $PagesUrl = "https://$($Owner.ToLower()).github.io/$Repo/"
    Say "Compte GitHub : $Owner" "Green"

    # ---------------------------------------------------------------- repository + Pages
    $existing = $null
    if (Test-Path $GithubConfig) {
        try { $existing = Get-Content $GithubConfig -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $existing = $null }
    }
    if ($existing -and $existing.pages_url) {
        # already configured (e.g. page on the gh-pages branch of the project repository): only reconnect
        $PagesUrl = $existing.pages_url
        Say "Adresse permanente déjà configurée ($($existing.owner)/$($existing.repo)) : conservée." "Green"
    } else {
    if (-not (Invoke-Gh @("api", "repos/$Owner/$Repo")).Ok) {
        Say "Création du dépôt public $Owner/$Repo (page de redirection uniquement)..."
        $r = Invoke-Gh @("repo", "create", "$Owner/$Repo", "--public", "--description", "Adresse permanente de l'application EquiLigne (redirection)")
        if (-not $r.Ok) { throw "Création du dépôt impossible : $($r.Out)" }
    } else {
        Say "Dépôt $Owner/$Repo déjà présent : réutilisé."
    }
    $readme = @"
# EquiLigne

Adresse permanente de l'application EquiLigne : **$PagesUrl**

Ce dépôt ne contient qu'une page de redirection vers le serveur EquiLigne en service
(mise à jour automatiquement). L'application et ses données restent sur le poste serveur ;
l'accès est protégé par identifiant et mot de passe.
"@
    $files = @{
        "README.md"  = $readme
        "lien.json"  = '{"url":"","updated":""}'
        "index.html" = (Get-Content (Join-Path $Tools "page-lien\index.html") -Raw -Encoding UTF8).Replace("{{URL}}", "").Replace("{{DATE}}", "-").Replace("{{OWNER}}", $Owner).Replace("{{REPO}}", $Repo).Replace("{{BRANCH}}", "main")
    }
    foreach ($name in @("README.md", "lien.json", "index.html")) {
        $api = "repos/$Owner/$Repo/contents/$name"
        $sha = Invoke-Gh @("api", $api, "--jq", ".sha")
        if ($sha.Ok -and $name -ne "README.md") { continue }  # already published by the share window
        $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($files[$name]))
        $ghArgs = @("api", "-X", "PUT", $api, "-f", "message=EquiLigne : $name", "-f", "content=$b64")
        if ($sha.Ok) { $ghArgs += @("-f", "sha=$($sha.Out.Trim())") }
        $r = Invoke-Gh $ghArgs
        if (-not $r.Ok) { throw "Écriture de $name impossible : $($r.Out)" }
    }
    if (-not (Invoke-Gh @("api", "repos/$Owner/$Repo/pages")).Ok) {
        Say "Activation de GitHub Pages..."
        $r = Invoke-Gh @("api", "-X", "POST", "repos/$Owner/$Repo/pages", "-f", "source[branch]=main", "-f", "source[path]=/")
        if (-not $r.Ok) { throw "Activation de GitHub Pages impossible : $($r.Out)" }
    }
    New-Item -ItemType Directory -Force -Path $Tools | Out-Null
    (@{ owner = $Owner; repo = $Repo; branch = "main"; pages_url = $PagesUrl } | ConvertTo-Json) | Set-Content -Path $GithubConfig -Encoding UTF8
    }
    Say "Adresse permanente : $PagesUrl" "Green"

    # ---------------------------------------------------------------- start with Windows
    $startup = [Environment]::GetFolderPath("Startup")
    $lnk = Join-Path $startup "EquiLigne partage.lnk"
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($lnk)
    $sc.TargetPath = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
    $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File `"$(Join-Path $Root 'partager.ps1')`""
    $sc.WorkingDirectory = $Root
    $sc.WindowStyle = 7  # minimized
    $sc.Description = "EquiLigne : partage automatique (lien permanent GitHub)"
    $sc.Save()
    Say "Démarrage automatique activé (session Windows) : $lnk" "Green"

    # ---------------------------------------------------------------- start sharing now
    $running = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "powershell.exe" -and $_.CommandLine -match "partager\.ps1" }
    if ($running) {
        Say "Le partage est déjà en cours : il publie son lien sur l'adresse GitHub dans la minute." "Green"
    } else {
        $listen = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listen) {
            Write-Host ""
            $ans = Read-Host "  Un serveur EquiLigne tourne déjà (fenêtre run_app.bat). Le redémarrer avec la dernière version ? (O/N)"
            if ($ans -match "^[oOyY]") {
                $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($listen.OwningProcess)"
                $ids = @($listen.OwningProcess)
                if ($p -and $p.ParentProcessId) {
                    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
                    if ($parent -and $parent.Name -eq "python.exe") { $ids += $parent.ProcessId }
                }
                foreach ($id in $ids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
                Start-Sleep -Seconds 2
            }
        }
        Start-Process -FilePath (Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe") `
            -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$(Join-Path $Root 'partager.ps1')`"") `
            -WorkingDirectory $Root -WindowStyle Minimized
        Say "Partage lancé (fenêtre réduite « EquiLigne - partage » dans la barre des tâches)." "Green"
    }
    try { Set-Clipboard -Value $PagesUrl } catch { }
    Write-Host ""
    Write-Host "  ======================================================================" -ForegroundColor DarkCyan
    Write-Host "   Lien permanent à partager :  " -NoNewline
    Write-Host $PagesUrl -ForegroundColor Green
    Write-Host "   (copié dans le presse-papiers ; actif 1 à 2 minutes après la première création)" -ForegroundColor Gray
    Write-Host "   Il fonctionne tant que ce PC est allumé, session ouverte et connecté à internet." -ForegroundColor Gray
    Write-Host "  ======================================================================" -ForegroundColor DarkCyan
}
catch {
    Write-Host ""
    Say "ERREUR : $($_.Exception.Message)" "Red"
}
