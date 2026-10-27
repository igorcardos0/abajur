# Tarefa O1-BE-02b: Hooks: binários Rust e instalador (`packages/hooks`)
Para: lead-backend (instância #3) | De: techlead | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: Fable 5.1, esforço alto

## Contexto
Escritório: app Electron + Next que mostra e controla o time de agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

Leia antes de começar:
- `docs/techlead/PLANO.md`: §7, §12, O1-BE-02;
- `docs/techlead/adr/ADR-003-captura-hibrida.md`, `ADR-008-semantica-de-controle.md` e **`ADR-009-ajustes-de-seguranca-o0.md`**, que prevalece: não existe mais hook http;
- `docs/seguranca/threat-model.md`: os SR de hooks e backend, REC-01..REC-11 e REC-23;
- o spike `docs/techlead/spike-o0-be-01.md`, em especial (b), (c), (d), (e), toolchain, latências, testes negativos do `ctl`, `observe` Rust × Node SEA e a virtualização MSIX do Claude Desktop, que afeta o caminho do spool;
- o protótipo em `tests/fixtures/spike/native-ctl/`;
- `docs/techlead/tarefas/_regras-paralelo.md` (**obrigatório**).

A O1-BE-02 original foi dividida. A instância #2 do lead-backend faz `packages/core` (reducer, frases, `redact` TS, métricas). Você faz a captura e o controle do lado do Claude Code.

## Objetivo
Transformar o protótipo do spike em binários de produção, testados, e criar o instalador seguro dos hooks.

## Entregáveis em `packages/hooks`
1. **Workspace Cargo** em `packages/hooks/native/`, com build reprodutível e documentado: o target, MSVC ou GNU, sai do que o spike provou.
   - **`escritorio-hook observe`** (hook async em todos os eventos):
     - lê o payload do stdin e aplica o `redact` antes de gravar;
     - gera `event_id` UUIDv7 e grava uma linha no spool em `%LOCALAPPDATA%` (resolva o caso MSIX do spike), com fsync e rotação;
     - nunca falha a sessão: exit 0 sempre, e o erro vira linha de erro no spool, no formato que os contratos já definem;
     - meta: ≤ 50 ms.
   - **`escritorio-hook-ctl`** (hook síncrono só em `PreToolUse`):
     - fala com o servidor do app por named pipe;
     - autentica o servidor por SID, `GetNamedPipeServerProcessId` e HMAC;
     - só repassa `additionalContext` (mensagem) ou `deny` (parar);
     - **nunca** repassa allow, `updatedInput` ou `updatedPermissions`;
     - segura a resposta para a pausa até timeout − 30 s (REC-04);
     - com o servidor fora do ar, sai rápido e sem efeito: meta ≤ 10 ms, ou o piso do SO documentado no spike.
   - **Regras do `redact` no Rust:** um único arquivo de regras compartilhado com o TS. Use o formato de `docs/contratos/redact-regras.md` (O0-BE-01) se existir. Se não, use o que a instância #2 publicar em `packages/core/redact/rules.json`, embutido no build. Não invente um terceiro formato. O mesmo corpus (`docs/seguranca/corpus-segredos.md`) tem que dar o mesmo resultado no Rust e no TS.
2. **Servidor de teste do pipe** (Node ou Rust, só para testes), para provar o protocolo ponta a ponta.
   - O protocolo está em `docs/contratos/controle-pipe.md` v0.1 (O0-BE-01). Siga-o. Se precisar mudar algo, faça um pedido conforme as regras §3.
   - O servidor real fica no Electron (O2-BE-03).

**Decisões do techlead sobre as pendências da O0-BE-01** (valem para esta tarefa):
- **Timeout do hook de controle:** 600 s. A pausa máxima é de 570 s, segurando todas as conexões do agente alvo.
- **MSIX do Claude Desktop:** o instalador cria `%LOCALAPPDATA%\Escritorio\spool` (o caminho real, fora do LocalCache virtualizado) **antes** de registrar os hooks, e verifica isso.
- **RNF-01:** passa a ser medido como **acréscimo sobre o piso de criação de processo** do Windows, com meta de total − piso ≤ 10 ms no p95. Meça o piso e o total no mesmo bench.
- **`target/`:** fica fora do controle de versão. Coloque um `.gitignore` em `packages/hooks/native/`.
3. **Instalador e desinstalador** (TypeScript, em `packages/hooks/src/`):
   - merge atômico no `settings.json` com backup datado;
   - preserva 100 % dos hooks existentes;
   - binários por caminho absoluto e verificação de hash (REC-05);
   - dry-run, verificação de integridade e status: instalado, íntegro, desatualizado ou ausente.
   - Roda **só contra arquivos temporários nos testes**. **Nunca** toque `~/.claude/settings.json`.

## Critérios de aceite
- [ ] O instalador preserva 100 % dos hooks em 10 cenários de `settings.json`, incluindo arquivo ausente, JSON inválido, hooks de terceiros e versão antiga do Escritório.
- [ ] `observe` ≤ 50 ms no p95 (bench) e nunca falha a sessão, com testes de falha: disco cheio simulado, payload inválido, spool sem permissão.
- [ ] `ctl`:
  - p95 com o servidor de pé e fora do ar medidos;
  - testes negativos de autenticação: servidor falso, HMAC errado e SID diferente, todos recusados;
  - recusa responder allow mesmo que o servidor mande.
- [ ] `redact` Rust e TS com resultado idêntico no corpus (ou, se o TS ainda não estiver pronto, o Rust sozinho com recall ≥ 99 %, e a comparação fica pendente).
- [ ] `cargo test` e `pnpm --filter @escritorio/hooks lint typecheck test` verdes.

## Escopo de arquivos
- **Pode:** `packages/hooks/**`.
- **Não pode:** o resto, em especial `packages/core/**`, `packages/contracts/**` (faça pedido, regras §3), `apps/**` e `~/.claude/**`.

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02b-lead-backend.md`. Resumo até 40 linhas.
