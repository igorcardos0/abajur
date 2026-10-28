# Relatório O1-QA-00 — Estratégia de testes e estrutura de E2E e desempenho

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O1-QA-00 | Lead: lead-qa | Data: 2026-10-28

## Delegações (todos com model sonnet)
| Sub | Frente | Relatório | Resultado |
|---|---|---|---|
| qa-e2e-visual-a11y | `tests/e2e` (`@escritorio/e2e`) | O1-QA-00.1-qa-e2e-visual-a11y.md | CONCLUIDO. Cortado 1x pelo limite de API, retomado |
| qa-performance-carga | `tests/perf` (`@escritorio/perf`) | O1-QA-00.2-qa-performance-carga.md | CONCLUIDO_COM_RESSALVAS |
| qa-unit-integracao | `docs/qa/estrategia.md` (934 linhas) | O1-QA-00.3-qa-unit-integracao.md | CONCLUIDO_COM_RESSALVAS. Cortado 1x, retomado |

## Evidências (rodadas por mim)
- `pnpm --filter @escritorio/e2e test` 2x seguidas: 43 passed, 11 skipped (fixme: F1-F7 e 4 visuais da cena), sem flaky. O sub ainda rodou `--repeat-each=3` e `--workers=3` verdes.
- `pnpm --filter @escritorio/perf test` 2x: 45/45.
- lint e typecheck de e2e e perf: verdes.
- `measure-fps --self-test`: leve passa e pesada falha, "Self-test: OK".
- Matriz da estratégia: 23 RF e 12 RNF, uma linha cada (grep por ID).

## Revisão
- Retries 0, sem sleep fixo, um app por teste, seletores por role e testid. Smoke, CSP, navegação, permissões, traversal de `app://` e axe (0 serious/critical) cobertos. Baseline visual do placeholder revisada.
- Escopo: subs só tocaram `tests/e2e`, `tests/perf`, `docs/qa`, pedidos e relatórios, mais `pnpm-lock.yaml` por efeito do install sob a trava.
- Correções feitas pelo lead: nenhuma.

## Decisões
- E2E usa `@playwright/test` 1.64.1 (precisa de `toHaveScreenshot`, `expect.poll`). axe só funciona no Electron com `setLegacyMode()`.
- P-10 (RNF-04): aceito pelo techlead o p95 <= max(16 ms, 1,05 x período do monitor), com `strictPass` literal no JSON.

## Pendências, riscos e pedidos (`docs/techlead/pedidos/O1-QA-00.md`, P-1 a P-10)
- R-01 (principal): o Playwright injeta `--inspect=0` e `--remote-debugging-port=0`, e SR-086/SR-134 fazem o app empacotado abortar com eles. O SR-164 no empacotado exige um build de teste (GT-18), decisão de infra e segurança antes da O4.
- P-1: `ESCRITORIO_USER_DATA_DIR` no main (hoje o E2E redireciona o userData por preload). P-2: `pnpm verify` roda `test` antes de `build`, e o e2e exige build. P-3: playwright e axe no catálogo. P-4/P-9: ignorar artefatos no prettier da raiz.
- P-8 (frontend): `window.__escritorioPerf` com `ready`, `agentCount: 33` e relógio; sem ele o M6 não tem prova. A GPU desta máquina é integrada a 144 Hz.
- Manifesto de CSP velho: um build só do web deixa `renderer-csp.json` desatualizado e a página não hidrata. O `launchApp()` detecta e avisa.
- Lacunas na estratégia: L-QA-02 (critério do RNF-01 depende do spike), L-QA-03 (`tests/integration` sem dono no PLANO), L-QA-04 (SR e gate-o3 ainda descrevem hook http, ADR-009 usa named pipe). Ganchos GT-02, 04, 05, 10 a 14, 16 a 18 ainda sem pedido registrado: a §5.1 da estratégia os lista, a consolidar.
- Observação BAIXA R-13: no dicionário de balões, `pnpm --filter X exec vitest run` vira "Rodando pnpm".
- Nada commitado.
