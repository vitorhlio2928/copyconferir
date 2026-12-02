# Instalador do Sincronizador do Painel IRPF (não precisa de administrador)
param([string]$Url, [string]$Token, [string]$PastaIrpf)
$ErrorActionPreference = 'Stop'
$origem  = $PSScriptRoot
$destino = Join-Path $env:LOCALAPPDATA 'PainelIRPF\Sincronizador'
$atalho  = Join-Path ([Environment]::GetFolderPath('Startup')) 'Sincronizador Painel IRPF.lnk'

Write-Host ''
Write-Host '=== Sincronizador do Painel IRPF ===' -ForegroundColor Cyan
Write-Host ''

# Configuração anterior, se houver
$cfgPath = Join-Path $destino 'sincronizador.json'
$anterior = $null
if (Test-Path $cfgPath) { try { $anterior = Get-Content $cfgPath -Raw | ConvertFrom-Json } catch {} }

if (-not $Url) {
  $sugestao = if ($anterior) { $anterior.url } else { '' }
  $Url = Read-Host "Endereço do painel (ex.: http://192.168.0.10:3000) [$sugestao]"
  if (-not $Url) { $Url = $sugestao }
}
$Url = $Url.Trim().TrimEnd('/')
if (-not $Url) { Write-Host 'O endereço do painel é obrigatório.' -ForegroundColor Red; exit 1 }
if ($Url -notmatch '^https?://') { $Url = "http://$Url" }

if (-not $PSBoundParameters.ContainsKey('Token')) {
  $Token = Read-Host 'Token do sincronizador (Enter se o painel não usa token)'
  if (-not $Token -and $anterior) { $Token = $anterior.token }
}

if (-not $PastaIrpf) {
  $PastaIrpf = if ($anterior) { $anterior.pastaIrpf } else { 'C:\Arquivos de Programas RFB' }
  if (-not (Test-Path $PastaIrpf)) {
    Write-Host "A pasta do programa IRPF não foi encontrada em: $PastaIrpf" -ForegroundColor Yellow
    $p = Read-Host 'Informe a pasta onde ficam as pastas IRPF2025, IRPF2026... (Enter para manter)'
    if ($p) { $PastaIrpf = $p.Trim() }
  }
}

# Teste de conexão
try {
  $h = @{}
  if ($Token) { $h['x-painel-token'] = $Token }
  Invoke-RestMethod -Uri "$Url/api/sincronizador/ping" -Headers $h -TimeoutSec 15 | Out-Null
  Write-Host 'Conexão com o painel: OK' -ForegroundColor Green
} catch {
  Write-Host "Não foi possível conectar ao painel: $($_.Exception.Message)" -ForegroundColor Yellow
  $r = Read-Host 'Instalar mesmo assim? (s/N)'
  if ($r -notmatch '^[sS]') { exit 1 }
}

# Para a versão em execução e copia os arquivos
Get-Process -Name 'sincronizador-irpf' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500
New-Item -ItemType Directory -Force -Path $destino | Out-Null
foreach ($f in 'sincronizador-irpf.exe', 'iniciar-oculto.vbs', 'desinstalar.cmd', 'desinstalar.ps1', 'LEIAME.txt') {
  Copy-Item (Join-Path $origem $f) $destino -Force
}
Get-ChildItem $destino | Unblock-File -ErrorAction SilentlyContinue

$cfg = [ordered]@{ url = $Url; token = $Token; pastaIrpf = $PastaIrpf; intervaloSegundos = 60; anos = 5 }
$cfg | ConvertTo-Json | Set-Content -Path $cfgPath -Encoding UTF8

# Inicia junto com o Windows (atalho na pasta Inicializar do usuário)
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($atalho)
$lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$lnk.Arguments = '"' + (Join-Path $destino 'iniciar-oculto.vbs') + '"'
$lnk.WorkingDirectory = $destino
$lnk.Description = 'Sincronizador do Painel IRPF'
$lnk.Save()

# Inicia agora
Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList ('"' + (Join-Path $destino 'iniciar-oculto.vbs') + '"')

Write-Host ''
Write-Host 'Instalação concluída.' -ForegroundColor Green
Write-Host "Pasta do programa: $destino"
Write-Host 'O sincronizador já está rodando e vai iniciar sozinho sempre que você entrar no Windows.'
Write-Host 'Registro de atividades: sincronizador.log, na pasta acima.'
