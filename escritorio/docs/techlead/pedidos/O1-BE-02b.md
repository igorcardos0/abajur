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

## 5. Para a O2-BE-03 (servidor real, lead-backend) e O4 (lead-infra)
- O servidor deve segurar **todas** as conexões do alvo durante a pausa; o servidor de teste `packages/hooks/test-server/ctl-test-server.mjs` já faz isso e serve de referência do protocolo.
- O app cria `%LOCALAPPDATA%\Escritorio\{spool,backups,logs}` e `ctl.key` (32 bytes, ACL só do usuário) **antes** de registrar os hooks (`ensureDataDirs` do instalador; a chave é do app).
- O pipeline de build (O4) roda `cargo build --release --locked` em `packages/hooks/native/` e `node packages/hooks/scripts/make-manifest.mjs <binDir> <versão>` para gerar `manifest.json` (hash dos dois exes), que o instalador exige.
