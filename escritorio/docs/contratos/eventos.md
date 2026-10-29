# Contrato de eventos normalizados (`@escritorio/contracts`)

| Versão | Data | Dono | Código |
|---|---|---|---|
| 1.3.2 (`schema_version: 1`) | 2026-10-28 | lead-backend (backend-async-integracoes, USO-01.1; 1.3.1: backend-api, O3-CORR-2.2; 1.3: backend-async-integracoes, O2-BE-03e.2) | `packages/contracts/src/events.ts`, `normalize.ts`, `ids.ts`, `json.ts`, `agents.ts` |

## Changelog
- **1.3.3 (2026-10-28, lead-backend #2, USO-04, USO-08, C-17, C-18)** — mudança compatível (o `schema_version` continua
  `1`; nenhum campo estrutural novo; `dedupKey` não mudou):
  - **`prompt` de origem `sdk`** (novo produtor, `normalizeSdkUserPrompt`, exportado de `@escritorio/contracts`): o host
    da sessão hospedada registra cada prompt do usuário que entrega ao SDK (o `/techlead <descrição>` inicial e as
    mensagens do compositor), thread principal, `payload: { prompt }` (a chave do `UserPromptSubmit`), logo depois do
    `session_start` da sessão. Sem ele, sem os hooks, o TechLead virava "Visitante", a sessão ficava sem título e as
    métricas chamavam o TechLead de "Agente principal". Dedup: `event|<event_id>` (como o do hook; com hooks também
    rodando, a sessão hospedada tem os dois, o que não muda nenhuma métrica).
  - **`session_end.payload.error_code`** (opcional, código em SCREAMING_SNAKE_CASE): `AUTH_REQUIRED` quando o Claude Code
    da sessão não tem login ou recusou a chave (USO-08). O `payload` continua sem conteúdo da sessão.
  - **`tool_start`/`question` do SDK: `payload.tool_input`** (C-18): a entrada do `tool_use` sai de `block.input` para
    `tool_input`, a chave do `PreToolUse` que os consumidores leem (a descrição e o briefing de uma chamada `Agent`, o
    comando de um `Bash`); o `block` fica com `type`, `id` e `name`. Movido, não copiado.
  - **`spawned_agent_id` no resultado da chamada `Agent` do SDK** (C-18): quando o `agent_start` (`task_started`) do
    subagente chega, o `tool_end`/`tool_error` da chamada que o lançou ganha `spawned_agent_id`, como o `PostToolUse` dos
    hooks. O painel do lead acha a tarefa dele.
  - **`session_start` do SDK: `payload.host_session`** (C-17): o primeiro `session_start` da sessão hospedada leva
    `{ hosted_session_id, access, permission_mode, project_settings_loaded }`, o que o main precisa para dizer o modo de
    uma sessão encerrada depois de reabrir o app (`getHostedSessionInfo`). Nada sensível (ids e enums).
- **1.3.2 (2026-10-28, backend-async-integracoes, USO-01.1)** — só documentação e um arquivo novo dos hooks; nenhum schema de
  evento mudou (o `schema_version` continua `1`):
  - **Pasta do spool** (seção "Arquivos do spool"): `%USERPROFILE%\.abajur\spool\<AAAA-MM-DD>\`. O MSIX do Claude Desktop
    virtualiza os arquivos que os hooks criam no `%LOCALAPPDATA%` (mesmo com a pasta real já existente), e a linha sumia.
    O app ainda lê `%LOCALAPPDATA%\Escritorio\spool` e o spool que ficou no LocalCache dos pacotes (frente USO-01.2).
  - **Diagnóstico dos hooks** (seção nova): o hook nunca mais descarta em silêncio; cada falha deixa uma linha só com
    metadados em `%USERPROFILE%\.abajur\diag\<hook>.jsonl`, que o app lê para a tela de Hooks (`HooksStatus.failures`).
- **1.3.1 (2026-10-28, backend-api, O3-CORR-2.2, QA-102)** — só documentação e um registro local; nenhum schema de evento
  mudou (o `schema_version` continua `1`):
  - **Trilha das 16 ações** (`user_action`, RF-21/SR-040): o main grava também as ações da camada IPC (cartões, sessões
    hospedadas, modo de permissão, hooks, chave, apagar projeto), com `redact_version = USER_ACTION_REDACT_VERSION`. Ver a
    tabela em `docs/contratos/ipc.md` ("Trilha").
  - **Trilha fora de `events`** (seção nova): as ações sem sessão vão para `<dataDir>/audit/app-actions.jsonl`.
- **1.3 (2026-10-28, backend-async-integracoes, O2-BE-03e.2, achado P-7)** — mudança compatível (o `schema_version`
  continua `1`; nenhum schema mudou, `dedupKey` não mudou):
  - **`session_end` de origem `sdk`** (novo produtor): o stream do SDK não tem mensagem de fim de sessão, então o host da
    sessão hospedada gera o evento com `normalizeSdkSessionEnd` (novo, exportado de `@escritorio/contracts`, junto com
    `SDK_SESSION_END_REASONS`) quando a sessão termina, e o manager do main gera o mesmo evento como reserva quando o
    processo do host some sem tê-lo enviado. `payload` = só `{ reason }` (ver "Stream do SDK"). Antes disso uma sessão
    hospedada parada continuava `active` no banco (o `statusOf` do ingestor só muda o status por evento).
- **1.2 (2026-10-28, backend-api, O2-BE-03c.1)** — só documentação (o `schema_version` continua `1`; nenhum schema mudou),
  conforme o pedido `docs/techlead/pedidos/O1-BE-02b.md` §2:
  - **Arquivos do spool**: pasta do dia, nome do arquivo derivado da sessão, `unknown.jsonl` e **rotação** `-r<N>` a partir de
    64 MiB (seção "Arquivos do spool"). O ingestor lê todos os `*.jsonl` da pasta do dia.
  - **Exemplo de linha só com metadados com `meta`** (o hook grava em `meta` só os campos de formato válido, SR-064).
  - **`meta` só do nível 1 do prefixo** (lead-backend #6, pedido `O1-BE-02b.md` §5, SEC-007): numa linha `too_big` ou
    `invalid_json`, o hook extrai os campos estruturais só dos pares de nível 1 do **começo** do stdin, nunca da cauda; por
    isso `meta.tool_use_id` pode faltar num `too_big` (no payload real ele vem depois de um `tool_input` grande). Sem mudança
    de schema: todos os campos de `meta` já eram opcionais.
  - **`user_action` do controle**: `redact_version = USER_ACTION_REDACT_VERSION` (`'control-api-no-text-v1'`, exportado de
    `@escritorio/contracts` desde o IPC 1.2) e `project_dir: null`, que o ingestor preenche por junção com a sessão.
- **1.1 (2026-10-27, lead-backend, revisão da O0-BE-01)** — mudança compatível (o `schema_version` continua `1`):
  - **Linha de spool só com metadados** (`SpoolErrorLineSchema`, `AnySpoolLineSchema`): quando o stdin do hook não é JSON, não
    é objeto, passa do limite do hook ou o `redact` do hook falha, o hook grava `payload: null`, `payload_error`, `stdin_bytes`
    e, se conseguiu ler, `meta` com os campos estruturais. **Nunca** o conteúdo (SR-005, SR-061). O protótipo nativo do spike
    já grava essa forma (sem `meta`); antes ela era rejeitada como `INVALID_ENVELOPE`.
  - `normalizeSpoolLine` aceita as duas formas. Com `meta.session_id` + `meta.hook_event_name` válidos, a linha vira um evento
    normal cujo `payload` é só `{ payload_omitted: true, payload_error, stdin_bytes }`; sem eles, o resultado é o erro novo
    `SPOOL_PAYLOAD_ERROR` (o ingestor conta e põe em quarentena).
- **1.0 (2026-10-27)** — versão inicial (tarefa O0-BE-01.2), a partir dos payloads reais do spike (hooks: O0-BE-01.1; SDK e
  transcripts: O0-BE-01.2). Em relação à lista do briefing:
  - **`kind: "usage"` (novo)**: tokens de **uma mensagem do modelo**, vindos do stream do SDK ou do transcript. Os hooks não
    trazem tokens e nenhum outro `kind` corresponde a "uma mensagem do assistente sem ferramenta"; sem esse tipo as métricas de
    tokens por agente (RF-14) não teriam onde morar.
  - **`message_id` (novo, opcional)**: id da mensagem do modelo (`msg_…`) nos eventos `usage`. O SDK e o transcript repetem a
    mesma `usage` em cada frame/linha de um mesmo `message.id` (um por bloco de conteúdo, spike g7); a deduplicação usa esse id.
  - **`spawned_agent_id` (novo, opcional)**: id do agente lançado por uma chamada `Agent` (`tool_response.agentId` no
    `PostToolUse`; `task_id` no SDK). É estrutural (SR-064): liga filho → pai antes de o `redact` tocar o `tool_response`.
  - **`source: "app"`**: origem das ações do usuário (`kind: "user_action"`, RF-21). Elas não vêm do Claude Code: nascem no
    main do app e só ele pode gerá-las; separar a origem impede que uma linha de spool forjada se passe por ação do usuário.
  - Nomes de origem do threat model: SR-006/SR-049 citam `spool`, `control-http` e `sdk`. Aqui `hook` = linha de spool (o
    hook nativo é a única fonte de spool) e `control-http` **não existe** (REC-01 removeu o hook http; o controle por named pipe
    não gera eventos). O lead-seguranca deve ler `spool` como `hook` nesses dois requisitos.

## Visão geral
```
hook nativo ──(SpoolLine JSONL)──▶ normalizeSpoolLine ─┐
host do SDK ──(SDKMessage)───────▶ normalizeSdkMessage ─┤
            ──(canUseTool)───────▶ normalizeSdkPermissionRequest
            ──(options.hooks)────▶ normalizeHookPayload (source "sdk")
leitor de transcript ──(linha)───▶ normalizeTranscriptLine ─┤──▶ NormalizedEvent[] ──▶ redact (core, O1) ──▶ banco / IPC
main (ação do usuário) ──────────▶ UserActionEventSchema ───┘
```
- Os normalizadores são **puros** (sem I/O, sem relógio próprio): o horário de recebimento e o gerador de ids entram por `meta`.
- Entrada desconhecida devolve `{ ok: false, code }` (lista abaixo), **nunca** exceção. Entrada conhecida que não gera evento
  devolve `{ ok: true, events: [], skipped: "<motivo>" }` — o ingestor conta os dois casos (nada se perde em silêncio).
- O normalizador **não mascara nada**. Ele extrai e valida os campos estruturais antes do `redact` (SR-064); o `redact` roda
  depois, em `packages/core` (O1), sobre `target` e `payload`.
- Convenção do pacote: imports relativos com extensão `.ts` e só sintaxe apagável (`allowImportingTsExtensions`,
  `erasableSyntaxOnly`). `packages/contracts/src/index.ts` roda direto no Node 24 (type stripping), no Vitest, no Next
  (`transpilePackages`) e no tsdown.

## Envelope do spool (`SpoolLineSchema`, estrito)
Uma linha JSON por evento, gravada pelo hook nativo de observação (o mesmo formato usado pelo backend-async-integracoes).

| Campo | Tipo | Regra |
|---|---|---|
| `schema_version` | `1` | literal |
| `event_id` | UUIDv7 | gerado no hook, na hora da captura; nunca derivado do conteúdo |
| `spool_ts` | ISO 8601 UTC com `Z` | horário de captura (o payload do hook não tem horário) |
| `source` | `"hook"` | literal |
| `redact_version` | string 1–64 | versão das regras aplicadas no hook (REC-06) |
| `project_dir` | string \| `null` | `CLAUDE_PROJECT_DIR` do hook, se houver |
| `payload` | objeto JSON | stdin do hook **depois** do `redact` do hook; tolerante a campos novos |

Campos a mais no envelope são rejeitados (`INVALID_ENVELOPE`). Dentro de `payload`, chaves `__proto__`, `constructor` e
`prototype` são descartadas e o conteúdo é copiado para objetos novos (SR-042; profundidade máxima 64).

### Linha só com metadados (`SpoolErrorLineSchema`, v1.1, estrito)
Mesmos campos de envelope acima, com estas diferenças:

| Campo | Tipo | Regra |
|---|---|---|
| `payload` | `null` | literal: o conteúdo do stdin **nunca** vai para o spool nesses casos |
| `payload_error` | `invalid_json` \| `not_object` \| `too_big` \| `redact_failed` | motivo |
| `stdin_bytes` | inteiro ≥ 0 | tamanho do stdin recebido |
| `meta` | objeto opcional, estrito | `session_id?`, `hook_event_name?`, `tool_name?`, `agent_id?`, `agent_type?`, `tool_use_id?` — só o que o hook leu com o formato válido (SR-064) |

- Exemplo (stdin inválido, sem `meta`), como o protótipo grava:
  `{"schema_version":1,"event_id":"019a…","spool_ts":"2026-10-27T20:56:05.542Z","source":"hook","redact_version":"none","project_dir":null,"payload":null,"payload_error":"invalid_json","stdin_bytes":12}`
  → `SPOOL_PAYLOAD_ERROR` (quarentena).
- Com `meta` suficiente (`session_id` + `hook_event_name`), o evento sai com os campos estruturais e
  `payload: { payload_omitted: true, payload_error, stdin_bytes }`, sem `target`. A chave de deduplicação continua valendo, então
  o mesmo evento vindo completo por outra origem (SDK) prevalece no painel.
- Use `AnySpoolLineSchema` para validar qualquer linha; o hook nativo (O1) deve produzir só essas duas formas.
- Exemplo **com `meta`** (stdin acima do limite do hook; o hook leu os campos estruturais de nível 1 do prefixo, v1.2 —
  aqui o `tool_use_id` veio antes do conteúdo grande; quando vem depois, ele simplesmente não aparece em `meta`):
  `{"schema_version":1,"event_id":"019a…","spool_ts":"2026-10-28T02:10:00.120Z","source":"hook","redact_version":"2026.10.1","project_dir":"C:\\Users\\usuario\\repo","payload":null,"payload_error":"too_big","stdin_bytes":2097152,"meta":{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"PostToolUse","tool_name":"Read","agent_id":"acf6f1dfcffb269d2","agent_type":"spike-b","tool_use_id":"toolu_013Qnu47KAfHUYemaWETS5TZ"}}`
  → evento `tool_end` com `payload: { payload_omitted: true, payload_error: "too_big", stdin_bytes: 2097152 }`, sem `target`.
  No `redact_failed` o hook grava o `meta` (se leu) e **nunca** o conteúdo.

### Arquivos do spool (v1.2)
Gravados pelo hook nativo `escritorio-hook.exe observe` (`packages/hooks/native/crates/escritorio-hook/src/spool.rs`):

| Regra | Valor |
|---|---|
| Pasta | **USO-01:** `%USERPROFILE%\.abajur\spool\<AAAA-MM-DD>\` (dia UTC do `spool_ts`), o `spool_dir` que o app grava no `escritorio-hook.json`; o app cria `%USERPROFILE%\.abajur\{spool,control,diag}` antes de registrar os hooks e recusa junction/link simbólico nelas (`HOOKS_DIR_UNSAFE`). O perfil não é virtualizado pelo MSIX do Claude Desktop; o `%LOCALAPPDATA%` é, e uma pasta que também existe na cópia privada do pacote a encobre, de modo que até arquivos novos numa pasta real que já existe vão para lá (`controle-pipe.md` §8). O app ainda lê, e esvazia, o spool antigo `%LOCALAPPDATA%\Escritorio\spool` e importa o que ficou em `%LOCALAPPDATA%\Packages\<pacote>\LocalCache\Local\Escritorio\spool` (frente USO-01.2) |
| Nome do arquivo | `<nome>.jsonl`, com `<nome>` = o próprio `session_id` quando ele é `[A-Za-z0-9_-]{1,64}`; senão o **SHA-256** (64 hex) do `session_id`; sem `session_id` legível, `unknown` (SR-004: o nome nunca tem separador, `.` ou `:`) |
| Rotação | um arquivo com **≥ 64 MiB** não recebe mais linhas: a linha vai para `<nome>-r2.jsonl`, depois `-r3`, … (o primeiro com < 64 MiB; até `-r9999`, acima disso o evento é descartado com o código `spool-rotate-exhausted`) |
| Gravação | uma linha inteira por `write` em modo append + `FlushFileBuffers` |
| Leitura | o ingestor faz tail de **todos** os `*.jsonl` da pasta do dia (inclusive os `-r<N>`); a ordem entre arquivos da mesma sessão é pelo `spool_ts` e, no empate, pelo `event_id` (UUIDv7) |
| SEC-016 | nenhum reparse point **abaixo** de `spool_dir` é seguido: pasta do dia que é junction/symlink, ou caminho final do arquivo aberto (`GetFinalPathNameByHandleW`) diferente de `<spool_dir canônico>\<dia>\<arquivo>` → a linha não é gravada (`spool-reparse`) e vai uma linha para o diagnóstico (abaixo). O próprio `spool_dir` pode ser um link |

### Diagnóstico dos hooks (USO-01)
Escrito pelos hooks nativos (`packages/hooks/native/crates/hook-common/src/diag.rs`), lido pelo app
(`packages/hooks/src/hook-diag.ts` → `HooksStatus.failures`, `docs/contratos/ipc.md`).

| Regra | Valor |
|---|---|
| Pasta | `<pai do spool_dir>\diag` (com o config do app: `%USERPROFILE%\.abajur\diag`). O binário de **produção** tenta antes `%USERPROFILE%\.abajur\diag` (variável `USERPROFILE`), a única que o app lê: sem config válido ela é a única; com um config antigo (spool no AppData) a derivada do spool fica só de reserva, porque dentro do MSIX ela seria criada na cópia privada do pacote. O binário `test-args` **nunca** lê `USERPROFILE`: só a pasta derivada do `spool_dir` efetivo |
| Arquivos | por hook (`observe`, `ctl`): `<hook>.jsonl` (falhas ativas), `<hook>.1.jsonl` (o ativo rodado ao chegar a **256 KiB**, substitui o anterior), `<hook>.resolved.jsonl` (o ativo arquivado quando o hook volta a funcionar, quando o app instala ou quando o app reescreve o config) |
| Linha | uma por execução que falhou; chaves nesta ordem; ≤ 512 bytes com o `\n`; **nunca** payload, caminho, ambiente ou argumento: `{"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-reparse","version":"0.1.0"}` (`ts` ISO UTC com ms; `code` = `[a-z0-9_-]{1,64}`; `version` = versão do binário) |
| Gravação | pasta criada se faltar; tem de ser diretório real (não reparse point); append + caminho final do handle conferido (como no spool); um único `write_all`, sem `FlushFileBuffers`. Falhou = tenta a próxima pasta; nenhuma deu certo = nada (stdout vazio e código 0 continuam valendo) |
| Sucesso | observe: linha gravada no spool; ctl: handshake completo (`action-none`, `emitted-deny`, `emitted-message`). Se `<hook>.jsonl` ou `<hook>.1.jsonl` existe (2 consultas de atributo, nenhum handle), o ativo vira `<hook>.resolved.jsonl` e o `.1` é apagado (sem ativo, o `.1` vira o `resolved`) |
| Política | **observe**: sucesso = código que começa com `observed`; neutro = `usage`; falha = todo o resto (inclusive `config-absent`, `config-ignored`, `spool-*`, `rng`, `panic`, `deadline`). **ctl**: falha = `config-absent`, `config-ignored`, `pipe-name-invalid`, `self-sid`, `key-*`, `owner-mismatch`, `server-image-not-allowed`, `server-token-sid-mismatch`, `server-appcontainer`, `server-integrity-low`, `server-hmac-mismatch`, `response-hmac-mismatch`, `rng`, `hmac`, `panic`; neutro = todo o resto (`pipe-absent`, `pipe-busy`, `deadline`, `parent-exited`, leituras do pipe…): o app fechado não é falha |
| Leitura (app) | `<hook>.1.jsonl` + `<hook>.jsonl`, no máximo 256 KiB + 4 KiB de cada um, pelo fim (a primeira linha cortada é descartada); parse estrito (a linha tem de ser exatamente o formato acima; outra = ignorada); `count` = linhas válidas, `since` = menor `ts`, `lastAt` = maior `ts`, `reason` = tabela abaixo aplicada ao `code` da **última** linha. Pasta ausente, que não é diretório ou que é reparse point = sem falha. O `code` cru só vai para o diagnóstico do main (`hook_failure:<hook>:<code>`), nunca para a tela |

| `reason` (`HOOK_FAILURE_REASONS`) | hook | códigos crus |
|---|---|---|
| `config_missing` | observe, ctl | `config-absent` |
| `config_invalid` | observe, ctl | `config-ignored`, `spool-dir-unset` (observe), `pipe-name-invalid` (ctl) |
| `spool_redirected` | observe | `spool-reparse`, `spool-path` |
| `spool_unwritable` | observe | `spool-dir`, `spool-dir-invalid`, `spool-open`, `spool-write`, `spool-sync` |
| `spool_full` | observe | `spool-rotate-exhausted` |
| `key_mismatch` | ctl | `server-hmac-mismatch`, `response-hmac-mismatch` |
| `key_unreadable` | ctl | `key-unreadable`, `key-owner-mismatch`, `key-acl-weak`, `key-security-query` |
| `server_refused` | ctl | `server-image-not-allowed`, `owner-mismatch`, `server-token-sid-mismatch`, `server-appcontainer`, `server-integrity-low` |
| `internal` | os dois | qualquer outro código gravado (`rng`, `hmac`, `self-sid`, `panic`, `deadline`, …) e um código de um hook no arquivo do outro |

Limite conhecido: com o `spool_dir` inteiro numa pasta **nova** do `%LOCALAPPDATA%` virtualizado, o `spool_dir` canônico também
fica na cópia privada do pacote, a checagem SEC-016 não vê diferença e o hook grava (`observed`) onde o app não lê — sem
linha de diagnóstico. Por isso o `spool_dir` saiu do AppData (medido com o teste opcional `msix_virtualisation_probe`).

## Evento normalizado (`NormalizedEventSchema`)
Objeto **estrito** (campos desconhecidos rejeitados); só `payload` é tolerante. União discriminada por `kind`: os observados
compartilham os mesmos campos; `user_action` exige `source: "app"` e os campos de ação.

| Campo | Tipo | Obrigatório | Origem / regra |
|---|---|---|---|
| `event_id` | UUIDv7 minúsculo | sim | da origem (spool, host do SDK, leitor de transcript, main); estável em reprocessamento |
| `schema_version` | `1` | sim | |
| `source` | `hook` \| `sdk` \| `transcript` \| `app` | sim | |
| `session_id` | string `[A-Za-z0-9][A-Za-z0-9_-]{7,127}` | sim | `session_id` (hook/SDK), `sessionId` (transcript) |
| `project_dir` | string \| `null` | sim | `meta.project_dir` |
| `agent_id` | string `[A-Za-z0-9_-]{1,64}` | não | **ausente no agente principal** (no hook o campo não existe no main); 17 caracteres `a`+16 hex nos reais |
| `agent_type` | string ≤ 256 (pode ser `""`) | não | hook `agent_type`; SDK `subagent_type`. `""` = agente interno (`/compact`) |
| `parent_agent_id` | id de agente | não | transcript (`parentAgentId` do `.meta.json`) e SDK `task_started.parent_task_id`; nos hooks é derivado pelo reducer |
| `spawned_agent_id` | id de agente | não | `PostToolUse` de `Agent` (`tool_response.agentId`) |
| `kind` | ver abaixo | sim | |
| `hook_event_name` | `[A-Z][A-Za-z]{1,63}` | não | só eventos de hook (spool ou callback do SDK) |
| `tool_use_id` | `[A-Za-z0-9_-]{1,128}` | não | `PreToolUse`/`PostToolUse`/`PostToolUseFailure`; bloco `tool_use.id`/`tool_result.tool_use_id`; **ausente em `PermissionRequest`** |
| `message_id` | `[A-Za-z0-9_-]{1,128}` | não | `usage` |
| `tool` | `[A-Za-z0-9_.:-]{1,256}` | não | `tool_name` / `name` do bloco |
| `target` | string ≤ 1.000 | não | alvo legível (tabela abaixo), truncado com `…` sem partir pares de surrogates; valor inteiro fica no `payload` |
| `ts` | ISO 8601 UTC com `Z` | sim | `spool_ts`; transcript `timestamp`; SDK `meta.ts` (horário de recebimento no host) |
| `duration_ms` | inteiro ≥ 0 | não | `PostToolUse`/`PostToolUseFailure` `duration_ms`; SDK `result.duration_ms`, `task_notification.usage.duration_ms` |
| `usage` | `{ input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, model? }` (inteiros ≥ 0) | não | só `usage`. **"Indisponível" é ausência**, nunca estimativa; cache ausente na origem vira `0` |
| `redact_version` | string 1–64 | sim | |
| `payload` | objeto JSON | sim | bruto, para o painel (ver "O que vai no payload") |
| `action` | enum (só `user_action`) | em `user_action` | `message`, `pause`, `resume`, `stop_agent`, `stop_session`, `approve_once`, `approve_session`, `deny`, `answer_question`, `create_session`, `set_permission_mode`, `install_hooks`, `uninstall_hooks`, `set_api_key`, `remove_api_key`, `delete_project` |
| `outcome` | enum (só `user_action`) | em `user_action` | `queued`, `delivered`, `unconfirmed`, `failed`, `applied`, `cancelled`, `rejected` (SR-034) |
| `confirmation` | `none` \| `card` \| `native_dialog` | em `user_action` | REC-13 |
| `content_sha256` | hex 64 | não | SHA-256 do conteúdo da ação (texto da mensagem, entrada exibida); **nunca o texto** (SR-040) |

`kind`: `session_start`, `prompt`, `tool_start`, `tool_end`, `tool_error`, `agent_start`, `agent_end`, `notification`,
`permission_request`, `question`, `stop`, `compact`, `session_end`, `user_action`, `usage`.

### Alvo legível (`target`)
| Ferramenta | Campo do `tool_input` |
|---|---|
| `AskUserQuestion` | `questions[0].question` |
| `Agent` / `Task` | `subagent_type` (senão `description`) |
| demais | primeiro presente entre `file_path`, `notebook_path`, `command`, `pattern`, `url`, `query`, `skill`, `path` |
| evento `Notification` | `notification_type` |
| SDK `system/notification` | `key` |
| SDK `task_started` | `subagent_type` |

O `target` pode conter segredo (é o comando digitado pelo agente): o `redact` da O1 também se aplica a ele.

## Mapeamento para `kind`

### Hooks (`normalizeSpoolLine` / `normalizeHookPayload`)
| `hook_event_name` | `kind` | Observações (payloads reais em `tests/fixtures/spike/payloads/hooks/`) |
|---|---|---|
| `SessionStart` | `session_start` | `source` = `startup`/`resume`/`compact`; sem `prompt_id` em startup/resume |
| `UserPromptSubmit` | `prompt` | inclui o prompt sintético `<task-notification>` de agente em segundo plano |
| `PreToolUse` | `tool_start` | **`question`** quando `tool_name = "AskUserQuestion"` |
| `PreToolUse` de `Agent` | `tool_start` com `target` = `subagent_type` | **decisão**: o payload do `PreToolUse` não traz o id do filho (não sustenta `agent_start`). O início do agente vem do `SubagentStart` |
| `PostToolUse` | `tool_end` | de `Agent`: `spawned_agent_id` = `tool_response.agentId`; com `status: "async_launched"` o filho **continua rodando** (não é `agent_end`) |
| `PostToolUseFailure` | `tool_error` | `error`, `is_interrupt`, `duration_ms` no payload |
| `SubagentStart` | `agent_start` | `agent_id` + `agent_type` do filho; **sem o pai** |
| `SubagentStop` | `agent_end` | `last_assistant_message`, `agent_transcript_path`, `background_tasks`; `agent_type` pode ser `""` |
| `Notification` | `notification` | não disparou em `claude -p` no spike (O1) |
| `PermissionRequest` | `permission_request` | **sem `tool_use_id`**; tem `permission_suggestions` |
| `Stop`, `StopFailure` | `stop` | |
| `PreCompact`, `PostCompact` | `compact` | |
| `SessionEnd` | `session_end` | em `-p` só `reason: "other"` |
| outros (`PostToolBatch`, `PermissionDenied`, `Setup`, `ConfigChange`…) | — | `UNSUPPORTED_HOOK_EVENT` (o instalador da O1 só registra os eventos da tabela) |

O callback programático do SDK (`options.hooks`) recebe o mesmo formato (spike g9): usar `normalizeHookPayload` com
`meta.source = "sdk"`.

### Stream do SDK (`normalizeSdkMessage`)
| Mensagem | Eventos | Observações (payloads reais em `tests/fixtures/spike/payloads/sdk/`) |
|---|---|---|
| `system/init` | `session_start` | repete **a cada turno** no modo streaming (g4): ver deduplicação |
| `assistant` | um `tool_start` (ou `question`) por bloco `tool_use` + um `usage` se houver `message.usage` | `agent_id`/`agent_type` = `agent_id`/`subagent_type` da mensagem (só em subagentes, junto com `parent_tool_use_id`); a entrada do bloco vai em `payload.tool_input` (1.3.3, C-18) |
| `user` com `tool_result` | um `tool_end` (ou `tool_error` se `is_error`) por bloco | o nome da ferramenta não vem no bloco: junta-se pelo `tool_use_id` |
| `user` só com texto | — (`skipped: "user_text"`) | eco do prompt do host e "[Request interrupted by user]"; o prompt é registrado pelo host com `normalizeSdkUserPrompt` (1.3.3, ver abaixo), pelo app (`user_action`) e pelo `UserPromptSubmit` |
| `result` | `stop` com `duration_ms` | `usage`, `modelUsage`, `total_cost_usd` são **cumulativos por sessão** (g4) e ficam só no `payload` — nunca em `usage` |
| `system/task_started` (`task_type: "local_agent"` ou com `subagent_type`) | `agent_start` | `agent_id` = `task_id`, `parent_agent_id` = `parent_task_id`, `tool_use_id` do `Agent` |
| `system/task_notification` (`task_id` de agente) | `agent_end` | `duration_ms` = `usage.duration_ms` |
| `system/compact_boundary` | `compact` | |
| `system/notification` | `notification` | `target` = `key` |
| `system/permission_denied` | `tool_error` | |
| outros `system/*`, `rate_limit_event`, `command_lifecycle`, `stream_event`, `tool_progress`, `auth_status`, `tool_use_summary`, `prompt_suggestion` | — (`skipped`) | quadros de ciclo de vida sem valor para o modelo de eventos |
| `type` desconhecido | — | `UNKNOWN_SDK_MESSAGE` |

`normalizeSdkPermissionRequest` transforma um `canUseTool(toolName, input, { toolUseID, requestId, agentID })` em
`permission_request` (ou `question` para `AskUserQuestion`), `source: "sdk"`.

#### Prompt da sessão hospedada (`normalizeSdkUserPrompt`, 1.3.3)
O stream do SDK não traz o prompt do usuário como evento (o eco `user` é ignorado) e, sem os hooks, não há
`UserPromptSubmit`. O host (`session-host/worker/host.ts`) registra cada texto que entrega ao SDK, no momento em que o SDK o
pega da fila de entrada: o prompt inicial `/techlead <descrição>` e as mensagens do compositor ao agente principal. Evento
`prompt`, `source: "sdk"`, **sem `agent_id`**, `payload: { prompt }`, pelo mesmo `redact` + schema dos demais. Antes do
`system/init` (sem `session_id`) o prompt espera e sai logo depois do `session_start` da sessão, na ordem dos hooks
(`SessionStart` → `UserPromptSubmit`). É o que faz o agente principal virar TechLead (o prompt começa com `/techlead`) e dá
título à sessão (`first_prompt`). Uma mensagem cancelada antes de o SDK pegá-la não vira evento.

#### Fim da sessão hospedada (`normalizeSdkSessionEnd`, v1.3)
O SDK não manda mensagem de fim de sessão. Quem gera o `session_end` (`source: "sdk"`, thread principal: **sem
`agent_id`**, `payload: { reason }` e nada mais) é o próprio app, **uma vez por sessão**, só quando o `session_id` já é
conhecido (depois do `system/init`). Ele passa pelo mesmo `redact` + `NormalizedEventSchema` dos demais eventos e chega ao
ingestor como `sdk`; o banco passa a sessão a `ended` (`statusOf`).

| `payload.reason` | Quem gera | Quando |
|---|---|---|
| `stopped` | host (`session-host/worker/host.ts`) | o usuário parou a sessão e o iterador do SDK terminou dentro do prazo (`stopGraceMs`) |
| `forced` | host | o SDK não terminou dentro do prazo da parada e foi finalizado (`close()` + `abort`) |
| `ended` | host | o iterador do SDK terminou ou falhou sozinho, ou o host caiu num erro não tratado (`crash()`) |
| `host_exited` | manager do main (`session-host/manager.ts`), reserva | o processo do host saiu (crash, `kill()`, `dispose` que mata o filho) **sem** ter enviado `session_end`; `project_dir` = pasta da sessão do `start` |

`payload.error_code` (1.3.3, opcional): `AUTH_REQUIRED` com `reason: "ended"` quando o CLI respondeu sem login ou com a
chave recusada (`error: "authentication_failed"` numa mensagem do assistente; USO-08). Só um código, nunca uma mensagem.

Ordem no canal do host: `event{session_end}` → (`fatal`) → `status` terminal (`stopped`/`ended`) → `exited`. O manager
marca no registro quando vê um `session_end` vindo do host e, nesse caso, não manda a reserva; mensagens que chegam depois
da saída do processo são descartadas, então no máximo um dos dois chega ao ingestor.

### Transcript (`normalizeTranscriptLine`)
Só o que os hooks não dão: uma linha `type: "assistant"` com `message.usage` vira `usage` (`agent_id` = `agentId`,
`parent_agent_id` = `meta.parent_agent_id` lido do `<sessao>/subagents/agent-<id>.meta.json`, `ts` = `timestamp`). Outras
linhas: `skipped: "transcript:<type>"`. Chamadas de ferramenta já vêm dos hooks.

## `event_id` e deduplicação
- `event_id` é um **UUIDv7 gerado na origem** (`uuidv7()` de `ids.ts`, monotônico; relógio e aleatoriedade injetáveis para
  fixtures): no hook ao gravar o spool; no host do SDK para cada evento derivado de uma mensagem (`meta.newEventId`); no leitor
  de transcript; no main para `user_action`. Nunca é hash do conteúdo e não muda em reprocessamento (SR-006). Dois eventos
  iguais com `event_id` diferentes são dois eventos.
- Dentro de uma origem, a idempotência é por `event_id` (RNF-03). Entre origens, `dedupKey(e)` (REC-07 / SR-043):

| Caso | Chave |
|---|---|
| tem `tool_use_id` (exceto ciclo de agente) | `tool\|<session_id>\|<tool_use_id>\|<hook_event_name>` — eventos do SDK/transcript usam o evento equivalente do `kind`: `tool_start`/`question` → `PreToolUse`, `tool_end` → `PostToolUse`, `tool_error` → `PostToolUseFailure`, `permission_request` → `PermissionRequest` |
| `agent_start` / `agent_end` com `agent_id` | `agent\|<session_id>\|<agent_id>\|<kind>` (une `SubagentStart` e `task_started`) |
| `usage` com `message_id` | `usage\|<session_id>\|<message_id>` (une os frames repetidos e SDK × transcript) |
| `session_start` do SDK | `sdk-init\|<session_id>` (o `system/init` repetido por turno) |
| `session_end` do SDK (v1.3) | `event\|<event_id>` (sem chave por sessão: ver nota abaixo) |
| demais (**sem `tool_use_id`**) | `event\|<event_id>`: não há identidade entre origens. É o caso de `SessionStart`, `UserPromptSubmit`, `Stop`, `Notification`, `PermissionRequest` (hook) e `user_action`. O ingestor guarda todas as origens recebidas (SR-043); para sessões hospedadas o estado vem só de `sdk` e os eventos de hook dessas sessões são "não confirmados" (SR-049) |

**`session_end` do SDK e idempotência (v1.3).** Um reenvio do mesmo evento (mesmo `event_id`) é descartado pelo `UNIQUE` de
`event_id`; um segundo `session_end` **distinto** é um evento novo e é guardado (não é engolido). A garantia de "um por
sessão" fica nos produtores (flag no host; o manager só manda a reserva se não viu o do host; mensagens depois da saída do
processo são descartadas). Uma chave por sessão (`sdk-end|<session_id>`) foi avaliada e **não** adotada: exigiria mudar
junto a expressão `EXPECTED_DEDUP_KEY` de `packages/db/src/quality/integrity.ts` (senão a verificação
`dedup_key_mismatch` acusaria as linhas novas) e engoliria um segundo fim legítimo se as sessões hospedadas passarem a
ser retomadas (`resume`) com o mesmo `session_id`.

`tool_use_id` igual nos hooks e no stream do SDK: provado no spike g3 (`toolu_01NEzC8TjzmY65WouqPWHz4Y` no bloco `tool_use`, no
`PreToolUse` e no `PostToolUse`) e no g7/g9 (subagente e callback programático).

## Trilha fora de `events` (`app-actions.jsonl`, v1.3.1)
`user_action` exige `session_id`, e `delete_project` não pode ficar numa sessão que a própria exclusão apaga
(`docs/dados/ingestao.md` §6). As ações sem sessão (`install_hooks`, `uninstall_hooks`, `set_api_key`,
`remove_api_key`, `delete_project` e o `create_session` cuja sessão ainda não tem id) viram **uma linha JSON** em
`%LOCALAPPDATA%\Escritorio\audit\app-actions.jsonl` (`<dataDir>\audit`), só de acréscimo
(`apps/desktop/src/main/ipc/audit-trail.ts`, `AppActionLineSchema`, estrito):

| Campo | Tipo | Notas |
|---|---|---|
| `v` | `1` | versão da linha |
| `id` | UUIDv7 | gerado no main |
| `ts` | ISO 8601 UTC | horário da ação |
| `source` | `"app"` | |
| `redact_version` | `"control-api-no-text-v1"` | `USER_ACTION_REDACT_VERSION` |
| `action`, `outcome`, `confirmation` | os mesmos enums do `user_action` | |
| `content_sha256` | hex, opcional | SHA-256 do conteúdo (ex.: o prompt inicial de `create_session`); nunca a chave da API nem um hash dela |
| `payload` | objeto, ≤ 16 chaves `^[a-z][a-z0-9_]{0,31}$` | valores: número, booleano, `null` ou **token** `^[A-Za-z0-9_.:-]{0,128}$` (ids, enums, códigos, hashes): sem espaço, sem barra, logo sem texto livre e sem caminho. Payload fora disso vira `{ payload_invalid: true }` (a linha fica) |

Sem `session_id`, `agent_id`, `project_dir` nem caminho. Teto de 1 MiB: ao passar, o arquivo vira `app-actions.1.jsonl`
(o anterior é substituído), então o registro guarda até ~2 MiB. Falha de disco = `warn('audit_local_write_failed')` (ou
`audit_local_rotate_failed`), a ação **não** é desfeita, e a gravação seguinte tenta de novo. O mesmo payload restrito vale
para os `user_action` que o main manda ao ingestor; um evento que o contrato recusar também cai neste arquivo.

## O que vem de cada origem
| Informação | Hook (spool) | SDK (sessão hospedada) | Transcript |
|---|---|---|---|
| Ferramentas (início/fim/erro, duração) | sim | sim (sem duração por ferramenta) | (não usado) |
| `tool_use_id` | Pre/Post/Failure | blocos `tool_use`/`tool_result` | — |
| Agente atual (`agent_id`, `agent_type`) | dentro de subagentes | mensagens de subagente (`agent_id`, `subagent_type`) | `agentId` |
| Pai de um agente | derivado (`PostToolUse` de `Agent` do pai traz `tool_response.agentId`) | `parent_tool_use_id`, `task_started.parent_task_id` | `parentAgentId` no `.meta.json` |
| Tokens | não | por mensagem (`message.usage`) e totais cumulativos no `result` | por mensagem |
| Perguntas/permissões | `PreToolUse` de `AskUserQuestion`; `PermissionRequest` | `canUseTool` | — |
| Relatório final do agente | `SubagentStop.last_assistant_message` | texto do assistente | — |

## O que vai no `payload`
- Hook: o stdin inteiro (já mascarado pelo hook, REC-06).
- SDK: para `tool_*`/`question`, `{ block, uuid, parent_tool_use_id, agent_id?, subagent_type? }`, e no `tool_start`/
  `question` a entrada do `tool_use` em `tool_input` (1.3.3: o `block` fica com `type`, `id`, `name`); para os demais, a
  mensagem inteira (o primeiro `session_start` da sessão hospedada com `host_session`, 1.3.3). Para
  `permission_request`/`question` do `canUseTool`: `{ toolName, input, toolUseID, requestId, agentID }`. Para o
  `session_end` da sessão hospedada (v1.3): `{ reason }` e, se houver, `error_code` (1.3.3). Para o `prompt` da sessão
  hospedada (1.3.3): `{ prompt }`.
- Transcript: a linha inteira.

## Depois do normalizador: `redact` e campos estruturais (SR-064)
- **Estruturais** (extraídos e validados aqui, **antes** do `redact`, e que o `redact` não pode alterar): `event_id`,
  `session_id`, `agent_id`, `parent_agent_id`, `spawned_agent_id`, `tool_use_id`, `message_id`, `hook_event_name`, `tool`,
  `agent_type`, `kind`, `source`, `ts`, `duration_ms`, `usage`, `schema_version`, `redact_version`, `project_dir`.
- Um valor que falha no formato **não** vira campo estrutural: fica só no `payload`, tratado como texto livre (ex.: `tool_use_id:
  "bad id"` → campo ausente). `session_id` inválido rejeita o evento (`MISSING_SESSION_ID`).
- O `redact` (O1, `packages/core`) mascara `target` e `payload`, e grava a `redact_version` usada. Exportações saem só do store
  mascarado (REC-24).

## Erros dos normalizadores
`INVALID_JSON`, `INVALID_ENVELOPE`, `INVALID_META`, `PAYLOAD_NOT_JSON`, `PAYLOAD_TOO_DEEP`, `NOT_AN_OBJECT`,
`MISSING_SESSION_ID`, `UNSUPPORTED_HOOK_EVENT`, `UNKNOWN_SDK_MESSAGE`, `UNKNOWN_TRANSCRIPT_LINE`, `INVALID_EVENT` e, desde a
v1.1, `SPOOL_PAYLOAD_ERROR` (linha só com metadados sem `session_id`/`hook_event_name`; `detail` = `payload_error`). O campo
`detail` traz só caminho de campo ou motivo, nunca conteúdo.

## Catálogo de agentes (`agents.ts`)
- `AGENT_CATALOG`: os 33 agentes (`PROTOCOLO.md` §1) com `name`, `area` (`techlead`, `frontend`, `backend`, `dados`, `infra`,
  `design`, `qa`, `seguranca`, `mobile`), `role` (`techlead` | `lead` | `sub`), `lead` (sub → seu lead, lead → `techlead`,
  techlead → `null`) e `label` PT-BR (ex.: `lead-backend` → "Lead de Backend", `backend-api` → "API").
- Grafia confirmada no `system/init` real (spike g1): nomes puros, sem prefixo de pasta ou plugin.
- `resolveAgent(agent_type?)` → `{ kind: "team", ...entrada }` ou `{ kind: "visitor", name, reason, label }` com `reason`:
  `main` (sem `agent_type`: thread principal; o reducer decide se é o techlead, por exemplo pelo skill `/techlead`), `internal`
  (`""`), `builtin` (`general-purpose`, `Explore`, `Plan`, `claude`, `statusline-setup`), `plugin` (`x:y`), `unknown`.
- Risco (RD-05): um agente de projeto com o mesmo nome de um do time (ex.: `techlead` num repositório alheio) é indistinguível
  pelo nome. A mitigação é de exibição (frontend: conteúdo não confiável rotulado) e do SR-090 (agentes de projeto só com
  confirmação).

## Exemplos reais
Linha de spool montada com `tests/fixtures/spike/payloads/hooks/PreToolUse.sub-b-bash.json` → evento:
```json
{
  "event_id": "01a17f46-c6cc-7115-8233-b3f14b6e16f8",
  "schema_version": 1,
  "source": "hook",
  "session_id": "2420a440-4efe-4f52-ba7b-770525fb8b92",
  "project_dir": "C:\\Users\\usuario\\Desktop\\AGENTES\\escritorio\\tests\\fixtures\\spike\\sandbox",
  "agent_id": "acf6f1dfcffb269d2",
  "agent_type": "spike-b",
  "hook_event_name": "PreToolUse",
  "tool_use_id": "toolu_013Qnu47KAfHUYemaWETS5TZ",
  "tool": "Bash",
  "target": "echo spike-b-ok",
  "ts": "2026-10-27T20:56:09.120Z",
  "redact_version": "2026.10.1",
  "payload": { "session_id": "2420a440-…", "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": { "command": "echo spike-b-ok", "description": "Echo spike marker text" }, "tool_use_id": "toolu_013Qnu47KAfHUYemaWETS5TZ", "…": "…" },
  "kind": "tool_start"
}
```
Mensagem de subagente do SDK (`payloads/sdk/assistant-subagent.json`) → evento `usage`:
```json
{
  "event_id": "01a17f46-c6df-77c0-b19a-e5ff1c3f02bd",
  "schema_version": 1,
  "source": "sdk",
  "session_id": "aa905e4a-33e5-4805-bffd-bbae70a1e602",
  "project_dir": null,
  "agent_id": "a7ef54b8dcf846b4e",
  "agent_type": "spike-filho",
  "message_id": "msg_011CgTRgsaNer4qPvbK9hcsv",
  "ts": "2026-10-27T21:05:12.000Z",
  "usage": { "input_tokens": 2, "output_tokens": 4, "cache_creation_input_tokens": 2032, "cache_read_input_tokens": 1770, "model": "claude-haiku-5-5" },
  "redact_version": "2026.10.1",
  "payload": { "type": "assistant", "…": "mensagem inteira" },
  "kind": "usage"
}
```

## Testes
`pnpm --filter @escritorio/contracts test` normaliza **todos** os `*.json` de `tests/fixtures/spike/payloads/hooks/` e
`tests/fixtures/spike/payloads/sdk/` e todas as linhas de `tests/fixtures/spike/payloads/transcripts/*.jsonl`; um payload real
que não normalize falha a suíte. Também cobre limites, campos extras, `__proto__`, `uuidv7` (formato, 1.000 ids distintos,
monotonia) e `dedupKey`.
