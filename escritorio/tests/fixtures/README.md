# Fixtures de eventos normalizados

Execuções sintéticas do time (techlead → leads → subs) no formato de `NormalizedEventSchema`
(`packages/contracts`, `docs/contratos/eventos.md`), para a onda 1 trabalhar sem dados reais: lead-dados (banco,
métricas), lead-frontend (cena e telas) e lead-qa (E2E). Geradas por `tests/fixtures/generator/` (tarefa O0-BE-01.3).

> **Pastas que não são deste gerador:** `tests/fixtures/qa/**` é do **lead-qa** (não altere). `tests/fixtures/spike/**`
> guarda as evidências do spike O0-BE-01 (payloads reais anonimizados, scripts descartáveis), revisadas pelo
> lead-backend.

## Fixtures

| Arquivo (`events/`)         | Cenário                             | Eventos | Tamanho | Agentes                                                                            | Ondas                                                | Cobre                                                                                                                                                                  |
| --------------------------- | ----------------------------------- | ------- | ------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `landing-pequena.jsonl`     | landing do "Café Aurora" (fictício) | 1.182   | 1,72 MB | 10 do time + 1 visitante (`general-purpose`)                                       | 3 (design → frontend → QA)                           | `question`, `usage`, `tool_error` (Read de arquivo inexistente), 4 eventos com `[REDACTED:…]`                                                                          |
| `produto-medio.jsonl`       | pedidos do "Bistrô Ponto"           | 4.445   | 6,59 MB | 25 do time + 2 visitantes (`Explore`, 1 em segundo plano) + 1 interno (`/compact`) | 4 (design‖dados → backend‖frontend → segurança → QA) | `question`, `permission_request`, `notification`, `compact`, `user_action` (mensagem na fila/entregue, pausa/retomada), correção do lead-backend, 5 eventos mascarados |
| `com-erro-e-correcao.jsonl` | agenda da "Clínica Patas"           | 1.623   | 2,37 MB | 14 execuções do time (lead-frontend, lead-qa e qa-e2e duas vezes)                  | 4 (API‖web → QA → correção → reverificação)          | `tool_error` em testes, relatório com ressalvas, correção pessoal de 2 leads, 3 reverificações de QA, parada pelo usuário (`stop_agent`), 6 eventos mascarados         |

Cada fixture tem um `<nome>.expected.json` com a verdade de chão do cenário (seção "Agregados esperados").

## Como gerar e validar

```bash
pnpm --filter @escritorio/contracts fixtures:generate      # as 3, semente padrão -> tests/fixtures/events/
pnpm --filter @escritorio/contracts fixtures:validate      # schema + invariantes + agregados recalculados
pnpm --filter @escritorio/contracts test                   # inclui src/fixtures.test.ts (e o determinismo)

node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5   # 21.664 eventos (RNF-05), não versionado
node tests/fixtures/generator/validate.ts tests/fixtures/generator/out/produto-medio-x5.jsonl
```

Opções: `--scenario <nome>` ou `--all` (padrão), `--seed N`, `--scale N` (repete as ondas N vezes, ids de tarefa
renumerados), `--out <pasta>`. Semente diferente da padrão ou `--scale` > 1 grava em `tests/fixtures/generator/out/`
(ignorada pelo git por `.gitignore` aninhado e pelo Prettier), para não mexer nos arquivos versionados.

**Determinismo**: PRNG mulberry32 com semente por cenário (streams derivadas por rótulo, um por agente), relógio base
fixo por cenário, `createUuidV7Generator` do contrato com relógio = `ts` do evento e bytes do PRNG, ordenação por
código de caractere (nunca por locale). Mesma semente → mesmos bytes: o teste regenera em memória e compara o SHA-256
com os arquivos.

## Como o gerador funciona

```
cenário (dados: ondas, tarefas, arquivos, comandos, intervenções)
  └─ programas do techlead / lead / sub / visitante (programs.ts) ── primitivas com relógio por agente (engine.ts)
       ├─ stdin bruto de hook (forma dos payloads capturados) ──▶ envelope SpoolLineSchema ──▶ normalizeSpoolLine
       ├─ linha de transcript `assistant` com `message.usage` ──▶ normalizeTranscriptLine (parent do .meta.json)
       └─ ação do usuário no app ──▶ NormalizedEventSchema (source "app")
  └─ verdade de chão (contagens, tempos, tokens, arquivos) mantida pelo próprio modelo ──▶ <nome>.expected.json
```

O techlead é a **thread principal** da sessão (`/techlead` no prompt): no hook ela não tem `agent_id`/`agent_type`.
Leads são lançados pelo techlead e subs pelo seu lead, sempre pelo `Agent`, na ordem real: `PreToolUse(Agent)` do pai →
`SubagentStart` do filho (60–120 ms) → trabalho do filho → `SubagentStop` → `PostToolUse(Agent)` do pai com
`tool_response.agentId`. Leads da mesma onda e subs do mesmo grupo rodam em paralelo (eventos intercalados por `ts`).

### Formas: capturadas × inferidas

| Origem da forma                                           | Itens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Capturada** no spike (`tests/fixtures/spike/payloads`)  | campos comuns e ordem (`session_id`, `transcript_path`, `cwd`, `prompt_id`, `permission_mode`, `agent_id`/`agent_type` só em subagente, `effort`), `SessionStart` (startup/compact), `UserPromptSubmit` (inclusive `<task-notification>`), `Pre/PostToolUse` de Read, Bash e Agent (completed e `async_launched`), `PostToolUseFailure` de Read, `SubagentStart/Stop` (com `background_tasks`), `PermissionRequest` (sem `tool_use_id`, com `permission_suggestions`), `PreCompact`/`PostCompact`/subagente interno do compact, `Stop`, `SessionEnd`, linhas de transcript (`message.usage`, uma linha por bloco), ids (`toolu_01…`, `msg_011C…`, `a`+16 hex) |
| **Inferida** (documentação do Claude Code; não capturada) | `tool_input`/`tool_response` de Grep, Glob, Edit, Write, PowerShell, WebFetch, TodoWrite; `AskUserQuestion` pelo hook (o spike só a viu pelo SDK: mesmas `questions`/`answers`); `Notification` (`message`, `notification_type` `permission_prompt`/`idle_prompt`); Bash com código ≠ 0 como `PostToolUseFailure` (`error: "Exit code 1\n…"`); `trigger: "auto"` no compact; `effort.level` por agente (`xhigh` techlead/leads, `high` subs, `medium` visitantes)                                                                                                                                                                                             |

Para caber em ≤ 8 MB os payloads são compactos (conteúdo de arquivo curto; `usage` sem `iterations`/`server_tool_use`/
`inference_geo`; sem linhas `thinking`), mas os campos têm o formato real. Usuário Windows sempre `usuario`, projetos em
`C:\Users\usuario\projetos\<nome>`, hosts `*.example.test`, `redact_version` `0.0.0-fixture+000000000000`.

## Invariantes garantidas (validadas por `validate.ts` e `packages/contracts/src/fixtures.test.ts`)

1. 100 % das linhas válidas em `NormalizedEventSchema`; `event_id` únicos e UUIDv7 (crescentes com o `ts`).
2. `ts` não decrescente por sessão (empates na ordem de criação).
3. Todo `tool_start`/`question` tem o `tool_end`/`tool_error` do mesmo `tool_use_id` depois dele, **exceto** os listados em
   `pending_tool_uses` (motivo `denied_by_stop_agent`: chamada negada pela parada do usuário; uma negação por
   `PreToolUse` não gera `PostToolUse` nem `PermissionDenied`, spike item e).
4. Todo agente com eventos tem `agent_start` antes e `agent_end` depois, **exceto** o subagente interno do `/compact`
   (`agent_type: ""`), que só tem `SubagentStop` (como capturado no spike) e é listado em `internal_agents`.
5. Hierarquia coerente com o catálogo (`resolveAgent`): lead lançado pela thread principal, sub lançado pelo seu lead,
   `subagent_type` do `Agent` = `agent_type` do filho, `parent_agent_id` do transcript = pai derivado dos hooks.
6. Agregados recalculados só a partir do JSONL = `.expected.json` (calculado pelo modelo, de forma independente).
7. Nenhum valor do corpus de segredos (`docs/seguranca/corpus-segredos.md`) aparece nas fixtures; nenhum caminho com
   usuário diferente de `usuario`; nenhum e-mail fora de `example.test`.
8. Tempos realistas: subs 2–20 min (exceto o parado pelo usuário), leads que delegam 10–60 min, leads só de correção
   ≥ 5 min.

## Distribuição de tempos e tokens (`timing.ts`; log-uniforme entre os limites)

| O quê                                                                                                   | Faixa                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pensar entre ferramentas (inclui a geração da mensagem)                                                 | 2–25 s                                                                                                                                                                                                                                                              |
| Read / Grep / Glob (`duration_ms`)                                                                      | 30–400 ms                                                                                                                                                                                                                                                           |
| Edit / Write                                                                                            | 80–600 ms                                                                                                                                                                                                                                                           |
| Bash/PowerShell rápido · typecheck/lint · testes/build/E2E                                              | 0,5–4 s · 4–30 s · 20–90 s                                                                                                                                                                                                                                          |
| WebFetch                                                                                                | 1–8 s                                                                                                                                                                                                                                                               |
| Humano respondendo pergunta ou permissão · digitando o próximo prompt                                   | 20–240 s · 15–180 s (`idle_prompt` se > 60 s)                                                                                                                                                                                                                       |
| Mensagem → `PreToolUse` · `PreToolUse(Agent)` → `SubagentStart` · `SubagentStop` → `PostToolUse(Agent)` | 5–40 ms · 60–120 ms · 5–30 ms                                                                                                                                                                                                                                       |
| Realizado nas fixtures                                                                                  | subs 6,4–18 min (1,8 min o parado), leads 8,5–22,9 min, sessões de 59–86 min                                                                                                                                                                                        |
| Tokens por mensagem                                                                                     | entrada não cacheada 1–8; leitura de cache = contexto acumulado (prefixo compartilhado 14–19 mil + prompt do agente); criação de cache = o que entrou desde a chamada anterior; saída 50–400 (chamada de ferramenta), 400–3.000 (Write/Edit), 600–2.500 (relatório) |

## Definições das métricas (proposta para o lead-dados comparar com `docs/dados/metricas.md`)

- **Agente**: chave `main` para a thread principal (sem `agent_id`; é o techlead quando o primeiro prompt começa com
  `/techlead`), senão `agent_id`. Eventos `source: "app"` não contam para o agente.
- **Chamadas de ferramenta**: `tool_start` + `question` do agente. **Erros**: `tool_error`.
- **Início/fim/duração**: `agent_start`/`agent_end` (main: primeiro `session_start` / `session_end`).
- **Tokens**: eventos `usage` **deduplicados por `message_id`** (o transcript repete a mesma `usage` em cada bloco da
  mensagem: as fixtures têm essas repetições de propósito); `messages` = mensagens distintas.
- **Arquivos escritos**: `target` distintos de `tool_end` de Write/Edit/NotebookEdit; **lidos**: `target` distintos de Read.
- **Pai**: emissor do `PostToolUse(Agent)` cujo `spawned_agent_id` é o agente.
- **Onda**: componente conexo de chamadas `Agent` sobrepostas da thread principal para leads; id = prefixo `O<n>` da
  `description` da chamada (o techlead nomeia pela tarefa); início = primeiro `PreToolUse(Agent)`, fim = último
  `PostToolUse(Agent)`.
- **Correção**: `tool_end` de Edit/Write de um **lead** fora de `<projeto>\docs\` (o lead só escreve código quando corrige,
  PROTOCOLO §2), agrupado por agente.
- **Reverificação**: par distinto (agente de QA, comando) em que um agente da área `qa` roda com sucesso um Bash/PowerShell
  que falhou antes na sessão.

## Agregados esperados (`<nome>.expected.json`)

`fixture`, `seed`, `scale`, `sessions`, `events`, `first_ts`, `last_ts`, `kinds` (todas as 15), `sources`, `agents`
(por chave: `agent_id`, `agent_type`, `name`, `role`, `parent`, `start`, `end`, `duration_ms`, `tool_calls`,
`tool_errors`, `messages`, `tokens` {input, output, cache_creation, cache_read}, `files_written`, `files_read`), `waves`
(`index`, `id`, `leads`, `start`, `end`, `duration_ms`), `corrections`, `reverifications`, `pending_tool_uses`,
`internal_agents`, `redacted_events` (eventos com `[REDACTED:`), `totals`.

## Limitações conhecidas

- Uma sessão por fixture (sem `--resume`); `SessionEnd.reason` sempre `other` (único valor capturado).
- `Notification` e `AskUserQuestion` via hook seguem a documentação (não capturados no spike); confirmar na O1 com uma
  sessão interativa.
- As fixtures simulam sessão **externa** (hooks + transcript). Sessão hospedada (stream do SDK, `canUseTool`) não está
  coberta; os normalizadores do SDK seguem testados com os payloads reais em `normalize.test.ts`.
- A parada pelo usuário deixa o `tool_start` negado sem fim: o reducer deve tratá-lo como "negado" ao ver o
  `user_action stop_agent / applied` do mesmo agente.
