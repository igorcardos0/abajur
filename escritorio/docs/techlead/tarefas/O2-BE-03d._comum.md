# O2-BE-03d — anexo comum (lead-backend #7)

Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio` (monorepo pnpm, Windows 11, Node 24, Electron 45). Pacote: `apps/desktop`.
Produto: o Escritório é um app desktop que observa sessões do Claude Code (hooks → spool → ingestor → banco → UI) e
controla agentes por um named pipe (`escritorio-hook-ctl.exe` ↔ servidor num `utilityProcess`). Esta tarefa fecha os
ajustes do controle e o hardening do main pedidos em `docs/techlead/pedidos/O2-BE-03c.md` §2 e §4.

## Leia antes de começar
- `docs/contratos/controle-pipe.md` v0.3 (§3–§5: servidor, autenticação, `truncated`).
- `docs/techlead/pedidos/O2-BE-03c.md` §2 e §4; `docs/techlead/pedidos/O1-BE-02b.md` §5 (tabela "Servidor real").
- `docs/seguranca/revisao-o3-antecipada.md` (SEC-007, SEC-008, SEC-016, SEC-024) e o SR citado na sua frente em
  `docs/seguranca/threat-model.md` (procure por `| SR-0NN |`).
- `docs/techlead/tarefas/_regras-paralelo.md` (trava do pnpm, janelas, modelos, proibições).
- `packages/hooks/native/README.md` (o cliente Rust: o que ele confere no servidor e na chave).

## Já feito pelo lead (não refaça)
- Os 20 testes de `control/**` que falhavam com `config-absent` passam: `control/testing/hook-ctl.ts` compila o exe com
  `--features test-args` em `%TEMP%\escritorio-ctl-target-test-args`. Use `ensureHookCtlExe()`/`runHookCtl()` dele.
- Tipos locais trocados pelos do contrato v1.2 (`ControlNotice`, `USER_ACTION_REDACT_VERSION`, `MessageStatus`).
- Porta nova em `control/host/port-protocol.ts`: `EXIT_TOKEN_REFUSED = 5` (está em `NO_RESTART_EXIT_CODES`).
- `ipc/folders.ts` (pré-voo do projeto): não mexa.

## Regras
- **Escopo de arquivo é o do seu briefing.** Os três subs rodam em paralelo; os escopos são disjuntos. Se precisar de
  um arquivo fora dele, **não edite**: descreva a mudança exata no relatório e o lead aplica.
- Não altere `packages/**` (contratos, hooks, core, db), `apps/web/**`, nem os arquivos de infra do desktop
  (`tsdown.config.ts`, `scripts/**`, `src/main/window.ts`, `src/main/security.ts`, `src/main/index.ts`).
- Nada de `~/.claude/**`, commit, push, `pnpm install/add` (não deve ser preciso: nenhuma dependência nova).
- Todo processo filho: `windowsHide: true`, executável por caminho absoluto (`%SystemRoot%\System32\...`), timeout.
  Nenhuma janela visível; Electron não é aberto nesta tarefa.
- Vitest com `--maxWorkers=4`; `cargo` só pelo helper (`-j 4`).
- Cada item da sua frente precisa de **um teste que o reproduz** (falha sem a mudança, passa com ela). Diga no
  relatório como verificou que o teste falhava antes.
- Código e comentários em inglês, como o resto do pacote; textos de UI em PT-BR constante, sem dados.
- Logs só com códigos (allowlist `ControlLogRecord` no controle); nunca chave, HMAC, caminho do usuário ou texto.

## Verificação mínima antes de entregar (rode e cole o resultado)
```
cd apps/desktop
npx tsc --noEmit && npx tsc --noEmit -p scripts
npx eslint <seus arquivos> --max-warnings 0
npx prettier --check <seus arquivos>
npx vitest run <suas pastas> --maxWorkers=4
```
A suíte inteira (`pnpm --filter @escritorio/desktop test`) é rodada pelo lead no fim, com as três frentes juntas.

## Entrega
Relatório completo em `docs/techlead/relatorios/O2-BE-03d.<n>-<agente>.md` no formato do PROTOCOLO §6 (subagente →
lead) e o mesmo resumo como resposta final.
