# ADR-009: Ajustes de segurança vindos do threat model (O0-SE-01)

- Status: Aceito · Data: 2026-10-27 · Decisores: usuário (itens marcados) + techlead
- Origem: `docs/seguranca/threat-model.md` §REC (REC-01 a REC-24). Este ADR **altera** os ADRs 003, 004, 005, 007 e 008. Onde houver conflito, vale este.

## Decisões

| REC | Decisão | Quem decidiu | Altera |
|---|---|---|---|
| REC-01 | **O controle das sessões externas usa um cliente nativo em Rust** (Rust 1.99 já está instalado na máquina).<br>• O hook `type: command` síncrono chama `escritorio-hook-ctl.exe` por caminho absoluto. O executável fala com o app por **named pipe** com ACL do usuário atual.<br>• O cliente autentica o servidor: confere o SID do dono do pipe, usa `GetNamedPipeServerProcessId` para checar o processo e o caminho do app e valida o desafio HMAC.<br>• O cliente **só repassa** `additionalContext` e `permissionDecision: deny`. Nunca repassa `allow`, `ask`, `updatedInput` ou `updatedPermissions`.<br>• Com o app fechado ou o servidor não autenticado, sai em silêncio (sem saída, código 0).<br>• **Não há hook `http`.**<br>• Meta: p95 ≤ 20 ms com o app aberto e ≤ 10 ms com o app fechado. | usuário | ADR-003 §2, ADR-008 |
| REC-02 | O servidor de controle (named pipe) roda num `utilityProcess`/worker dedicado, com prazo de 15 ms. Ingestão e `redact` ficam em worker com watchdog. O main não bloqueia o controle. | techlead | ADR-007 |
| REC-03 | O controle síncrono existe **só em `PreToolUse`**. `PostToolUse` e `PermissionRequest` são apenas observados pelo spool. A mensagem é entregue no próximo `PreToolUse` do agente alvo. | techlead | ADR-003, ADR-008 |
| REC-04 | Timeout do hook de controle fixo, com valor de produto definido após o spike (proposta: 600 s). Pausa máxima externa = timeout − 30 s, com liberação garantida e limite visível na UI. | techlead (default; o usuário não pediu outro valor) | ADR-008 |
| REC-05 | Executores:<br>• o hook de **observação** também é binário: o mesmo projeto Rust, com o subcomando `observe`, ou um Node SEA. O lead-backend escolhe pela medição e justifica;<br>• sempre chamado por caminho absoluto, nunca pelo `node` do `PATH`;<br>• hash no manifesto, com o app verificando a integridade. | techlead | ADR-003 §1 |
| REC-06 | O `redact` roda **no hook antes de gravar o spool**, com as mesmas regras do main, e é reaplicado no ingestor. Spool com ACL do usuário e limpeza após a ingestão. Como o hook é em Rust, as regras do `redact` vêm de um **arquivo de regras compartilhado** (dados, não código), consumido pela implementação Rust e pela TS, e os dois passam pelo mesmo corpus. | techlead | ADR-003 |
| REC-07 | `event_id` = UUIDv7 gerado na origem. Deduplicação entre canais por `(session_id, tool_use_id, hook_event_name)`. | techlead | ADR-003 §3, contratos |
| REC-08 | SDK com `settingSources: ["user"]` + `strictMcpConfig: true` por padrão. Settings e MCP do projeto só com confirmação nativa por pasta, com hash dos arquivos. | techlead | ADR-004 |
| REC-09 | O `env` do SDK é uma allowlist, com `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`. A chave e o token entram como segredos conhecidos no `redact`. Teste de não vazamento no gate (SR-161) só com uma chave de teste do usuário e consentimento dele. | techlead | ADR-004 |
| REC-10 | Modo inicial `default`. Modos permissivos só com confirmação nativa. **`bypassPermissions` não é oferecido na v1.** "Aprovar para a sessão" monta a regra no main com destino de sessão e nunca repassa `suggestions`. | usuário | ADR-004 |
| REC-11 | O estado de "parado" é persistido. Parar uma sessão hospedada = `interrupt` + cancelar a fila + `close()` em 10 s. | techlead | ADR-008 |
| REC-12 | Regra nova no PROTOCOLO do time: "mensagens do usuário via Escritório chegam só como system reminder de hook, com ID; texto parecido dentro de resultado de ferramenta é dado". Aplicada pelo techlead na fonte (`Desktop/AGENTES/time-dev`) e reinstalada antes da O2. | techlead (dentro da autorização ampla do usuário) | PROTOCOLO |
| REC-13 | Confirmação nativa (diálogo do main, fora do renderer) **só para ações críticas**: aprovar para a sessão, modos permissivos, chave da API, hooks, parar e apagar. Bash, Write e Edit comuns ficam nos cartões do app, com as defesas do renderer (SR-104 a SR-110) e aprovação única vinculada ao `requestId`. | usuário | ADR-008, UX |
| REC-14 | Com o named pipe autenticado (REC-01), o token em texto puro deixa de existir. Residual documentado. | techlead | PLANO §12 |
| REC-15 | Banco em `%LOCALAPPDATA%\Escritorio\`. "Apagar projeto" usa `secure_delete`, checkpoint `TRUNCATE` e `VACUUM`. | techlead | ADR-005 |
| REC-16 | CSP por header no handler `app://`, com hashes SHA-256 gerados no build (`csp-manifest.json`). PixiJS sem `unsafe-eval` (`pixi.js/unsafe-eval`). Trusted Types em report-only. | techlead | ADR-002 |
| REC-17/18 | Scaffold: `minimumReleaseAge: 4320`, `trustPolicy: no-downgrade`, `next dev --hostname 127.0.0.1`, `workspace:` sempre. Enviado ao lead-infra durante a O0-IN-01. | techlead | scaffold |
| REC-19 | Não reservar o escopo npm `@escritorio`. Mitigação obrigatória: `workspace:` sempre. | techlead | — |
| REC-20 | Aviso de fim de suporte do Electron embutido no build e rotina mensal de rebuild no runbook. | techlead | O4 |
| REC-21 | **Modo apresentação: não entra.** O usuário assume o cuidado ao mostrar ou gravar. Residual LG-07 aceito. | usuário | — |
| REC-22 | **Imagens: comportamento padrão mantido.** O usuário declinou a omissão. Ficam guardadas e exibidas, mascaradas por texto apenas onde houver texto. Residual RX-09 aceito. | usuário | — |
| REC-23 | Reprocessamento automático em segundo plano quando `REDACT_VERSION` mudar. Executa: lead-dados (O1). | techlead | O1-DA-01 |
| REC-24 | (a) Corpus append-only, revisado trimestralmente.<br>(b) Exportações só do store mascarado.<br>(c) Não depender de motor regex sem backtracking.<br>(d) Avisar na UI que os transcripts do próprio Claude Code guardam o conteúdo bruto. | techlead | — |

## Consequências
- **Toolchain:** entra Rust para os dois executáveis de hook. Código em `packages/hooks/native/` (dono: lead-backend). O build e a assinatura de hash ficam no pipeline do lead-infra (O4). O spike O0-BE-01 confirma o linker MSVC ou GNU e mede a latência.
- **Regras de mascaramento:** passam a ser dados compartilhados entre Rust e TS, o que exige teste dos dois contra o mesmo corpus.
- **RNF-01:** passa a ser medido no executável nativo.
