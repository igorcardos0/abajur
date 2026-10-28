# Relatório O2-BE-03d — Ajustes do controle e hardening do main

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-BE-03d | Lead: lead-backend #7 | Data: 2026-10-28

Ressalvas: três pontos dependem de outras áreas: o campo `complete` no contrato para a UI não oferecer settings
incompletos, a UI de "corrigir ACL" e o `additionalArguments` do `perfHook` em `window.ts` (infra). Pedidos em
`docs/techlead/pedidos/O2-BE-03d.md`.

## Delegações
| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| backend-dados-cache | .1 `queue_full`, parada de sessão em lote, `truncated` restritivo | opus | CONCLUIDO_COM_RESSALVAS |
| backend-api | .2 rótulo `NO_READ_UP` da `ctl.key`, token do `utilityProcess`, SR-012 | opus | CONCLUIDO_COM_RESSALVAS |
| backend-async-integracoes | .3 watchdog 8 s (SR-047), allowlist do `openExternal` (SR-081) | sonnet | CONCLUIDO_COM_RESSALVAS |

Briefings: `docs/techlead/tarefas/O2-BE-03d._comum.md`, `O2-BE-03d.{1,2,3}-*.md`. Relatórios:
`docs/techlead/relatorios/O2-BE-03d.{1,2,3}-*.md`. As três frentes rodaram em paralelo, com escopos disjuntos.

## Itens do briefing → onde e como foram provados
| # | Item | Quem | Arquivos | Teste que reproduz |
|---|---|---|---|---|
| 1 | 20 testes de `control/**` com `config-absent` | lead (correção) | `control/testing/hook-ctl.ts`: `--features test-args` em `%TEMP%\escritorio-ctl-target-test-args` | Os 20 testes do exe real passam (antes: 20 falhas com `config-absent`) |
| 2 | Tipos do contrato v1.2 | lead (correção) | `control/api/control-api.ts` (`ControlNotice`, `ControlNoticeKind`, `USER_ACTION_REDACT_VERSION` do contrato; todo aviso passa pelo `ControlNoticeSchema` antes de sair), `control/domain/control-state.ts` (`MessageStatus`/`MessageFailure` derivados dos schemas) | `tsc` (o vínculo é de tipo) e os testes da API |
| 3 | `queue_full` | .1 | `shared/ports.ts` (100 por alvo, 1 000 no total), domínio, host, API → `QUEUE_FULL` 429 | Unit e propriedade; mutação sem o teto → 7 falhas |
| 4 | Parada em lote | .1 + lead | `ControlApi.stopSession` → comando → domínio (parada de sessão persistida, `persisted-state` v2 lê o v1); `ipc/handlers-control.ts` faz 1 chamada; `ipc/handlers-data.ts` (lead) mostra os alvos da sessão parada como `stopped` no `getControlState` | `ipc/handlers-control-stop.test.ts` (40 agentes → `stopped`, 1 chamada, 41 pushes); exe real 3c (agente nunca visto → `deny`, também depois de reiniciar o serviço) |
| 5 | `truncated` → estado mais restritivo | .1 | Domínio e serviço (parada → `deny`; pausa → segura; senão `none`; nunca entrega mensagem) | Exe real 3b: 1,2 MB com `agent_id` forjado e principal parado → `deny`; sem o ramo → 16 falhas + 3b |
| 6 | `NO_READ_UP` e integridade | .2 | `control/key/key-security.ts` (dono, DACL, `S:(ML;;NWNR;;;ME)`, leitura de volta, falha fechada), `control/host/token-check.ts` + `utility-entry.ts` (`EXIT_TOKEN_REFUSED`, porta escrita pelo lead) | Processo Low não lê a chave rotulada (lê a sem rótulo); Node em Low recusado; `escritorio-hook-ctl.exe` real autentica com a chave rotulada (`ctl-key.exe.test.ts`) |
| 7 | SR-047 em 8 s | .3 | `ingest/constants.ts` (`BATCH_JOB_LIMIT_MS`, `DB_BUSY_TIMEOUT_MS`) | `ingest/watchdog.test.ts`: invariante, PRAGMA real, lote travado vivo aos 5,5 s e encerrado entre 8 e 10,5 s, falha fechada só com metadados e a ingestão continua |
| 8 | SR-012 | .2 | `secrets/{data-acl,win-security}.ts`, chamadas em `ingest/{service,engine}.ts` e `secrets/api-key-store.ts` | `icacls /grant *S-1-5-32-545:R` → `broad`; pasta protegida sem as 4 ACEs amplas; `escritorio-hook.exe observe` real grava no spool protegido |
| 9 | SR-081 | .3 | `ipc/external-allowlist.ts` (padrão `code.claude.com`, lista vazia nega tudo, IP e porta não padrão negados, `xn--` só idêntico), `ipc/handlers-settings.ts` | `ipc/external-allowlist.test.ts`: 72 URLs maliciosas pelo handler real, 100 % negadas, `shell.openExternal` = 0 |
| + | Pré-voo do projeto (acréscimo do techlead, MÉDIA) | lead (correção) | `ipc/folders.ts` | `folders.test.ts` (+6) e `handlers.test.ts` (+2, diálogo C4) |
| + | `escritorioShell.perfHook` (acréscimo do techlead, P-1) | lead | `src/preload/shell-info.ts`, `src/preload/index.ts` | `src/preload/shell-info.test.ts` (4) |

## Decisões L-07 e SR-103 (opção recomendada pelo threat model)
- **L-07: o texto das mensagens do usuário continua não persistido**; a trilha guarda só o SHA-256 e a UI mostra
  "Mensagem enviada" e o status depois de recarregar. Motivo: o threat model minimiza texto livre fora do redact (LG-02,
  SR-065/SR-066) e o `user_action` do controle é `control-api-no-text-v1`. Persistir exigiria passar o texto pelo
  redact e por retenção própria, sem ganho de segurança. Sem mudança de código.
- **SR-103: "precisa de você" de sessão externa só com sessão confirmada** (`externalNeedsYou: 'confirmed_only'`, o
  padrão atual). É o texto do SR-103 e do LG-08: um evento que existe só no spool não gera essa notificação. Sem
  mudança de código.
- **SR-047: 8 s** (decisão do techlead), registrado em `constants.ts`, no teste e no pedido ao lead-seguranca.

## Revisão
- Checklist universal (PROTOCOLO §7): 9/9.
  - Escopo: cada sub ficou no seu. O `git status` mostra também `scripts/**`, `tsdown.config.ts`, `index.ts`, `env.ts`,
    `app-identity`, `second-instance`, `smoke-*` e `stage-hooks`, que são da frente de infra em paralelo, não desta.
  - Saí do escopo inicial em `ipc/handlers-control.ts`, `handlers-settings.ts`, `handlers-data.ts`, `types.ts`,
    `test-support.ts` e `handlers.test.ts`. Sem isso os itens 4 e 9 não fecham (o `stopSession` e o `openExternal`
    moram no IPC). As mudanças são mínimas. `folders.ts` e `src/preload` entraram por instrução do techlead.
- Checklist da área (adaptado, sem HTTP/OpenAPI/Redis):
  - validação em toda fronteira: avisos validados pelo schema do contrato, comando `stopSession` com zod;
  - falha fechada: chave sem rótulo, token recusado, allowlist vazia, chave de settings desconhecida, truncada;
  - processos filhos com `windowsHide`, caminho absoluto do `System32`, dados por variável de ambiente e nunca
    interpolados no script (conferido em `key-security.ts`, `token-check.ts` e `win-security.ts`), timeout;
  - estado persistido e versionado: `state.json` v2 lê o v1;
  - logs só com códigos.
- Pontos dos subs aceitos: a `ctl.key` mantém a DACL só do usuário (menor privilégio; o cliente aceita SYSTEM e
  Administrators); o dono é forçado ao usuário; porta explícita negada no SR-081; `busy_timeout` espelhado (importar
  `@escritorio/db` em `constants.ts` levaria o SQLite nativo ao main), travado por teste contra o PRAGMA real.

## Correções feitas pelo lead
1. `control/testing/hook-ctl.ts`: build do exe com `--features test-args` (SEC-020), num diretório próprio.
2. `control/api/control-api.ts` e `control/domain/control-state.ts`: tipos do contrato v1.2; aviso validado antes
   de sair.
3. `control/host/port-protocol.ts`: porta `EXIT_TOKEN_REFUSED = 5` em `NO_RESTART_EXIT_CODES` (antes do disparo).
4. `ipc/folders.ts` (achado MÉDIO do techlead):
   - `apiKeyHelper`, `statusLine`, `awsAuthRefresh`, `awsCredentialExport`, `otelHeadersHelper`, `gcpAuthRefresh`,
     `fileSuggestion`, `subagentStatusLine`, `policyHelper`, `processWrapper`, `sandbox`, plugins/marketplaces e
     demais chaves executáveis da doc oficial (`code.claude.com/docs/en/settings-reference`, lida em 2026-10-28)
     aparecem mascaradas no pré-voo e no diálogo C4;
   - `command`/`commands`/`*Helper` aninhados também aparecem, e a linha de cada MCP (command + args, ou url, e
     `headersHelper`) também;
   - chave de topo desconhecida, `*Helper` não documentado ou linha executável cortada marcam a inspeção como
     incompleta. O valor da chave desconhecida nunca é mostrado. O `createHostedSession` recusa carregar
     (`FOLDER_NOT_ALLOWED`) antes do diálogo;
   - limite do contrato: o veredito fica num `WeakSet` no main e as linhas vão na lista `hooks` (pedido 1.1/1.2).
5. `ipc/handlers.test.ts`: allowlist explícita no caso `openExternal` (falha fechada do SR-081); expectativa do
   `inspectProjectFolder` com as linhas MCP; teste do `getControlState` com sessão parada.
6. `ipc/handlers-data.ts`: alvos de uma sessão parada aparecem `stopped` no `getControlState` (pedido da .1).
7. `ipc/types.ts`: comentário de `externalHostAllowlist` alinhado à falha fechada.
8. `ingest/watchdog.test.ts`: o helper `eventsIn` falhava às vezes com "no such table: events" quando lia o banco
   antes das migrations. Agora conta 0 e segue consultando. Depois disso, 3 rodadas seguidas passaram.
9. `src/preload/shell-info.ts`: `perfHook` (pedido O2-FE-02 P-1) a partir de `--escritorio-perf=1`, e
   `perfAdditionalArguments(env)` para o main (`ESCRITORIO_PERF=1` exato).

## Evidências finais (rodadas pelo lead, com as três frentes juntas)
- `pnpm --filter @escritorio/desktop typecheck` → 0.
- `pnpm --filter @escritorio/desktop lint` → 0 (`eslint . --max-warnings 0`).
- `pnpm --filter @escritorio/desktop test -- --maxWorkers=4` → **92 arquivos, 1 546 passam, 0 falhas**, 2 pulados:
  o benchmark de latência opt-in (`ESCRITORIO_CTL_BENCH=1`) e o `electron-db` com Electron real, ambos já pulados antes.
- `vitest run src/main/ingest src/main/control/key src/main/control/host` 3× seguidas → 134/134 nas três.
- Tempos de partida medidos pela .2: guard de ACL 66–85 ms, conferência da chave 23–32 ms, token check ~390 ms no
  utility (a frio ~1,3 s, em paralelo com a janela).

## Contratos publicados/alterados
- Nenhum schema de `packages/contracts` mudou. Pedidos de v1.3 e de texto (`ipc.md` L-20, `controle-pipe.md`
  §4/§5) em `docs/techlead/pedidos/O2-BE-03d.md` §1.
- Superfície interna nova: `ControlApi.stopSession`, `ControlStateView.stoppedSessions`, erro `queue_full`,
  `EXIT_TOKEN_REFUSED`, `secrets/data-acl.ts` (`getDataAclFindings`), `ipc/external-allowlist.ts`,
  `preload/shell-info.ts`.

## Adendo — correção MÉDIA da revisão do commit fc4291f (`ipc/folders.ts`)
- 16 chaves cujo valor é programa, caminho/glob, URL/host ou fonte de marketplace/MCP saíram de `DATA_SETTING_KEYS`
  para `EXECUTABLE_SETTING_KEYS` (doc oficial revista: `settings-reference`): `diffTool`, `autoMemoryDirectory`,
  `plansDirectory`, `claudeMd`, `claudeMdExcludes`, `prUrlTemplate`, `sshHostAllowlist`, `allowedHttpHookUrls`,
  `allowedMcpServers`, `deniedMcpServers`, `blockedMarketplaces`, `strictKnownMarketplaces`,
  `pluginSuggestionMarketplaces`, `modelOverrides`, `autoMode`, `attribution`.
- Regra geral: toda chave de dados com alguma folha string aparece inteira e mascarada no C4. Só booleanos, números
  e null ficam de fora. Valor fundo ou grande demais conta como "tem string", e a linha cortada falha fechada.
  `permissions.*` que não sejam `allow`/`ask`/`deny`/`defaultMode` também aparecem (`additionalDirectories`).
- Testes: um por chave movida (16, `it.each`), mais mascaramento, regra geral e `permissions.additionalDirectories`.
  Com o `folders.ts` anterior, 21 falham.
- `pnpm --filter @escritorio/desktop lint typecheck test`:
  - lint e typecheck → 0;
  - test → 90 arquivos, **1 565 passam, 0 falhas**, 2 pulados.
  - Numa rodada anterior, o RNF-02 do `runtime.e2e` passou do limite por CPU disputada com outras frentes. Rodado
    sozinho deu p95 85 ms, e a suíte inteira passou em seguida.

## Pendências, riscos e dependências de outras áreas
- **Contrato/UI:** a UI ainda oferece "usar settings do projeto" numa inspeção incompleta. O main recusa, então não
  há risco, só um erro tardio. Faltam também a UI de "corrigir ACL" e os textos de `token_refused`/`key_*`.
- **Infra:** ligar `perfAdditionalArguments` no `window.ts`. Sem isso, `perfHook` fica sempre `false`.
- **Produto:** links de agente para fora de `code.claude.com` passam a dar "copiar link". Ampliar a lista é decisão
  do techlead.
- **Riscos:**
  - um build antigo põe o `state.json` v2 em quarentena (as paradas se perdem no downgrade);
  - o AppContainer só foi testado com checador injetado (não há como criar um token AppContainer no teste);
  - o dono da chave não é relido na carga (o `icacls` não mostra o dono). O cliente Rust recusa sozinho, e toda
    escrita confere.
- A lista de chaves do `settings.json` envelhece com o Claude Code. Uma chave nova cai em "incompleta" (falha
  fechada) até alguém atualizar `DATA_SETTING_KEYS`/`EXECUTABLE_SETTING_KEYS`.
- Sem commit (o techlead faz). Nada em `~/.claude`; nenhuma janela aberta; nenhuma dependência nova.
