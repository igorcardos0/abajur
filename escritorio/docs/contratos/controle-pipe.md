# Contrato do canal de controle por named pipe (v0.4)

## Changelog

| Versão | Data | Autor | Mudança |
|---|---|---|---|
| 0.1 | 2026-10-27 | backend-async-integracoes (O0-BE-01.1) | Proposta inicial, validada pelo protótipo `tests/fixtures/spike/native-ctl` e pelo servidor de teste `tests/fixtures/spike/hooks/ctl-server.mjs` |
| 0.2 | 2026-10-28 | backend-api (O2-BE-03c.1) | Ajustes da implementação (pedido `docs/techlead/pedidos/O1-BE-02b.md` §1): dois executáveis (`escritorio-hook.exe` observe e `escritorio-hook-ctl.exe` ctl), parâmetros do cliente em `escritorio-hook.json` ao lado do exe, nome do pipe derivado do SID em runtime, `max_wait_ms` padrão 570 000 e `additionalContext` medido em unidades UTF-16 |
| 0.3 | 2026-10-28 | lead-backend #6 (O2-BE-03c, pedido `docs/techlead/pedidos/O1-BE-02b.md` §5) | Revisão de segurança antecipada do cliente (SEC-007, 008, 015, 016, 019–021, 023): processo servidor aberto uma vez, com integridade ≥ Medium, fora de AppContainer e PID reconferido (§4); dono e DACL da `ctl.key` conferidos antes do HELLO (§4); `truncated: true` só com os pares de nível 1 e o servidor aplica o estado mais restritivo da sessão (§5); `additionalContext` sem `Cf` bidi/largura zero e resposta com chave repetida recusada (§5); códigos novos (§7); requisitos do servidor real (§3) |
| 0.4 | 2026-10-28 | backend-async-integracoes (USO-01.1) | Protocolo igual. A chave e o spool saem do AppData (virtualizado pelo MSIX do Claude Desktop): `key_file` = `%USERPROFILE%\.abajur\control\ctl.key` (§2, §4); os códigos de falha passam a ser gravados no diagnóstico dos hooks conforme a política (§7); a lição do MSIX estava errada e foi corrigida (§8 item 2) |

Partes: **cliente** = `escritorio-hook-ctl.exe ctl` (`packages/hooks/native`, O1), chamado pelo hook `PreToolUse` síncrono;
**servidor** = servidor de controle do app (`utilityProcess`, O2, REC-02). Decisões de origem: ADR-009 (REC-01, REC-03, REC-04),
SR-031 a SR-038. Evidências: `docs/techlead/spike-o0-be-01.md`.

## 1. Invariantes do cliente

1. Código de saída **sempre 0**. stderr vazio (só com `--trace`, que nunca vai no `settings.json`).
2. stdout é **exatamente** uma de três formas, montadas pelo próprio cliente (nunca ecoa o servidor):
   - vazio;
   - `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"<texto>"}}`;
   - `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Parado pelo usuário via Escritório."}}`.
3. Qualquer falha (pipe ausente, servidor não autenticado, prazo estourado, resposta fora do schema) = stdout vazio.
4. O cliente **nunca** emite `allow`, `ask`, `defer`, `updatedInput`, `updatedPermissions`, `continue`, `systemMessage`.
5. O cliente não manda nada ao servidor antes de autenticá-lo (§4) e nunca manda `tool_input`/`tool_response` (§5).

## 2. Configuração do hook (gerada pelo instalador, O1)

Dois executáveis, ambos com hash no manifesto do instalador: `escritorio-hook.exe` (observação, grava o spool) e
`escritorio-hook-ctl.exe` (controle, este contrato). O hook de **observação** é assíncrono e nunca bloqueia:

```json
{"type":"command","command":"<bin>\\escritorio-hook.exe","args":["observe","--escritorio-hook=v1"],"async":true,"timeout":10,"onFailure":"continue"}
```

O de **controle** (síncrono, `PreToolUse`):

```json
{
  "matcher": "*",
  "hooks": [
    {
      "type": "command",
      "command": "C:\\Users\\<usuario>\\AppData\\Local\\Programs\\Escritorio\\resources\\hooks\\escritorio-hook-ctl.exe",
      "args": ["ctl", "--escritorio-hook=v1"],
      "timeout": 600,
      "onFailure": "continue"
    }
  ]
}
```

- Exec form (`args`), caminho absoluto, sem `shell`, sem `if` (SR-007, SR-009). O spike provou que, em exec form, o Claude Code
  resolve um `command` sem caminho **só pelo PATH** (o `cwd` da sessão não entra) — mesmo assim o caminho é absoluto.
- `timeout` = pausa máxima + 30 s (REC-04). O spike provou pausas de 30 s, 120 s e **660 s com `timeout: 900`** (não há teto em 600 s).
- Parâmetros do cliente (v0.2): arquivo **`<bin>\escritorio-hook.json`** ao lado dos exes, gravado pelo instalador, com o SHA-256
  registrado pelo instalador (`status`/`verify`, SR-008):
  `{"schema_version":1,"spool_dir":"…","key_file":"…","pipe_name":"escritorio-ctl","allowed_server_images":["<exe do app>"],"connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}`.
  Arquivo **estrito**: campo desconhecido ou inválido = o arquivo inteiro é ignorado e valem os padrões compilados.
  `allowed_server_images` vazio (padrão) = o `ctl` não autentica nenhum servidor e fica em silêncio (pedido O2-BE-03b §3: o
  instalador grava o caminho do exe do app empacotado e regrava a cada atualização). O instalador valida
  `max_wait_ms ≤ timeout − 30 000`. No spike os parâmetros vieram por `args` (`--pipe`, `--allow`, `--key-file`, `--max-wait-ms`).
- USO-01 (v0.4): o app grava sempre `spool_dir` = `%USERPROFILE%\.abajur\spool` e `key_file` =
  `%USERPROFILE%\.abajur\control\ctl.key` (o esquema do arquivo **não mudou**: uma chave nova faria um binário antigo ignorar o
  arquivo inteiro). Os padrões compilados (`%LOCALAPPDATA%\Escritorio\spool` e `…\ctl.key`) só valem para o build de teste e
  para um config parcial. Quando os hooks estão no `settings.json` e o arquivo sumiu (a atualização do app o apaga), é
  inválido ou aponta para outras pastas, o app o regrava no arranque (`reconcileHookConfig`), sem tocar no `settings.json`.

## 3. Nome do pipe e servidor

- Nome (derivado em runtime, v0.2): `\\.\pipe\<pipe_name>-<SID do usuário>`, com `pipe_name` = `escritorio-ctl` por padrão; o SID vem
  do token do próprio cliente e não fica no arquivo. Um `pipe_name` que começa com `\\` é usado literalmente (só testes).
  Ex.: `\\.\pipe\escritorio-ctl-S-1-5-21-…-1001`. Pipes são **globais** na máquina
  (não são separados por sessão de logon nem virtualizados pelo MSIX): o SID evita colisão entre contas. O nome não é segredo.
- O servidor usa `net.createServer().listen(nome)` (Node 24). Fatos medidos no spike:
  - o libuv cria o pipe com `FILE_FLAG_FIRST_PIPE_INSTANCE`: se outro processo criou o nome antes, `listen` falha com
    **`EADDRINUSE`** (provado com um impostor). O app deve alertar "pipe ocupado — possível sequestro" e **não** trocar de nome.
  - DACL padrão do pipe criado pelo Node (sem `SECURITY_ATTRIBUTES`), lida pelo `diag`:
    `O:<usuário>D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<usuário>)(A;;FR;;;WD)(A;;FR;;;AN)` — controle total para SYSTEM, Administradores
    e o usuário; **leitura para Everyone e Anonymous**. Outra conta consegue abrir o pipe só para leitura (ocupa uma instância), mas
    não consegue escrever o `HELLO`; o servidor não envia nada antes do `HELLO`.
  - O Node não oferece como **restringir** essa DACL: a API `net` não aceita `SECURITY_ATTRIBUTES`, e `readableAll`/`writableAll`
    só ampliam o acesso. Restringir exige addon nativo ou um servidor de pipe nativo (decisão da O2). Mitigação aceita no v0:
    autenticação mútua por HMAC (§4) + limite de conexões por cliente (SR-030/SR-037).
- Imagem do processo servidor = executável do app instalado (o `utilityProcess` roda com a imagem do Electron do app). Allowlist
  com esse caminho canônico (o spike usou `node.exe`; o caminho do alias do fnm foi canonizado para o real).

## 4. Autenticação do servidor pelo cliente (ordem obrigatória)

| Passo | Chamada | Falha → |
|---|---|---|
| 1 | `CreateFileW(nome, GENERIC_READ\|GENERIC_WRITE, 0, NULL, OPEN_EXISTING, SECURITY_SQOS_PRESENT\|SECURITY_IDENTIFICATION)` — o servidor só consegue **identificar** o cliente, nunca se passar por ele. `ERROR_PIPE_BUSY` → `WaitNamedPipeW(nome, 20 ms)` uma vez | `pipe-absent` / `pipe-busy` → silêncio |
| 2 | `GetSecurityInfo(SE_KERNEL_OBJECT, OWNER_SECURITY_INFORMATION)` → dono == SID do token do cliente (`EqualSid`) | `owner-mismatch` |
| 3 | `GetNamedPipeServerProcessId` → `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` **uma única vez** (v0.3); do mesmo handle: `QueryFullProcessImageNameW` → caminho canônico na allowlist | `server-pid` / `server-process` (não abre) / `server-image-not-allowed` |
| 4 | `OpenProcessToken(TOKEN_QUERY)` do mesmo handle → `TokenUser` == SID do cliente; `TokenIntegrityLevel` ≥ **Medium**; `TokenIsAppContainer` = falso. Depois, `GetNamedPipeServerProcessId` de novo: o PID tem de ser o mesmo | `server-token-sid-mismatch` / `server-integrity-low` / `server-appcontainer` / `server-pid-changed` |
| 4b | Antes do HELLO (v0.3): a `ctl.key` tem dono == SID do usuário e DACL só com ACEs de permissão para {usuário, SYSTEM, Administrators}; DACL nula, ACE de tipo desconhecido ou de outro SID recusam | `key-owner-mismatch` / `key-acl-weak` / `key-security-query` (consulta falhou) |
| 5 | Desafio HMAC mútuo (§5) com a chave de 32 bytes | `server-hmac-mismatch` |

Requisitos do **servidor real** que decorrem dos passos acima (v0.3; donos: `apps/desktop/src/main/control`, pedido ao
techlead em `docs/techlead/pedidos/O2-BE-03c.md`): (a) a `ctl.key` é criada com DACL só do usuário **e** rótulo de
integridade obrigatório com `NO_READ_UP` (SEC-008); (b) o `utilityProcess` roda com integridade ≥ Medium e fora de
AppContainer, senão o cliente recusa; (c) a imagem do servidor (o exe do app; em desenvolvimento, `electron.exe`) está em
`allowed_server_images`, que o instalador grava com o `appExePath` obrigatório de `install()`.

Chave: 32 bytes aleatórios num arquivo com ACL só do usuário (sem herança), criado pelo app na instalação, fora do pacote MSIX
(ver §8). **Local (v0.4, USO-01): `%USERPROFILE%\.abajur\control\ctl.key`** (+ `ctl.key.sealed`, a cópia protegida do app);
a pasta `.abajur` e as três subpastas não podem ser junction/link simbólico (`HOOKS_DIR_UNSAFE`). Antes ficava em
`%LOCALAPPDATA%\Escritorio\ctl.key`, onde uma cópia velha na área privada do pacote MSIX encobria a real (o hook lia uma chave
que não era a do app: `server-hmac-mismatch`). No spike: `%LOCALAPPDATA%\Escritorio-spike\ctl.key`, criado pelo servidor de teste com
`icacls <arquivo> /inheritance:r /grant:r <usuário>:F`. Com processo elevado, o dono do pipe pode ser `BUILTIN\Administrators`
(não testado: o spike rodou sem elevação) — a O2 decide se aceita esse SID no passo 2.

## 5. Mensagens (bytes, little-endian)

Todas começam com o magic `ESC1` (4 bytes) e 1 byte de tipo. HMAC = HMAC-SHA256(chave, contexto ‖ dados).

| # | Direção | Formato | Tamanho |
|---|---|---|---|
| 1 | C → S `HELLO` | `ESC1` · `0x01` · `nc` (32 bytes aleatórios) | 37 |
| 2 | S → C `CHALLENGE` | `ESC1` · `0x02` · `ns` (32) · `HMAC("escritorio-ctl/v1/server" ‖ nc ‖ ns)` (32) | 69 |
| 3 | C → S `REQUEST` | `ESC1` · `0x03` · `HMAC("escritorio-ctl/v1/client" ‖ ns ‖ nc)` (32) · `len` (u32) · JSON (`len` bytes, ≤ 64 KiB) | 41 + len |
| 4 | S → C `RESPONSE` | `ESC1` · `0x04` · `HMAC("escritorio-ctl/v1/response" ‖ nc ‖ ns ‖ corpo)` (32) · `len` (u32) · JSON (≤ 16 KiB) | 41 + len |

- O cliente só envia o `REQUEST` depois de validar o `CHALLENGE` (comparação em tempo constante). O servidor só lê o JSON depois de
  validar o HMAC do cliente; HMAC errado → fecha a conexão sem responder e registra só `{status: "client-hmac-mismatch"}`.
- O HMAC da resposta amarra o corpo à sessão de handshake (`nc`, `ns`).
- Uma conexão = uma chamada de ferramenta. Pausa = o servidor demora a enviar a mensagem 4.

### Requisição (JSON da mensagem 3)

```json
{"v":1,"hook_event_name":"PreToolUse","session_id":"…","agent_id":"a0492852282ea0230","agent_type":"spike-b","tool_name":"Read","tool_use_id":"toolu_…","truncated":false,"stdin_bytes":712}
```

- Só esses campos (SR-033). `agent_id`/`agent_type` = `null` no agente principal (no payload do hook eles **não existem** no main).
- stdin até 1 MiB: parse completo. Acima (v0.3, SEC-007): o cliente extrai **só os pares de nível 1 do prefixo** e marca
  `truncated: true`; um `tool_use_id` que vem depois de um `tool_input` enorme chega `null` (no payload real ele vem
  **depois** de `tool_input`). Nunca usa campos da cauda.
- **`truncated: true` no servidor**: a requisição não identifica com segurança a chamada; o servidor aplica o **estado mais
  restritivo da sessão** (parada ou pausa do agente principal vale para ela; parada de qualquer alvo da sessão = `deny`) e
  não entrega mensagem que dependa de `tool_use_id`.
- `hook_event_name` diferente de `PreToolUse` → o cliente sai em silêncio sem conectar (REC-03).

### Resposta (JSON da mensagem 4) e o que o cliente imprime

| Resposta do servidor | Chaves permitidas | stdout do cliente |
|---|---|---|
| `{"action":"none"}` | `action` | vazio |
| `{"action":"message","text":"…"}` | `action`, `text` | `additionalContext` = `text` sem controles C0/C1 (exceto `\n`, `\t`); vazio ou > 9.000 **unidades UTF-16** (o teto de 10.000 do Claude Code é o `length` do JavaScript) → vazio |
| `{"action":"deny"}` | `action` | `deny` com o motivo **constante** do cliente (SR-038) |
| qualquer outra coisa (`allow`, `ask`, `updatedInput`, chave extra, **chave repetida**, JSON inválido, HMAC errado, > 16 KiB) | — | vazio (`response-unknown-action`, `response-extra-keys`, `response-duplicate-key`, …) |

Limpeza do `text` (v0.3): além dos controles C0/C1, o cliente remove os `Cf` bidi e de largura zero — U+00AD, U+061C, U+180E,
U+200B–U+200F, U+202A–U+202E, U+2060–U+2064, U+2066–U+2069, U+FEFF, U+FFF9–U+FFFB, as tags U+E0001 e U+E0020–U+E007F e
U+1D173–U+1D17A. O teto de 9 000 unidades UTF-16 vale depois da limpeza.

O rótulo e o ID da mensagem (SR-036) são montados pelo **main** ao enfileirar; o cliente não interpreta o texto.

## 6. Prazos

| Fase | Prazo (padrão do protótipo) | Ao estourar |
|---|---|---|
| Conectar | `WaitNamedPipeW` 20 ms, só em `ERROR_PIPE_BUSY` | silêncio |
| Conectar + autenticar + enviar | 120 ms (20 + 100) | silêncio (`deadline`); impostor que segura a conexão custa ~125 ms por chamada (medido) |
| Esperar a decisão (pausa) | `max_wait` = timeout do hook − 30 s (REC-04): **570 000 ms** com `timeout: 600` (padrão de `max_wait_ms`, v0.2) | silêncio: a ferramenta segue |
| Processo pai (Claude Code) morreu | verificação contínua por `WaitForSingleObject(pai)` | silêncio imediato (medido: 31 ms) |

Se o Claude Code estoura o `timeout` do hook, ele **cancela e mata** o cliente (registro `hook_cancelled`, `timedOut: true`) e a
ferramenta roda normalmente com `onFailure: "continue"`; nenhum processo fica órfão (medido com `timeout: 10` e pausa de 20 s).

## 7. Códigos de diagnóstico (`--trace`)

`not-pretooluse`, `stdin-invalid`, `pipe-absent`, `pipe-busy`, `pipe-open-failed`, `self-sid`, `owner-query-failed`,
`owner-mismatch`, `server-pid`, `server-image`, `server-image-not-allowed`, `server-token-sid-mismatch`, `key-unreadable`, `rng`,
`hello-write`, `challenge-read`, `server-hmac-mismatch`, `request-write`, `response-read`, `response-too-big`, `response-body`,
`response-hmac-mismatch`, `response-invalid`, `response-not-object`, `response-unknown-action`, `response-extra-keys`,
`message-no-text`, `message-size`, `deadline`, `parent-exited`, `action-none`, `emitted-deny`, `emitted-message`, `panic`.
Novos na v0.3: `config-absent` (sem `escritorio-hook.json` válido ao lado do exe: o binário de produção não aceita argumentos de
teste e sai em silêncio), `server-process`, `server-pid-changed`, `server-appcontainer`, `server-integrity-low`,
`key-owner-mismatch`, `key-acl-weak`, `key-security-query`, `response-duplicate-key`, `spool-reparse`.
Todos terminam com código 0. Em produção, o cliente pode gravar só o código (sem payload) num log com ACL do usuário, se a O1 quiser
telemetria local.

**v0.4 (USO-01): os códigos são gravados no diagnóstico dos hooks** (`<pai do spool_dir>\diag\ctl.jsonl`, com o config do app
`%USERPROFILE%\.abajur\diag\ctl.jsonl`; formato, rotação e leitura em `docs/contratos/eventos.md`, "Diagnóstico dos hooks"),
uma linha só com metadados (`ts`, `hook`, `code`, `version`) por execução que falhou, conforme a política:
- **falha** (grava): `config-absent`, `config-ignored`, `pipe-name-invalid`, `self-sid`, `key-unreadable`,
  `key-owner-mismatch`, `key-acl-weak`, `key-security-query`, `owner-mismatch`, `server-image-not-allowed`,
  `server-token-sid-mismatch`, `server-appcontainer`, `server-integrity-low`, `server-hmac-mismatch`,
  `response-hmac-mismatch`, `rng`, `hmac`, `panic`;
- **sucesso** (arquiva as falhas em `ctl.resolved.jsonl`): `action-none`, `emitted-deny`, `emitted-message`;
- **neutro** (não toca o disco): todo o resto, inclusive `pipe-absent`, `pipe-busy`, `deadline` e `parent-exited` (o app
  fechado ou uma pausa cortada não são falhas).
O diagnóstico liga logo depois da leitura do config e antes do portão de produção (para o `config-absent` também ser
gravado). Invariantes do §1 inalterados: stdout vazio, código 0, stderr só com `--trace`. O app mostra as falhas na tela de
Hooks com o motivo (`key_mismatch`, `key_unreadable`, `server_refused`, `config_missing`, …), nunca com o código cru.

## 8. Lições do spike que entram no contrato

1. **Latência:** o custo do cliente é 2–4 ms (p95 medido dentro do processo), mas **criar qualquer processo** nesta máquina custa
   p95 ≈ 43 ms fora do pacote do Claude Desktop e ≈ 57 ms dentro dele (Defender em tempo real ativo). As metas de p95 ≤ 20 ms /
   ≤ 10 ms do RNF-01 não são atingíveis por **nenhum** hook `command` aqui; o cliente soma ~5 ms ao piso. Proposta ao techlead:
   medir o RNF-01 como acréscimo sobre o piso de criação de processo da máquina (≤ 10 ms p95) e registrar o piso no diagnóstico.
2. **MSIX (corrigido na v0.4, USO-01):** sessões iniciadas pelo Claude Desktop rodam os hooks com o `AppData` **virtualizado**
   pelo pacote MSIX dele (mesmo sem identidade de pacote: `GetCurrentPackageFullName` = 15700 num processo filho, medido).
   A lição do spike ("criar `%LOCALAPPDATA%\Escritorio\` antes, fora do pacote, e as gravações vão para o lugar real") só
   vale enquanto a **cópia privada** do pacote não tem a mesma pasta. Medido pelo lead (USO-01, binário de produção, shell
   virtualizado desta sessão): pasta só no AppData real → o hook grava no real; pasta nova no `%LOCALAPPDATA%` → ela e o
   arquivo nascem em `%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Local\…` e o `spool_dir` canônico também cai lá (o hook
   grava sem saber, `observed`); pasta no real **e** na cópia privada → a cópia privada encobre a real: o arquivo novo nasce
   nela com 0 byte, o caminho final não bate com o `spool_dir` canônico (o real) e a checagem SEC-016 recusa
   (`spool-reparse`) — exatamente o USO-01. Basta um processo dentro do pacote tocar o caminho uma vez para a cópia privada
   existir para sempre (na máquina do usuário, as execuções de desenvolvimento do próprio app dentro de sessões do Claude
   Desktop criaram `LocalCache\Local\Escritorio`, com uma `ctl.key` e um `escritorio.db` velhos que **encobrem** os reais).
   Por isso spool, chave e diagnóstico ficam em **`%USERPROFILE%\.abajur\`**, que o MSIX não virtualiza em nenhum desses
   casos (medido: o arquivo fica no perfil real). O banco e o resto dos dados do app (só o app os lê) continuam em
   `%LOCALAPPDATA%\Escritorio`. Pipes não são afetados.
3. **Mensagem entregue não é mensagem obedecida:** o `additionalContext` chega só ao agente alvo, como bloco de sistema
   `PreToolUse:<ferramenta> hook additional context: …` logo após o resultado da ferramenta. Sem a regra de canal (REC-12) no prompt
   do agente, o haiku tratou o texto como injeção e ignorou; com a regra e texto natural, obedeceu. O rótulo + ID + regra do
   PROTOCOLO são obrigatórios, e a UI deve mostrar "entregue" (não "lida/obedecida").
4. **Chamadas em paralelo:** o modelo pode emitir duas ferramentas em paralelo; pausar uma conexão não segura a outra. A pausa é
   por chamada, então o servidor deve pausar **todas** as conexões do alvo enquanto a pausa estiver ativa (não só a primeira).
5. **`deny`:** uma única negação já faz o agente parar e devolver ao pai (subagente) ou ao usuário (main).
