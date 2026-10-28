STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-IN-05 (app completo bootável e pronto para empacotar) | Lead: lead-infra

## Delegações
| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| infra-cicd-observabilidade | O2-IN-05.1: itens 1 a 9 do pedido (build, caminhos, casca, userData, verify, smoke, nativo em worker, fichas) | sonnet | CONCLUIDO_COM_RESSALVAS; relatório `O2-IN-05.1-infra-cicd-observabilidade.md` |

Briefing: `docs/techlead/tarefas/O2-IN-05.1-infra-cicd-observabilidade.md`. Os outros dois subs não foram necessários (tudo é build/casca/CI do desktop).

## Revisão
- Checklist da área aplicável (build, supply chain, smoke, docs, nada aplicado em ambiente real, escopo): ok. Falhas encontradas: nenhuma bloqueante.
- Escopo: nada em `control/`, `ingest/`, `ipc/`, `secrets/`, `session-host/`. Observação: `src/main/ipc/folders.ts` e `folders.test.ts` aparecem como modificados no `git status`, mas o sub não os tocou; são do lead #7 (trabalho em paralelo).
- Desvios aceitos: `second-instance` ignora janela "oculta e não minimizada"; main-log do smoke por `-r smoke-main-logger.cjs`; checks antigos atualizados ao frontend atual (`<title>` Abajur); violação de CSP por `eval` do zod (1 por carga) capturada e listada, qualquer outra falha.

## Correções feitas pelo lead (e acréscimos do techlead)
- `src/main/window.ts` + `window.test.ts`: `webPreferences.additionalArguments: perfAdditionalArguments(process.env)` (O2-BE-03d 2.1), com teste (só `ESCRITORIO_PERF=1` passa `--escritorio-perf=1`). O bundle continua só com `node:*`/chunks (check-bundles PASS). Obs.: vale também empacotado (o hook é só de fps); se o techlead quiser restringir a `!app.isPackaged`, é uma linha.
- Preload (item 1, prioridade pedida): `alwaysBundle` feito; `dist/preload/index.cjs` só faz `require("electron")`; `window.escritorio` carrega com as 46 chaves de `IPC_METHOD_NAMES`, congelado.

## Entregues (resumo)
1. Preload com `alwaysBundle`; `scripts/check-bundles.ts` no `build` falha se um bundle carregar algo fora da lista.
2. `ingest-worker` com entrada fixa (`src/main/ingest/worker/entry.ts` -> `dist/main/ingest-worker.mjs`); sem o arquivo o build falha. `drizzle-orm` embutido.
3. Migrations em `dist/migrations` (dentro do asar). Hooks: `pnpm --filter @escritorio/hooks build:native` -> `node packages/hooks/scripts/make-manifest.mjs <binDir> <versão>` -> `pnpm --filter @escritorio/desktop stage:hooks` monta `apps/desktop/release/resources/hooks/` (2 exes + `manifest.json`, recusa exe `test-args`, confere hashes). Tabela asar x asarUnpack x extraResources no runbook §12.9.
4. `app.setAppUserModelId('app.escritorio.desktop')` (win32), `second-instance` que não traz à frente janela oculta, log `[control] server up` por observador na casca (`control-up-log.ts`).
5. `ESCRITORIO_USER_DATA_DIR` (só não empacotado, caminho absoluto local, inválido encerra), em `env.ts`; `paths.ts` intocado.
6. `pnpm verify` roda `verify-supply-chain.mjs --effective` (+ atalho `verify:supply-chain:effective`).
7. Smoke completo (53 checks) e modo `--visible`.
8. Probe do `better-sqlite3`/`@escritorio/db` dentro de `worker_thread` do Electron 45 no `check:native` e no Vitest.
9. Fichas SR-147 recoletadas.

## Evidências finais (rodadas por mim)
- `pnpm --filter @escritorio/desktop smoke` (janela oculta, isolado) -> 53/53 PASS: preload (46 chaves, sem canal genérico), ingestor vivo (`ingest=live`, linha de spool -> `onEvents` -> `listSessions` -> banco lido após fechar), `[control] server up` + pipe + utilityProcess + `controlServer=up`, host do SDK (`getHostedSessionInfo` -> `SESSION_NOT_FOUND`, não `HOST_UNAVAILABLE`; `claude.exe` 297 MB resolve; sem chave), nenhum aviso `[runtime]`, encerramento em < 30 s, `schema_migrations` completo, e `%APPDATA%\Escritorio*`, `%LOCALAPPDATA%\Escritorio` e `settings.json` reais intactos (245 entradas, 0 alterações).
- `pnpm --filter @escritorio/desktop smoke:visible` (janela visível, ~segundos) -> 53/53 PASS; screenshot `docs/infra/evidencias/O2-IN-05-app-visivel.png` (tela "Prédio", "Ao vivo", 1 sessão ingerida, aviso "hooks não instalados" correto no sandbox).
- `node scripts/verify-supply-chain.mjs --effective` -> 34/34 PASS. `node --test "scripts/**/*.test.mjs"` -> 152/152.
- Desktop: `vitest` 1566 passam, 2 puladas; `eslint . --max-warnings 0` e `tsc` (src e scripts) limpos; `prettier` limpo nos arquivos da infra (os 32 avisos são de `session-host*`, do lead do host).
- Outras evidências: `docs/infra/evidencias/O2-IN-05-{smoke-prod,contra-provas,stage-hooks,check-native,verify-supply-chain-effective,real-dirs-antes-depois}.txt`.
- Não rodado: `pnpm run verify` integrado da raiz e `pnpm smoke` da raiz (acrescenta o `next build` de tudo; é do techlead). Nada aplicado em ambiente real, sem commit.

## Contratos publicados/alterados
- `docs/infra/env.md` e `.env.example`: `ESCRITORIO_USER_DATA_DIR`, `ESCRITORIO_CLAUDE_SETTINGS_PATH`, `ESCRITORIO_HOOKS_BIN_DIR`, `CLAUDE_CONFIG_DIR`.
- `docs/infra/runbook.md` §12.1, 12.4, 12.8, 12.9, 12.11. Pedidos em `docs/techlead/pedidos/O2-IN-05.md`.

## Pendências, riscos e dependências de outras áreas
1. **Decisão O4**: o `install` dos hooks grava `escritorio-hook.json` e atualiza o manifesto em `<resources>\hooks`, somente leitura em Program Files/MSIX. Recomendação: instalação por usuário. O instalador precisa usar o AppUserModelID `app.escritorio.desktop`.
2. `native/target/release` compartilhado tem hoje os exes `test-args` (usados pelos testes de `control/`); `build:native` de release os sobrescreve. Coordenar com o lead #7 antes de empacotar (`stage:hooks` recusa os de teste).
3. lead-frontend: `z.config({ jitless: true })` no renderer elimina a violação de CSP do zod (1 por carga); depois sai a allowlist `splitEvalProbes` do smoke.
4. Dono do controle: logar `[control] server up` em `control/index.ts`; a infra então apaga `control-up-log.ts`.
5. lead-backend: no modo `inline` (sem worker) o app não encerra em 30 s apesar do teto de 20 s; toda partida loga 5 linhas "No handler registered" (corrida resolvida pelas retentativas do preload).
6. Não feito (O4): fuses, asar com integridade, SEC-030/SEC-031 (Electron 45.1.0 libera pela política de 72 h em 2026-10-30), licença do SDK da Anthropic na redistribuição.
