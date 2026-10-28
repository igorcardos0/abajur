# O3-CORR-1 — lead-infra (CORRECAO, ciclo 1)

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-ciclo1 (lead-infra) | Lead: lead-infra | Data: 2026-10-28
Delegações: nenhuma (CORRECAO é do próprio lead, PROTOCOLO §4). Nada aplicado em ambiente real. Sem commit (o techlead faz).

## Achados e SRs

| ID | Correção | Teste (falhava antes) |
|---|---|---|
| SEC-037 / SR-080 (infra) | `apps/desktop/scripts/lib/port-owner.ts` + `dev.ts`: antes de abrir e de reabrir o Electron, todo dono da 3417 (PowerShell hidden: `Get-NetTCPConnection` + `Win32_Process`) precisa ser `node` rodando `next/dist/...` e descender da mesma árvore `pnpm dev` (ancestral comum turbo/pnpm/node, nunca o terminal). Senão: `servidor de dev não reconhecido`, saída 1, sem Electron. Falha ao ler = falha fechada | `src/main/port-owner.test.ts` (16): tabelas de processo (impostor de outra árvore, do mesmo terminal, não-Node, 2º listener, laço de pais) e 3 casos reais. Validado com um `next dev` real (aceito) |
| SEC-038 / SR-138 | `lib/stage-hooks.ts`: roda `escritorio-hook.exe version`; exige `REDACT_VERSION` = `@escritorio/core/redact` e `rules_source: core`, no `target/release` e na cópia (`REDACT_VERSION_MISMATCH`, `HOOK_VERSION_UNREADABLE`) | `src/main/stage-hooks.test.ts` (22): exe 1.1.0 vs 1.1.4 → erro e nada preparado. Contra o real: `release/resources/hooks` é 1.1.0 e seria recusado |
| SEC-047 | `verifyDepsBeforeRun` ∈ {warn, error, false}: estático (ausente falha), `--effective`, env, campo `pnpm` | 4 testes `SEC-047` em `scripts/verify-supply-chain.test.mjs`; gate antigo aceitava `install` (conferido) |
| SEC-048 | varredura pula só `node_modules`/`.git` literais | teste `SEC-048` (Node_Modules, NODE_MODULES, largura total, .GIT); gate antigo passava (conferido) |
| SEC-025 / SR-082, SR-085 | `security.ts`: toda sessão (`app.on('session-created')`, idempotente), Bluetooth, HID/serial/USB, `setSpellCheckerEnabled(false)`, filtro `<all_urls>` com `isAllowedRequest` | `security.test.ts` (4), `request-policy.test.ts` (+3 grupos) |
| SEC-026 / SR-083 | allowlist de extensões (a tabela do `mime.ts`; `.map` fora), sem dotfile, sem `%` após a decodificação; `Sec-Fetch-Site`/`Origin` estranhos → 403 | `protocol-handler.test.ts`, `resolve-app-path.test.ts` |
| SEC-030 | build de release: sem `.map`/`sourceMappingURL`, sem CSP de dev nem `127.0.0.1:3417` (`define` + `minify: 'dce-only'`, `build-mode.ts`); `check-bundles` falha o build; `build:dev` para o `smoke:dev` | `bundle-checks.test.ts` (+6). Build real: 0 `.map`, higiene PASS; build de dev reprova a higiene (esperado). Renderer dentro do ASAR segue para a O4 |
| SEC-031 / SR-148 | `pnpm verify:security` (`scripts/verify-security.mjs`): audit completo + `--prod` + OSV-Scanner, exceções só no `osv-scanner.toml` com id, ≤ 90 dias, classe e SEC-NNN; `SO_DEV` recusado se alcança produção | `scripts/verify-security.test.mjs` (19). Real: 0 ALTA/CRITICA (1 BAIXA dev, deepmerge). **OSV-Scanner ausente**: sem `--skip-osv` o gate falha; com ele registra NAO_VERIFICADO. Electron 45.1.0: só passa as 72 h em **2026-10-30**; não forçado (runbook §9) |
| SR-144 | `pnpm verify` roda `pnpm install --frozen-lockfile`; o gate reprova o `verify` sem ele ou que o desfaz. Provado: catálogo mudado sem lockfile → pnpm recusa | teste `SR-144` |

## Pedidos do techlead (acréscimo, pedido O3-CORR-1-dados)
1. `pnpm install` sob a trava: lockfile estava coerente (sem mudança). `pnpm install --frozen-lockfile` passa, `verify:supply-chain --effective` 36/36 PASS. Ficha: nenhuma nova dependência externa (a `@escritorio/core` é interna), SR-147 PASS.
2. `smoke.ts` lista `0002_audit_append_only` e `0003_session_status_ms` (up/down).
3. Runbook §11.10: dados do usuário, `escritorio.db.bak-v*` na desinstalação e em "apagar projeto".

## Evidências finais
- `vitest run` em apps/desktop: 93 arquivos / 1670 testes verdes (antes do ajuste do `core-runtime`; stage-hooks e port-owner reexecutados: 38 verdes).
- `node --test scripts/**/*.test.mjs`: 177/177. `tsc --noEmit` do desktop e de `scripts`: limpos. ESLint: só 2 erros em `ingest/engine*.ts` (trabalho em curso do lead-backend).
- `node scripts/smoke.ts` (janela oculta, isolado, build de release): **53/53**, inclui as migrations 1..3 aplicadas e o corpus de traversal. Ajuste: o `net.fetch` do main para outro host agora é cancelado pela política (status 0 no smoke).
- `prettier --check` limpo nos meus arquivos; sobram `ingest/*` (backend) e `tests/**` (qa).

## Pendências e dependências de outras áreas
- lead-backend: SEC-036 (`debug-switches.ts`, não toquei; `devtools-opened` iria em `hardenWebContents`, em `security.ts`, que mudei: coordenar); SR-080: flag explícita do runtime real em dev (`index.ts`); `index.ts` ganhou 1 listener `session-created`.
- Refazer `build:native` + `make-manifest` + `stage:hooks` quando o catálogo 1.1.5 (lead-backend) fechar; hoje o `release/resources/hooks` está em 1.1.0.
- Instalar OSV-Scanner (autorização do usuário) e, se quiser, ativar a exceção do `deepmerge` no `osv-scanner.toml` (lead-seguranca) para o gate fechar sem `--skip-osv`.
- Em 2026-10-30: subir o Electron para 45.1.0 (roteiro no runbook §9).
- `smoke:dev` mudou para rodar `build-dev.ts` antes; não executado (exige `next dev` e janela).
- Commit pendente (arquivos: `scripts/verify-*.mjs`, `package.json`, `pnpm-workspace` dos spikes, `apps/desktop/{scripts,src/main,tsdown.config.ts,package.json}`, `docs/infra/*`, `.env.example`, `docs/seguranca/relatorio-2026-10-28.md` só as linhas de correção).
