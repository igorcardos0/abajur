# Tarefa O1-BE-02b.1 — Binários nativos `escritorio-hook.exe` (observe) e `escritorio-hook-ctl.exe` (ctl) + servidor de teste do pipe
Para: backend-api | De: lead-backend (#3) | Onda: 1 | Tipo: IMPLEMENTACAO

## Contexto
Escritório: app Electron + Next que mostra e controla o time de agentes do Claude Code. Raiz do repo:
`C:\Users\igord\Desktop\AGENTES\escritorio`. Plano: `docs/techlead/PLANO.md` (§5 RF-01/02/04, §6 RNF-01/03/11, §7, O1-BE-02).
Os hooks do Claude Code são capturados por um binário Rust assíncrono (`observe`) que grava no spool, e o controle externo
(mensagem, pausa, parada) usa um cliente nativo síncrono (`ctl`) em `PreToolUse` que fala com o app por named pipe autenticado.
O spike O0-BE-01 provou tudo isso com o protótipo `tests/fixtures/spike/native-ctl/src/main.rs`. **Sua tarefa é transformar o
protótipo em binários de produção**, no workspace Cargo já criado em `packages/hooks/native/` (esqueleto do lead: 4 crates que
compilam; você preenche 3 deles).

Leia antes de começar (obrigatório, nesta ordem):
1. `docs/techlead/tarefas/_regras-paralelo.md` (trava do pnpm, escopo, contratos).
2. `docs/contratos/controle-pipe.md` v0.1 — **o contrato do protocolo do `ctl`**. Siga-o à risca.
3. `docs/contratos/eventos.md` §"Envelope do spool" (`SpoolLineSchema` e `SpoolErrorLineSchema`) e `packages/contracts/src/events.ts`
   (os schemas zod; a linha que você grava TEM de validar em `AnySpoolLineSchema`).
4. `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md` (REC-01, 03, 04, 05, 06, 07).
5. `docs/seguranca/threat-model.md`: §4.1 (HK-01..HK-12), §5.1 SR-001 a SR-009, SR-031 a SR-038, SR-061, SR-064.
6. `docs/techlead/spike-o0-be-01.md`: (b) MSIX e busca de executável, (c), (d), (e), bench de latências, testes negativos do `ctl`,
   `observe` Rust × SEA, toolchain.
7. O protótipo: `tests/fixtures/spike/native-ctl/{src/main.rs,README.md,Cargo.toml,.cargo/config.toml}` e os scripts de teste do
   spike `tests/fixtures/spike/hooks/{ctl-server.mjs,ctl-tests.mjs,observe-tests.mjs,bench-hook.mjs}` (reaproveite a lógica; não
   edite os arquivos do spike).
8. Payloads reais: `tests/fixtures/spike/payloads/hooks/*.json` (37) e o spool real `tests/fixtures/spike/payloads/hooks/spool/`.

## Objetivo
Dois executáveis Windows reproduzíveis, testados por `cargo test`, que (a) nunca derrubam a sessão do Claude Code, (b) gravam no spool
só conteúdo já mascarado, (c) só repassam ao Claude Code `additionalContext` ou `deny` vindos de um servidor autenticado — mais um
servidor de teste do pipe que prova o protocolo ponta a ponta, e um bench que mede o piso do SO e o acréscimo dos hooks.

## Entregáveis
Tudo em `packages/hooks/native/` (crates `hook-common`, `escritorio-hook`, `escritorio-hook-ctl`) e `packages/hooks/test-server/`,
`packages/hooks/bench/`.

### 1. `crates/hook-common` (lib)
Código compartilhado, extraído do protótipo: wrappers Win32 (`OwnedHandle`, `token_user_sid`, `sid_string`, `process_image`,
`process_sid`, `canon`), CNG (`random_bytes`, `hmac_sha256`, `sha256`, `ct_eq`), `read_stdin` limitado (cabeça + cauda),
`scan_str`, `uuid_v7`, `utc_now`/`civil`, `sanitize_session`, watchdog (deadline + pai morto via `NtQueryInformationProcess`),
`silent()`/`trace()`, e **configuração**:
- `escritorio-hook.json` **ao lado do executável** (mesma pasta de `current_exe()`), JSON estrito (campos desconhecidos → ignorar
  o arquivo inteiro e usar padrões; nunca pânico):
  ```json
  {"schema_version":1,"spool_dir":"C:\\Users\\x\\AppData\\Local\\Escritorio\\spool","key_file":"C:\\Users\\x\\AppData\\Local\\Escritorio\\ctl.key",
   "pipe_name":"escritorio-ctl","allowed_server_images":["C:\\Users\\x\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe"],
   "connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}
  ```
  Padrões sem arquivo: `spool_dir` = `%LOCALAPPDATA%\Escritorio\spool`, `key_file` = `%LOCALAPPDATA%\Escritorio\ctl.key`,
  `pipe_name` = `escritorio-ctl`, `allowed_server_images` = vazio (→ o `ctl` nunca autentica ninguém), 20/100/570000.
  O nome final do pipe é `\\.\pipe\<pipe_name>-<SID do usuário>` (contrato §3; o SID vem do token do próprio processo). Se
  `pipe_name` começar com `\\` é usado literalmente (só para testes).
- **Argumentos de linha de comando** (só para testes e bench; o instalador grava apenas `observe --escritorio-hook=v1` e
  `ctl --escritorio-hook=v1`): `--config <arquivo>` (substitui o arquivo ao lado do exe), `--spool-dir`, `--pipe`, `--key-file`,
  `--allow <imagem>` (repetível), `--connect-ms`, `--handshake-ms`, `--max-wait-ms`, `--trace` (stderr com códigos de diagnóstico
  do contrato §7 e `t=<ms>`, `peak_ws_kb=`, como no protótipo). Argumento desconhecido = ignorado. Variáveis de ambiente lidas:
  **só** `LOCALAPPDATA` e `CLAUDE_PROJECT_DIR` (SR-001); nunca serializar `env`/`argv`/payload em erro ou log.
- O crate exporta tudo o que `observe` e `ctl` precisam; sem `println!`/`eprintln!` fora de `trace()`.

### 2. `crates/escritorio-hook` → `escritorio-hook.exe observe` (hook assíncrono em todos os eventos)
Fluxo (baseado no `observe` do protótipo, com as mudanças abaixo):
1. `arm(2000 ms)` + watchdog (SR-003: sai em ≤ 2 s com código 0 em qualquer caso).
2. Lê stdin até **8 MiB** (`fail_closed.max_input_bytes` do arquivo de regras; use `escritorio_redact::MAX_INPUT_BYTES` se o
   crate expuser, senão 8 MiB). Acima disso: linha só com metadados `payload_error: "too_big"`.
3. Parse com `serde_json`. Não é JSON → `invalid_json`; JSON que não é objeto → `not_object`.
4. **Extrai `meta` antes do redact (SR-064)**, só campos com formato válido: `session_id` `[A-Za-z0-9][A-Za-z0-9_-]{7,127}`,
   `hook_event_name` `[A-Z][A-Za-z]{1,63}`, `tool_name` (string ≤ 256), `agent_id` `[A-Za-z0-9_-]{1,64}`, `agent_type` (≤ 256),
   `tool_use_id` (string ≤ 128). Os valores desses campos estruturais **não passam pelo redact** (são recolocados no payload
   mascarado depois, para o `redact` não os alterar).
5. `escritorio_redact::redact_event(payload, Duration::from_millis(1500))` (API em `crates/escritorio-redact/src/lib.rs`; o
   backend-dados-cache implementa o motor em paralelo — hoje é passthrough, **não altere esse crate**). `Err` → linha só com
   metadados `payload_error: "redact_failed"` + `meta` (SR-005/SR-061). Nunca o conteúdo.
6. Monta a linha no formato **exato** de `SpoolLineSchema`/`SpoolErrorLineSchema` (chaves nesta ordem: `schema_version`,
   `event_id`, `spool_ts`, `source`, `redact_version`, `project_dir`, `payload` [, `payload_error`, `stdin_bytes`, `meta`]).
   `redact_version` = `escritorio_redact::REDACT_VERSION`. `event_id` = UUIDv7 minúsculo. Serialize com `serde_json` (uma linha,
   `\n` no fim; nunca `replace` de quebras no texto cru como no protótipo).
7. Grava em `<spool_dir>\<AAAA-MM-DD>\<session saneada>.jsonl` (SR-004): `create_dir_all`, open `append|create`, **um único
   `write_all` da linha inteira**, depois **`FlushFileBuffers`/`sync_data`** (fsync; pedido do techlead). Verifique que o caminho
   final fica dentro de `spool_dir` (compare componentes; `session` saneada nunca contém separador).
8. **Rotação**: se o arquivo alvo já tem ≥ **64 MiB**, grave em `<session>-r<N>.jsonl` (N = 2, 3, …; primeiro N cujo arquivo tem
   < 64 MiB). A pasta diária já é a rotação por data. Documente no README (o ingestor da O2 faz tail de `*.jsonl` da pasta).
9. Sem sessão válida: arquivo `unknown.jsonl` (ou o hash, como `sanitize_session` já faz).
10. **MSIX**: o hook não cria `%LOCALAPPDATA%\Escritorio` fora do spool nem decide nada sobre o pacote; só grava onde a config
    manda (o instalador cria a pasta antes — decisão do techlead). Se `create_dir_all` ou `open` falhar: sai em silêncio.
11. **Invariantes**: 0 bytes em stdout em todos os caminhos; código 0 sempre (inclusive pânico: `set_hook` → `silent`); erro vira
    só código de `--trace`. Subcomando `version` (fora dos hooks, para o instalador/diagnóstico) imprime
    `{"name":"escritorio-hook","version":"<cargo>","redact_version":"<REDACT_VERSION>","rules_source":"<RULES_SOURCE>"}` — é o
    **único** caminho que escreve em stdout, e nunca é registrado no `settings.json`.

### 3. `crates/escritorio-hook-ctl` → `escritorio-hook-ctl.exe ctl` (hook síncrono só em `PreToolUse`)
O `ctl` do protótipo, com estas mudanças:
- Pipe, chave, allowlist e prazos vêm da configuração (item 1), não de `args` obrigatórios.
- `max_wait_ms` padrão **570 000** (timeout do hook 600 s − 30 s, REC-04). Segure a resposta até esse prazo (pausa).
- Ordem de autenticação **exatamente** a do contrato §4 (abrir com `SECURITY_IDENTIFICATION`, dono do pipe = meu SID, PID do
  servidor → imagem canônica na allowlist, SID do token do servidor = meu SID, desafio HMAC). Nada é enviado antes do HMAC do
  servidor validar. Comparações em tempo constante.
- Só os campos do contrato §5 vão na requisição (`v`, `hook_event_name`, `session_id`, `agent_id`, `agent_type`, `tool_name`,
  `tool_use_id`, `truncated`, `stdin_bytes`). stdin > 1 MiB → só metadados por varredura (cabeça/cauda de 64 KiB).
- Resposta: **somente** `{"action":"none"}`, `{"action":"message","text":…}`, `{"action":"deny"}`; qualquer outra chave/valor
  (`allow`, `ask`, `updatedInput`, `updatedPermissions`, `permissionDecision`, `continue`, `systemMessage`, chave extra,
  JSON inválido, > 16 KiB, HMAC errado) → stdout vazio. O cliente monta o stdout sozinho (3 formas do contrato §1), com o motivo
  constante `Parado pelo usuário via Escritório.` no `deny`; `additionalContext` sem controles C0/C1 (exceto `\n`, `\t`), vazio ou
  > 9 000 caracteres → vazio.
- `hook_event_name` ≠ `PreToolUse` → sai antes de conectar. Pai morto → sai (watchdog). Sem servidor → `pipe-absent` em silêncio.
- Remova o canário do spike (`current_exe` renomeado) e o subcomando `diag` (ou mantenha `diag` só se não escrever nada quando
  chamado como hook; preferência: remover).

### 4. Servidor de teste do pipe — `packages/hooks/test-server/ctl-test-server.mjs` (Node 24, sem dependências)
Evolução do `tests/fixtures/spike/hooks/ctl-server.mjs`, só para testes/bench (o servidor real é o Electron, O2-BE-03):
- Opções: `--pipe`, `--key-file` (cria com 32 bytes aleatórios + `icacls /inheritance:r /grant:r <usuário>:F` se faltar),
  `--key-mode file|random`, `--mode pass|message|pause|deny|hold|evil|evil-allow|evil-extra|evil-huge|evil-badmac`, `--target`,
  `--text`, `--pause-ms`, `--once`, `--log <arquivo>`, `--quiet`, `--ready-file <arquivo>` (escreve o PID quando está escutando,
  para os testes sincronizarem).
- **Pausa segura todas as conexões do alvo** enquanto durar (contrato §8 item 4), não só a primeira.
- Loga só os metadados da allowlist (SR-033).
- `--mode evil*` devolve formas proibidas (allow + updatedInput, chave extra, > 16 KiB, HMAC de resposta errado) para provar que o
  cliente descarta.

### 5. Testes (`cargo test` verde; integração em `crates/escritorio-hook-ctl/tests/` e `crates/escritorio-hook/tests/`)
Os testes de integração lançam o exe compilado (`env!("CARGO_BIN_EXE_escritorio-hook-ctl")`) e, quando precisam de servidor,
iniciam `node packages/hooks/test-server/ctl-test-server.mjs` (`node` do PATH só nos testes) com pipe/chave temporários em
`std::env::temp_dir()` e esperam o `--ready-file`. Nunca tocar `~/.claude`, `%LOCALAPPDATA%\Escritorio` real nem o `settings.json`.
Cubra pelo menos:
- `ctl` positivos: `pass` → stdout vazio; `message` → forma exata do contrato; `deny` → forma exata; mensagem para outro alvo → vazio;
  `hook_event_name` ≠ PreToolUse → vazio sem conectar; stdin de 2 MiB → `truncated: true` e `deny` entregue.
- `ctl` negativos (**critério de aceite**): servidor com chave errada (`server-hmac-mismatch`), servidor rodando por imagem fora da
  allowlist (`server-image-not-allowed`), impostor que segura a conexão (`deadline` ≈ 120 ms), `evil` (allow+updatedInput →
  `response-unknown-action`), `evil-extra` (`response-extra-keys`), `evil-huge` (`response-too-big`), `evil-badmac`
  (`response-hmac-mismatch`), pipe ausente (`pipe-absent`), **SID diferente**: simule com `--allow` correto mas servidor cujo dono
  não é o usuário — se não der para criar um pipe de outra conta sem elevação, prove o caminho com um teste unitário da função de
  comparação de SID com dois SIDs distintos e registre a limitação no relatório. Em todos: stdout vazio e código 0.
- Pausa: `--mode pause --pause-ms 1500` → o cliente espera ~1,5 s e sai com vazio/`none`; com `--max-wait-ms 300` sai em ~300 ms
  (`deadline`). Pai morto: teste com um processo intermediário que morre durante a pausa → cliente some em < 500 ms.
- `observe`: linha válida (valide com um parse de JSON e cheque os campos/ordem do envelope; depois eu valido com o zod do
  contrato); stdout 0 bytes e código 0 para: payload real, stdin vazio, stdin inválido, stdin não objeto, stdin de 9 MiB
  (`too_big`), `spool_dir` sem permissão (pasta com `icacls /deny`), disco cheio simulado (grave num arquivo aberto com
  `--spool-dir` apontando para um caminho que falha, ou use um VHD cheio se existir — se não houver forma portátil, simule com
  arquivo somente leitura e registre), `session_id` malicioso (`..\\..\\x`, `/`, `:`, NUL, 300 caracteres) → arquivo dentro do
  spool; 20 processos × 50 eventos → 1 000 linhas, 0 corrompidas; **canário no ambiente** (`ESCRITORIO_CANARIO=sk-ant-FAKE…`) →
  0 ocorrências no spool/stderr em 6 cenários (SR-001); rotação (crie um arquivo de 64 MiB esparso e veja a linha ir para `-r2`).
- `event_id` UUIDv7 distintos em 1 000 linhas; `spool_ts` ISO 8601 UTC.

### 6. Bench — `packages/hooks/bench/hooks-bench.mjs`
Baseado em `bench-hook.mjs` do spike. Mede, com N = 300 (+5 de aquecimento), p50/p95/p99/máx do tempo de parede (spawn + stdin +
espera), para: **piso** (exe que sai na hora: `escritorio-hook-ctl.exe` sem argumentos), `observe` com payload real,
`observe` com um payload que aciona regras (string com `ghp_` + 36 alfanuméricos sintéticos, `AKIA` + 16, etc.), `ctl` com servidor
de pé (`pass`), `ctl` com servidor fora do ar. Imprime a tabela e **total − piso** por condição (meta do techlead: ≤ 10 ms no p95
para o `ctl` e `observe` ≤ 50 ms p95 absoluto) e grava um JSONL em `packages/hooks/bench/results/` (gitignored). Script
`pnpm --filter @escritorio/hooks bench:native` (eu adiciono ao package.json; você entrega o script e me diz a linha).

### 7. `packages/hooks/native/README.md`
Build reprodutível (toolchain 1.99.1 MSVC, `/Brepro`, `cargo build --release --locked`, `--remap-path-prefix` se adotar),
dependências com datas, layout do spool e rotação, arquivo de configuração, argumentos, códigos de diagnóstico, como rodar
testes e bench, o que o instalador grava no `settings.json`, hashes dos binários (dois builds limpos iguais: cole a evidência).

## Critérios de aceite (verificáveis)
- [ ] `cargo build --release --locked` e `cargo test --release` verdes em `packages/hooks/native/` (sem warnings do clippy em
  `cargo clippy --release -- -D warnings` nos 3 crates seus).
- [ ] `observe`: stdout 0 bytes e código 0 em 100 % dos testes de falha listados; 1 000 linhas concorrentes sem corrupção; linha
  no formato do contrato; `fsync` feito; rotação provada.
- [ ] `ctl`: todos os negativos recusados com stdout vazio; `allow`/`updatedInput`/chave extra nunca repassados; pausa e
  `max_wait_ms` respeitados; pai morto encerra.
- [ ] Bench rodado nesta máquina com a tabela no relatório, incluindo o piso e total − piso.
- [ ] Dois builds limpos (`cargo clean` entre eles) com SHA-256 idêntico para cada exe.
- [ ] Nenhum arquivo fora do escopo alterado; nada em `~/.claude`.

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/native/crates/hook-common/**`, `packages/hooks/native/crates/escritorio-hook/**`,
  `packages/hooks/native/crates/escritorio-hook-ctl/**`, `packages/hooks/native/README.md`, `packages/hooks/native/Cargo.lock`
  (só se precisar de dependência nova — justifique com data de publicação ≥ 72 h), `packages/hooks/test-server/**`,
  `packages/hooks/bench/**`.
- Não pode alterar: `packages/hooks/native/Cargo.toml` (workspace; peça se precisar), `crates/escritorio-redact/**` (backend-dados-cache),
  `packages/hooks/src/**` e `packages/hooks/package.json` (backend-async-integracoes / lead), `packages/core/**`, `packages/contracts/**`,
  `tests/fixtures/**`, `docs/**` (exceto seu relatório), `~/.claude/**`.

## Entradas
- `crates/escritorio-redact/src/lib.rs` — API `redact_event(Value, Duration) -> Result<Value, RedactFailure>`, `REDACT_VERSION`,
  `RULES_SOURCE` (passthrough hoje; o motor real chega em paralelo e mantém a assinatura).
- Workspace já criado: `Cargo.toml`, `.cargo/config.toml` (`/Brepro`), `rust-toolchain.toml`, `.gitignore`, `Cargo.lock`.
- Contratos e docs listados no contexto.

## Restrições
- Rust 1.99.1, edição 2024, target `x86_64-pc-windows-msvc`, só as dependências do workspace (`windows-sys`, `serde_json`;
  cripto/RNG pelo CNG). Nenhuma dependência nova sem necessidade real.
- Build em `packages/hooks/native/target/` (gitignored). Rode `cargo` sempre a partir de `packages/hooks/native/`.
- Outro sub trabalha no mesmo workspace em paralelo (crate `escritorio-redact`): não use `--locked` durante o desenvolvimento se o
  `Cargo.lock` mudar por causa dele; o lead fecha o lock no fim. Não edite o crate dele.
- Nada de `pnpm install`/`pnpm add` (não precisa; se precisar, trava de `_regras-paralelo.md` §1).
- Nunca instale hooks de verdade; nunca escreva em `~/.claude`; nunca em `%LOCALAPPDATA%\Escritorio` real (use pastas temporárias).
- Anonimize qualquer caminho de usuário em evidências que forem para o repo (`usuario`).

## Fora de escopo
Instalador TS (outro sub), motor de redact (outro sub), servidor real do Electron (O2), assinatura de código, ingestor.

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-BE-02b.1-backend-api.md` (formato PROTOCOLO §6: o que foi feito, arquivos,
verificação com comandos e saídas reais, desvios, pendências) e o resumo no chat no mesmo formato. Inclua a tabela do bench, os
hashes dos builds e a linha do script `bench:native`.
