# EquiLigne - arrêt du partage (serveur lancé par le partage, lien Cloudflare) et, au choix,
# désactivation du démarrage automatique avec Windows.
$ErrorActionPreference = "Continue"
$Root = $PSScriptRoot
$procs = Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -eq "powershell.exe" -and $_.CommandLine -match "partager\.ps1") -or
    ($_.Name -eq "cloudflared.exe" -and $_.ExecutablePath -like "$Root*")
}
foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
# server started by the share window (python app.py of this folder, without a run_app.bat window)
$servers = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -match "app\.py" -and $_.ExecutablePath -like "$Root*" }
foreach ($s in $servers) {
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($s.ParentProcessId)"
    if (-not $parent -or $parent.Name -in @("python.exe", "powershell.exe")) { Stop-Process -Id $s.ProcessId -Force -ErrorAction SilentlyContinue }
}
Write-Host "  Partage arrêté." -ForegroundColor Green
$lnk = Join-Path ([Environment]::GetFolderPath("Startup")) "EquiLigne partage.lnk"
if (Test-Path $lnk) {
    $ans = Read-Host "  Désactiver aussi le démarrage automatique avec Windows ? (O/N)"
    if ($ans -match "^[oOyY]") { Remove-Item $lnk -Force; Write-Host "  Démarrage automatique désactivé." -ForegroundColor Green }
}
