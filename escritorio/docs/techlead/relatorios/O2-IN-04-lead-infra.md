# O2-IN-04 - relatório do lead-infra
STATUS: APROVADO_COM_RESSALVAS

- Delegação: infra-cicd-observabilidade (sonnet), frente O2-IN-04.1. Relatório do sub: `O2-IN-04.1-infra-cicd-observabilidade.md`.
- Entregas: entradas `control-server`, `session-host` e ingestor preparado (tsdown); migrations copiadas para `dist/migrations` com `resolveMigrationsDir`; `rebuild:native`/`check:native` e teste de banco no Electron (sem janela); smoke com janela oculta (`ESCRITORIO_TEST_HIDE_WINDOW`, só não empacotado) 28/28, controle `up`; fichas SR-147 (54 deps).
- Correções do lead (acréscimo do techlead, revisão de segurança):
  - SEC-010: `env.ts` e `scripts/dev.ts` aceitam só `http://127.0.0.1:3417`; testes ajustados. Conferência do PID dono da porta NÃO feita (pendência).
  - SEC-011: `src/main/debug-switches.ts` (+ teste) e checagem no `main()`: app empacotado com `--inspect*`, `--remote-debugging-*`, `--no-sandbox` etc. encerra com erro. Não empacotado segue liberado (Playwright/E2E, GT-18).
  - SEC-032: `scripts/no-telemetry.mjs` nos scripts da raiz; `TURBO_TELEMETRY_DISABLED` no passthrough do turbo; env.md atualizado.
  - SEC-031: Electron 45.1.0 publicado em 2026-10-27 19:56 UTC; a política de 72 h libera em 2026-10-30 ~20:00 UTC. Catálogo ficou em 45.0.0. `verify:security` (audit completo + OSV) não criado.
  - SEC-030: depende do empacotamento (O4: renderer no ASAR com integridade, sem `.map`/dev no bundle). Não feito.
- Evidências: desktop vitest 954 passam; eslint/tsc limpos nos meus arquivos; `verify:supply-chain` 33/33 PASS; `test:scripts` ok.
- Pendências: typecheck/lint do desktop falham por arquivos de outros leads (ingest/pipeline.ts, ipc/*, transcripts/reader.ts); SEC-012/013 etc. ficaram com a outra instância.
