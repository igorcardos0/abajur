# Tarefa O2-BE-03b.2 — Estado do controle (mailbox, pausa, parada), persistência e chave
Para: backend-dados-cache | De: lead-backend #4 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: sonnet

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03b._comum.md` (regras, mapa de pastas, interfaces). Requisitos: `docs/seguranca/threat-model.md` SR-034 a SR-039 (leia "pipe" onde diz http), REC-11; contrato `docs/contratos/controle-pipe.md` §5 (resposta) e §8 itens 3–5.
Você faz o **núcleo puro** do controle (sem I/O, sem timers, relógio injetado), a persistência simples em JSON (a O2-BE-03c troca pelo banco) e o armazenamento da chave `ctl.key`. A frente .3 compõe isso com o servidor de pipe (.1).

## Objetivo
Estado de controle determinístico e testado, que sobrevive a reinício, e chave do canal criada com segurança.

## Entregáveis (em `apps/desktop/src/main/control/`)
### `domain/message-block.ts` (SR-036)
- `sanitizeUserText(text: string): string`: remove controles C0/C1 (exceto `\n` e `\t`), bidi (U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069), largura zero (U+200B–U+200D, U+2060, U+FEFF) e normaliza `\r\n`/`\r` para `\n`.
- `formatMessageBlock(messageId: string, userText: string): string`: um único bloco com o rótulo fixo **"Mensagem do usuário via Escritório"**, o ID e delimitadores, por exemplo:
  ```
  [Mensagem do usuário via Escritório · id <messageId>]
  <texto sanitizado e neutralizado>
  [Fim da mensagem <messageId>]
  ```
  Ocorrências do rótulo, dos delimitadores (`[Mensagem do usuário via Escritório`, `[Fim da mensagem`) e de `<system-reminder>`/`</system-reminder>` no texto do usuário são neutralizadas (ex.: trocar `[` por `［` nesses trechos, ou inserir um marcador visível), sem truncar. Documente a regra no código.
- `utf16Length(s)` (ou equivalente) — os tetos são em unidades UTF-16 (`String.prototype.length`).

### `domain/control-state.ts`
```ts
export type MessageStatus = 'queued' | 'delivered' | 'failed';   // = MessageStatusSchema de @escritorio/contracts (ipc.ts), sem 'unconfirmed' (O2-BE-03c)
export type MessageFailure = 'agent_ended' | 'session_ended' | 'block_too_large' | 'cancelled';   // = MessageFailureReasonSchema (ipc.ts)
export interface MessageView {            // sem o texto
  readonly id: string; readonly target: AgentTarget; readonly status: MessageStatus;
  readonly createdAt: string; readonly deliveredAt: string | null; readonly toolUseId: string | null;
  readonly failure: MessageFailure | null; readonly contentSha256: string;   // SHA-256 hex do texto digitado
}
export interface TargetView {
  readonly target: AgentTarget;
  readonly pausedUntil: number | null;      // epoch ms
  readonly stoppedAt: string | null;        // ISO UTC
  readonly queued: number;
}
export interface ControlSnapshot { readonly targets: readonly TargetView[]; readonly messages: readonly MessageView[] }

export type Decision =
  | { readonly kind: 'none' }
  | { readonly kind: 'deny' }
  | { readonly kind: 'message'; readonly messageId: string; readonly text: string }
  | { readonly kind: 'hold'; readonly pauseEndsAt: number };

export type Result<T, E extends string> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export interface ControlStateOptions {
  readonly now: () => number;               // epoch ms
  readonly newId: () => string;             // UUIDv7 (createUuidV7Generator de @escritorio/contracts)
  readonly initial?: PersistedControlState;
  readonly maxPauseMs?: number;             // padrão MAX_PAUSE_MS; rejeite configuração > MAX_PAUSE_MS (SR-037)
  readonly historyLimit?: number;           // mensagens terminais guardadas (padrão 500), as mais antigas saem
}

export class ControlState {
  constructor(opts: ControlStateOptions);
  enqueueMessage(target: AgentTarget, userText: string):
    Result<{ messageId: string; contentSha256: string }, 'text_empty' | 'text_too_long' | 'target_stopped' | 'block_too_large'>;
  pause(target: AgentTarget, durationMs?: number): Result<{ endsAt: number }, 'target_stopped' | 'duration_invalid'>;
  resume(target: AgentTarget): { wasPaused: boolean };
  stop(target: AgentTarget): { alreadyStopped: boolean; cancelledMessageIds: readonly string[] };
  /** SubagentStop/SessionEnd do alvo (chamado pelo ingestor na O2-BE-03c): limpa parada e pausa, falha 'agent_ended' (ou 'session_ended' se agentId === null) nas da fila. */
  targetEnded(target: AgentTarget): { failedMessageIds: readonly string[] };
  /** Decide uma chamada. Ordem: parado → deny; pausado (pauseEndsAt > now) → hold; mensagem na fila (FIFO) → message e
   *  marca 'delivered' já (com tool_use_id e deliveredAt), para duas chamadas paralelas não receberem a mesma; senão none. */
  decide(request: ControlRequest): Decision;
  /** A resposta com a mensagem não chegou ao cliente (conexão fechada): volta para o início da fila como 'queued'. */
  requeue(messageId: string): boolean;
  /** Remove as pausas vencidas (endsAt ≤ now) e devolve os alvos, para a .3 avisar "liberado automaticamente". */
  expirePauses(): readonly AgentTarget[];
  isPaused(target: AgentTarget): boolean;
  isStopped(target: AgentTarget): boolean;
  snapshot(): ControlSnapshot;
  /** O que vai para o arquivo. Pausas NÃO são persistidas (só paradas e mensagens). */
  toPersisted(): PersistedControlState;
  /** Incrementa a cada mudança persistível (a .3 usa para saber quando salvar). */
  readonly revision: number;
}
```
- Alvo exato `(session_id, agent_id)`, com `null` = agente principal (SR-034). `agent_type` nunca entra na regra.
- `enqueueMessage`: texto em branco → `text_empty`; > `MAX_USER_TEXT_UNITS` → `text_too_long` (antes de sanitizar); alvo parado → `target_stopped`; bloco > `MAX_CONTEXT_UNITS` → `block_too_large` (nunca truncar, SR-036). O bloco já formatado fica guardado só enquanto `queued`; ao virar terminal, o texto é descartado e fica só o `contentSha256`.
- `stop` cancela as mensagens da fila do alvo (`failed`, `failure: 'cancelled'`) e mantém `deny` até `targetEnded`. Sobrevive ao reinício (REC-11/SR-038).
- `pause` num alvo já pausado reinicia a janela; `durationMs` fora de `1..maxPauseMs` → `duration_invalid`.

### `domain/persisted-state.ts`
- `PersistedControlStateSchema` (zod `strictObject`, `schema_version: 1`): paradas `{sessionId, agentId|null, stoppedAt}` e mensagens (as `queued` com `block`; as terminais sem texto). IDs e formatos validados (`SESSION_ID_PATTERN`, `AGENT_ID_PATTERN`, UUIDv7 de `@escritorio/contracts`). Tamanho máximo razoável (ex.: 10 000 mensagens, 10 000 paradas).

### `store/state-file.ts`
```ts
export type LoadOutcome = 'loaded' | 'missing' | 'corrupt_quarantined';
export interface StateFileStore {
  load(): Promise<{ state: PersistedControlState | null; outcome: LoadOutcome }>;
  /** Grava de forma atômica: <dir>/state.json.tmp → fsync → rename → (fsync do diretório quando possível).
   *  Chamadas concorrentes são serializadas e coalescidas (a última vence); a Promise resolve quando o estado passado
   *  (ou um mais novo) está no disco. */
  save(state: PersistedControlState): Promise<void>;
}
export function createStateFileStore(opts: { dir: string; log?: ControlLogSink }): StateFileStore;
```
- Arquivo `<dir>/state.json` (em produção `<dir>` = `%LOCALAPPDATA%\Escritorio\control`; a .3 passa o caminho). Cria o diretório.
- JSON inválido ou fora do schema → renomeia para `state.corrupt-<timestamp>.json`, devolve `state: null` e `corrupt_quarantined`; nunca lança por conteúdo do arquivo; nunca loga o conteúdo.
- Arquivo > 32 MiB → tratado como corrompido.

### `key/ctl-key.ts`
A chave de 32 bytes que o cliente Rust lê **em claro** do arquivo `key_file` (ele não chama DPAPI; `packages/hooks` é só leitura). Por isso: arquivo cru com ACL só do usuário + cópia selada (DPAPI via `safeStorage`, injetada) como fonte da verdade.
```ts
export interface KeySealer {                  // a .3 implementa com o safeStorage do Electron (main)
  isAvailable(): Promise<boolean>;
  seal(plain: string): Promise<Buffer>;
  unseal(sealed: Buffer): Promise<string>;
}
export type CtlKeyStatus = 'created' | 'loaded' | 'restored_from_sealed' | 'sealed_unavailable' | 'resealed';
export function loadOrCreateCtlKey(opts: {
  dataDir: string;                          // %LOCALAPPDATA%\Escritorio em produção; ctl.key e ctl.key.sealed ficam aqui
  userSid: string;                          // a .3 passa (vem de server/user-sid.ts)
  sealer: KeySealer | null;
  systemRoot?: string;                      // padrão process.env.SystemRoot (para achar icacls.exe)
}): Promise<{ key: Buffer; status: CtlKeyStatus }>;
```
- Criação: 32 bytes de `crypto.randomBytes`, `ctl.key` com `flag: 'wx'` (tmp + rename se preferir), depois `icacls.exe <arquivo> /inheritance:r /grant:r *<SID>:F` (caminho absoluto, `windowsHide`, SID validado por regex). Falha do icacls → apaga o arquivo criado e lança erro **sem** dados.
- Cópia selada `ctl.key.sealed` (base64 do resultado do `seal` da chave em base64). Na carga: se a selada existe e o `ctl.key` cru difere (ou falta, ou não tem 32 bytes) → regrava o cru a partir da selada (`restored_from_sealed`; a .3 avisa a UI); se só o cru existe e o sealer está disponível → sela (`resealed`); sealer indisponível → usa o cru (`sealed_unavailable`) — nunca grava a chave em outro lugar em claro.
- A chave nunca aparece em log, em mensagem de erro, em `toString`/`inspect` de objeto seu.

### Testes (`*.test.ts` junto do código)
- Unit + **property-based** (fast-check) do `ControlState`: sequências aleatórias de comandos e chamadas (vários alvos, inclusive o principal `null` e 3 subagentes da mesma sessão) mantêm os invariantes: parado → sempre `deny`; mensagem entregue no máximo uma vez salvo `requeue`; só ao alvo exato; pausa nunca maior que `maxPauseMs`; `toPersisted` → novo `ControlState` → mesmo `snapshot` (sem as pausas).
- `formatMessageBlock` com strings adversariais (rótulo, delimitadores, `</system-reminder>`, `\u202E`, ANSI `\u001b[31m`, `\u0000`, emoji/surrogates) → um único bloco válido; 8 001 unidades → `text_too_long`; bloco > 9 000 forçado → `block_too_large`.
- Store: ida e volta; escrita concorrente (100 `save` sem await) → o arquivo final é o último estado e é JSON válido; arquivo corrompido → quarentena; simulação de queda entre o tmp e o rename → o `state.json` anterior continua válido.
- Chave: criação (32 bytes, ACL conferida com `icacls.exe <arquivo>` mostrando só o SID/usuário, sem herança), carga, restauração da selada, sealer indisponível, sealer fake; nenhuma ocorrência da chave (hex/base64) em mensagens de erro e logs capturados. Use diretório temporário próprio; para o SID use `whoami.exe /user /fo csv /nh` no teste (caminho absoluto, `windowsHide`).

## Critérios de aceite
- [ ] Testes unitários e de propriedade passando; `tsc --noEmit` e `eslint src/main/control/{domain,store,key}` limpos.
- [ ] Nada de I/O, timer ou `Date.now()` direto em `domain/` (relógio e IDs injetados).
- [ ] Nenhum segredo/texto de mensagem em log ou erro (teste).

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/domain/**`, `apps/desktop/src/main/control/store/**`, `apps/desktop/src/main/control/key/**`.
- Não pode: todo o resto (inclusive `control/shared/ports.ts`, `package.json`, `packages/**`).

## Fora de escopo
Servidor de pipe, timers de pausa, `utilityProcess`, `MessagePort`, eventos `user_action`, limites de taxa (são da .3).

## Entrega
Relatório em `docs/techlead/relatorios/O2-BE-03b.2-backend-dados-cache.md`; resumo no formato do PROTOCOLO §6 como resposta final.
