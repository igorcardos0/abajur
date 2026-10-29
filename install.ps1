<#
.SYNOPSIS
  Instala ou atualiza o Time de Desenvolvimento no Claude Code global (~/.claude).

.DESCRIPTION
  Copia a fonte desta pasta para o diretório global do Claude Code:
    agents\    -> <Destino>\agents\time-dev\   (techlead + 10 leads + 30 subagentes)
    skills\    -> <Destino>\skills\            (skill /techlead)
    time-dev\  -> <Destino>\time-dev\          (protocolo, padrões e contratos do time)
  Substitui o placeholder {{HOME_CLAUDE}} pelo caminho real do destino.
  Apaga apenas as pastas que este instalador gerencia antes de copiar (para remover arquivos renomeados).

.EXAMPLE
  .\install.ps1
  .\install.ps1 -Destino 'D:\outro\.claude'
#>
[CmdletBinding()]
param(
  [string]$Destino = (Join-Path $HOME '.claude')
)

$ErrorActionPreference = 'Stop'
$Origem = $PSScriptRoot
$HomeClaude = ($Destino.TrimEnd('\', '/') -replace '\\', '/')
$Utf8SemBom = New-Object System.Text.UTF8Encoding($false)

function Copy-ComPlaceholders {
  param([string]$De, [string]$Para)

  $base = (Resolve-Path $De).Path.TrimEnd('\', '/')
  Get-ChildItem -Path $base -Recurse -File | ForEach-Object {
    $relativo = $_.FullName.Substring($base.Length).TrimStart('\', '/')
    $alvo = Join-Path $Para $relativo
    New-Item -ItemType Directory -Force -Path (Split-Path $alvo -Parent) | Out-Null

    if ($_.Extension -in '.md', '.txt', '.json', '.yaml', '.yml') {
      $texto = [System.IO.File]::ReadAllText($_.FullName, $Utf8SemBom)
      $texto = $texto.Replace('{{HOME_CLAUDE}}', $HomeClaude)
      [System.IO.File]::WriteAllText($alvo, $texto, $Utf8SemBom)
    }
    else {
      Copy-Item -LiteralPath $_.FullName -Destination $alvo -Force
    }
  }
}

$gerenciados = @(
  @{ De = Join-Path $Origem 'agents';           Para = Join-Path $Destino 'agents\time-dev' },
  @{ De = Join-Path $Origem 'skills\techlead';  Para = Join-Path $Destino 'skills\techlead' },
  @{ De = Join-Path $Origem 'time-dev';         Para = Join-Path $Destino 'time-dev' }
)

foreach ($item in $gerenciados) {
  if (-not (Test-Path $item.De)) { throw "Fonte não encontrada: $($item.De)" }
  if (Test-Path $item.Para) { Remove-Item -LiteralPath $item.Para -Recurse -Force -Confirm:$false }
  Copy-ComPlaceholders -De $item.De -Para $item.Para
  Write-Host "OK  $($item.De)  ->  $($item.Para)"
}

$restantes = Get-ChildItem -Path ($gerenciados | ForEach-Object { $_.Para }) -Recurse -File |
  Select-String -SimpleMatch '{{HOME_CLAUDE}}' -List
if ($restantes) { throw "Placeholder não substituído em: $($restantes.Path -join ', ')" }

$total = (Get-ChildItem -Path (Join-Path $Destino 'agents\time-dev') -Recurse -Filter *.md).Count
Write-Host ""
Write-Host "Instalado: $total agentes em $Destino\agents\time-dev"
Write-Host "Skill:     /techlead  ($Destino\skills\techlead)"
Write-Host "Protocolo: $Destino\time-dev"
Write-Host ""
Write-Host "Valide com:  .\validar.ps1 -Caminho '$Destino\agents\time-dev'"
Write-Host "Reinicie as sessões abertas do Claude Code para carregar os agentes."
