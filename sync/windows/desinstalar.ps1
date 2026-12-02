# Remove o Sincronizador do Painel IRPF deste usuário
$destino = Join-Path $env:LOCALAPPDATA 'PainelIRPF\Sincronizador'
$atalho  = Join-Path ([Environment]::GetFolderPath('Startup')) 'Sincronizador Painel IRPF.lnk'

Get-Process -Name 'sincronizador-irpf' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500
Remove-Item $atalho -ErrorAction SilentlyContinue
# Remove a pasta a partir de um local temporário (este script pode estar dentro dela)
Set-Location $env:TEMP
Remove-Item $destino -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Sincronizador removido. As declarações já enviadas continuam no painel.' -ForegroundColor Green
