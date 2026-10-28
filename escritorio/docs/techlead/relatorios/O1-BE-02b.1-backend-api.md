# Relatório O1-BE-02b.1 — backend-api → lead-backend (#3)

**STATUS: CONCLUÍDO COM PENDÊNCIAS.** Todos os entregáveis estão prontos e todos os testes passam. Há três pendências:
duas metas de latência não foram atingidas (ver "Pendências") e o caso "SID diferente" foi provado só por teste unitário.

## O que foi feito

1. **`crates/hook-common`** (lib). O código do protótipo virou estes módulos:
   - `run`: `init`, `trace` e `silent`. O watchdog vigia o prazo e o pai morto. Ele sai com `TerminateProcess` e confere a
     data de criação do pai, para não seguir um PID que foi reutilizado.
   - `win`: `OwnedHandle` e SIDs (`token_user_sid` com buffer alinhado e duas chamadas, `sid_eq` por `IsValidSid`+`EqualSid`,
     `sid_string`, `sid_from_string`, `object_owner_sid`). Também `process_image`, `process_sid` e `canon`.
   - `crypto`: CNG (`random_bytes`, `sha256`, `hmac_sha256`, `ct_eq`, `hex`).
   - `stdin`: guarda a cabeça e a cauda da entrada.
   - `fields`: formatos SR-064 do contrato, `meta_from_object` e `meta_from_scan` (primeira ocorrência na cabeça, última na
     cauda), `scan_str` e `sanitize_session`.
   - `time`: `stamp_at`, `utc_now`, `civil`, `uuid_v7`, `is_uuid_v7` e `is_iso_utc_ms`.
   - `config`: o `escritorio-hook.json` ao lado do exe (JSON estrito; arquivo inválido é ignorado inteiro) e os argumentos de
     teste. O nome do pipe é `\\.\pipe\<nome>-<SID>`. Um nome literal começando com `\\` só vale para pipes locais
     `\\.\pipe\…`.
   - O ambiente lido é só `LOCALAPPDATA` e `CLAUDE_PROJECT_DIR`. Nada escreve fora de `trace`.
2. **`escritorio-hook.exe observe`**:
   - watchdog de 2 s;
   - stdin até `escritorio_redact::MAX_INPUT_BYTES` (8 MiB, agora exportado pelo crate);
   - `invalid_json`, `not_object` e `too_big`, com `meta` salvo por varredura;
   - os campos estruturais saem do objeto **antes** do `redact_event(…, 1500 ms)` e voltam depois;
   - `redact_failed` grava só metadados;
   - a linha sai com as chaves na ordem do contrato, por `serde_json`;
   - `create_dir_all`, rotação `-r<N>` a partir de 64 MiB, verificação do caminho por componentes, um `write_all` em modo
     append e `sync_data` (`FlushFileBuffers`);
   - subcomando `version`.
3. **`escritorio-hook-ctl.exe ctl`**, o protótipo com estas mudanças:
   - pipe, chave, allowlist e prazos vêm da configuração; `max_wait_ms` padrão é 570.000;
   - stdin com prazo de 2 s e vigilância do pai desde o início;
   - requisição só com os campos do §5, cada um validado pelo formato (fora do formato vai `null`);
   - `GetFileType` = pipe; autenticação na ordem do §4;
   - resposta validada por uma função pura (`protocol::decide`);
   - as 3 formas de stdout montadas pelo próprio cliente;
   - removidos o canário do spike e o `diag`.
4. **`packages/hooks/test-server/ctl-test-server.mjs`**:
   - modos `pass`, `message`, `pause`, `deny`, `hold`, `evil`, `evil-allow`, `evil-extra`, `evil-huge` e `evil-badmac`;
   - opções `--ready-file`, `--log`, `--quiet` e `--once`;
   - a pausa segura **todas** as conexões do alvo durante a janela, até 64 por sessão;
   - o log grava só os metadados (SR-033).
   - Extra: **`validate-spool.mjs`**, que valida um spool com o `AnySpoolLineSchema` do zod (importa `events.ts` pelo type
     stripping do Node 24). Os testes do `observe` usam esse script.
5. **Testes**: 67 no total.
   - `hook-common`: 23.
   - `escritorio-hook`: 7 unitários e 11 de integração.
   - `escritorio-hook-ctl`: 9 unitários e 17 de integração.
6. **Bench** `packages/hooks/bench/hooks-bench.mjs`: as 5 condições rodam intercaladas, com N = 300 + 5 de aquecimento. Ele
   imprime a tabela e o total − piso e grava `bench/results/*.jsonl`.
7. **`packages/hooks/native/README.md`**: build, dependências, spool/rotação, configuração, argumentos, códigos, testes, bench,
   o que o instalador grava e os hashes.

## Arquivos

Criados ou alterados (todos dentro do escopo):

- `packages/hooks/native/crates/hook-common/src/{lib,run,win,crypto,stdin,fields,time,config}.rs`
- `packages/hooks/native/crates/escritorio-hook/src/{main,spool}.rs`
- `packages/hooks/native/crates/escritorio-hook/tests/observe.rs`
- `packages/hooks/native/crates/escritorio-hook-ctl/src/{main,protocol}.rs`
- `packages/hooks/native/crates/escritorio-hook-ctl/tests/ctl.rs`
- `packages/hooks/native/README.md`
- `packages/hooks/test-server/{ctl-test-server.mjs,validate-spool.mjs}`
- `packages/hooks/bench/hooks-bench.mjs`

Não mexi em:

- `Cargo.toml` e `Cargo.lock` do workspace: nenhuma dependência nova; `--locked` passa.
- `crates/escritorio-redact`, `packages/hooks/src` e `packages/hooks/package.json`.
- `packages/core`, `packages/contracts`, `tests/fixtures` e `docs/` (exceto este relatório).
- `~/.claude` e `%LOCALAPPDATA%\Escritorio` real (`ls` confirma que a pasta não existe).

Os testes usam `LOCALAPPDATA` e as pastas de `std::env::temp_dir()`, e as apagam no fim.

**Script do bench:** a linha já está no `package.json`: `"bench:native": "node bench/hooks-bench.mjs"`. Rode com
`pnpm --filter @escritorio/hooks bench:native`. O bench precisa do build release.

## Verificação

```text
$ cargo build --release --locked                      (packages/hooks/native)
    Finished `release` profile [optimized] target(s) in 18.18s
$ cargo test --release
  escritorio_hook (unit)        7 passed      tests\observe.rs   11 passed
  escritorio_hook_ctl (unit)    9 passed      tests\ctl.rs       17 passed
  hook_common                  23 passed      escritorio_redact (do outro sub) ok
$ cargo clippy --release -p hook-common -p escritorio-hook -p escritorio-hook-ctl -- -D warnings
    Finished `release` profile [optimized]        (0 warnings; também limpo com --all-targets)
$ cargo fmt -p hook-common -p escritorio-hook -p escritorio-hook-ctl --check     → ok
$ packages/hooks: eslint bench test-server --max-warnings 0 → ok ; prettier --check → ok
```

### Evidências dos testes de integração (`cargo test -- --nocapture`)

```text
evidence hold: client gave up at t=124ms, wall=166ms                 (impostor que segura: deadline 20+100 ms)
evidence pipe-absent: t=0ms wall=55ms
evidence parent death: client gone 37ms after the parent was killed  (critério < 500 ms)
evidence pause 1500ms: first=1584ms second=1199ms (started +400ms) total=1601ms   (as duas conexões seguras)
evidence max-wait 300ms: client gave up at t=314ms
evidence watchdog: t=2001ms wall=2019ms                               (observe com stdin que nunca fecha)
evidence concurrency: 20x50 in 7805 ms -> 1000 lines, 0 corrupted, 1000 distinct event_id
evidence zod (1000 concorrentes): {"files":1,"lines":1000,"valid":1000,"invalid":0,"full":1000,"error":0}
evidence zod (37 reais): {"files":37,"lines":37,"valid":37,"invalid":0,"full":37,"error":0}
evidence zod (falhas): {"files":2,"lines":6,"valid":6,"invalid":0,"full":0,"error":6}
evidence EACCES: escritorio-hook: spool-dir t=48ms
```

**Cobertura do `ctl`.** Em todos os casos, stdout vazio e código 0, exceto nos positivos.

- Positivos:
  - `pass` → vazio;
  - `message` → forma exata, com controle C0 removido e aspas escapadas;
  - `deny` → forma exata;
  - mensagem para outro alvo → vazio, e o mesmo servidor entrega ao main;
  - `PostToolUse`, `PermissionRequest` e `SessionStart` → `not-pretooluse`, e o log prova que não houve conexão;
  - stdin de 2 MiB → `deny` entregue, com `"truncated":true` e `stdin_bytes` no log do servidor;
  - stdin inválido → `stdin-invalid`;
  - invocação de produção: o exe é copiado com o `escritorio-hook.json` ao lado e roda só com `ctl --escritorio-hook=v1`; sai
    `deny` sem stderr. Com chave desconhecida na config, aparece `config-ignored`.
- Negativos:
  - chave errada → `server-hmac-mismatch`, e o servidor nunca recebeu metadados;
  - imagem fora da allowlist (`cmd.exe` permitido) → `server-image-not-allowed`; a allowlist vazia (padrão) dá o mesmo;
  - `hold` → `deadline` em ≈ 124 ms;
  - `evil` e `evil-allow` → `response-unknown-action`;
  - `evil-extra` → `response-extra-keys`;
  - `evil-huge` → `response-too-big`;
  - `evil-badmac` → `response-hmac-mismatch`;
  - pipe ausente → `pipe-absent`.
- Unitários: 22 formas de resposta proibidas (`allow`, `ask`, `defer`, `updatedInput`, `updatedPermissions`, `continue`,
  `systemMessage`, `permissionDecision`, chave extra, JSON inválido, não objeto, texto vazio ou longo), mais o limite de 9.000
  unidades UTF-16.

**Cobertura do `observe`.** Em todos os casos, stdout 0 bytes e código 0.

- Formato:
  - os 37 payloads reais produzem linhas válidas, com ordem das chaves, `project_dir` com espaço, `&` e acento, campos
    estruturais idênticos aos do stdin e zod OK;
  - stdin vazio, `not json`, UTF-8 inválido, `[1,2,3]`, `"str"` e 9 MiB (`too_big`, com `meta.session_id` e
    `meta.tool_use_id` da cauda) dão linhas só com metadados, nunca com o conteúdo.
- Falhas de escrita:
  - `spool_dir` com deny (`icacls … /deny *SID:(OI)(CI)(W)`, desfeito no fim) → `spool-dir`;
  - "disco cheio" simulado → `spool-dir` (`spool_dir` aponta para um arquivo) e `spool-open` (arquivo somente leitura, ou
    arquivo travado sem compartilhamento, falha imediata < 500 ms);
  - unidade inexistente → silêncio.
- `session_id` malicioso (`..\..\x`, `../../x`, `a/b`, `C:x`, NUL, `\\?\C:\Windows\x`, 300 caracteres): 7 arquivos com
  SHA-256 dentro de `spool\<data>\` e nada fora.
- Canário `ESCRITORIO_CANARIO` e `ANTHROPIC_API_KEY=sk-ant-FAKE-0000-canario` em 6 cenários (sucesso, inválido, "disco
  cheio", 9 MiB, vazio, não objeto): 0 ocorrências no spool e no stderr.
- Rotação:
  - um arquivo de 64 MiB criado com `set_len` faz a linha ir para `-r2`;
  - com o `-r2` também cheio, vai para `-r3`;
  - um arquivo de 64 MiB − 1 ainda recebe a linha.
- Unitários: o `redact` nunca vê os campos estruturais e eles saem intactos; um campo estrutural inválido passa pelo
  `redact`; a falha do `redact` não deixa o conteúdo na linha.

Com o motor real de `redact` que entrou em paralelo (`REDACT_VERSION 1.0.0+38130c6ff0e5`, `RULES_SOURCE core`), o `observe`
grava `"command":"export GITHUB_TOKEN=[REDACTED:github_pat] && aws x [REDACTED:aws_access_key] && ANTHROPIC_API_KEY=[REDACTED:anthropic_key]"`,
com `session_id` e `tool_use_id` intactos.

### Bench (`node bench/hooks-bench.mjs`, N = 300 + 5, condições intercaladas)

Máquina: i5-13420H ×12, Node 24.22.0, Defender ativo. Outros agentes compilavam em paralelo. Tempos em ms, de parede
(spawn + stdin + espera).

Rodada 1 (2026-10-28T03:40Z):

| condição | p50 | p95 | p99 | máx | p50 − piso | p95 − piso | interno p95 | pico KB | saída |
|---|---|---|---|---|---|---|---|---|---|
| piso (`ctl.exe` sem args) | 29,2 | 45,23 | 97,65 | 229,13 | 0 | 0 | — | — | vazia |
| observe, payload real | 35,92 | 60,42 | 106,14 | 153,3 | 6,72 | 15,19 | 11 | 8.124 | vazia |
| observe, payload com regras | 112,77 | 178,78 | 263 | 437,07 | 83,57 | 133,55 | 121 | 27.228 | vazia |
| ctl, servidor de pé (`pass`) | 34,2 | 59,52 | 110,9 | 333,03 | 5 | 14,29 | 4 | 5.788 | vazia |
| ctl, servidor fora do ar | 29,7 | 50,53 | 94,81 | 292,34 | 0,5 | 5,3 | 0 | 5.376 | vazia |

Rodada 2 (2026-10-28T03:42Z):

| condição | p50 | p95 | p99 | máx | p50 − piso | p95 − piso | interno p95 |
|---|---|---|---|---|---|---|---|
| piso | 29,99 | 46,99 | 95,36 | 209,35 | 0 | 0 | — |
| observe real | 36,33 | 56,89 | 115,22 | 231,81 | 6,34 | 9,9 | 10 |
| observe regras | 116,01 | 175,13 | 222,93 | 466,03 | 86,02 | 128,14 | 119 |
| ctl de pé | 35,04 | 62,76 | 143,24 | 299,24 | 5,05 | 15,77 | 4 |
| ctl fora do ar | 29,99 | 60,12 | 92,47 | 337,8 | 0 | 13,13 | 1 |

O bench não teve nenhum código de saída ≠ 0 e nenhum byte em stdout. Os resultados estão em
`packages/hooks/bench/results/hooks-bench-2026-10-28T03-40-38-417Z.jsonl` e `…03-42-09-558Z.jsonl`.

Leitura: o `ctl fora do ar` é o **mesmo exe** do piso e trabalha 0–1 ms (tempo interno). Mesmo assim, o p95 − piso dele foi
5,3 ms numa rodada e 13,1 ms na outra. Nesta máquina, o p95 de parede tem ruído de ± 10 ms. As medidas estáveis do cliente
são estas:

- `ctl` de pé: p50 − piso ≈ 5 ms, tempo interno p95 4 ms;
- `ctl` fora do ar: p50 − piso ≈ 0 ms, tempo interno p95 ≤ 1 ms;
- `observe` real: p50 − piso ≈ 6,5 ms, tempo interno p95 10–11 ms.

### Dois builds limpos

O `CARGO_TARGET_DIR` temporário foi apagado antes de cada build. Usei uma pasta separada no lugar de `cargo clean` para não
apagar o `target/` que o outro sub usava em paralelo. O `target/release` do workspace deu o mesmo hash.

```text
build A: bb83b88be91a0224bdeb905da6b57fe9d1bc8547a103251878f9e11906792752  escritorio-hook.exe      1.797.632 bytes
         265b35eaeb839df92014fa99a78ccb856f015f2decbaa1266a87dad0089edbe9  escritorio-hook-ctl.exe    251.392 bytes
build B: bb83b88be91a0224bdeb905da6b57fe9d1bc8547a103251878f9e11906792752  escritorio-hook.exe
         265b35eaeb839df92014fa99a78ccb856f015f2decbaa1266a87dad0089edbe9  escritorio-hook-ctl.exe
```

O hash do `escritorio-hook.exe` depende do estado do `escritorio-redact`, que embute as regras. Ele muda se o outro sub
alterar o motor ou as regras. O hash do `ctl` não depende desse crate.

## Desvios do briefing (todos para o lado conservador)

1. Os formatos do `meta` e da requisição do `ctl` usam as regex do contrato zod. `tool_name` usa `[A-Za-z0-9_.:-]{1,256}` e
   `tool_use_id` usa `[A-Za-z0-9_-]{1,128}`, no lugar de "string ≤ 256/128"; sem isso a linha não validaria no
   `SpoolSalvagedMetaSchema`. O `agent_type` (≤ 256) e o texto do `message` (≤ 9.000) são contados em unidades UTF-16, como
   o `max`/`length` do JS e do Claude Code.
2. O `ctl` valida cada campo da requisição pelo formato: um valor inválido vira `null`. O protótipo repassava qualquer string,
   e um campo de 1 MiB estouraria o limite de 64 KiB da requisição.
3. O `ctl` recusa nome de pipe que não seja `\\.\pipe\<1 componente>` e handle que não seja pipe (`GetFileType`), para nunca
   abrir um pipe remoto por SMB.
4. Mudanças no watchdog:
   - sai com `TerminateProcess`;
   - o `ctl` passou a ter prazo de 2 s para o stdin e vigia o pai desde o início (no protótipo, um stdin que não fechava
     segurava o processo);
   - o `observe` não vigia o pai, para não perder o `SessionEnd`.
5. O `meta` também é salvo por varredura no `invalid_json`, não só no `too_big`. Os valores passam pelo formato e os que têm
   escape são recusados.
6. Os campos estruturais são **retirados** antes do `redact` e recolocados depois. Não basta sobrescrevê-los: o motor nunca
   os vê.
7. `--allow` substitui a lista do arquivo; não acrescenta a ela.
8. O cenário de canário "exceção forçada" ficou de fora: forçar um pânico exigiria um gatilho de teste dentro do binário de
   produção, e não incluí isso. No lugar entraram os cenários `too_big` e `not_object`. O caminho de pânico é o gancho
   `set_hook` → `silent("panic")`, coberto só por inspeção.
9. O "disco cheio" foi simulado, e não com um volume cheio de verdade (um VHD exige elevação). Usei `spool_dir` apontando para
   um arquivo, arquivo somente leitura, arquivo travado sem compartilhamento e unidade inexistente.
10. No teste de EACCES, o Windows já recusa o `create_dir_all` da pasta do dia (código `spool-dir`, e não `spool-open`). O
    teste aceita os dois códigos; o resultado é o mesmo: silêncio e nada gravado.
11. O payload sai com as chaves em ordem alfabética, porque o `serde_json` do workspace não tem `preserve_order`. O envelope
    segue a ordem do contrato. Mudar isso exigiria dependência nova (`indexmap`).
12. Não adotei `--remap-path-prefix`: os hashes já batem nesta máquina. A igualdade entre máquinas não foi provada.

## Pendências

1. **`observe` ≤ 50 ms p95 absoluto: não atingido.** O piso desta máquina já é 45–47 ms p95. O `observe` com payload real dá
   57–60 ms p95, com p50 − piso de 6,5 ms e tempo interno p95 de 10–11 ms. Com um **payload que aciona regras**, o tempo
   interno p95 sobe para 119–121 ms e a memória de pico para 27 MB. Esse custo vem do motor `escritorio-redact` (compilação
   das regex sob demanda), não do hook, e estoura a meta de SR-005 (≤ 15 ms p95 de acréscimo) e a do contrato do `redact`
   (≤ 10 ms). Encaminhar ao backend-dados-cache / lead.
2. **`ctl` p95 − piso ≤ 10 ms: dentro da meta só pelo p50 e pelo tempo interno.** O p50 − piso é de ≈ 5 ms com o servidor de
   pé e ≈ 0 ms fora do ar; o tempo interno p95 é de 4 ms e ≤ 1 ms. Pelo p95 de parede, o `ctl` de pé dá 14–16 ms e o fora do
   ar 5–13 ms; como o fora do ar é o mesmo exe do piso, isso é ruído da máquina. Sugiro que o techlead meça o RNF-01 pelo
   p50 − piso e pelo tempo interno p95, ou que rode o bench com a máquina ociosa.
3. **"SID diferente" e "dono diferente"**: sem elevação, não dá para criar um pipe ou processo de outra conta. Provei com
   testes unitários de `sid_eq`, comparando o meu SID com S-1-5-18, S-1-5-32-544 e S-1-5-21-1-2-3-1001, e com bytes
   inválidos. Os passos 2 e 4 do `ctl` usam essa mesma função.
4. Se o `escritorio-redact` mudar, o hash do `escritorio-hook.exe` muda: o manifesto deve ser gerado no fechamento do lock.
5. Modelos: trabalho feito por um único agente (backend-api), sem subagentes.
