# Pedidos da O2-BE-03b (lead-backend #4) — arquivos e contratos de outras áreas

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado por mim; o techlead roteia ao dono.
Autor: backend-async-integracoes (frente .3). Estado verificado em 2026-10-28.

## 1. lead-infra — entrada `control-server` em `apps/desktop/tsdown.config.ts`

| O quê | Por quê | Proposta |
|---|---|---|
| Nova entrada `control-server` no build do **main**: `src/main/control/host/utility-entry.ts` → `dist/main/control-server.mjs` (ESM, `electron` fora do bundle) | O `utilityProcess` do controle executa esse arquivo (`CONTROL_ENTRY_FILE = 'control-server.mjs'` em `control/index.ts`, caminho `path.join(import.meta.dirname, 'control-server.mjs')`, isto é `dist/main/`). Hoje o tsdown só gera `dist/main/index.mjs` e `dist/preload/index.cjs` | Trecho abaixo |

**Estado atual do `tsdown.config.ts`** (lido agora): a config `main` tem `entry: { index: 'src/main/index.ts' }`, `outDir: 'dist/main'`, `format: 'esm'` e `deps: { neverBundle: ['electron', ...NATIVE_MODULES], alwaysBundle: [/^@escritorio\//], onlyBundle: BUNDLED_PACKAGES }`.

**Trecho exato** (uma linha a mais na entrada do `main`; reaproveita `format`, `deps`, `target` e `shared`, e `neverBundle` já contém `'electron'`):

```ts
  {
    ...shared,
    name: 'main',
    entry: {
      index: 'src/main/index.ts',
      // Utility process of the agent control channel (O2-BE-03b): dist/main/control-server.mjs.
      'control-server': 'src/main/control/host/utility-entry.ts',
    },
    outDir: 'dist/main',
    format: 'esm',
    deps: { /* inalterado */ },
  },
```

Por que na **mesma** config e não numa terceira: as duas saídas vão para `dist/main` e `clean: true` apagaria a saída da outra se fossem configs separadas com o mesmo `outDir`. Com uma config só, o tsdown pode extrair chunks compartilhados (ex.: `zod`) para `dist/main/`; o `utility-entry` só importa `electron` como `import type`, então `neverBundle: ['electron']` não é exercitado, mas deve ficar (se o `failOnWarn` reclamar de chunk compartilhado, a alternativa é uma config `control-server` com `outDir: 'dist/main'` e `clean: false`, declarada **depois** da `main`).

Conferir também: (a) o empacotamento (electron-builder `files`) precisa incluir `dist/main/*.mjs` inteiro (não só `index.mjs`); (b) o `utilityProcess.fork` lê o arquivo de dentro do `app.asar` normalmente (Electron suporta); (c) o `failOnWarn` do tsdown com a segunda entrada — rodar `pnpm --filter @escritorio/desktop build` uma vez.

**O que acontece hoje sem a entrada** (confirmado em `control/api/electron-transport.ts`): em `launch()`, depois do `prepare()` (pastas, SID, chave) e antes do `fork`, `fileExists(entryPath)` é falso → `fail('control_entry_missing')` → evento de transporte `failed` com esse código → `ControlApi` põe `server = 'down'`, rejeita comandos pendentes com `control_unavailable`, emite o aviso `server_down` com `code: 'control_entry_missing'` e `registerControl` registra `console.warn('[control] server down (control_entry_missing)')`. O app segue funcionando sem controle; nenhum processo é criado e nenhuma chave vaza. Não há reinício (não é saída de processo).

## 2. contratos (`packages/contracts`, dono: lead-backend #1)

### 2.1 `ControlNotice` (avisos do controle)
Hoje é tipo local em `apps/desktop/src/main/control/api/control-api.ts` (marcado `TODO(contrato)`). Lista exata (saída do `grep -rn "TODO(contrato)" apps/desktop/src/main`):

| Local | O quê |
|---|---|
| `control-api.ts:66` | `ControlNotice` (união discriminada por `kind`) e `ControlNoticeKind` |
| `control-api.ts:150` | `USER_ACTION_REDACT_VERSION` (ver 2.2) |

Forma atual (a ser promovida a schema zod estrito em `@escritorio/contracts`, junto de `MessageStatusPayloadSchema`):

```ts
type ControlNotice =
  | { kind: 'pause_auto_released'; target: AgentTarget; at: string; message: string }
  | { kind: 'pipe_in_use' | 'acl_not_applied' | 'key_restored' | 'state_quarantined' | 'server_restarted'; at: string; message: string }
  | { kind: 'server_down'; at: string; code: string | null; message: string };
```

- `at`: `UtcTimestampSchema`; `message`: texto PT-BR constante (`NOTICE_MESSAGES`, nunca interpolado com dados), máx. 200 caracteres.
- `code` (só `server_down`): `^[A-Za-z0-9_.:-]{1,64}$` (ex.: `control_entry_missing`, `exit_1`, `restart_limit`, `init_invalid`).
- `target` de `pause_auto_released`: `{ sessionId: SessionIdSchema, agentId: AgentIdSchema.nullable() }`.
- Proposta: `ControlNoticeSchema` em `packages/contracts/src/ipc.ts` + canal de push `control:notice` no preload (O2-BE-03c). Quando existir, `control-api.ts` passa a importar o tipo e apaga o local.

### 2.2 Campos do `UserActionEvent` preenchidos com constante
O `UserActionEventSchema` herda o `baseShape` dos eventos observados. A camada de controle não tem fonte natural para dois campos obrigatórios:

| Campo | Valor que a API emite hoje | Por quê | Proposta |
|---|---|---|---|
| `redact_version` (obrigatório, 1..64) | `'control-api-no-text-v1'` | O evento `user_action` nunca carrega texto livre (só ids, códigos e SHA-256 da mensagem), então nada passa por `redact`; a constante diz isso | Aceitar o valor reservado ou definir no contrato `USER_ACTION_REDACT_VERSION = 'none'`/`'n/a'`; trocar a constante local por ela |
| `project_dir` (obrigatório, `string \| null`) | `null` | O controle não conhece a pasta do projeto | O ingestor/trilha (O2-BE-03c) preenche por junção com a sessão; o contrato pode tornar o campo opcional só para `user_action` |

Os demais campos vêm de fonte real: `event_id` (UUIDv7), `schema_version` (`EVENT_SCHEMA_VERSION`), `source: 'app'`, `session_id`, `agent_id` (ausente no principal), `tool_use_id` (entrega), `ts`, `payload` (`{ message_id }` ou `{ error: <código> }`), `confirmation` (padrão `'none'`), `content_sha256` (hash do texto digitado, nunca o texto). `agent_type`, `parent_agent_id`, `usage`, etc. não são preenchidos.

### 2.3 Erro `queue_full` em `enqueueMessage` (proposta da frente .2)
| O quê | Por quê | Proposta |
|---|---|---|
| Acrescentar `queue_full` ao conjunto de erros de `enqueueMessage` (contrato IPC e `ControlState`) **antes** da O2-BE-03c | Nada no domínio limita a fila. O limite real hoje é o rate limit do main (10 mensagens/min por agente). Acima de ~9 500 mensagens `queued` + terminais o `state.json` passa do teto do schema (10 000) e na próxima partida iria para quarentena, perdendo as paradas persistidas (relatório O2-BE-03b.2, "Pendências") | `queue_full` quando o alvo já tem **100** mensagens `queued` ou a soma de todos os alvos passa de **1 000**. A frente .2 aplica no `ControlState.enqueueMessage` (retorno `{ok:false,error:'queue_full'}`); a API (`ControlApiErrorCode`) mapeia para `CONFLICT`/`RATE_LIMITED` com texto "A fila de mensagens deste agente está cheia." |

## 3. instalador (O1/O4, dono: lead-infra / instalador de hooks)

| O quê | Por quê | Proposta |
|---|---|---|
| `allowed_server_images` em `escritorio-hook.json` tem de conter a imagem do `utilityProcess` | O `escritorio-hook-ctl.exe` autentica o servidor do pipe: dono do pipe, **imagem do processo** na allowlist, SID, HMAC (`hook-common/src/config.rs`; padrão da lista = `[]`, "o `ctl` não autentica ninguém", ou seja fica sempre em silêncio e o controle nunca atua). Em produção o servidor é o `utilityProcess` do Electron, que roda o **mesmo executável do app** (`<pasta de instalação>\Escritorio.exe`, conforme o `productName` de `apps/desktop/package.json`) | O instalador grava `"allowed_server_images": ["<caminho absoluto do exe do app empacotado>"]` (máx. `MAX_ALLOWED_IMAGES`; caminho absoluto, validado por `abs_path`). Atualização do app muda o caminho em MSIX/versões: regravar o JSON (e o SHA-256 registrado) a cada instalação/atualização. Em desenvolvimento (`electron .`), o servidor é `node_modules\electron\dist\electron.exe`: o `status`/`verify` do instalador deve avisar que o controle só funciona se a imagem corresponde |

Sem isso o controle fica inerte no app empacotado, sem erro visível: o hook sai em silêncio. Sugestão de verificação no `verify` do instalador: abrir o pipe e confirmar `aclApplied`/imagem (ou ler `getState().server === 'up'` e comparar a imagem do dono do pipe com a lista).

## 4. O2-BE-03c — quem chama `targetEnded` e a regra nova

| O quê | Por quê | Proposta |
|---|---|---|
| O **ingestor** (O2-BE-03c) chama `controlApi.targetEnded({ sessionId, agentId })` ao ver os eventos `SubagentStop` (com `agent_id`) e `SessionEnd` (`agentId: null`) | Sem a chamada, paradas e mensagens `queued` de alvos que já terminaram ficam para sempre no `state.json` (e uma parada de agente morto seguiria negando se o id fosse reaproveitado) | Registrar no ingestor, depois de persistir o evento: `SubagentStop` → `targetEnded({sessionId, agentId})`; `SessionEnd` → `targetEnded({sessionId, agentId: null})`. Idempotente (chamar duas vezes devolve `failedMessageIds: []`) |
| **Regra implementada nesta tarefa** (`service/control-service.ts`) | `ControlState.targetEnded` age só no alvo exato; sem regra, o fim da sessão deixava os subagentes com parada e fila | `targetEnded` com `agentId === null` (o agente principal terminou = a sessão terminou) chama `ControlState.sessionEnded(sessionId)`: encerra com `session_ended` o principal e **todos** os subagentes da sessão (paradas, pausas, fila), cancela os timers de pausa deles, libera com `none` as chamadas retidas, persiste e devolve em `failedMessageIds` todas as mensagens falhadas da sessão, em ordem de criação. Com `agentId` preenchido continua no alvo exato (motivo `agent_ended`). Outras sessões não são tocadas |
| Falha de uma mensagem vira status | O renderer precisa saber que a mensagem não chegou | A `ControlApi.targetEnded` já emite `message_status` (`failed`, motivo `session_ended`/`agent_ended`) para cada id devolvido; a O2-BE-03c só repassa ao renderer |
