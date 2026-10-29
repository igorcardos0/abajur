# R29-FE-A: regras comuns aos subagentes (lead-frontend #1)

Valem para as três frentes `R29-FE-A.1` (kit de pixel e tokens), `R29-FE-A.2` (motor) e `R29-FE-A.3` (cena no web).
Monorepo: `C:\Users\igord\Desktop\AGENTES\escritorio` (pnpm + Turborepo, Node 24, Windows 11, shell Git Bash ou PowerShell).

## O produto em 5 linhas
- **Abajur**: app desktop (Electron + Next.js exportado) que mostra num escritório isométrico em pixel art os agentes
  do time de desenvolvimento do Claude Code trabalhando numa sessão.
- O catálogo do time está em `packages/contracts/src/agents.ts` (`AGENT_CATALOG`): agora são **37** agentes
  (TechLead, 9 leads, 27 subs). Entrou a área `video`: `lead-video` ("Lead de Vídeo"), `video-editor` ("Editor e
  Roteirista"), `video-finalizador` ("Finalizador (FFmpeg)"), `video-motion-designer` ("Motion Designer").
- Pedido do usuário (R29): **todos os 37 sempre nas mesas com o nome em cima**. Quem trabalha fica acordado (animado,
  clicável); quem não trabalha **dorme na mesa** (pose de cochilo, "zzz" flutuando, sem interação, só tooltip com o
  nome). Sala nova de **Vídeo**. "Esconder os nomes" também esconde os nomes da cena. Desempenho mantido (RNF-04:
  ≥ 55 fps p50, ≥ 45 fps p5, CPU ≤ 16 ms p95 por quadro a 1080p; última medição: p50 144,9 fps com 33 agentes, Intel UHD).

## Três frentes em paralelo (escopos disjuntos)
| Frente | Sub | Dono de |
|---|---|---|
| R29-FE-A.1 | frontend-ui | `packages/brand-assets/**`, `packages/design-tokens/**`, `docs/design/pixel-art.md`, `docs/design/previews/**`, `docs/qa/evidencias/r29/escritorio/**` |
| R29-FE-A.2 | frontend-performance-seo | `packages/office-engine/**` (menos `test/visual/plan.ts` e `test/visual/run.ts`, que o lead sincroniza no fim) |
| R29-FE-A.3 | frontend-cro-analytics | `apps/web/src/lib/scene/**`, `apps/web/src/lib/engine/**`, `apps/web/src/components/office/**` |

- O contrato entre o motor e o web já está publicado pelo lead: **office-engine API 1.2.0** nos tipos de
  `packages/office-engine/src/api.ts` (`SceneAgent.asleep`, `OfficeOptions.showNames`, `Office.setShowNames`,
  `hover.asleep`). Não mude a forma desses tipos sem falar com o lead (escreva no relatório).
- As outras frentes mexem nos pacotes delas **ao mesmo tempo**. Um erro de tipo ou teste num caminho que não é seu,
  causado por trabalho em andamento de outra frente, **não é seu**: registre e siga. Não "conserte" arquivo alheio.
- Outras equipes trabalham no monorepo agora: R29-FE-B (resto do `apps/web`), R29-BE (`apps/desktop`,
  `packages/contracts|core|db|hooks`), R29-QA (`tests/e2e`, `docs/qa`). Não toque em nada disso.

## Proibido
- `pnpm build`, `pnpm verify`, `pnpm dist` da raiz, `next build` do web e qualquer coisa que regrave
  `apps/desktop/dist`, `apps/web/out` ou `apps/desktop/release`. (Geradores do seu próprio pacote, como o
  `build` do `design-tokens` ou o `vite build` do demo do `office-engine`, são permitidos.)
- `git add`, `git commit`, `git push`, trocar de branch, `git stash`, `git checkout -- <arquivo>`. O techlead commita.
- **O Abajur de produção do usuário está ABERTO** (`%LOCALAPPDATA%\Programs\Abajur` e um `claude.exe` hospedado):
  nunca feche, abra ou mexa nele; não rode nada contra o pipe `\\.\pipe\escritorio-ctl-<SID>`.
- Nada em `~/.claude/**`, `%USERPROFILE%\.abajur\**`, `%LOCALAPPDATA%\Escritorio\**`.
- Janela visível: nenhuma. Processos filhos com `windowsHide: true`. Electron só pela trava e oculto:
  `node scripts/electron-lock.mjs run --wait 3600 --owner <sua-frente> -- <comando>` (rode da raiz do monorepo).
  O `perf:fps` do motor abre janela visível: **não rode** (fica para o techlead depois do build).
- Dependência nova: não. Se for indispensável, pare e escreva no relatório.
- `pnpm install`: só se o aviso de dependências aparecer, e pela trava de `docs/techlead/tarefas/_regras-paralelo.md` §1.

## Como verificar (com folga de CPU)
- `pnpm --filter <pacote> typecheck`, `pnpm --filter <pacote> lint`, `pnpm --filter <pacote> test -- --maxWorkers=4`
  (ou `pnpm --filter <pacote> exec vitest run <caminhos> --maxWorkers=4`).
- Toda mudança de comportamento leva teste que falha antes e passa depois. Não apague teste existente: quando o
  comportamento mudou de propósito (33 → 37, por exemplo), atualize o esperado e diga o motivo no relatório.
- Textos de interface em PT-BR, no tom do app (direto, sem exclamação, sem jargão).

## Entrega
- Relatório completo em `docs/techlead/relatorios/<ID>-<seu-nome>.md` no formato do protocolo
  (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md` §6, "Subagente → lead"): STATUS, o que foi feito, arquivos,
  verificação com os comandos e o resultado de cada um, desvios, pendências e riscos.
- Devolva ao lead um resumo de até 40 linhas no mesmo formato.
