# Tarefa O2-BE-03b.1 — Protocolo e servidor de named pipe do controle
Para: backend-api | De: lead-backend #4 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03b._comum.md` (regras, mapa de pastas, interfaces) e `docs/contratos/controle-pipe.md` §3–§8.
Você faz a camada de transporte: o servidor de named pipe que fala o protocolo binário com o `escritorio-hook-ctl.exe` real, autentica o cliente por HMAC e entrega cada chamada válida como `PendingCall` a um callback. Você **não** decide nada (mailbox/pausa/parada são das outras frentes).

## Objetivo
Servidor de pipe robusto, rápido (acréscimo p95 ≤ 10 ms) e seguro, provado contra o exe real.

## Entregáveis (em `apps/desktop/src/main/control/`)
### `protocol/`
- `frames.ts`: constantes (`ESC1`, tipos 1–4, contextos `escritorio-ctl/v1/server|client|response`, tamanhos 37/69/41), `hmac(key, ...parts)`, montagem do `CHALLENGE` e da `RESPONSE`, comparação em tempo constante (`crypto.timingSafeEqual`).
- `request-schema.ts`: `ControlRequestSchema` (zod `strictObject`) que produz `ControlRequest` de `shared/ports.ts`: `v` literal 1; `hook_event_name` literal `PreToolUse`; `session_id` no formato `SESSION_ID_PATTERN` de `@escritorio/contracts`; `agent_id` `AGENT_ID_PATTERN` ou `null`; `agent_type` string ≤ 256 unidades UTF-16 ou `null`; `tool_name` `TOOL_NAME_PATTERN` ou `null`; `tool_use_id` `TOOL_USE_ID_PATTERN` ou `null`; `truncated` boolean; `stdin_bytes` inteiro ≥ 0. Chave desconhecida = inválido (SR-031: nada na requisição muda estado).
- `response-schema.ts`: `ControlResponseSchema` estrito com exatamente as 3 formas de `ControlResponse` (`message.text` não vazio, ≤ `MAX_CONTEXT_UNITS` unidades UTF-16) e `encodeResponseBody(r: unknown): { body: Buffer; action: 'none'|'message'|'deny'; fallback: boolean }`, que valida, serializa com `JSON.stringify` do objeto **reconstruído** (só as chaves permitidas) e, se não validar ou passar de `MAX_RESPONSE_BYTES`, devolve o corpo de `{"action":"none"}` com `fallback: true`. É o único caminho de saída do servidor.
- **Teste de propriedade obrigatório** (fast-check, ≥ 10 000 casos): para qualquer entrada (objetos hostis com `allow`, `ask`, `permissionDecision`, `updatedInput`, `updatedPermissions`, `continue`, `systemMessage`, chaves extras, textos com aspas, `}`, `"permissionDecision":"allow"`, controles, tamanhos enormes), o corpo emitido faz `JSON.parse` para exatamente `{action:'none'}`, `{action:'deny'}` ou `{action:'message', text}` com só essas chaves, e a string nunca contém `"allow"` como chave/valor de decisão nem `updatedInput`/`updatedPermissions` como chave. Este teste é o critério "nunca responder allow" da tarefa.

### `server/`
- `user-sid.ts`: `getCurrentUserSid(): Promise<string>` — SID do usuário atual (ex.: `whoami.exe /user /fo csv /nh` por caminho absoluto, `windowsHide`), validado por regex `^S-1-5-21(-\d+){4}$` (aceite também outros `S-1-…` válidos, mas teste o formato), com cache no processo.
- `pipe-name.ts`: `controlPipeName(sid: string, base = PIPE_BASE_NAME): string` → `\\.\pipe\<base>-<sid>`; rejeita base fora de `[A-Za-z0-9_.-]{1,128}` e SID inválido.
- `pipe-acl.ts`:
  - `restrictPipeToUser(pipeName: string, sid: string, opts?: { timeoutMs?: number }): Promise<{ applied: boolean; code?: string }>` — troca a DACL do pipe para **protegida, só o SID do usuário com FullControl** (REC-02, ACL só do usuário). O Node não aceita `SECURITY_ATTRIBUTES`; o caminho validado pelo lead nesta máquina é abrir o pipe como cliente em PowerShell 5.1 (.NET) e chamar `SetAccessControl`:
    `NamedPipeClientStream('.', <nome curto>, [PipeAccessRights]'ReadData,WriteData,ReadPermissions,ChangePermissions', None, Identification, None)` → `Connect(2000)` → `PipeSecurity` com `SetAccessRuleProtection($true,$false)` + `PipeAccessRule(<SID>, FullControl, Allow)` → `SetAccessControl` → `Dispose`. Medido: ~650 ms, resulta em `D:P(A;;0x1f019f;;;<SID>)` e as instâncias criadas depois herdam (a DACL é do pipe, não da instância). **Use `execFile` assíncrono** (com `execFileSync` o event loop trava e o servidor não aceita a conexão do PowerShell), `windowsHide: true`, `-NoProfile -NonInteractive`, script sem interpolar nada além do nome curto e do SID já validados por regex.
  - Essa conexão do PowerShell chega ao servidor como uma conexão que nunca manda `HELLO`: ela tem de ser fechada sem log de erro ruidoso (status `hello-timeout` ou fechamento normal).
  - `readPipeSddl(pipeName): Promise<string | null>` (uso em teste/diagnóstico): `GetAccessControl().GetSecurityDescriptorSddlForm('Owner,Access')`.
  - Falha (timeout, PowerShell ausente) → `{ applied: false, code }`; nunca lança, nunca loga dados. Quem decide o que fazer é a frente .3 (o contrato §3 aceita a DACL padrão + HMAC no v0, com aviso).
- `pipe-server.ts`:
  ```ts
  export interface PipeServerOptions {
    readonly pipeName: string;
    readonly key: Uint8Array;              // 32 bytes; copiado para memória própria; nunca logado
    readonly onCall: (call: PendingCall) => void;
    readonly log?: ControlLogSink;
    readonly helloTimeoutMs?: number;      // padrão 2 000: conexão sem HELLO completo é fechada
    readonly requestTimeoutMs?: number;    // padrão 2 000: entre CHALLENGE e REQUEST completo
    readonly maxConnections?: number;      // padrão 512 (SR-030)
  }
  export interface PipeServer {
    readonly pipeName: string;
    /** Chamadas entregues a onCall ainda sem resposta. */
    readonly pendingCount: number;
    /** Para de aceitar, responde {"action":"none"} a todas as pendentes e fecha tudo em ≤ 1 s (SR-037). Idempotente. */
    close(): Promise<void>;
  }
  export class PipeInUseError extends Error { readonly code = 'PIPE_IN_USE' }  // sem parameter property
  export function startPipeServer(opts: PipeServerOptions): Promise<PipeServer>;
  ```
  - `net.createServer().listen(pipeName)`. `EADDRINUSE` → rejeita com `PipeInUseError` (o libuv usa `FILE_FLAG_FIRST_PIPE_INSTANCE`: outro processo com o nome = possível sequestro; **não** tente outro nome). Outros erros → rejeita com erro de código, sem dados.
  - Máquina de estados por conexão: nada é enviado antes de um `HELLO` válido; `HELLO` inválido → fecha; `CHALLENGE` com `ns` aleatório; `REQUEST`: magic/tipo, HMAC do cliente em tempo constante **antes** de ler o JSON; HMAC errado → fecha sem responder, log só `{status:'client-hmac-mismatch'}`; `len > MAX_REQUEST_BYTES` → fecha (`request-too-big`, `len`); JSON inválido ou fora do schema → responde `{"action":"none"}` (log `request-invalid`, `len`). Bytes além do esperado ou um segundo REQUEST na mesma conexão → ignorados (uma conexão = uma chamada).
  - Chamada válida → `PendingCall` (`receivedAt = performance.now()`); `respond` usa `encodeResponseBody`, escreve a mensagem 4 com HMAC(`CTX_RESP ‖ nc ‖ ns ‖ corpo`) e `end()`; segunda chamada ou socket fechado → `false`. `onClose` dispara uma vez se o cliente sair antes da resposta. Erros de socket nunca derrubam o processo.
  - Log por chamada respondida: `{ts, status: action, ms, hook_event_name, tool_name, session_id, agent_id}` (ms desde `receivedAt`; acrescente uma opção para medir "conexão aceita → resposta escrita", útil ao bench da .3).
  - Sem estado global; várias instâncias no mesmo processo funcionam (os testes sobem várias).

### `testing/` (usado também pela frente .3 — assinaturas fixas)
- `hook-ctl.ts`:
  ```ts
  /** Caminho absoluto do exe real. ESCRITORIO_HOOK_CTL_EXE, se definido e existente; senão compila
   *  `cargo build --release --locked -j 4 -p escritorio-hook-ctl --manifest-path <repo>/packages/hooks/native/Cargo.toml`
   *  com CARGO_TARGET_DIR = <os.tmpdir()>/escritorio-ctl-target (nada é escrito em packages/**), windowsHide, uma vez por processo. */
  export function ensureHookCtlExe(): Promise<string>;
  export interface HookCtlRun { readonly stdout: string; readonly trace: string | null; readonly exitCode: number | null; readonly ms: number }
  /** Roda o exe com: ctl --escritorio-hook=v1 --config <inexistente> --pipe <pipeName> --key-file <keyFile> --allow <cada> --trace
   *  [--max-wait-ms] [--connect-ms] [--handshake-ms], LOCALAPPDATA = diretório temporário, stdin = payload. `trace` = código lido da linha
   *  `escritorio-hook-ctl: <código> t=…` do stderr. `ms` = relógio de parede do spawn até o exit. windowsHide. */
  export function runHookCtl(exe: string, opts: {
    pipeName: string; keyFile: string; allow: readonly string[]; payload: object | string;
    maxWaitMs?: number; connectMs?: number; handshakeMs?: number; timeoutMs?: number; localAppData?: string;
  }): Promise<HookCtlRun>;
  export function makePreToolUsePayload(p: { session_id: string; agent_id?: string; agent_type?: string; tool_name?: string; tool_use_id?: string }): object;
  /** Grava 32 bytes (aleatórios ou os dados) em <dir>/ctl.key. */
  export function writeTestKey(dir: string, key?: Uint8Array): Promise<{ keyFile: string; key: Uint8Array }>;
  /** Imagem canônica do processo de teste (process.execPath com realpath), para --allow. */
  export function currentImage(): string;
  ```
  O `ensureHookCtlExe` tem de ser seguro com vários arquivos de teste em paralelo (o cargo trava o target dir; o cache por processo basta).
- `raw-client.ts`: cliente Node do protocolo, só para testes (chave certa/errada, HELLO inválido, request grande, segurar conexão, enviar lixo).

### Testes (`*.test.ts` junto do código)
- Unit: frames, schemas (casos válidos/limite/inválidos), pipe-name, SID.
- Propriedade de `encodeResponseBody` (acima).
- Com o **exe real** (`ensureHookCtlExe`, timeout de `beforeAll` de 10 min): `none` → stdout vazio; `message` → stdout exato `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"…"}}`; `deny` → stdout exato com o motivo constante; servidor com chave diferente → stdout vazio e trace `server-hmac-mismatch`; **servidor falso**: um processo Node separado (filho, `windowsHide`) segura o nome antes → `startPipeServer` rejeita `PipeInUseError` e o exe contra o impostor sai em silêncio (trace em `server-hmac-mismatch`/`deadline`/`challenge-read`).
- Com o raw client: HMAC do cliente errado → conexão fechada sem resposta e log `client-hmac-mismatch`; HELLO inválido; request > 64 KiB; request fora do schema → `none`; conexão sem HELLO fechada em `helloTimeoutMs`; `close()` com 10 pendentes → 10 respostas `none` em ≤ 1 s; 600 conexões ociosas não impedem uma chamada válida.
- ACL: depois de `restrictPipeToUser`, `readPipeSddl` de uma conexão aberta **depois** de 5 chamadas = `O:<sid>D:P(A;;…;;;<sid>)` com uma única ACE; chamadas do exe continuam funcionando.
- **Nenhum segredo**: capture todos os logs e todas as mensagens de erro dos testes acima e verifique que a chave (hex, base64, bytes como latin1) não aparece.

## Critérios de aceite
- [ ] Todos os testes acima passam com o exe real.
- [ ] Teste de propriedade "nunca allow/updatedInput/updatedPermissions" com ≥ 10 000 casos.
- [ ] `tsc --noEmit` e `eslint src/main/control/{protocol,server,testing}` limpos.
- [ ] Nenhum segredo em log/erro (teste).

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/protocol/**`, `apps/desktop/src/main/control/server/**`, `apps/desktop/src/main/control/testing/**`.
- Não pode: todo o resto (inclusive `control/shared/ports.ts`, `package.json`, `packages/**`).

## Restrições
Node 24 (`net`, `crypto`), zod 4 (`z.strictObject`), fast-check 4, Vitest 5. Regras de §"Regras de execução" do arquivo comum (windowsHide, `cargo -j 4`, sem Electron, sem install).

## Fora de escopo
Mailbox, pausa, parada, persistência, `utilityProcess`, `MessagePort`, API do main.

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03b.1-backend-api.md`; resumo no formato do PROTOCOLO §6 como resposta final.
