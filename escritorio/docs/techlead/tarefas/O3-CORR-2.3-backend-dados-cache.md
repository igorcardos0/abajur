# Tarefa O3-CORR-2.3 — Testes do instalador (QA-103), chave da API (QA-121), janela/sessão (QA-115), hook fixado (QA-122), partida da ingestão (QA-214)
Para: backend-dados-cache | De: lead-backend | Onda: O3 (ciclo 2 de correções) | Tipo: IMPLEMENTACAO (testes e robustez pedidos por achados)

## Contexto
Abajur (pasta `C:\Users\igord\Desktop\AGENTES\escritorio`): app Electron que instala hooks no `settings.json` do Claude Code
(`packages/hooks`), ingere o spool em SQLite num worker (`apps/desktop/src/main/ingest`) e guarda a chave da API com `safeStorage`.
O gate O3-QA-01 reprovou. Achados em `docs/qa/auditoria-o3/achados.md` (QA-103, QA-115, QA-121, QA-122) e
`docs/techlead/relatorios/O3-QA-01.2-qa-e2e-visual-a11y.md` §5 (QA-214). Cobertura medida pela QA em
`docs/qa/auditoria-o3/cobertura.md` e `docs/qa/evidencias/2026-10-28/o3-qa-01.1/cobertura-hooks-linhas-nao-cobertas.txt`.
Leia também `docs/techlead/tarefas/_regras-paralelo.md`. Plano: `docs/techlead/PLANO.md`.

## Objetivo
Os ramos de segurança/integridade do instalador e da chave da API passam a ser exercitados, as preferências da janela ficam
fixadas em teste de unidade, os testes de integração do desktop deixam de depender do exe que outro lead recompila, e a partida
da ingestão fica medida e explicada.

## Entregáveis
### 1. QA-103 (ALTA): instalador de `settings.json` com ≥ 90 % de linhas **e** ramos
`packages/hooks/src/installer.ts` 89,6 %/79,9 %, `backup.ts` 87,3 %/65,4 %, `mask.ts` 89,5 %/80,8 %. Sem execução:
`installer.ts:234, 239-243, 250, 255, 270-277` (motivos da verificação pós-escrita: "the file disappeared after the write", "the
written file is empty", "protected keys changed", "the rest of the file is not equal to the previous one", "the file no longer
exists", "the current content cannot be parsed", "the current file is empty"), `:177-183, 306, 331-338, 360-381, 411-418, 536, 633`;
`backup.ts:48-51` (`BACKUP_FAILED`), `:75-96, 120` (limpeza de backup órfão), `:164-174` (`RESTORE_FAILED`: restaurado não confere);
`mask.ts:19-21, 42, 53` (as linhas podem ter mudado: confira no arquivo atual).
- Um teste por motivo de recusa (injete o `fs` que remove/esvazia/adultera o arquivo entre a escrita e a releitura, como
  `installer.test.ts:162-231` já faz), `restoreBackup` com backup divergente, limpeza de órfão, `mask.ts` com array e chave
  mascarada. Cada teste afirma o código/motivo e que o `settings.json` do usuário termina íntegro (byte a byte quando couber).
- Sem mudar comportamento do produto. Se um ramo for inalcançável, diga por quê no relatório (não apague sem pedir).

### 2. QA-121 (MEDIA): `apps/desktop/src/main/secrets/api-key-store.ts` ≥ 90 % de linhas e ramos
Hoje 88,4 %/77,9 %. Ramos de erro: falha de disco ao gravar/ler a chave, `safeStorage` indisponível ou que lança, arquivo
corrompido, remoção com arquivo ausente. Nenhum valor real de chave: use valores fictícios óbvios.

### 3. QA-115 (MEDIA): `webPreferences` e `hardenSession` fixadas em teste de unidade
`apps/desktop/src/main/window.ts` (`createMainWindow`) e `apps/desktop/src/main/security.ts` (`hardenSession`). Já existem
`window.test.ts` (só visibilidade) e `security.test.ts` (4 testes, de outro ciclo). Teste com `BrowserWindow`/`Session` falsos:
`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity`, preload esperado, `devTools` por modo;
`setPermissionRequestHandler`/`setPermissionCheckHandler` negam tudo; `webRequest` cancela rede externa e deixa `app://`. O teste
deve falhar se alguém desligar `sandbox` ou `contextIsolation`. Só testes: não altere `window.ts`/`security.ts` (o lead-frontend
pode estar mexendo na navegação; se precisar de uma costura de teste, peça no relatório).

### 4. QA-122 (MEDIA): binário do hook fixado nos testes de integração do desktop (P-323)
`apps/desktop/src/main/ingest/test-support.ts:13` aponta `packages/hooks/native/target/release/escritorio-hook.exe`, que outro
lead recompila no meio da rodada (7 testes viraram vermelhos). Faça um `globalSetup` do Vitest (`apps/desktop/vitest.config.ts`)
que copia, uma vez por execução, os executáveis do hook (`escritorio-hook*.exe`) e o `escritorio-hook.json` ao lado (SEC-020)
para uma pasta temporária, confere os hashes contra a origem no momento da cópia, e exporta o caminho (variável de ambiente
`ESCRITORIO_TEST_PINNED_HOOK_DIR`, lida por um helper `pinnedHookBinDir()` em `apps/desktop/src/main/ingest/test-support.ts`);
apague a pasta no teardown. Troque os usos em `ingest/test-support.ts`, `ingest/race.test.ts`, `ingest/worker.test.ts`,
`ingest/data-acl.test.ts` e `ipc/e2e/runtime.e2e.test.ts` (só a constante do exe). **Não** edite
`hooks-config/hooks-config.test.ts` (outra frente): o lead troca a linha 26 dele para o helper depois. Sem exe na origem: os
testes que dependem dele falham com mensagem clara (como hoje), não pulam em silêncio.

### 5. QA-214 (MEDIA, parte da ingestão): `ingest` ficou `stopped` por 45 s sob carga
Uma vez, numa suíte E2E pesada, o estado da ingestão ficou `stopped` por 45 s (não reproduziu isolado). Investigue a partida e o
reinício do worker (`apps/desktop/src/main/ingest/service.ts`, `engine.ts`, `worker/entry.ts`: orçamento de 3 reinícios por
minuto, `worker_crashed`, prazos de `init`). Entregue: (a) a causa provável com evidência (ex.: prazo de `init` curto demais sob
carga, reinícios esgotados por partidas lentas, backoff que segura 45 s); (b) a correção se for clara (prazo maior, partida lenta
não conta como queda, novo reinício depois do backoff) com teste de relógio falso; (c) um log sem dados do tempo de partida
(`[ingest] worker_ready +Nms`). Se criar código novo de `lastErrorCode`, liste-o no relatório (outra frente põe a lista no
contrato).

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/hooks typecheck lint test` limpos; `pnpm --filter @escritorio/desktop typecheck lint` limpos.
- [ ] Os arquivos de teste tocados passam: `pnpm --filter @escritorio/desktop exec vitest run src/main/ingest src/main/secrets
      src/main/window.test.ts src/main/security.test.ts src/main/ipc/e2e --maxWorkers=2`.
- [ ] Cobertura (números no relatório): `installer.ts`, `backup.ts`, `mask.ts`, `api-key-store.ts` ≥ 90 % linhas e ramos.
      Sem instalar nada: use um config fora do repositório como o da QA
      (`docs/qa/evidencias/2026-10-28/o3-qa-01.1/cobertura-cov.config.mjs`, provider por caminho absoluto do `.pnpm`), copiado
      para o seu scratchpad.
- [ ] Cada achado tem teste que falharia no código de antes (QA-115: mostre que desligar `sandbox` derruba o teste).

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/src/**/*.test.ts` (e arquivos de apoio de teste novos em `packages/hooks/src/`),
  `apps/desktop/src/main/secrets/**/*.test.ts`, `apps/desktop/src/main/window.test.ts`, `apps/desktop/src/main/security.test.ts`,
  `apps/desktop/vitest.config.ts`, arquivos novos de apoio de teste em `apps/desktop/src/testing/`, `apps/desktop/src/main/ingest/**`,
  `apps/desktop/src/main/ipc/e2e/runtime.e2e.test.ts` (só a constante/uso do exe).
- Não pode alterar: código de produto de `packages/hooks/src` (só testes), `apps/desktop/src/main/{window,security,csp,
  app-protocol,protocol-handler,navigation,index}.ts`, `apps/desktop/src/main/{control,ipc,hooks-config}/**` (exceto o arquivo de
  e2e citado), `apps/desktop/src/session-host/**`, `packages/{contracts,core,db}/**`, `apps/web/**`, `tests/**`, `docs/**` (o
  relatório é a exceção), `~/.claude/**`. **Nunca** o `settings.json` real: o instalador só roda contra pastas temporárias.

## Entradas
- `packages/hooks/src/{installer,backup,mask}.ts` e os testes vizinhos.
- `apps/desktop/src/main/secrets/{api-key-store,ports,electron-compat}.ts`.
- `apps/desktop/src/main/{window,security}.ts` e testes.
- `apps/desktop/src/main/ingest/**`, `apps/desktop/vitest.config.ts`.

## Restrições
- Node 24, TypeScript estrito, Vitest 5. Testes com `--maxWorkers=2` e só do seu escopo (o usuário está usando o PC; outros 4
  leads em paralelo).
- **Não rode build** (`pnpm build`, `tsdown`, `cargo build`, `build:native*`): use o exe que já está em `target/release`. Não abra
  o Electron nem o smoke. Processos filhos com `windowsHide: true`. Sem `pnpm install`/`add`. Sem commit.
- Modelo: sonnet.

## Fora de escopo
- Mudar o contrato IPC, os handlers, o controle, o host de sessões.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O3-CORR-2.3-backend-dados-cache.md` e retorne o resumo no formato do
protocolo (STATUS, O que foi feito, Arquivos, Verificação, Desvios, Pendências).
