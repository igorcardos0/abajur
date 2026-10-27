# Payloads reais dos hooks (spike O0-BE-01.1)

Capturados em 2026-10-27 com Claude Code **2.1.304** (`C:\Users\<usuario>\.local\bin\claude.exe`), Windows 11, modelo `haiku`
(`claude-haiku-5-5`), sessões `claude -p` no sandbox `tests/fixtures/spike/sandbox` com `--setting-sources project` e
`--settings <arquivo renderizado de tests/fixtures/spike/hooks/settings.spike.template.json>`.

- Hook de captura: `tests/fixtures/spike/hooks/capture.mjs` (exec form: `command` = `node.exe` absoluto, `args` = script). Grava o
  stdin **sem alterar** em `raw/` (git-ignored, `.gitignore` aninhado), um arquivo por evento.
- Fixtures: `tests/fixtures/spike/hooks/make-fixtures.mjs` → `JSON.parse` + `JSON.stringify` (ordem e valores preservados) +
  anonimização (`tests/fixtures/spike/hooks/anon.mjs`: nome do usuário Windows → `usuario`, e-mails → `usuario@example.invalid`,
  SID → `S-1-5-21-X-Y-Z`, nome da máquina → `MAQUINA`) + Prettier. Nada mais muda.
- Mapa fixture → arquivo bruto: `tests/fixtures/spike/hooks/evidencias/fixtures-map.txt`. Saída completa de cada sessão:
  `tests/fixtures/spike/hooks/evidencias/<run>.txt`.

## Sessões usadas

| Run   | session_id                | Como foi produzido                                                                                                                                                                                                                                   |
| ----- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cap01 | `2420a440-…-770525fb8b92` | `--allowedTools "Bash(echo *)" Read Agent`; prompt: Bash `echo main-ok` → Read `missing.txt` (falha) → Read `marker-a.txt` → Agent `spike-a` (o modelo lançou em **background**); spike-a: Read + Agent `spike-b` (foreground); spike-b: Read + Bash |
| cap03 | `33b76fb6-…-d4ed28`       | Pedido de `AskUserQuestion` em `-p` (a ferramenta não existe em `-p`; o modelo chamou `ToolSearch`)                                                                                                                                                  |
| cap05 | `a6bc0606-…-c013a6b55b53` | Sem `--allowedTools`; Bash `mkdir perm-test-dir` → `PermissionRequest` (negado automaticamente em `-p`)                                                                                                                                              |
| cap06 | `18c30de5-…-8467ca968b0f` | `--resume` da sessão de cap04 + prompt `/compact` (com `MSYS_NO_PATHCONV=1`; sem isso o Git Bash troca `/compact` por um caminho)                                                                                                                    |
| cap08 | `e6b1430b-…-8d1d7e063da7` | `--allowedTools Read Agent`; main → spike-a (foreground) → spike-b com tarefa `mkdir` (pede permissão, negado) + Read de arquivo inexistente                                                                                                         |

## Arquivos

| Arquivo                                         | Evento             | Agente  | Como foi produzido                                                                                             |
| ----------------------------------------------- | ------------------ | ------- | -------------------------------------------------------------------------------------------------------------- |
| `SessionStart.startup.json`                     | SessionStart       | main    | cap01, início da sessão (`source: startup`)                                                                    |
| `SessionStart.resume.json`                      | SessionStart       | main    | cap06, `--resume` (`source: resume`, com `context_tokens` e estimativa de custo de cache)                      |
| `SessionStart.compact.json`                     | SessionStart       | main    | cap06, depois do `/compact` (`source: compact`, com `model`)                                                   |
| `UserPromptSubmit.main.json`                    | UserPromptSubmit   | main    | cap01, prompt do usuário                                                                                       |
| `UserPromptSubmit.main-task-notification.json`  | UserPromptSubmit   | main    | cap01, prompt sintético `<task-notification>` quando o spike-a (background) terminou                           |
| `PreToolUse.main-bash.json`                     | PreToolUse         | main    | cap01, `Bash`                                                                                                  |
| `PreToolUse.main-read-missing.json`             | PreToolUse         | main    | cap01, `Read` de arquivo inexistente                                                                           |
| `PreToolUse.main-read.json`                     | PreToolUse         | main    | cap01, `Read`                                                                                                  |
| `PreToolUse.main-agent-spawn-a-background.json` | PreToolUse         | main    | cap01, `Agent` (spawn do spike-a; o modelo não passou `run_in_background`, o Claude Code lançou em background) |
| `PreToolUse.main-agent-spawn-a-foreground.json` | PreToolUse         | main    | cap08, `Agent` com `run_in_background: false`                                                                  |
| `PreToolUse.main-toolsearch.json`               | PreToolUse         | main    | cap03, `ToolSearch` (`select:AskUserQuestion`)                                                                 |
| `PreToolUse.sub-a-read.json`                    | PreToolUse         | spike-a | cap01, `Read` dentro do spike-a                                                                                |
| `PreToolUse.sub-a-agent-spawn-b.json`           | PreToolUse         | spike-a | cap01, `Agent` do spike-a para o spike-b (spawn aninhado)                                                      |
| `PreToolUse.sub-b-read.json`                    | PreToolUse         | spike-b | cap01, `Read` dentro do spike-b                                                                                |
| `PreToolUse.sub-b-bash.json`                    | PreToolUse         | spike-b | cap01, `Bash` dentro do spike-b                                                                                |
| `PostToolUse.main-bash.json`                    | PostToolUse        | main    | cap01                                                                                                          |
| `PostToolUse.main-read.json`                    | PostToolUse        | main    | cap01                                                                                                          |
| `PostToolUse.main-agent-async-launched.json`    | PostToolUse        | main    | cap01, `tool_response.status: async_launched` + `agentId` do filho (sai logo após o spawn)                     |
| `PostToolUse.main-agent-completed.json`         | PostToolUse        | main    | cap08, `Agent` foreground concluído (`status: completed`, `agentId`, `agentType`)                              |
| `PostToolUse.sub-a-read.json`                   | PostToolUse        | spike-a | cap01                                                                                                          |
| `PostToolUse.sub-a-agent-completed.json`        | PostToolUse        | spike-a | cap01, `Agent` (spike-b) concluído: `agent_id` = spike-a, `tool_response.agentId` = spike-b                    |
| `PostToolUse.sub-b-read.json`                   | PostToolUse        | spike-b | cap01                                                                                                          |
| `PostToolUse.sub-b-bash.json`                   | PostToolUse        | spike-b | cap01                                                                                                          |
| `PostToolUseFailure.main-read-missing.json`     | PostToolUseFailure | main    | cap01, `Read` de `missing.txt`                                                                                 |
| `PostToolUseFailure.sub-b-read-missing.json`    | PostToolUseFailure | spike-b | cap08, `Read` de `missing-b.txt`                                                                               |
| `PermissionRequest.main-bash.json`              | PermissionRequest  | main    | cap05, `Bash mkdir` (com `permission_suggestions`)                                                             |
| `PermissionRequest.sub-b-bash.json`             | PermissionRequest  | spike-b | cap08, `Bash mkdir` dentro do spike-b                                                                          |
| `SubagentStart.sub-a.json`                      | SubagentStart      | spike-a | cap01                                                                                                          |
| `SubagentStart.sub-b.json`                      | SubagentStart      | spike-b | cap01                                                                                                          |
| `SubagentStop.sub-a.json`                       | SubagentStop       | spike-a | cap01 (com `agent_transcript_path`, `last_assistant_message`, `background_tasks`)                              |
| `SubagentStop.sub-b.json`                       | SubagentStop       | spike-b | cap01                                                                                                          |
| `SubagentStop.compact-summarizer.json`          | SubagentStop       | (vazio) | cap06: o `/compact` roda um subagente interno com `agent_type: ""` e `agent_id` próprio                        |
| `Stop.main-with-background-task.json`           | Stop               | main    | cap01, primeiro `Stop` com o spike-a ainda `running` em `background_tasks`                                     |
| `Stop.main-final.json`                          | Stop               | main    | cap01, `Stop` final                                                                                            |
| `PreCompact.manual.json`                        | PreCompact         | main    | cap06 (`trigger: manual`, `custom_instructions: null`)                                                         |
| `PostCompact.manual.json`                       | PostCompact        | main    | cap06 (`compact_summary`)                                                                                      |
| `SessionEnd.other.json`                         | SessionEnd         | main    | cap01 (`reason: other` no fim de `-p`)                                                                         |

Os experimentos de controle (itens c, d, e, i) produziram payloads com o mesmo formato dos acima (os brutos ficam em `raw/` com
prefixo `exp-*`); nenhuma fixture nova foi necessária. Os envelopes de spool reais (`observe`) estão descritos em
`docs/techlead/spike-o0-be-01.md` (item b).

## Não capturados (e por quê)

| Evento / variante                             | Motivo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Notification`                                | Não dispara em `claude -p` (nenhuma ocorrência em 8 sessões, inclusive com permissão negada e subagente em background). Tentativa em sessão interativa num console novo (`start claude.exe ...`): nenhum hook disparou em 45 s, nem `SessionStart`; a sessão ficou parada num diálogo de inicialização (provavelmente confiança/hooks de `--settings`) que não foi possível ver nem responder sem automação de tela. Processo encerrado com `taskkill`. Fica para a O1 com sessão interativa real. |
| `PreToolUse` com `tool_name: AskUserQuestion` | Em `-p` a ferramenta não existe (`ToolSearch` não a encontra), mesmo com `CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL=1`. Só em sessão interativa ou no SDK (item g, backend-api).                                                                                                                                                                                                                                                                                                                   |
| `PermissionDenied`                            | Configurado, não disparou: em `-p`, a negação automática de um `PermissionRequest` não gera `PermissionDenied` (o evento é do classificador do modo `auto`).                                                                                                                                                                                                                                                                                                                                       |
| `SessionEnd` com outros `reason`              | Em `-p` só aparece `other`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Fatos para os normalizadores (backend-api)

- `tool_input` é **objeto**; `tool_response` é objeto (`Bash`: `stdout`/`stderr`/`interrupted`...; `Read`: `type`/`file`; `Agent`: `status`/`agentId`/...).
- `agent_id` (17 caracteres, `a` + 16 hex) e `agent_type` só aparecem **dentro** de subagentes. No main os dois campos **não existem** (não são `null`).
- `PermissionRequest` **não tem `tool_use_id`** (tem `permission_suggestions`). Correlação com o `PreToolUse` só por `(session_id, agent_id, tool_name, tool_input)` e ordem.
- `SessionStart` e `SubagentStart` não têm `permission_mode` nem `effort`; `SessionStart` (startup/resume) não tem `prompt_id`.
- `SubagentStart` **não traz o pai**. A ligação filho → pai pelos hooks: o `PreToolUse`/`PostToolUse` do `Agent` é emitido com o `agent_id` do **pai** (ausente = main) e o `PostToolUse` traz `tool_response.agentId` = `agent_id` do filho (no `async_launched` também). O transcript do filho tem `<sessao>/subagents/agent-<id>.meta.json` com `parentAgentId` e `toolUseId`.
- `SubagentStop` pode vir com `agent_type: ""` (subagente interno do `/compact`).
- `tool_use_id` existe em `PreToolUse`, `PostToolUse` e `PostToolUseFailure` e é **igual** entre o Pre e o Post/Failure da mesma chamada (ver os pares acima).
