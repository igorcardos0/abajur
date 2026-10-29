<#
.SYNOPSIS
  Valida as definições de agentes do Time de Desenvolvimento.

.DESCRIPTION
  Confere em cada arquivo .md: frontmatter válido, campos obrigatórios, nomes únicos,
  os 41 agentes esperados, subagentes sem a ferramenta Agent, leads citando seus 3 subagentes,
  subagentes citando o seu lead e (na instalação) ausência do placeholder {{HOME_CLAUDE}}.

.EXAMPLE
  .\validar.ps1                                         # valida a fonte (.\agents)
  .\validar.ps1 -Caminho "$HOME\.claude\agents\time-dev" # valida a instalação
#>
[CmdletBinding()]
param(
  [string]$Caminho = (Join-Path $PSScriptRoot 'agents')
)

$ErrorActionPreference = 'Stop'
$erros = New-Object System.Collections.Generic.List[string]
$avisos = New-Object System.Collections.Generic.List[string]

$time = [ordered]@{
  'lead-frontend'  = @('frontend-ui', 'frontend-performance-seo', 'frontend-cro-analytics')
  'lead-backend'   = @('backend-api', 'backend-dados-cache', 'backend-async-integracoes')
  'lead-dados'     = @('dados-modelagem', 'dados-pipelines', 'dados-warehouse-qualidade')
  'lead-infra'     = @('infra-iac-cloud', 'infra-kubernetes-escala', 'infra-cicd-observabilidade')
  'lead-design'    = @('design-marca-artes', 'design-icones-fontes', 'design-ux-ui')
  'lead-qa'        = @('qa-unit-integracao', 'qa-e2e-visual-a11y', 'qa-performance-carga')
  'lead-seguranca' = @('seguranca-codigo', 'seguranca-auth-dados', 'seguranca-infra-supplychain')
  'lead-mobile'    = @('mobile-app', 'mobile-dados-offline', 'mobile-release-eas')
  'lead-video'     = @('video-editor', 'video-finalizador', 'video-motion-designer')
  'lead-social'    = @('social-estrategista', 'social-redator', 'social-designer')
}
$esperados = @('techlead') + $time.Keys + ($time.Values | ForEach-Object { $_ })
$instalacao = $Caminho -match '[\\/]\.claude[\\/]'

function Read-Frontmatter([string]$arquivo) {
  $linhas = Get-Content -LiteralPath $arquivo -Encoding UTF8
  if ($linhas.Count -lt 3 -or $linhas[0] -ne '---') { return $null }
  $fim = [Array]::IndexOf($linhas, '---', 1)
  if ($fim -lt 0) { return $null }
  $campos = @{}
  $chaveAtual = $null
  foreach ($l in $linhas[1..($fim - 1)]) {
    if ($l -match '^([A-Za-z][A-Za-z0-9]*):\s*(.*)$') {
      $chaveAtual = $Matches[1]
      $campos[$chaveAtual] = $Matches[2].Trim().Trim('"')
    }
    elseif ($l -match '^\s+-\s+(.+)$' -and $chaveAtual) {
      $campos[$chaveAtual] = (($campos[$chaveAtual], $Matches[1].Trim()) -join ' ').Trim()
    }
  }
  return @{ Campos = $campos; Corpo = ($linhas[($fim + 1)..($linhas.Count - 1)] -join "`n") }
}

$arquivos = Get-ChildItem -Path $Caminho -Recurse -Filter *.md
$porNome = @{}

foreach ($a in $arquivos) {
  $fm = Read-Frontmatter $a.FullName
  if (-not $fm) { $erros.Add("$($a.Name): frontmatter ausente ou malformado"); continue }
  $c = $fm.Campos
  foreach ($obrigatorio in 'name', 'description', 'model') {
    if (-not $c[$obrigatorio]) { $erros.Add("$($a.Name): campo '$obrigatorio' ausente") }
  }
  $nome = $c['name']
  if (-not $nome) { continue }
  if ($porNome.ContainsKey($nome)) { $erros.Add("nome duplicado: $nome ($($a.Name) e $($porNome[$nome].Arquivo))") }
  $porNome[$nome] = @{ Arquivo = $a.Name; Campos = $c; Corpo = $fm.Corpo }
  if ("$nome.md" -ne $a.Name) { $avisos.Add("$($a.Name): nome do arquivo difere do name '$nome'") }
  if ($c['description'].Length -gt 600) { $avisos.Add("${nome}: description longa ($($c['description'].Length) caracteres)") }
  if ($instalacao -and ($fm.Corpo -match '\{\{HOME_CLAUDE\}\}')) { $erros.Add("${nome}: placeholder {{HOME_CLAUDE}} não substituído") }
}

foreach ($n in $esperados) {
  if (-not $porNome.ContainsKey($n)) { $erros.Add("agente esperado ausente: $n") }
}
foreach ($n in $porNome.Keys) {
  if ($esperados -notcontains $n) { $avisos.Add("agente não previsto no time: $n") }
}

foreach ($lead in $time.Keys) {
  if (-not $porNome.ContainsKey($lead)) { continue }
  $l = $porNome[$lead]
  if ($l.Campos['disallowedTools'] -match '\bAgent\b') { $erros.Add("${lead}: lead não pode bloquear a ferramenta Agent") }
  if ($l.Campos['tools'] -and $l.Campos['tools'] -notmatch '\bAgent\b') { $erros.Add("${lead}: lista 'tools' sem Agent") }
  foreach ($sub in $time[$lead]) {
    if ($l.Corpo -notmatch [regex]::Escape($sub)) { $erros.Add("${lead}: não cita o subagente $sub") }
    if (-not $porNome.ContainsKey($sub)) { continue }
    $s = $porNome[$sub]
    if ($s.Campos['disallowedTools'] -notmatch '\bAgent\b') { $erros.Add("${sub}: subagente precisa de 'disallowedTools: Agent'") }
    if ($s.Campos['description'] -notmatch [regex]::Escape($lead)) { $erros.Add("${sub}: description não cita $lead") }
  }
}

if ($porNome.ContainsKey('techlead')) {
  $t = $porNome['techlead']
  foreach ($lead in $time.Keys) {
    if ($t.Campos['tools'] -notmatch [regex]::Escape($lead)) { $erros.Add("techlead: allowlist de Agent sem $lead") }
  }
}

Write-Host "Arquivos analisados: $($arquivos.Count) | agentes únicos: $($porNome.Count) | esperados: $($esperados.Count)"
foreach ($w in $avisos) { Write-Host "AVISO  $w" -ForegroundColor Yellow }
foreach ($e in $erros) { Write-Host "ERRO   $e" -ForegroundColor Red }
if ($erros.Count -gt 0) { Write-Host "FALHOU com $($erros.Count) erro(s)." -ForegroundColor Red; exit 1 }
Write-Host "OK — time válido." -ForegroundColor Green
