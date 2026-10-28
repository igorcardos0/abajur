# Tarefa O2-BE-03b.3 — Serviço de controle, utilityProcess, API do main e testes de integração
Para: backend-async-integracoes | De: lead-backend #4 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03b._comum.md` (regras, mapa de pastas, interfaces). Leia também os briefings das outras duas frentes, que rodam **ao mesmo tempo** que você e cujas assinaturas você consome: `docs/techlead/tarefas/O2-BE-03b.1-backend-api.md` (servidor de pipe, `testing/hook-ctl.ts`) e `docs/techlead/tarefas/O2-BE-03b.2-backend-dados-cache.md` (`ControlState`, store, chave). Requisitos: `docs/seguranca/threat-model.md` SR-032, SR-034, SR-037 a SR-040, REC-02, REC-11; ADR-008/009; contrato `docs/contratos/controle-pipe.md` §6 e §8.
Você compõe tudo: o serviço que roda dentro do `utilityProcess` (servidor .1 + estado .2 + timers de pausa + persistência), o protocolo do `MessagePort`, a API que o main consome, o registro no `main/index.ts` e a **suíte de integração com o `escritorio-hook-ctl.exe` real**.

## Objetivo
Controle de ponta a ponta funcionando com o exe real: mensagem entregue, pausa com liberação automática, parada persistida, reinício, servidor falso, HMAC errado, e o p95 do acréscimo ≤ 10 ms.

## Entregáveis (em `apps/desktop/src/main/control/`)
### `service/control-service.ts` (roda no utilityProcess; também em Node puro nos testes)
```ts
export type ControlServiceEvent =
  | { type: 'message_delivered'; messageId: string; target: AgentTarget; toolUseId: string | null; at: string }
  | { type: 'message_requeued'; messageId: string; target: AgentTarget }
  | { type: 'pause_auto_released'; target: AgentTarget; at: string; heldReleased: number }
  | { type: 'state_quarantined' };
export interface ControlServiceOptions {
  readonly pipeName: string; readonly key: Uint8Array; readonly stateDir: string;
  readonly onEvent: (e: ControlServiceEvent) => void;
  readonly log?: ControlLogSink;
  readonly userSid?: string; readonly restrictAcl?: boolean;   // padrão true em produção; testes podem ligar/desligar
  readonly maxPauseMs?: number; readonly clientMaxWaitMs?: number; readonly releaseMarginMs?: number; // testes usam valores curtos
  readonly now?: () => number;
}
export interface ControlService {
  enqueueMessage(target: AgentTarget, text: string): Promise<…Result do ControlState…>;  // resolve depois de salvo no disco
  pause(target: AgentTarget, durationMs?: number): Promise<…>;
  resume(target: AgentTarget): Promise<{ wasPaused: boolean; released: number }>;
  stop(target: AgentTarget): Promise<…>;                      // resolve depois de salvo (REC-11)
  targetEnded(target: AgentTarget): Promise<…>;
  snapshot(): ControlSnapshot;
  readonly status: { pipeName: string; aclApplied: boolean };
  close(): Promise<void>;                                     // libera todas as retidas com none em ≤ 1 s (SR-037)
}
export function createControlService(opts: ControlServiceOptions): Promise<ControlService>; // rejeita PipeInUseError
```
- `onCall` do servidor → `ControlState.decide`:
  - `message` → `call.respond({action:'message', text})`; se `respond` devolver `false`, `requeue` e evento `message_requeued`; senão evento `message_delivered` e salvar em segundo plano (coalescido). Entrega é "pelo menos uma vez" se o processo morrer entre a resposta e o disco: documente.
  - `hold` → guarda a chamada por alvo; libera em `min(pauseEndsAt, receivedAt + clientMaxWaitMs − releaseMarginMs)`; acima de `MAX_HELD_PER_SESSION` retidas na sessão → `none` na hora. `onClose` remove a retida.
  - Ao liberar (resume, pausa vencida, limite do max_wait), **redecide** cada retida (sem a pausa): assim uma mensagem enfileirada durante a pausa vai na primeira chamada liberada; `stop` durante a pausa → as retidas recebem `deny`.
  - Pausa vencida: um timer por alvo chama `expirePauses()` e emite `pause_auto_released` ("liberado automaticamente").
- Decisão sem esperar disco nem main (SR-032): nada de `await` entre o `onCall` e o `respond` para alvos não pausados.
- Carrega o `state.json` (store da .2) antes de abrir o pipe; quarentena → evento `state_quarantined`.
- `restrictAcl` → `restrictPipeToUser` da .1 depois do `listen`; resultado em `status.aclApplied`.
- Log de produção: JSONL em `<dataDir>\logs\control.jsonl` só com `ControlLogRecord`, teto de 5 MiB com uma rotação (`control.1.jsonl`); escrita assíncrona, falha de log nunca afeta a resposta.

### `host/`
- `port-protocol.ts`: schemas zod estritos das mensagens main ↔ utility (validação **nos dois lados**): `init` (`dataDir`, `pipeName`, `key` como `Uint8Array` de 32 bytes, opções), comandos `{id, cmd: 'enqueueMessage'|'pause'|'resume'|'stop'|'targetEnded'|'snapshot'|'shutdown', args}`, respostas `{id, ok, value|error}`, eventos `{type:'event', event}` e `{type:'status', …}`. Mensagem inválida → descartada com log de código, nunca lança.
- `utility-entry.ts`: entrada do `utilityProcess` (`process.parentPort`): recebe `init` com a porta, sobe o `ControlService`, atende comandos, repassa eventos, trata `shutdown` (libera tudo e sai) e `uncaughtException` (log de código + saída com código ≠ 0; o main reinicia).

### `api/`
- `control-api.ts`:
  ```ts
  export type ControlServerState = 'starting' | 'up' | 'down' | 'pipe_in_use';
  export interface ControlApi {
    enqueueMessage(i: { sessionId: string; agentId: string | null; text: string }): Promise<ApiResult<{ messageId: string; status: 'queued' }>>;
    pause(i: { sessionId: string; agentId: string | null; durationMs?: number }): Promise<ApiResult<{ status: 'paused'; maxPauseMs: number; expiresAt: string }>>;
    resume(i: { sessionId: string; agentId: string | null }): Promise<ApiResult<{ status: 'running' }>>;
    stop(i: { sessionId: string; agentId: string | null; confirmation?: 'none' | 'card' | 'native_dialog' }): Promise<ApiResult<{ outcome: 'stopped' }>>;
    targetEnded(i: { sessionId: string; agentId: string | null }): Promise<ApiResult<{ failedMessageIds: readonly string[] }>>;
    getState(): ControlStateView;   // servidor, aclApplied, keyStatus, alvos (pausa/parada/fila), mensagens (sem texto)
    onEvent(listener: (e: ControlApiEvent) => void): () => void;
    dispose(): Promise<void>;
  }
  ```
  - Entradas validadas com zod (`SessionIdSchema`, `AgentIdSchema`/null, texto ≤ `MAX_USER_TEXT_UNITS`). Limites de taxa do SR-039 no main: ≤ 10 mensagens/min por agente, ≤ 30 pausas/retomadas/paradas por minuto (os mesmos de `MESSAGE_LIMIT`/`CONTROL_LIMIT` em `packages/contracts/src/ipc.ts`).
  - `ControlApiEvent` = `{ type: 'user_action'; event: UserActionEvent }` (validado por `UserActionEventSchema` de `@escritorio/contracts` antes de emitir; `source: 'app'`, `action` ∈ `message|pause|resume|stop_agent`, `outcome` ∈ `queued|delivered|applied|failed|rejected|cancelled`, `content_sha256` da mensagem, **nunca o texto**, `confirmation`) | `{ type: 'message_status'; payload: MessageStatusPayload }` (forma do `MessageStatusPayloadSchema`) | `{ type: 'notice'; notice: ControlNotice }`, com `ControlNotice` local marcado `// TODO(contrato)`: `pause_auto_released` (alvo), `pipe_in_use` ("pipe ocupado — possível sequestro"), `acl_not_applied`, `key_restored`, `state_quarantined`, `server_restarted`, `server_down`.
  - Para o `UserActionEvent` precisar de campo sem fonte (ex.: `redact_version`, `project_dir`), use um valor constante documentado e registre no pedido (abaixo).
  - Comandos com o servidor fora do ar → erro `control_unavailable` (sem fila no main).
  - Transporte abstrato (`ControlTransport`) para testar sem Electron.
- `electron-transport.ts`: `utilityProcess.fork(<dist>/control-server.mjs, [], { serviceName: 'escritorio-control', env: <allowlist mínima: SystemRoot, windir, LOCALAPPDATA, TEMP, TMP, USERNAME, USERDOMAIN>, stdio: 'ignore' })` + `MessageChannelMain`; reinício com backoff (até 5 tentativas em 60 s, depois `down`); no `before-quit` manda `shutdown` e espera ≤ 1 s.
- `safe-storage-sealer.ts`: `KeySealer` com `safeStorage.isAsyncEncryptionAvailable/encryptStringAsync/decryptStringAsync` (Electron 45; confira a assinatura em `node_modules/electron/electron.d.ts`).

### `index.ts` (do controle) e o registro no main
- `registerControl(): void` + `getControlApi(): ControlApi | undefined`. Faz: `dataDir` = `%LOCALAPPDATA%\Escritorio` (valide caminho absoluto local), cria `dataDir` e `dataDir\control` **antes** de tudo (lição MSIX, contrato §8.2), SID (`getCurrentUserSid` da .1), nome do pipe, chave (`loadOrCreateCtlKey` da .2 com o sealer), sobe o transporte, emite os avisos. Erros viram `server: 'down'` + `console.warn` com código, sem dados.
- Em `apps/desktop/src/main/index.ts`: **um** import e **uma** chamada `registerControl()` dentro do `.then` do `whenReady` (depois de `start(target)`), nada mais.
- A entrada `control-server.mjs` precisa de uma entrada nova no `tsdown.config.ts` (do lead-infra, **fora** do seu escopo): escreva o pedido com o trecho exato em `docs/techlead/pedidos/O2-BE-03b.md` (ver "Pedidos"). Se o arquivo não existir em runtime, `registerControl` fica `down` com aviso claro.

### `integration/` (exe real; `ensureHookCtlExe`/`runHookCtl`/`writeTestKey`/`currentImage` de `testing/hook-ctl.ts` da .1; `--allow` = `currentImage()`)
Cada cenário abaixo é um `it` próprio, com timeouts explícitos:
1. **Mensagem entregue**: enfileirar para `(s, agente A)` → exe de A recebe stdout `additionalContext` com o bloco (rótulo + id); exe do principal e de um agente B da mesma sessão (mesmo `agent_type`) recebem vazio; evento `message_delivered`; a próxima chamada de A recebe vazio.
2. **Pausa com liberação automática**: `maxPauseMs` curto (ex.: 1 500 ms); duas chamadas paralelas de A ficam retidas; ambas saem em 1,5 s ± 300 ms com stdout vazio; aviso `pause_auto_released`; a chamada seguinte não é retida. Variante: `resume` manual libera na hora e uma mensagem enfileirada durante a pausa vai para a primeira liberada. Variante de limite: exe com `--max-wait-ms 3000` e serviço com `clientMaxWaitMs: 3000, releaseMarginMs: 500` → liberada antes de o cliente desistir (trace `action-none`, não `deadline`).
3. **Parada persistida**: `stop` → `deny` exato; fechar o serviço e criar outro no mesmo `stateDir` → `deny` continua; `targetEnded` → para de negar.
4. **Servidor falso**: outro processo segura o nome antes → `createControlService` rejeita `PipeInUseError` (e, no nível da API com transporte falso, estado `pipe_in_use` + aviso); o exe contra o impostor sai em silêncio.
5. **HMAC errado**: serviço com chave diferente da do arquivo → exe em silêncio (`server-hmac-mismatch`), nenhuma mensagem marcada como entregue.
6. **Reinício do app**: o servidor roda num **processo filho** Node (harness seu, `spawn(process.execPath, [harness.ts], { stdio: [..., 'ipc'], windowsHide: true })`); enfileirar e parar outro alvo; **matar** o filho (`SIGKILL`); subir de novo no mesmo `stateDir` → a mensagem da fila é entregue e a parada continua.
7. **Nunca allow**: percorrendo todos os estados acima, todo stdout do exe é vazio ou uma das duas formas exatas do contrato §1.
8. **Nenhum segredo**: chave (hex, base64, latin1) ausente de todos os logs capturados, do `control.jsonl`, do `state.json`, das mensagens de erro e dos eventos.
9. **Desempenho** (`integration/latency.test.ts`): 300 chamadas com resposta `none`, intercaladas com 300 chamadas de piso (exe contra pipe inexistente: mesmo processo e stdin, sem servidor). Reporte p50/p95/p99 do total, do piso, do acréscimo (p95 total − p95 piso) e do tempo interno do servidor (aceite → resposta). Critério: acréscimo p95 ≤ 10 ms. Imprima a tabela e cole no relatório.
- Testes unitários do serviço com `PendingCall` falso e relógio falso (`vi.useFakeTimers`): retidas por sessão > 64 → `none`; `close()` libera tudo; stop durante a pausa → `deny`; requeue quando `respond` devolve `false`. Testes da API com transporte falso: validação, limites de taxa, eventos `user_action` válidos no schema.
- Se ao rodar a integração as frentes .1/.2 ainda não tiverem terminado, programe contra as assinaturas e rode quando os arquivos existirem; se não der, entregue os testes escritos e diga exatamente o que ficou sem rodar (o lead roda na revisão).

## Pedidos (arquivo `docs/techlead/pedidos/O2-BE-03b.md`, único fora da sua pasta que você pode criar)
- lead-infra: entrada `control-server` no `tsdown.config.ts` (`src/main/control/host/utility-entry.ts` → `dist/main/control-server.mjs`, ESM, `neverBundle: ['electron']`), com o trecho exato.
- contratos: `ControlNotice` (avisos do controle) e os campos do `UserActionEvent` sem fonte natural.
- instalador (O1/O4): `allowed_server_images` tem de conter o exe do app (imagem do `utilityProcess`).

## Critérios de aceite
- [ ] Os 9 cenários de integração passam com o exe real (ou o bloqueio está descrito com precisão).
- [ ] Acréscimo p95 ≤ 10 ms em 300 chamadas, com a tabela no relatório.
- [ ] `tsc --noEmit` e `eslint src/main/control/{service,host,api,integration} src/main/control/index.ts src/main/index.ts` limpos.
- [ ] `main/index.ts` com só um import e uma chamada a mais.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/{service,host,api,integration}/**`, `apps/desktop/src/main/control/index.ts`, `apps/desktop/src/main/index.ts` (só o import e a chamada), `docs/techlead/pedidos/O2-BE-03b.md`.
- Não pode: `control/{shared,protocol,server,testing,domain,store,key}/**` (outras frentes), `package.json` (dependências já instaladas), `tsdown.config.ts`, `vitest.config.ts`, `packages/**`, `session-host/**`.

## Fora de escopo
Handlers IPC do renderer e preload (O2-BE-03c), ingestor e confirmação de entrega pelo spool (SR-034 "não confirmada", O2-BE-03c), banco.

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03b.3-backend-async-integracoes.md`; resumo no formato do PROTOCOLO §6 como resposta final.
