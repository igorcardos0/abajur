# O3-CORR-1 — lead-frontend (CORRECAO do ciclo 1)

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-ciclo1 (parte lead-frontend) | Lead: lead-frontend | Data: 2026-10-28

## Delegações
Nenhuma. É `CORRECAO` de entregas dos subs da área (PROTOCOLO §4): o lead corrige pessoalmente. Nenhum subagente foi chamado, então não há modelo a registrar.

## Resumo por item do briefing

| Item | Resultado | Teste (falha antes, passa depois) |
|---|---|---|
| SEC-034 (MEDIA) parser de Markdown quadrático | **Corrigido.** Linear. Pior caso de 64 KiB: 28 ms (antes 0,9 a 8 s) | `markdown-parse.performance.test.ts` (38 formatos ≤ 100 ms e crescimento 4x ≤ 10x), `markdown-parse.differential.test.ts` (125 000 comparações, saída idêntica à do parser antigo, mantido em `src/test/legacy/`) |
| SEC-042 / SR-116 tripwire | **Corrigido.** `secret-tripwire.ts` + `secret-detector.ts`, preload e fixtures, só dev e teste | `secret-tripwire.test.ts` (11) e toda a suíte passando pelo tripwire |
| SEC-044 (lado do web) | **Corrigido.** Lint proíbe `assumeRedacted` em todo `apps/web/src` | `src/test/trust-boundary-lint.test.ts` (3) |
| SR-120 / EL-12 | **Política `default` de Trusted Types** no `<head>`; **120 relatórios nas 8 telas → 0**, também com TT imposto. Falta o cabeçalho (P-1) | `default-policy.test.tsx` (7) + medição no app real (`docs/frontend/evidencias/O3-CORR-1/`) |
| SEC-027 | **Provado** que o app não precisa das 5 diretivas largas (8 telas, CSP estreitada + TT imposto, 0 violações). A edição do `csp.ts` é do lead-backend (P-1) | medição acima |
| O2-BE-03e `HOOKS_BINARIES_MISSING` | Texto próprio `errors.hooks-binaries-missing`; sem o `detail` técnico na tela | `settings.test.tsx` (1 novo) |
| O2-BE-03e "em andamento" | Rótulo no painel do agente, no gráfico/tabela de duração, na soma do lead e no tile de duração de sessão ativa; fixtures do projeto só com agentes fechados (v1.1/P-8) | `metrics.test.tsx` (3), `agent-panel.messages.test.tsx` (2), `v12-complete.test.ts` (1; falha sem a correção da fixture) |

## Revisão
- Checklist da área: aplicável 9/9 (lint, typecheck, testes, build, nenhum `"use client"` novo, nenhum segredo no bundle, escopo, tokens, a11y inalterada). Falhas achadas na própria entrega: ver "Correções".
- Itens do checklist que não se aplicam a esta tarefa (SEO, Lighthouse, conversão): n/a (app Electron, sem páginas públicas).

## Correções feitas pelo lead
- `src/components/untrusted/markdown-parse.ts` — reescrito para tempo linear (detalhe em `docs/seguranca/relatorio-2026-10-28.md` SEC-034). Achei três regex a mais que o relatório não citava (cerca de código, título, delimitador de tabela) e dois outros quadráticos (corrida de espaços e linhas em branco em item de lista), além de uma tabela larga que estourava a memória (colunas × linhas); tabela limitada a 32 colunas e 5 000 células.
- `src/lib/ipc/{secret-tripwire,secret-detector}.ts`, `api.ts`, `fixtures/create-api.ts`, `next.config.ts`, `src/test/setup.ts` — tripwire. O motor mascarava um marcador inválido da fixture (`[REDACTED:generic-api-key]`, hífen fora do alfabeto do marcador); corrigido em `fixtures/hosted-script.ts` para `[REDACTED:api_key]`.
- `scene/perf.test.ts` — desliga o tripwire (o RNF-05 mede a tela, e o tripwire passava de 2 s no limite).
- `eslint.config.mjs` + `eslint.trust-boundary.mjs` — lint do SEC-044.
- `src/lib/trusted-types/*`, `app/layout.tsx` — política `default`.
- `components/agent-panel/metrics-section.tsx`, `components/metrics/{model.ts,metrics-cards.tsx,metrics-view.tsx}`, `lib/fixtures/metrics-v1.ts`, `lib/i18n/texts.{control,data}.ts` — pendências do O2-BE-03e.
- `lib/fixtures/snapshots.ts` — o lead-backend trocou `ReplaySnapshot.state` para `JsonValueSchema` (SEC-039) no meio da tarefa e o typecheck do web quebrou; o estado vira JSON com `toSafeJson`.
- Testes de identidade do preload (`ipc.test.tsx`, `preload.integration.test.tsx`) passaram a verificar o encaminhamento, porque em teste o preload está embrulhado pelo tripwire.

## Evidências finais
- `pnpm --filter @escritorio/web lint` → 0 erros, 0 warnings.
- `pnpm --filter @escritorio/web typecheck` → ok.
- `pnpm --filter @escritorio/web exec vitest run --maxWorkers=4` → 68 arquivos, 973 passaram, 1 ignorado (o do RNF-05 sem a sessão grande gerada), 0 falhas.
- `pnpm --filter @escritorio/web build` e `pnpm --filter @escritorio/desktop build` → ok; `out/` sem o tripwire nem as regras do redact (grep), 10 documentos / 40 hashes, a política nos 10 HTML.
- Medição no app real (Electron 45, janela oculta, perfil isolado, `landing-pequena`): `tt-antes-report-only.json` (120 relatórios), `tt-depois-report-only.json` (0), `tt-depois-imposto.json` (0, TT imposto + CSP estreitada, sondas da política). Rodei só com a janela oculta e `--maxWorkers=4`; sem medição de fps.
- Mutação: 4 mutações no parser pegas pelo teste diferencial; a correção da fixture de métricas pega pelo teste v1.1.

## Contratos publicados/alterados
- Nenhum contrato de outra área alterado. Publicados: `docs/frontend/trusted-types.md`, `docs/frontend/evidencias/O3-CORR-1/*`, `docs/techlead/pedidos/O3-CORR-1-lead-frontend.md`. Atualizada a coluna de correção em `docs/seguranca/relatorio-2026-10-28.md` (SEC-034, 042, 044, linha SEC-025..031); veredito intocado.

## Pendências, riscos e dependências de outras áreas
1. **P-1 (lead-backend / lead-infra):** `csp.ts` — trocar o cabeçalho para `require-trusted-types-for 'script'; trusted-types default` (e impor), e estreitar as 5 diretivas (SEC-027). Sem isso o SR-120 fica atendido só pela medição + decisão registrada (`docs/frontend/trusted-types.md` §4). O nome é `default`, não `escritorio-default`. Atenção: `csp.test.ts` e `csp.spec.ts:53` esperam o valor atual.
2. **P-2 (lead-backend):** `detectSecrets` não existe em `@escritorio/core`; usei o motor (um redactor privado). Funciona e está testado.
3. **P-3 (lead-qa):** ligar `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1` no build do E2E (SR-162, "0 disparos"); adotar o spec de Trusted Types e rodar o E2E inteiro com o app imposto, porque só ele exercita todas as interações.
4. **P-4 (lead-backend):** mover o `assumeRedacted` (SEC-044, lado do core).
5. **Achado novo, antigo:** abrir qualquer Select viola `style-src` (estilo do Viewport do Radix e do `react-remove-scroll`; o manifesto tem 0 estilos). O app funciona; o E2E que abrir um Select e exigir 0 violações vai falhar. Opções e recomendação (Select nativo) em `docs/frontend/trusted-types.md` §6. Decisão do techlead com o lead-design.
6. A política `default` já lança em `innerHTML` com marcação e em URL de script de fora de `/_next/static/`, mesmo em report-only. Nenhuma tela medida faz isso; o risco é de caminho não exercitado (sessão hospedada, toasts de erro). Mitigação: P-3.
7. Rebuildei `apps/web/out` e `apps/desktop/dist` (preload) para medir; ficam coerentes com o código atual. Quem tiver um Electron aberto sobre o build anterior deve reabrir.
8. Nada commitado; o techlead faz os commits. Arquivos temporários removidos (spec de medição em `tests/e2e`, scripts do scratchpad).
