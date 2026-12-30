# QuizMaster – lansator comun pentru cele 3 moduri:
#   local  → start.bat         (doar pe acest calculator)
#   clasa  → start-clasa.bat   (rețeaua școlii / Wi-Fi)
#   online → start-online.bat  (de oriunde, prin Cloudflare)
#   zrok   → start-online-zrok.bat (de oriunde, prin zrok: același link la fiecare pornire)
#
# Îl folosesc:
#   • QuizMaster.cmd (meniul cu 1 / 2 / 3 / 7)             →  -Mode local|clasa|online|zrok -NoConfirm
#   • butoanele din pagina web (GitHub Pages), prin adresa  →  -Uri quizmaster:clasa  (după -Install)
#
# Sincronizare date (opțional, -SetupSync din QuizMaster.cmd → 6): folderul data\ este un depozit Git PRIVAT separat.
# Înainte de pornire se aduc datele de pe GitHub, după oprirea serverului se trimit înapoi (cu parola profesorului).
# Depozitul public cu codul nu conține niciodată data\ (este în quizmaster\.gitignore).
#
# Siguranță: adresa venită din browser este acceptată doar dacă este exact unul dintre cele 4 moduri
# și nu ajunge niciodată într-o linie de comandă. Modurile Online cer mereu confirmare când vin din browser.
# Compatibil cu Windows PowerShell 5.1 (inclus în Windows 10/11).
param(
  [string]$Uri = '',
  [ValidateSet('', 'local', 'clasa', 'online', 'zrok')][string]$Mode = '',
  [switch]$NoConfirm,
  [switch]$Install,
  [switch]$Uninstall,
  [switch]$Status,
  [switch]$SetupSync,
  [switch]$SyncStatus
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot          # folderul aplicației (cel cu server.js)
$Ports = 3000, 3001, 3002, 8080, 8000, 5000, 4000  # aceleași porturi de rezervă ca în server.js
$RegKey = 'HKCU:\Software\Classes\quizmaster'      # doar pentru utilizatorul curent, fără drepturi de administrator
$DataDir = Join-Path $Root 'data'
$PassRoot = Join-Path $Root 'teacher-password.txt'
$PassData = Join-Path $DataDir 'teacher-password.txt'
$Modes = @{
  local  = @{ Bat = 'start.bat';        Name = 'Doar pe acest calculator'; OpensBrowser = $false }
  clasa  = @{ Bat = 'start-clasa.bat';  Name = 'Clasă (rețea locală)';     OpensBrowser = $true }
  online = @{ Bat = 'start-online.bat'; Name = 'Online (internet)';        OpensBrowser = $true }
  zrok   = @{ Bat = 'start-online-zrok.bat'; Name = 'Online zrok (internet)'; OpensBrowser = $true }
}

# „quizmaster:clasa”, „quizmaster://clasa/”, „QuizMaster:Online”, „quizmaster:zrok” → modul; orice altceva → $null
function ConvertFrom-QmUri([string]$Text) {
  if ($Text -match '^\s*quizmaster:(?://)?(local|clasa|online|zrok)/?\s*$') { return $Matches[1].ToLowerInvariant() }
  return $null
}

function Show-QmMessage([string]$Text, [string]$Kind = 'Information', [switch]$YesNo) {
  Add-Type -AssemblyName System.Windows.Forms
  $buttons = if ($YesNo) { 'YesNo' } else { 'OK' }
  # DefaultDesktopOnly: fereastra apare deasupra browserului, chiar dacă PowerShell rulează ascuns
  $r = [System.Windows.Forms.MessageBox]::Show($Text, 'QuizMaster', $buttons, $Kind, 'Button1', 'DefaultDesktopOnly')
  return ($r -eq 'Yes' -or $r -eq 'OK')
}

# Da / Nu / Anulează → 'Yes' | 'No' | 'Cancel'
function Read-QmChoice([string]$Text) {
  Add-Type -AssemblyName System.Windows.Forms
  return [string][System.Windows.Forms.MessageBox]::Show($Text, 'QuizMaster', 'YesNoCancel', 'Warning', 'Button3', 'DefaultDesktopOnly')
}

# portul pe care rulează deja QuizMaster pe acest calculator, sau $null
function Find-QuizMaster {
  foreach ($p in $Ports) {
    $client = New-Object System.Net.Sockets.TcpClient
    $open = $false
    try {
      $ar = $client.BeginConnect('127.0.0.1', $p, $null, $null)
      if ($ar.AsyncWaitHandle.WaitOne(300)) { $client.EndConnect($ar); $open = $true }
    } catch { $open = $false } finally { $client.Close() }
    if (-not $open) { continue }
    try {
      $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/student.html" -UseBasicParsing -TimeoutSec 2
      if ($r.Content -match 'QuizMaster') { return $p }
    } catch { }
  }
  return $null
}

function Open-Teacher([int]$Port) { Start-Process "http://localhost:$Port/teacher.html" }

function Get-QmCommand {
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  return '"' + $ps + '" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $PSCommandPath + '" -Uri "%1"'
}

function Get-QmStatus {
  try { $cmd = (Get-ItemProperty -Path "$RegKey\shell\open\command" -ErrorAction Stop).'(default)' } catch { return 'off' }
  if ($cmd -eq (Get-QmCommand)) { return 'on' }
  return 'other' # înregistrat pentru alt folder (aplicația a fost mutată sau există o altă copie)
}

function Install-QmProtocol {
  New-Item -Path "$RegKey\shell\open\command" -Force | Out-Null
  Set-ItemProperty -Path $RegKey -Name '(default)' -Value 'URL:QuizMaster'
  New-ItemProperty -Path $RegKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
  Set-ItemProperty -Path "$RegKey\shell\open\command" -Name '(default)' -Value (Get-QmCommand)
}

# ===================== SINCRONIZARE DATE (depozit Git privat în data\) =====================
# git fără ferestre și fără întrebări în consolă (în fundal o întrebare ar bloca totul); timeout 2 minute
function Invoke-Git([string[]]$GitArgs, [string]$Dir = $DataDir) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = 'git'
  $psi.Arguments = ($GitArgs | ForEach-Object { if ($_ -eq '' -or $_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
  $psi.WorkingDirectory = $Dir
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
  $psi.EnvironmentVariables['GIT_HTTP_LOW_SPEED_LIMIT'] = '1000'
  $psi.EnvironmentVariables['GIT_HTTP_LOW_SPEED_TIME'] = '30'
  $p = [System.Diagnostics.Process]::Start($psi)
  $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch { }; return @{ Code = -1; Out = ''; Err = 'timeout' } }
  return @{ Code = $p.ExitCode; Out = $out.Result.Trim(); Err = $err.Result.Trim() }
}

function Test-QmGit { return [bool](Get-Command git -ErrorAction SilentlyContinue) }
function Test-QmSync { return (Test-Path -LiteralPath (Join-Path $DataDir '.git')) }

# commit-urile poartă numele calculatorului, ca să se vadă de unde vine fiecare modificare
function Get-QmIdentity { return @('-c', "user.name=QuizMaster ($env:COMPUTERNAME)", '-c', "user.email=quizmaster@$($env:COMPUTERNAME).local") }

# salvează local tot ce s-a schimbat în data\ (dacă s-a schimbat ceva)
function Save-QmLocal([string]$Why) {
  Invoke-Git @('add', '-A') | Out-Null
  if ((Invoke-Git @('diff', '--cached', '--quiet')).Code -eq 0) { return }
  Invoke-Git ((Get-QmIdentity) + @('commit', '-q', '-m', "$Why – $env:COMPUTERNAME, $(Get-Date -Format 'yyyy-MM-dd HH:mm')")) | Out-Null
}

# ahead = commit-uri locale netrimise, behind = commit-uri de pe GitHub neaduse
function Get-QmDivergence {
  $r = Invoke-Git @('rev-list', '--left-right', '--count', 'HEAD...origin/main')
  if ($r.Code -ne 0) { return @{ Ahead = 0; Behind = 0 } }
  $n = $r.Out -split '\s+'
  return @{ Ahead = [int]$n[0]; Behind = [int]$n[1] }
}

# commit-urile locale sunt deja pe GitHub (de ex. păstrate ca „rezerva/…” după o alegere pe alt calculator)
function Test-QmSavedOnGitHub { return [bool](Invoke-Git @('branch', '-r', '--contains', 'HEAD')).Out }

# un depozit de date care se poate citi fără cont este PUBLIC: nu trimitem nimic acolo
function Test-QmPublic([string]$Url) {
  if ($Url -notmatch '^https?://') { return $false }
  $r = Invoke-Git @('-c', 'credential.helper=', 'ls-remote', $Url) $Root
  return ($r.Code -eq 0)
}

function Get-QmDataUrl { return (Invoke-Git @('remote', 'get-url', 'origin')).Out }

function Push-QmData {
  $url = Get-QmDataUrl
  if (Test-QmPublic $url) {
    Show-QmMessage "Depozitul pentru date este PUBLIC:`n$url`n`nNu trimit datele acolo. Fă-l privat pe GitHub (Settings → Change visibility → Private); datele rămân salvate pe acest calculator și se trimit data viitoare." 'Error' | Out-Null
    return $false
  }
  $r = Invoke-Git @('push', '-q', 'origin', 'main')
  return ($r.Code -eq 0)
}

# datele s-au schimbat și aici, și pe alt calculator: alege profesorul; varianta respinsă rămâne pe GitHub ca rezervă
function Resolve-QmDivergence([string]$When) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $c = Read-QmChoice ("Datele QuizMaster au fost modificate și pe acest calculator, și pe alt dispozitiv, de la ultima sincronizare.`n`n" +
    "DA – păstrez datele de PE ACEST CALCULATOR`nNU – iau datele de PE GITHUB (de pe celălalt dispozitiv)`nANULEAZĂ – nu schimb nimic acum $When`n`n" +
    'Varianta pe care nu o alegi nu se pierde: rămâne salvată pe GitHub ca rezervă (ramura „rezerva/…”).')
  if ($c -eq 'Yes') {
    Invoke-Git @('push', '-q', 'origin', "origin/main:refs/heads/rezerva/github-$stamp") | Out-Null
    if (Test-QmPublic (Get-QmDataUrl)) { return (Push-QmData) }
    return ((Invoke-Git @('push', '-q', '--force', 'origin', 'main')).Code -eq 0)
  }
  if ($c -eq 'No') {
    Invoke-Git @('push', '-q', 'origin', "HEAD:refs/heads/rezerva/$($env:COMPUTERNAME)-$stamp") | Out-Null
    return ((Invoke-Git @('reset', '-q', '--hard', 'origin/main')).Code -eq 0)
  }
  return $null # Anulează
}

# înainte de pornire: aduce datele de pe GitHub. Întoarce $false doar dacă profesorul a ales „Anulează”.
function Sync-QmBefore {
  if (-not (Test-QmSync)) { return $true }
  if (-not (Test-QmGit)) { Show-QmMessage 'Sincronizarea datelor este activă, dar Git nu este instalat pe acest calculator (https://git-scm.com). Pornesc cu datele de aici.' 'Warning' | Out-Null; return $true }
  Save-QmLocal 'Modificări nesincronizate'
  $before = (Invoke-Git @('rev-parse', 'HEAD')).Out
  if ((Invoke-Git @('fetch', '-q', 'origin')).Code -ne 0) {
    Show-QmMessage "Nu am putut aduce datele de pe GitHub (fără internet sau fără acces la depozit).`n`nPornesc cu datele de pe acest calculator; le trimit la închidere, dacă va fi conexiune." 'Warning' | Out-Null
    return $true
  }
  $d = Get-QmDivergence
  if ($d.Behind -gt 0 -and $d.Ahead -eq 0) { Invoke-Git @('merge', '-q', '--ff-only', 'origin/main') | Out-Null }
  elseif ($d.Behind -gt 0 -and $d.Ahead -gt 0) {
    if (Test-QmSavedOnGitHub) { Invoke-Git @('reset', '-q', '--hard', 'origin/main') | Out-Null } # nimic unic aici: luăm GitHub
    else {
      $ok = Resolve-QmDivergence 'și nu pornesc aplicația'
      if ($null -eq $ok) { return $false }
    }
  }
  elseif ($d.Ahead -gt 0) { Push-QmData | Out-Null } # rămase netrimise data trecută
  # parola: dacă s-a schimbat pe alt calculator (sau aici lipsește), o luăm de pe GitHub
  $changed = (Invoke-Git @('diff', '--name-only', $before, 'HEAD')).Out -split "`n"
  if ((Test-Path -LiteralPath $PassData) -and (($changed -contains 'teacher-password.txt') -or -not (Test-Path -LiteralPath $PassRoot))) {
    Copy-Item -LiteralPath $PassData -Destination $PassRoot -Force
  }
  return $true
}

# după oprirea serverului: trimite datele (și parola) pe GitHub
function Sync-QmAfter {
  if (-not (Test-QmSync) -or -not (Test-QmGit)) { return }
  if (Test-Path -LiteralPath $PassRoot) {
    $a = Get-Content -LiteralPath $PassRoot -Raw
    $b = if (Test-Path -LiteralPath $PassData) { Get-Content -LiteralPath $PassData -Raw } else { $null }
    if ($a -ne $b) { Copy-Item -LiteralPath $PassRoot -Destination $PassData -Force }
  }
  Save-QmLocal 'Date QuizMaster'
  if ((Invoke-Git @('fetch', '-q', 'origin')).Code -ne 0) {
    Show-QmMessage "Datele sunt salvate pe acest calculator, dar nu le-am putut trimite pe GitHub (fără internet?).`n`nLe trimit automat la următoarea pornire." 'Warning' | Out-Null
    return
  }
  $d = Get-QmDivergence
  $ok = $true
  if ($d.Behind -gt 0 -and $d.Ahead -gt 0) { $ok = Resolve-QmDivergence '(încerc din nou la următoarea pornire)'; if ($null -eq $ok) { return } }
  elseif ($d.Ahead -gt 0) { $ok = Push-QmData }
  if (-not $ok) { Show-QmMessage 'Nu am putut trimite datele pe GitHub. Sunt salvate pe acest calculator și le trimit la următoarea pornire.' 'Warning' | Out-Null }
}

function Get-QmSyncStatus {
  if (-not (Test-QmSync)) { return 'off' }
  return 'on'
}

# configurare (în consolă, din QuizMaster.cmd → 6)
function Initialize-QmSync {
  $ErrorActionPreference = 'Continue' # mesajele lui git (pe stderr) se afișează, nu opresc scriptul
  if (-not (Test-QmGit)) { Write-Host 'Git nu este instalat. Instalează-l de la https://git-scm.com și încearcă din nou.'; return }
  $publicUrl = (Invoke-Git @('remote', 'get-url', 'origin') (Split-Path -Parent $Root)).Out
  $default = if ($publicUrl -match '^(https://github\.com/[^/]+/[^/]+?)(\.git)?$') { $Matches[1] + '-date.git' } else { '' }
  Write-Host ''
  Write-Host 'Datele (teste, întrebări, imagini, rezultate, parola) se sincronizează printr-un depozit PRIVAT separat.'
  Write-Host 'Creează-l o singură dată pe github.com/new: nume de ex. quizmaster-date, PRIVATE, fără README.'
  Write-Host ''
  if (Test-QmSync) { Write-Host "Sincronizarea este deja activă: $(Get-QmDataUrl)" }
  $url = Read-Host ("Adresa depozitului privat pentru date" + $(if ($default) { " [Enter = $default]" } else { '' }))
  if (-not $url) { $url = $default }
  $url = $url.Trim()
  if ($url -notmatch '^(https://|git@|file://)') { Write-Host 'Adresă invalidă. Exemplu: https://github.com/NUME/quizmaster-date.git'; return }
  if ($publicUrl -and ($url -replace '\.git$', '') -eq ($publicUrl -replace '\.git$', '')) { Write-Host 'Aceasta este adresa depozitului PUBLIC cu codul. Datele au nevoie de un depozit separat, privat.'; return }
  if (Test-QmPublic $url) { Write-Host "Depozitul $url se poate citi fără cont, deci este PUBLIC. Fă-l privat pe GitHub și încearcă din nou."; return }
  Write-Host 'Verific accesul la depozit (dacă se deschide fereastra GitHub, autentifică-te)...'
  & git ls-remote $url | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host 'Nu pot accesa depozitul. Verifică adresa, că depozitul există și că te-ai autentificat în GitHub.'; return }
  $refs = (& git ls-remote --heads $url) -join ''
  if (Test-QmSync) {
    Invoke-Git @('remote', 'set-url', 'origin', $url) | Out-Null
    Write-Host 'Adresa a fost actualizată.'
    return
  }
  if (-not $refs) {
    # primul calculator: urcă datele de aici
    if (-not (Test-Path -LiteralPath $DataDir)) { New-Item -ItemType Directory -Path $DataDir | Out-Null }
    Set-Content -LiteralPath (Join-Path $DataDir '.gitignore') -Value "backups/`n*.log`n*~`n" -NoNewline
    Set-Content -LiteralPath (Join-Path $DataDir '.gitattributes') -Value "* -text`n" -NoNewline
    if (Test-Path -LiteralPath $PassRoot) { Copy-Item -LiteralPath $PassRoot -Destination $PassData -Force }
    Invoke-Git @('init', '-q') | Out-Null
    Invoke-Git @('checkout', '-q', '-b', 'main') | Out-Null
    Invoke-Git @('add', '-A') | Out-Null
    Invoke-Git ((Get-QmIdentity) + @('commit', '-q', '-m', "Date QuizMaster – $env:COMPUTERNAME")) | Out-Null
    Invoke-Git @('remote', 'add', 'origin', $url) | Out-Null
    Write-Host 'Urc datele...'
    & git -C $DataDir push -u origin main
    if ($LASTEXITCODE -ne 0) { Write-Host 'Urcarea a eșuat. Încearcă din nou opțiunea 6.'; Remove-Item -LiteralPath (Join-Path $DataDir '.git') -Recurse -Force; return }
    Write-Host 'Gata! Datele de pe acest calculator sunt acum pe GitHub (privat).'
  } else {
    # alt calculator: descarcă datele; ce era aici se păstrează alături
    if ((Test-Path -LiteralPath $DataDir) -and (Get-ChildItem -LiteralPath $DataDir -Force | Select-Object -First 1)) {
      $keep = "$DataDir-inainte-de-sincronizare-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
      Rename-Item -LiteralPath $DataDir -NewName (Split-Path -Leaf $keep)
      Write-Host "Datele vechi de pe acest calculator au fost mutate în: $keep"
    }
    Write-Host 'Descarc datele...'
    & git clone -q $url $DataDir
    if ($LASTEXITCODE -ne 0) { Write-Host 'Descărcarea a eșuat. Încearcă din nou opțiunea 6.'; return }
    if (Test-Path -LiteralPath $PassData) { Copy-Item -LiteralPath $PassData -Destination $PassRoot -Force }
    Write-Host 'Gata! Datele de pe GitHub sunt acum pe acest calculator.'
  }
  Write-Host 'De acum, la fiecare pornire din QuizMaster.cmd sau din pagina web, datele se aduc de pe GitHub,'
  Write-Host 'iar după ce oprești serverul (butonul ⏻) se trimit înapoi.'
}

function Start-QmMode([string]$Name, [bool]$FromBrowser) {
  $m = $Modes[$Name]
  $bat = Join-Path $Root $m.Bat
  if (-not (Test-Path -LiteralPath $bat)) {
    Show-QmMessage "Nu găsesc $($m.Bat) în:`n$Root`n`nDacă ai mutat folderul aplicației, deschide QuizMaster.cmd din noul loc și alege 4." 'Error' | Out-Null
    return
  }
  $running = Find-QuizMaster
  if ($running) {
    if (Show-QmMessage "QuizMaster rulează deja (portul $running).`n`nDeschid pagina profesorului?`n`nPentru alt mod, oprește-l mai întâi cu butonul ⏻ din pagina profesorului și pornește din nou." 'Question' -YesNo) { Open-Teacher $running }
    return
  }
  if ($Name -eq 'online' -and $FromBrowser) {
    if (-not (Show-QmMessage "Pornești QuizMaster în modul ONLINE?`n`nElevii vor putea intra de oriunde, printr-un link Cloudflare. Pagina profesorului cere parolă." 'Question' -YesNo)) { return }
  }
  if ($Name -eq 'zrok' -and $FromBrowser) {
    if (-not (Show-QmMessage "Pornești QuizMaster în modul ONLINE zrok?`n`nElevii vor putea intra de oriunde, prin linkul tău zrok (același la fiecare pornire). Pagina profesorului cere parolă." 'Question' -YesNo)) { return }
  }
  $sync = Test-QmSync
  if ($sync -and -not (Sync-QmBefore)) { return } # „Anulează” la conflict: nu pornim
  # .bat-ul pornește în fereastra lui, din folderul aplicației (exact ca la dublu-click)
  $proc = Start-Process -FilePath $bat -WorkingDirectory $Root -PassThru
  if (-not $m.OpensBrowser) {
    # start.bat nu deschide browserul: așteptăm serverul (prima pornire poate instala dependențele)
    $deadline = (Get-Date).AddMinutes(5)
    while ((Get-Date) -lt $deadline -and -not $proc.HasExited) {
      Start-Sleep -Milliseconds 800
      $p = Find-QuizMaster
      if ($p) { Open-Teacher $p; break }
    }
  }
  if ($sync) { $proc.WaitForExit(); Sync-QmAfter } # după ⏻ (sau închiderea ferestrei) datele pleacă pe GitHub
}

try {
  if ($Install) { Install-QmProtocol; Write-Output 'on'; exit 0 }
  if ($Uninstall) { if (Test-Path $RegKey) { Remove-Item -Path $RegKey -Recurse -Force }; Write-Output 'off'; exit 0 }
  if ($Status) { Write-Output (Get-QmStatus); exit 0 }
  if ($SyncStatus) { Write-Output (Get-QmSyncStatus); exit 0 }
  if ($SetupSync) { Initialize-QmSync; exit 0 }
  if ($Uri) {
    $m = ConvertFrom-QmUri $Uri
    if (-not $m) { exit 2 }          # adresă necunoscută: nu facem nimic
    Start-QmMode $m $true            # din browser: -NoConfirm nu se aplică
    exit 0
  }
  if ($Mode) { Start-QmMode $Mode (-not $NoConfirm); exit 0 }
  Write-Output 'Folosire: qm-launch.ps1 -Mode local|clasa|online|zrok  sau  -Uri quizmaster:clasa  sau  -Install / -Uninstall / -Status / -SetupSync'
} catch {
  Show-QmMessage ("QuizMaster nu a putut porni:`n`n" + $_.Exception.Message) 'Error' | Out-Null
  exit 1
}
