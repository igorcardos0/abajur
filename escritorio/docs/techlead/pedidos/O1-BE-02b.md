# Pedidos da O1-BE-02b (lead-backend #3) — contratos e arquivos de outras áreas

Conforme `docs/techlead/tarefas/_regras-paralelo.md` §3: nada abaixo foi alterado por mim; o techlead roteia ao dono.

## 1. `docs/contratos/controle-pipe.md` §2 (dono: lead-backend #1, O0-BE-01) — ajustes vindos da implementação

| O quê | Por quê | Proposta |
|---|---|---|
| Dois executáveis em vez de um | O briefing nomeia `escritorio-hook observe` e `escritorio-hook-ctl`; o workspace Cargo gera `escritorio-hook.exe` (observe) e `escritorio-hook-ctl.exe` (ctl), ambos com hash no manifesto | §2: o hook de observação é `{"type":"command","command":"<bin>\\escritorio-hook.exe","args":["observe","--escritorio-hook=v1"],"async":true,"timeout":10,"onFailure":"continue"}`; o de controle continua como está (`escritorio-hook-ctl.exe`, `["ctl","--escritorio-hook=v1"]`, `timeout: 600`) |
| Parâmetros do cliente num arquivo ao lado do exe | O contrato deixava em aberto ("compilados ou arquivo de configuração ao lado dele com hash") | `<bin>\escritorio-hook.json`: `{"schema_version":1,"spool_dir","key_file","pipe_name":"escritorio-ctl","allowed_server_images":[…],"connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}`; arquivo estrito (campo desconhecido = ignorar o arquivo inteiro e usar padrões); gravado pelo instalador; SHA-256 registrado pelo instalador (`status`/`verify`) |
| Nome do pipe derivado em runtime | O SID vem do token do próprio cliente; não precisa estar no arquivo | `\\.\pipe\<pipe_name>-<SID>`; `pipe_name` que começa com `\\` é literal (só testes) |
| `max_wait_ms` padrão | Decisão do techlead: timeout 600 s, pausa máxima 570 s | §6: `max_wait` = 570 000 ms; o instalador valida `max_wait_ms ≤ timeout − 30 000` |
| `additionalContext` medido em unidades UTF-16 | O teto de 10 000 do Claude Code é `length` do JavaScript | §5: "≤ 9 000 unidades UTF-16" (hoje diz caracteres) |

## 2. `docs/contratos/eventos.md` §"Envelope do spool" (dono: lead-backend #1) — layout do spool

| O quê | Por quê | Proposta |
|---|---|---|
| Rotação por tamanho | Pedido do techlead ("fsync e rotação"); a pasta diária já é rotação por data | Acrescentar: "arquivo `<sessão>.jsonl` com ≥ 64 MiB → a linha vai para `<sessão>-r<N>.jsonl` (N = 2, 3, …). O ingestor faz tail de todos os `*.jsonl` da pasta do dia; a ordem entre arquivos da mesma sessão é pelo `spool_ts`/`event_id` (UUIDv7)" |
| Linha só com metadados com `meta` | Já previsto na v1.1; o hook grava `meta` só com os campos de formato válido (SR-064) e, no `redact_failed`, nunca o conteúdo | Sem mudança de schema; só confirmar o exemplo com `meta` |

## 3. `pnpm-workspace.yaml` (dono: lead-infra) — já tratado pelo techlead
O `pnpm add -D fast-check` do sub escreveu `fast-check: 4.10.2` no `catalog` (efeito de `catalogMode: prefer`). O techlead registra com a infra.

## 4. `docs/infra/env.md` / `.env.example` (dono: lead-infra)
Nenhuma variável de ambiente nova. O binário lê só `LOCALAPPDATA` e `CLAUDE_PROJECT_DIR` (SR-001); `ESCRITORIO_REDACT_RULES` é só de build/teste do crate `escritorio-redact` (documentada no README do crate).

## 5. Correções da revisão de segurança antecipada (2026-10-28) que mudam contrato, servidor e instalador

Feitas em `packages/hooks` pelo lead-backend #3 (SEC-007, 008, 015, 016, 019, 020, 021, 023, 029). O que sai do meu escopo:

| O quê | Dono | Proposta |
|---|---|---|
| `docs/contratos/controle-pipe.md` §4, passos 3–4 | lead-backend #1 | O processo servidor é aberto **uma vez** (`OpenProcess` → imagem, token: SID, `TokenIntegrityLevel`, `TokenIsAppContainer`) e o PID do servidor é reconferido depois. Recusas novas: integridade < Medium (`server-integrity-low`), AppContainer (`server-appcontainer`), PID mudou (`server-pid-changed`), processo não abre (`server-process`) |
| §4, antes do HELLO | lead-backend #1 | O cliente confere dono e DACL de `ctl.key`: dono ≠ usuário → `key-owner-mismatch`; ACE de permissão para SID fora de {usuário, SYSTEM, Administrators}, DACL nula ou ACE de tipo desconhecido → `key-acl-weak` (`key-security-query` se a consulta falhar) |
| §5 (`truncated: true`) | lead-backend #1 e O2-BE-03 (servidor) | Com stdin > 1 MiB só os pares de **nível 1** do prefixo entram na requisição (SEC-007): `tool_use_id` que vem depois de um `tool_input` enorme chega `null`. **O servidor aplica o estado mais restritivo da sessão** (parada/pausa do principal vale para a requisição truncada) |
| §5 (resposta) | lead-backend #1 | `additionalContext`: além de `Cc`, o cliente remove `Cf` bidi e largura zero (U+061C, U+200B–U+200F, U+202A–U+202E, U+2060–U+2064, U+2066–U+2069, U+FEFF, U+00AD, U+180E, U+FFF9–U+FFFB, tags U+E0001/U+E0020–U+E007F, U+1D173–U+1D17A); chave repetida no JSON da resposta → `response-duplicate-key` |
| §7 códigos | lead-backend #1 | Acrescentar: `config-absent`, `server-process`, `server-pid-changed`, `server-appcontainer`, `server-integrity-low`, `key-owner-mismatch`, `key-acl-weak`, `key-security-query`, `response-duplicate-key`, `spool-reparse` |
| `docs/contratos/eventos.md` § envelope | lead-backend #1 | `meta` de linha `too_big`/`invalid_json`: só campos do nível 1 do prefixo (nunca da cauda); `tool_use_id` pode faltar num `too_big` |
| Servidor real (O2-BE-03) | lead-backend #4 | (a) `ctl.key` criado com DACL só do usuário **e rótulo de integridade com `NO_READ_UP`** (SEC-008, metade que é do app); (b) o `utilityProcess` tem de rodar com integridade ≥ Medium e fora de AppContainer, senão o `ctl` recusa; (c) `install()` agora **exige `appExePath`** (caminho absoluto do exe do app; em dev, `electron.exe`, e o `status` avisa `image_dev_electron`) e aceita `pipeName`/`maxWaitMs`; `verify()`/`status()` devolvem `control` |
| Pipeline (O4) | lead-infra | Produção: `pnpm --filter @escritorio/hooks build:native` (sem features) e **só então** `make-manifest.mjs`. `test:native`/`clippy:native`/`bench:native` compilam com `--features escritorio-hook/test-args,escritorio-hook-ctl/test-args` (SEC-020: o binário de produção não aceita `--config`, `--spool-dir`, `--pipe`, `--key-file`, `--allow`; sem `escritorio-hook.json` válido ao lado do exe ele sai em silêncio). O crate `escritorio-redact` só aceita `ESCRITORIO_REDACT_RULES` com `--features test-rules` e **falha o build** sem `packages/core/redact/rules.json` (SEC-029) |
| `docs/contratos/redact-regras.md` §6 (semântica) + vetores | lead-backend #2 (`packages/core/redact`) | O TS 1.1.0 ganhou semântica nova fora do contrato (engine.ts +195 linhas): recorte do casamento em volta de marcadores `[REDACTED:…]` colados (SEC-004), extensão da máscara até o fim da sequência de token nas regras `jwt`/`header` (SEC-018, `isTailCode`), marcador `base64_nao_examinado` quando a visão base64 desiste (SEC-005), e as visões (`views.ts`). O comparador acusa **15 divergências Rust × TS**, todas nos casos novos (P-R015–P-R022, `borda:sec004_*`, `sec005_*`, `sec018_*`); os 442 casos anteriores e 21/22 eventos continuam iguais. Pedido: publicar essas regras na §6 do contrato (changelog v1) com os vetores em `conformidade.jsonl`; o Rust acompanha numa tarefa de correção do crate `escritorio-redact` (estimativa: `engine.rs` ~150 linhas + testes), e até lá o hook grava com a semântica 1.0.x sobre o catálogo 1.1.0 (recall do corpus continua 100 %; a divergência é só nos casos de borda novos) |
| `docs/seguranca/threat-model.md` | lead-seguranca | Os SR-NEW-01..09 da revisão (§6) estão implementados no cliente onde cabiam: integridade ≥ Medium, abertura única do processo, binário sem args de teste, resposta sem chave duplicada, metadados só do nível 1, dono/ACL da chave. Pipe nativo com DACL (SEC-024) e `NO_READ_UP` da chave ficam para o servidor (O2) |

## 6. Para a O2-BE-03 (servidor real, lead-backend) e O4 (lead-infra)
- O servidor deve segurar **todas** as conexões do alvo durante a pausa; o servidor de teste `packages/hooks/test-server/ctl-test-server.mjs` já faz isso e serve de referência do protocolo.
- O app cria `%LOCALAPPDATA%\Escritorio\{spool,backups,logs}` e `ctl.key` (32 bytes, ACL só do usuário) **antes** de registrar os hooks (`ensureDataDirs` do instalador; a chave é do app).
- O pipeline de build (O4) roda `cargo build --release --locked` em `packages/hooks/native/` e `node packages/hooks/scripts/make-manifest.mjs <binDir> <versão>` para gerar `manifest.json` (hash dos dois exes), que o instalador exige.
