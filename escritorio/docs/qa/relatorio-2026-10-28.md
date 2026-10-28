# Relatorio de qualidade do Abajur, gate O3-QA-01 (2026-10-28)

Veredito: **REPROVADO** (5 achados ALTA abertos) e desempenho **pendente da janela de testes**.
Relatorio completo do lead: `docs/techlead/relatorios/O3-QA-01-lead-qa.md`. Detalhe: `docs/qa/auditoria-o3/` (cobertura, fragilidade, contratos, matriz RF/RNF, checkboxes, achados), `docs/techlead/relatorios/O3-QA-01.{1,2,3}-*.md`, `docs/qa/relatorio-carga-2026-10-28.md`.

| Frente | Estado | Numero-chave |
|---|---|---|
| Unitarios e integracao | 9 pacotes rodados 2x | 5.000+ testes; 3 pacotes com falha intermitente (office-engine, core, desktop) |
| Cobertura (linhas/ramos) | medida sem instalar nada | core 99,2/91,2; desktop 88,3/80,0; contracts 95,9/83,0 |
| Mutacao de constantes de regra | 20 mutacoes | 9 sobreviveram: 8 regras sem teste que fixe o valor |
| E2E F1-F7 no app real | 141 testes, 19 arquivos | verdes 2x por fatia no build 06:41; suite completa 2x nao obtida; build trocado 5x |
| axe + teclado | 20 estados + 13 testes de teclado | 1 serious (QA-213) |
| Visual | nenhuma baseline aceita | cena nao congelavel (QA-220) |
| RNF-03 integridade | ATENDIDO | 0 perdidos, 0 duplicados em 5 condicoes |
| RNF-01/02/04/05/06/07 | NAO_VERIFICADO_AGUARDA_JANELA | comandos prontos em `tests/perf` |

Bloqueios (ALTA): QA-101, QA-102, QA-103 (backend); QA-213, QA-221 (frontend). Lista completa por area dona no relatorio do lead.

## Correcoes do ciclo 2: infra (veredito e do lead-qa)

| ID | Severidade | Correcao (lead-infra, O3-CORR-2) | Teste que reproduz |
|---|---|---|---|
| QA-302 | media | `scripts/build-stamp.mjs`: `pnpm build` grava `.build-stamp.json`; `pnpm verify:build` compara o hash do conteudo das fontes (inclui edicao sem commit) e o SHA-256 das saidas-chave, sem rebuildar. Estados OK, STALE, DIFFERENT_BUILD, MISSING_OUTPUT, NO_STAMP. `check --json` entrega HEAD, hash e mtime para o relatorio de medicao. Runbook 13.1 | `scripts/build-stamp.test.mjs` (7 testes). Hoje, sem carimbo, a checagem ja acusa STALE (fonte de 15:45 mais nova que a saida de 15:35) |
| QA-306 | media | `scripts/electron-lock.mjs` (`pnpm electron:lock run -- <comando>`): trava por usuario em `%LOCALAPPDATA%\Temp\escritorio-electron.lock`, pid morto e tomado, espera com limite (saida 75); `status` mostra o dono e os `electron.exe` vivos. Runbook 13.2 | `scripts/electron-lock.test.mjs` (5 testes) |
