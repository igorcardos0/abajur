STATUS: CONCLUIDO
Tarefa: O2-BE-03b.1 (fechamento O2-BE-03b.1r) | Agente: backend-api

Relatório da frente .1 (protocolo e servidor de named pipe do controle). O código foi escrito na sessão anterior e commitado como "wip"; esta passada auditou item a item contra o briefing, confirmou a execução real, e acrescentou duas provas pequenas (contador de casos do teste de propriedade e controles negativos do detector de segredo). Nenhum código de produção foi alterado.

## O que foi feito

Código existente (descrição), em `apps/desktop/src/main/control/`:

### protocol/
- `frames.ts` — constantes (`MAGIC='ESC1'`, tipos 1 a 4, contextos `escritorio-ctl/v1/server|client|response`, `KEY_LEN/NONCE_LEN/MAC_LEN=32`, `HELLO_LEN=37`, `CHALLENGE_LEN=69`, `HEADER_LEN=41`). Funções puras: `hmac(key, ...parts)`, `macEqual` (`timingSafeEqual`, tamanhos diferentes = diferente), `hasPrefix`, `serverMac` (HMAC(CTX_SERVER‖nc‖ns)), `clientMac` (HMAC(CTX_CLIENT‖ns‖nc)), `responseMac` (HMAC(CTX_RESPONSE‖nc‖ns‖corpo)), `buildHello/parseHello`, `buildChallenge/parseChallenge`, `buildRequest` (com MAC e tamanho declarado explícitos, para testes enviarem MAC errado), `buildResponse`, `parseHeader` (funciona em subarray com byteOffset).
- `request-schema.ts` — `ControlRequestSchema` (`z.strictObject`) com `v` literal 1, `hook_event_name` literal `PreToolUse`, `session_id`/`agent_id`/`tool_name`/`tool_use_id` pelos padrões de `@escritorio/contracts` (os três últimos anuláveis), `agent_type` ≤ 256 unidades UTF-16 ou null, `truncated` boolean, `stdin_bytes` inteiro ≥ 0. `parseControlRequest(bytes)`: UTF-8 estrito (`fatal`), JSON, schema; devolve **objeto novo** só com as chaves do contrato (nunca o objeto parseado). `utf16String(max)` usa `refine` em `.length` porque desde o zod 4.6 `max` conta code points.
- `response-schema.ts` — `ControlResponseSchema` (`discriminatedUnion` de 3 `strictObject`; `message.text` não vazio, ≤ `MAX_CONTEXT_UNITS` em UTF-16 e `isWellFormed()`, porque o cliente em Rust rejeitaria surrogate solto e a mensagem sumiria em silêncio). `encodeResponseBody(r: unknown)` valida em `try/catch` (getters/proxies hostis não escapam), **reconstrói** o objeto só com as chaves permitidas, serializa com `JSON.stringify` e, se inválido ou > `MAX_RESPONSE_BYTES`, devolve `{"action":"none"}` com `fallback: true`. É o único caminho de saída.

### server/
- `user-sid.ts` — `getCurrentUserSid()`: `System32\whoami.exe /user /fo csv /nh` pelo `SystemRoot`, `windowsHide`, timeout 10 s, saída lida por regex de CSV e validada; cache de promessa no processo (falha limpa o cache). Exporta `USER_SID_PATTERN` (`S-1-5-21` + 4 sub-autoridades, o formato do briefing), `SID_PATTERN` (qualquer `S-1-…` bem formado, usado em pipe-name e ACL), `isValidSid`, `parseWhoamiSid`, `UserSidError` (só código, sem dados).
- `pipe-name.ts` — `controlPipeName(sid, base=PIPE_BASE_NAME)` → `\\.\pipe\<base>-<sid>`; base fora de `[A-Za-z0-9_.-]{1,128}` ou SID inválido lança `TypeError` sem eco da entrada. `shortPipeName()` extrai o nome curto (só pipe local, nome simples) para o PowerShell.
- `pipe-acl.ts` — `restrictPipeToUser(pipeName, sid, {timeoutMs})` e `readPipeSddl(pipeName)`. PowerShell 5.1 por caminho absoluto, `execFile` assíncrono, `windowsHide`, `-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand`; abre o pipe como `NamedPipeClientStream` com `ReadData,WriteData,ReadPermissions,ChangePermissions`, aplica `PipeSecurity` protegida com uma ACE (SID, FullControl) via `SetAccessControl`. O nome curto e o SID vão por **variáveis de ambiente** (`ESCRITORIO_ACL_PIPE`, `ESCRITORIO_ACL_SID`), nunca interpolados no script, e antes são validados por regex. Nunca lança nem loga; códigos: `INVALID_PIPE_NAME`, `INVALID_SID`, `POWERSHELL_MISSING`, `SYSTEMROOT_MISSING`, `SPAWN_FAILED`, `TIMEOUT`, `CONNECT_TIMEOUT`, `ACCESS_DENIED`, `PIPE_IO`, `PS_<TIPO>`, `PS_FAILED`, `PS_OUTPUT`. Timeout padrão 30 s.
- `pipe-server.ts` — `startPipeServer(opts)`. `net.createServer().listen(pipeName)`; `EADDRINUSE` → `PipeInUseError` (`code='PIPE_IN_USE'`, log `pipe-in-use`), outros erros → `PipeServerError(code)`; chave de tamanho ≠ 32 → `TypeError`. A chave é copiada para buffer próprio e zerada no `close()`. Máquina de estados por conexão `hello → request → pending → done`:
  - nada é enviado antes de HELLO válido; HELLO inválido (magic/tipo) → fecha (`hello-invalid`); `ns` = 32 bytes aleatórios;
  - REQUEST: `parseHeader` (magic/tipo) → **HMAC do cliente em tempo constante antes de ler o JSON** (erro → fecha sem responder, log só `{ts,status:'client-hmac-mismatch'}`) → `len > MAX_REQUEST_BYTES` fecha (`request-too-big`, `len`) → espera o corpo completo;
  - JSON/UTF-8/schema inválido → responde `{"action":"none"}` (log `request-invalid` + `len`);
  - bytes depois do pedido e um segundo REQUEST são ignorados (1 conexão = 1 chamada);
  - chamada válida → `PendingCall` (`receivedAt=performance.now()`); `respond` passa por `encodeResponseBody`, escreve a mensagem 4 com HMAC e `end()`; segunda chamada ou socket fechado → `false`; `onClose` dispara uma vez (também para ouvinte registrado depois do fechamento); `onCall` que lança → `oncall-error` e resposta `none`;
  - log por chamada respondida `{ts,status:action,ms,hook_event_name,tool_name,session_id,agent_id}`; `response-invalid` quando houve fallback;
  - `close()` idempotente: para de aceitar, responde `none` a todas as pendentes, destrói o resto e resolve em ≤ 900 ms (orçamento interno; SR-037 pede ≤ 1 s);
  - sem estado global; erros de socket nunca derrubam o processo.

### testing/
- `hook-ctl.ts` — `ensureHookCtlExe()` (variável `ESCRITORIO_HOOK_CTL_EXE` absoluta e existente, senão `cargo build --release --locked -j 4 -p escritorio-hook-ctl --manifest-path …` com `CARGO_TARGET_DIR=<tmpdir>/escritorio-ctl-target`, `windowsHide`, timeout 10 min, cache por processo, falha limpa o cache), `runHookCtl` (argumentos do briefing, `LOCALAPPDATA` temporário removido no fim, trace lido do stderr, `ms` de parede), `makePreToolUsePayload`, `writeTestKey`, `currentImage` (`realpathSync.native(process.execPath)`), mais auxiliares `uniqueTestPipeName`, `testSessionId`, `hookCtlTargetDir`, `parseTrace`, `parseTraceMs`.
- `raw-client.ts` — `connectRaw` (repete em EBUSY/EAGAIN/ENOENT), `RawConnection` (`waitBytes`, `waitClosed`, `destroy`), `rawCall` (handshake + um pedido; opções de chave errada, MAC explícito, tamanho declarado, bytes extras, conexão reaproveitada), `startRawCall`, `wireRequest`.
- `log-capture.ts` — `captureLog`, `secretForms` (hex, HEX, base64, base64url, latin1 e qualquer janela de 8 bytes em hex), `findSecret`, `observedText` (registros + name/message/code/stack dos erros).

## Auditoria: item do briefing → arquivo/teste

| Item do briefing | Onde está / quem cobre |
|---|---|
| `frames.ts` constantes, tamanhos 37/69/41, contextos, hmac, CHALLENGE/RESPONSE, tempo constante | `protocol/frames.ts`; `frames.test.ts` (constantes, hmac, macEqual, HELLO/CHALLENGE/REQUEST/RESPONSE, subarray) |
| `request-schema.ts` strict, padrões, `agent_type` ≤ 256 UTF-16, chave desconhecida inválida | `protocol/request-schema.ts`; `request-schema.test.ts` (válidos, limites, tabela de inválidos, UTF-8 inválido, objeto novo só com chaves do contrato) |
| `response-schema.ts` 3 formas, `encodeResponseBody`, fallback, > 16 KiB | `protocol/response-schema.ts`; `response-schema.test.ts` (exemplos, tabela de fallback, limite em UTF-16, corpo escapado > 16 KiB, getters/proxies hostis, getter lido uma vez) |
| Teste de propriedade ≥ 10 000 casos, nunca allow/updatedInput/updatedPermissions | `response-schema.test.ts` "every emitted body is exactly one of the three shapes (10 000 cases)" (`numRuns: 10_000`; agora também afirma `runs ≥ 10 000`) |
| `user-sid.ts` (whoami absoluto, regex, cache) | `server/user-sid.ts`; `user-sid.test.ts` (formatos, `parseWhoamiSid` em qualquer idioma, SID real do processo e cache) |
| `pipe-name.ts` (base e SID inválidos) | `server/pipe-name.ts`; `pipe-name.test.ts` (inclui "mensagens de erro não carregam a entrada" e `shortPipeName`) |
| `pipe-acl.ts` restrict/readSddl, PowerShell assíncrono, falha sem lançar | `server/pipe-acl.ts`; `pipe-acl.test.ts` (DACL protegida com 1 ACE, exe segue funcionando, ausente/nome/SID inválidos → código, `TIMEOUT`) |
| Conexão do PowerShell fechada sem log ruidoso | `pipe-acl.test.ts` (nenhum status além de `listening`, `deny`, `hello-timeout`); `pipe-server.test.ts` "a client that closes before HELLO is a quiet normal close" |
| `pipe-server.ts` EADDRINUSE → `PipeInUseError` sem trocar de nome | `pipe-server.test.ts` "second server on the same name…"; `pipe-server.exe.test.ts` "fake server" |
| Nada antes de HELLO; HELLO inválido fecha | `pipe-server.test.ts` "nothing is sent before HELLO…" e `it.each` garbage/magic errado |
| HMAC do cliente antes do JSON; errado → fecha sem responder, log só `{status}` | `pipe-server.test.ts` "client with the wrong key…" (chaves do registro = `status`,`ts`) e "wrong MAC rejected even with huge declared length" |
| `len > 64 KiB` → fecha (`request-too-big`,`len`); exatamente 64 KiB passa | `pipe-server.test.ts` "request above 64 KiB" e "accepts a request of exactly 64 KiB" |
| JSON inválido/fora do schema → `none` (`request-invalid`,`len`) | `pipe-server.test.ts` `it.each` (não JSON, chave extra, sessão ruim, PostToolUse, `permissionDecision` no pedido) |
| Bytes extras e 2º REQUEST ignorados | `pipe-server.test.ts` "extra bytes and a second REQUEST…" (1 `onCall`) |
| `PendingCall`: `receivedAt`, `closed`, `respond` uma vez, `onClose` uma vez | `pipe-server.test.ts` "exposes the validated request…" e "onClose fires once…" |
| Resposta inválida do handler → `none` + `response-invalid`; handler que lança | `pipe-server.test.ts` "invalid response from the handler…" e "handler that throws…" |
| Log por chamada com allowlist de chaves | `pipe-server.test.ts` "delivers a PendingCall…" (conjunto exato de chaves) |
| `helloTimeoutMs` / `requestTimeoutMs` | `pipe-server.test.ts` "connection without HELLO is closed after helloTimeoutMs" e "HELLO without REQUEST…" |
| `close()` com 10 pendentes → 10 `none` em ≤ 1 s, idempotente | `pipe-server.test.ts` "close() with 10 pending calls…" |
| 600 conexões ociosas não impedem chamada válida (SR-030) | `pipe-server.test.ts` "600 idle connections…"; "authenticated pending calls are never evicted…" (teto só com pendentes) |
| Chave copiada; várias instâncias no mesmo processo | `pipe-server.test.ts` "copies the key…" e "several servers run side by side…" |
| `testing/*` (assinaturas fixas) | `hook-ctl.ts`, `raw-client.ts`, `log-capture.ts`; exercitados por todos os testes do exe, da ACL e do servidor |
| Exe real: none → stdout vazio | `pipe-server.exe.test.ts` "none → empty stdout" (trace `action-none`) |
| Exe real: message → stdout exato | `pipe-server.exe.test.ts` "message → exact additionalContext stdout" e "exactly 9 000 UTF-16 units" |
| Exe real: deny → stdout exato com motivo constante | `pipe-server.exe.test.ts` "deny → exact stdout…" |
| Exe real: servidor com chave diferente | `pipe-server.exe.test.ts` "server with a different key…" (trace `server-hmac-mismatch`) |
| Exe real: servidor falso em processo filho | `pipe-server.exe.test.ts` "fake server…" (filho `windowsHide`; trace em `server-hmac-mismatch`/`deadline`/`challenge-read`) |
| ACL: SDDL `O:<sid>D:P(A;;…;;;<sid>)`, 1 ACE, depois de 5 chamadas | `pipe-acl.test.ts` (regex ancorada + contagem de ACEs) |
| Latência p95 ≤ 10 ms (acréscimo do servidor) | `pipe-server.exe.test.ts` "real exe: latency" (40 chamadas, handlers e request→write) |
| Nenhum segredo em logs/erros | `afterAll` de `pipe-server.test.ts`, `pipe-server.exe.test.ts` (inclui stdout/trace do exe) e `pipe-acl.test.ts`; detector provado por `testing/log-capture.test.ts` (novo) |
| Extra do briefing: max_wait do cliente → `onClose` | `pipe-server.exe.test.ts` "client max_wait…"; também "a held call is released by close()" e "production deadlines (connect 20 + handshake 100)" |

Nenhum item ficou sem cobertura. Duas lacunas de prova foram fechadas nesta passada (sem mudar código de produção):
1. O teste de propriedade só declarava `numRuns: 10_000`; agora conta as execuções e exige `≥ 10 000`.
2. O check de "nenhum segredo" só provava que o detector não achou nada; `testing/log-capture.test.ts` prova que ele acharia cada forma (hex, HEX, base64, base64url, latin1, janela parcial) em registros de log e em name/message/code/stack de erros.

## Arquivos
- alterado: `apps/desktop/src/main/control/protocol/response-schema.test.ts` — contador de casos no teste de propriedade (`runs ≥ 10 000`).
- criado: `apps/desktop/src/main/control/testing/log-capture.test.ts` — controles negativos do detector de segredo (8 testes).
- criado: `docs/techlead/relatorios/O2-BE-03b.1-backend-api.md` — este relatório.
- inalterados nesta passada (já commitados como wip): todo `control/protocol/**`, `control/server/**`, `control/testing/{hook-ctl,raw-client,log-capture}.ts` e seus testes.

## Verificação (evidência)
- `pnpm --filter @escritorio/desktop exec tsc --noEmit` → sem erros.
- `pnpm --filter @escritorio/desktop exec eslint src/main/control/protocol src/main/control/server src/main/control/testing --max-warnings 0` → limpo.
- `pnpm --filter @escritorio/desktop exec vitest run src/main/control/protocol src/main/control/server --maxWorkers=4` (3 execuções antes de tocar nos testes) → 8 arquivos, 157 testes, passou nas 3 (7,6 s; 10,6 s; 14,3 s).
- Mesma linha com `src/main/control/testing` incluído (3 execuções depois das mudanças) → 9 arquivos, 165 testes, passou nas 3 (10,9 s; 7,9 s; 4,9 s).
- `vitest run src/main/control --maxWorkers=4` (pasta inteira, com as outras frentes em paralelo, 2 execuções) → 22 arquivos passaram, 1 pulado (benchmark da .3), 361 testes passaram e 1 pulado; sem falhas.
- Propriedade: "every emitted body is exactly one of the three shapes (10 000 cases)" → passou em ~4,9 s com `numRuns: 10_000`; "a valid message survives unchanged (2 000 cases)" → passou.
- ACL (saída real, SID deste usuário):
  - antes: `O:S-1-5-21-…-1001D:(A;;FR;;;WD)(A;;FR;;;AN)(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;S-1-5-21-…-1001)`
  - depois (conexão aberta após 5 chamadas do exe): `O:S-1-5-21-…-1001D:P(A;;0x1f019f;;;S-1-5-21-…-1001)` — protegida, uma única ACE; `restrict` levou 1,6 s e 3,1 s nas duas execuções com `--reporter=verbose` (varia com a carga).
- Nenhum segredo: `findSecret` vazio nos `afterAll` de `pipe-server.test.ts`, `pipe-server.exe.test.ts` e `pipe-acl.test.ts`; `log-capture.test.ts` (8 testes) prova que o detector enxerga as 6 formas.
- Latência (40 chamadas do exe real, p95), execução isolada da pasta protocol+server: handlers 0,88 a 0,91 ms, request→write 0,24 ms, accept→write 29 a 39 ms (dominado pelo `accept→HELLO` de 27 a 38 ms, que é o tempo do cliente autenticando o servidor: dono do pipe, imagem, SID, HMAC; não é custo do servidor). Pasta `control` inteira: handlers 0,52 a 0,63 ms, request→write 0,17 ms, accept→write 2,5 a 3,0 ms.
- Estabilidade do teste "real exe: latency": o teste afirma apenas `p95(handler) ≤ 10` e `p95(request→write) ≤ 10`, medidos dentro do servidor, e portanto resistem à carga (a carga alta aparece em `accept→HELLO` e no relógio de parede do exe, que não são asseridos). Estável nas 7 execuções acima (3+3 da pasta e 2 da pasta inteira, sempre passou) com folga de ~10x; **não foi alterado**.

## Desvios do briefing
Todos são extensões opcionais ou endurecimentos; nenhuma assinatura exigida foi alterada.
- `PipeServerOptions` ganhou `msFrom?: 'request' | 'connection'` (base do `ms` do log; `connection` mede aceitar→resposta escrita, para o bench da .3), `lingerMs?` (padrão 2 000: conexão já respondida que o cliente não fecha é destruída) e `onTiming?(CallTiming)` (carimbos `acceptedAt/helloAt/requestAt/writtenAt` e `handlerMs`, o CPU do próprio servidor no caminho). Exporta também `CallTiming`.
- Teto de conexões (`maxConnections`, padrão 512): ao atingir, o servidor **despeja a conexão mais antiga que ainda não tem chamada pendente** (não autenticada ou já respondida) para admitir a nova (`connection-evicted`); se só restam pendentes, recusa a nova (`connection-limit`). O briefing só dizia "padrão 512 (SR-030)". Chamadas autenticadas pendentes nunca são despejadas.
- Logs ruidosos (`hello-timeout`, `hello-invalid`, `connection-evicted`, `connection-limit`, `request-timeout`) são limitados a 20 por segundo cada, para não inundar o sink sob ataque. Statuses extras além dos do briefing: `listening`, `closed` (com `ms`), `client-closed`, `response-invalid`, `oncall-error`, `request-header-invalid`, `connection-error`, `server-error`, `listen-error`, `pipe-in-use`. O status `handshake-timeout` citado em `ports.ts` não é usado: o servidor emite `hello-timeout` e `request-timeout`.
- `PipeServerError` (código) para erros de listen que não são `EADDRINUSE`; chave ≠ 32 bytes rejeita com `TypeError` sem dados.
- `shortPipeName()` exportado de `pipe-name.ts`; `SID_PATTERN` geral além do `USER_SID_PATTERN` do briefing (pipe-name e ACL aceitam `S-1-…` bem formado, o formato `S-1-5-21` é testado à parte).
- ACL: nome curto e SID chegam ao PowerShell por variáveis de ambiente em vez de entrarem no texto do script (mais seguro que o pedido); script enviado com `-EncodedCommand`; timeout padrão 30 s (medido: 0,65 s isolado, até 3 s com carga). `readPipeSddl` aceita `timeoutMs`.
- `HookCtlRun` tem o campo opcional extra `traceMs` (`t=` da última linha de trace). `testing/` tem helpers extras (`uniqueTestPipeName`, `testSessionId`, `parseTrace`, `parseTraceMs`, `hookCtlTargetDir`).
- `close()` usa orçamento interno de 900 ms para ficar dentro do teto de 1 s de SR-037.
- O teste de latência mede o custo do servidor (handlers e request→write), não o relógio de parede do exe, porque este inclui criação de processo e a autenticação do servidor no cliente, que estão fora do controle do servidor.

## Pendências e riscos
- Aplicar ou não a DACL só do usuário (`restrictPipeToUser`) é decisão da frente .3 (contrato §3 aceita DACL padrão + HMAC no v0, com aviso). Ela custa um PowerShell de 0,7 a 3 s na subida do utilityProcess; o servidor segue funcional enquanto isso (a conexão do PowerShell é fechada em silêncio).
- A chave fica em memória do servidor durante a vida do processo; `close()` a zera, mas Node não garante que cópias intermediárias do HMAC não permaneçam em memória (risco inerente, aceito pelo threat model).
- O primeiro uso do exe recém-compilado pode ser lento (antivírus); por isso os testes do exe têm timeout de 60 s por teste e 10 min no `beforeAll`.
- O benchmark de 300 chamadas da frente .3 está pulado nas execuções da pasta inteira (1 teste pulado); não é desta frente.
- Process espúrio: durante esta passada um comando `python3` mal escrito (heredoc vazio) ficou pendurado na sessão do shell e o `kill` foi negado pelo classificador de modo automático; é um processo ocioso sem janela (PID 8324 no bash do Git) e pode ser encerrado manualmente se aparecer.
