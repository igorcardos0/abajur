# Definição das métricas (RF-14)

| Versão | Data | Dono | Consumidores |
|---|---|---|---|
| 1.1 | 2026-10-28 | lead-dados | lead-backend (#2: funções puras em `packages/core`), lead-frontend (tela de métricas), lead-qa (perf e E2E 6) |
| 1.0 | 2026-10-27 | lead-dados | (primeira versão) |

A 1.1 (`metrics_version` 2) é a decisão P-8 do techlead: a duração de um agente **aberto** passa de `null` para o valor **parcial** `as_of − início`, marcado por `open: true` (convenção 10, M-01, §5, §8 casos 3 e 4, §9). Nenhuma outra fórmula mudou.

Este documento é a **única definição** de cada métrica do Escritório. Há duas implementações, e as duas têm de dar o mesmo número:

| Implementação | Onde | Entrada | Quando usar |
|---|---|---|---|
| Funções puras | `packages/core` (lead-backend, O1-BE-02) | `NormalizedEvent[]` em memória | Replay (métricas "até o instante t"), sessão ao vivo, testes, fixtures |
| Consultas e agregados | `packages/db` (lead-dados, O1-DA-01) | Tabela `events` + agregados materializados por sessão | Histórico inteiro, projeto com milhões de eventos (RNF-07) |

A verdade de chão dos testes é `tests/fixtures/events/<nome>.expected.json` (calculada pelo gerador de forma independente, a partir do modelo
da simulação, e não dos eventos). As duas implementações têm de reproduzi-la; onde esta definição **estende** o `expected.json`
(tarefas, espera do usuário, lacunas), a seção "Valores de referência das fixtures" traz os números conferidos à mão.

## 1. Convenções

1. **Entrada**: eventos normalizados (`docs/contratos/eventos.md`) **já mascarados** e **já deduplicados** por `dedupKey(e)`
   (REC-07). A função pura deduplica por conta própria, de forma defensiva: o primeiro evento de cada `dedupKey`, na ordem do array, vale;
   os demais são descartados. O banco faz o mesmo na ingestão (`UNIQUE` em `dedup_key`; ordem de chegada).
2. **Ordem**: eventos de uma sessão são ordenados por `(ts, ordem de chegada)`. Empate de `ts` mantém a ordem de chegada (no banco, `seq`).
3. **Tempo**: todos os instantes são `ts` em UTC; durações são **inteiros em milissegundos**, `fim − início`. Precisão de armazenamento: ms.
4. **Chave do agente** (`agent_key`): `agent_id` do evento; a thread principal (sem `agent_id`) usa a chave `"main"`. Eventos `source: "app"`
   (`user_action`) **não contam como atividade do agente**; só alimentam M-16 e M-10b.
5. **"Indisponível" é `null`, nunca zero nem estimativa.** Um número só é `0` quando foi medido e vale zero.
6. **Razões** (`error_rate`) são números em [0, 1] sem arredondar; quem exibe arredonda. Divisão por zero → `null`.
7. **Ordenação de rankings**: valor decrescente, desempate pela chave em ordem de código de caractere (nunca por locale). Tamanho padrão do ranking: 10.
8. **Percentil** (p50, p95): posto mais próximo, sem interpolação: `valor[ceil(p/100 · n) − 1]` na lista crescente. `n = 0` → `null`.
9. **Caminho de arquivo** para comparação: `\` vira `/`, minúsculas, sem `/` final. (O valor guardado em `target` não é alterado.)
10. **Agente aberto**: agente com início e sem fim; tem `open: true`. O instante de referência para "até agora" é `as_of` (padrão: `ts` do último
    evento da sessão, de qualquer origem). Com ele, a duração do agente (M-01) é **parcial**: `duration_ms = elapsed_ms = as_of − início`
    (inteiro ≥ 0; `as_of` anterior ao início vale 0). É um fato medido até `as_of`, **nunca** uma estimativa do fim; `open: true` é o que o marca.
    Tudo que depende de uma duração **fechada** continua só com agentes fechados (ver M-01, "Não muda").

## 2. Entidades das métricas

### 2.1 Agente (uma execução)
Um agente é uma execução: `agent_id` distinto dentro da sessão (o mesmo `agent_type` pode ter várias execuções, p. ex. o lead-qa em duas ondas) mais a thread principal.

| Campo | Regra |
|---|---|
| `agent_type` | `agent_type` do primeiro evento do agente que o traga. `null` na thread principal. |
| `role` | `resolveAgent(agent_type)` do contrato: `lead`, `sub`, ou `visitor` (fora do time). A thread principal é `techlead` se algum `prompt` dela começa com `/techlead` **ou** algum evento dela traz `agent_type = "techlead"`; senão `visitor` e nome `main`. |
| `area` | `area` do catálogo (`frontend`, `backend`, `dados`, …, `techlead`); `null` para visitante. |
| `internal` | `agent_type === ""` **e** nenhum `agent_start`. É o subagente interno do `/compact`. Fica **fora** de todas as métricas de agente e é listado em `internal_agents` (só a chave e o instante do fim). |
| `parent` | Emissor (`agent_key`) do `tool_end` de `Agent` cujo `spawned_agent_id` é este agente. Se não houver, o `parent_agent_id` de algum evento do agente (transcript/SDK). Sem nenhum dos dois: `null`. A thread principal não tem pai. |
| `start` | Thread principal: `ts` do **primeiro** `session_start` da thread. Demais: `ts` do primeiro `agent_start`. Sem esse evento, o `ts` do primeiro evento do agente e `start_inferred: true`. |
| `end` | Thread principal: `ts` do **último** `session_end`. Demais: `ts` do último `agent_end`. Sem esse evento: `null` (agente aberto). |

### 2.2 Tarefa (uma delegação)
Uma **tarefa** é uma chamada da ferramenta `Agent` (ou `Task`) — um `tool_start` com `tool ∈ {Agent, Task}`.

| Campo | Regra |
|---|---|
| `task_key` | `tool_use_id` da chamada (único na sessão). |
| `task_id` | ID de tarefa do protocolo (`O<onda>-<AREA>-<nn>` ou `O<onda>-<AREA>-<nn>.<n>`), lido da `description` (`payload.tool_input.description`, padrão `^(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)\b`). Se a descrição não tiver, do caminho do briefing no `prompt` (`tarefas/(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)-`). Sem nenhum dos dois: `null`. |
| `description` | `payload.tool_input.description` (já mascarada), truncada em 200 caracteres. |
| `level` | Pelo `target` (`subagent_type`) da chamada: lead do time → `lead`; sub do time → `sub`; qualquer outro → `adhoc`. |
| `caller` | `agent_key` do emissor do `tool_start`. |
| `executor` | `spawned_agent_id` do `tool_end` da mesma `tool_use_id`; se faltar, o agente cujo `agent_start` traz essa `tool_use_id` (SDK). |
| `start` | `ts` do `tool_start`. |
| `end` | `ts` do `tool_end`/`tool_error` da mesma `tool_use_id`. Se `payload.tool_response.status = "async_launched"` (o filho continua rodando), `end` é o `end` do executor (`agent_end`); sem ele, `null`. |
| `status` | `completed` (tem `tool_end` e não é assíncrona), `async` (assíncrona, com ou sem fim do executor), `error` (`tool_error`), `open` (sem fim). |
| `duration_ms` | `end − start`; `null` se `end` for `null`. É a duração **vista por quem delegou** (inclui os 60–120 ms de spawn), diferente da duração do executor (M-01). |
| `wave_number` | Número `n` do prefixo `O<n>` do `task_id`; `null` se não houver. |

### 2.3 Onda
**Onda** é um componente conexo de tarefas `level = "lead"` emitidas pela thread principal cujos intervalos `[start, end]` se sobrepõem
(`start_b ≤ end_a`, ordenadas por `start`). O `id` é o prefixo `O<n>` da primeira tarefa do grupo (`W<índice>` se não houver); o `index` (1, 2, …) é a ordem
cronológica e é a chave. Tarefa `lead` aberta (sem `end`) torna a onda aberta (`end = null`).

> Duas ondas podem ter o mesmo `id` (uma correção que reusa `O3` depois de uma pausa vira outra onda); `index` desambigua.
> A definição por sobreposição vem do gerador das fixtures e foi aceita pelo lead-dados porque não depende de nomenclatura.

## 3. Métricas

### M-01 Duração do agente
- **Fórmula**: `duration_ms = end − start` (seção 2.1).
- **Unidade**: ms. **Ausente**: agente aberto → `duration_ms` **parcial** = `as_of − start`, `open: true` (e `elapsed_ms` igual, mantido para quem já o lê). Fechado: `elapsed_ms = null`.
  A tela mostra "em andamento" quando `open` é `true`. Vale também para a thread principal de uma sessão ativa (sem `session_end`).
- **Roll-ups**: por `agent_type` no projeto (M-15d).
- **Não muda com a versão 1.1** (usam só agentes **fechados**, isto é, `end` não nulo; o parcial de um agente que ainda trabalha não é uma execução terminada):
  `slowest_agents` (M-15a), `by_agent_type` (M-15d: `runs`, `total_ms`, `avg_ms`, `p50`, `p95`, `share`), a duração somada de `by_area` (aberto conta 0),
  `work_ms` e as durações de tarefa e de onda (`task.duration_ms`, `wave.duration_ms`, M-03/M-04 seguem `null` enquanto abertas; o caminho crítico M-15c idem).
  No banco, a coluna `agent_metrics.duration_ms` guarda **só a duração fechada** (a `0001` proíbe valor em agente aberto) porque o parcial depende de `as_of`, que é
  entrada de leitura; a consulta calcula o parcial ao montar o `AgentMetrics`, e o roll-up de projeto só lê a coluna.

### M-02 Duração da sessão
- **Fórmula**: `from = ts do primeiro evento`, `to = ts do último evento` (qualquer origem, inclusive `app`); `duration_ms = to − from`.
- **Unidade**: ms. **Ausente**: sessão sem eventos não existe. Sessão ainda ativa: `to` é o último evento recebido e `active: true`.
- A duração do agente principal (M-01) pode ser menor, porque começa no `session_start`.

### M-03 Duração da tarefa
- **Fórmula**: `duration_ms = end − start` (seção 2.2). **Unidade**: ms. **Ausente**: `null` quando a tarefa está aberta ou é assíncrona sem fim do executor.
- **Complemento**: `executor_duration_ms` = M-01 do executor (`null` se não houver executor); **parcial** enquanto o executor está aberto (o `status` `open`/`async` da tarefa o marca).

### M-04 Duração da onda
- **Fórmula**: `start = min(start das tarefas)`, `end = max(end das tarefas)`, `duration_ms = end − start`.
- **Unidade**: ms. **Ausente**: onda aberta → `null`.
- **Complementos**: `leads` (lista de `agent_type` das tarefas, na ordem do `start`), `tasks` (quantidade de tarefas `lead` da onda), `critical_lead` (lead da tarefa com o maior `end`; empate: menor `start`) e `critical_path` (M-15c).
- **Soma de trabalho** `work_ms` = Σ `duration_ms` das tarefas da onda (paralelismo = `work_ms / duration_ms`, `null` se a duração for 0 ou `null`).

### M-05 Tokens
- **Fonte**: eventos `usage`, **um por `message_id`** (a mesma mensagem aparece várias vezes no transcript, uma por bloco; a deduplicação por `dedupKey` e a defensiva por `message_id` tratam isso). `usage` sem `message_id` conta cada um. Os totais cumulativos do `result` do SDK vivem só no `payload` e **nunca** entram aqui.
- **Fórmula (agente)**: `input = Σ usage.input_tokens`, `output = Σ output_tokens`, `cache_creation = Σ cache_creation_input_tokens`, `cache_read = Σ cache_read_input_tokens`; `total = input + output + cache_creation + cache_read`; `messages = nº de mensagens distintas`.
- **Unidade**: tokens (inteiros). `cache_read` costuma ser > 90 % do `total`: a tela destaca `output` e `cache_read` separados.
- **Ausente**: agente sem nenhum evento `usage` → `tokens = null`, `messages = 0` (hooks sozinhos não trazem tokens; o leitor de transcripts pode estar desligado ou atrasado). Nunca se estima por tamanho de texto.
- **Roll-ups** (soma só dos que têm número):
  - `tokens_subtree`: o agente mais todos os descendentes por `parent` (lead = ele e seus subs). `null` se ninguém na subárvore tiver tokens.
  - sessão, área, projeto: soma dos agentes com tokens. `tokens_coverage = agentes com tokens / agentes (exceto internos)`; quando `< 1` a tela marca "parcial".
  - `by_model`: o mesmo, agrupado por `usage.model` (`"desconhecido"` quando faltar).
- Custo em dinheiro **não** é calculado (sem tabela de preços na v1).

### M-06 Mensagens do modelo
`messages` = nº de `message_id` distintos de `usage` do agente (M-05). Tokens médios por mensagem = `total / messages` (`null` se `messages = 0`).

### M-07 Ações
- **Chamadas de ferramenta** (`tool_calls`) do agente = nº de `tool_start` + `question`. Inclui as delegações (`Agent`), porque delegar é uma ação do agente.
- `by_tool`: por `tool` → `{ calls, errors, total_ms, max_ms }` (`errors` = `tool_error` da ferramenta; `total_ms`/`max_ms` somam/maximizam `duration_ms` dos `tool_end`/`tool_error` e valem `null` se nenhum evento da ferramenta traz `duration_ms`, como no SDK).
- `by_category`: `calls` agrupado por categoria fixa:

| Categoria | Ferramentas |
|---|---|
| `leitura` | `Read`, `Glob`, `Grep`, `NotebookRead` |
| `escrita` | `Write`, `Edit`, `NotebookEdit` |
| `comando` | `Bash`, `PowerShell` |
| `web` | `WebFetch`, `WebSearch` |
| `delegacao` | `Agent`, `Task` |
| `interacao` | `AskUserQuestion` |
| `planejamento` | `TodoWrite`, `ExitPlanMode`, `EnterPlanMode` |
| `mcp` | nome começa por `mcp__` |
| `outras` | qualquer outra |

- **Unidade**: contagem. **Ausente**: sem eventos de ferramenta → `0`.
- **Arquivos**: `files_written` = `target` distintos (comparação pela convenção 9) de `tool_end` de `Write`/`Edit`/`NotebookEdit`; `files_read` = quantidade de `target` distintos de `tool_end` de `Read`. (No agregado do banco guarda-se a lista de escritos e a contagem de lidos.)

### M-08 Erros
- **Fórmula**: `tool_errors` = nº de eventos `tool_error` do agente. `error_rate = tool_errors / tool_calls`.
- **Unidade**: contagem e razão. **Ausente**: `error_rate = null` se `tool_calls = 0`.
- Erros por `is_interrupt` (interrupção do usuário) contam como erro; `interrupts` guarda quantos são (`payload.is_interrupt === true` no ingestor, coluna `is_interrupt`).
- `unfinished_tool_calls` (sessão): `tool_start`/`question` sem `tool_end`/`tool_error` da mesma `tool_use_id`. Chamada negada pela parada do usuário é esperada (ver M-16); o número é informativo.

### M-09 Tempo em ferramentas
`tool_ms` (agente) = Σ `duration_ms` de `tool_end` e `tool_error` do agente. `null` se nenhum traz `duration_ms`. `thinking_ms` **não** é definido: a diferença `duração − tool_ms` mistura geração do modelo, espera do usuário e pausa, e dizer "tempo pensando" seria estimativa.

### M-10 Espera do usuário e pausa (travas)
- **a) Espera do usuário** (`user_wait_ms`, `user_waits`):
  - `question`: do `ts` do `question` ao `ts` do `tool_end`/`tool_error` da mesma `tool_use_id`.
  - `permission_request`: do `ts` do evento ao `ts` do próximo `tool_end`/`tool_error` **do mesmo agente** depois dele.
  - `user_wait_ms` = soma dos intervalos fechados; intervalos sem fim ficam em `open_waits` (contagem) e não entram na soma.
- **b) Pausa** (`paused_ms`): do `user_action` `pause` com `outcome = applied` ao `resume` `applied` seguinte **do mesmo agente alvo** (`agent_id` do evento `app`). Sem `resume`: aberta.
- `stopped_by_user: true` no agente com `user_action` `stop_agent`/`applied` (`stop_session` marca a thread principal).
- **Unidade**: ms e contagem. **Ausente**: `0` quando não houve (medido).

### M-11 Lacunas de silêncio
- **Fórmula**: para cada agente, ordene seus eventos não-`app` por `(ts, chegada)`; `gap = ts[i+1] − ts[i]`. `max_gap_ms` = maior `gap`, com `max_gap_start`/`max_gap_end`. O `gap` é **ignorado** se o evento `i` for `question`, `permission_request` ou o início de uma pausa do agente (já contabilizado em M-10). Inclui eventos `usage`.
- **Unidade**: ms. **Ausente**: agente com menos de 2 eventos → `null`.
- Serve para "onde travou": uma lacuna grande entre `tool_start` e `tool_end` é um comando demorado; entre `usage` e o evento seguinte, o modelo demorando.

### M-12 Contagens de eventos
`events` = nº de eventos da sessão (depois da deduplicação); `events_by_kind` e `events_by_source` (todas as chaves, valor `0` quando não há). Com a deduplicação, a contagem do banco é **menor** que a do `.jsonl` bruto (os `usage` repetidos do transcript).

### M-13 Correções
- **Evento de correção**: `tool_end` de `Write`/`Edit`/`NotebookEdit` de um agente `role = lead` cujo `target` (convenção 9) está dentro de `project_dir` e **não** está sob `docs/` nem `.claude/` relativos a ele. (Sem `project_dir`: não está sob nenhum segmento `docs/` nem `.claude/`.) Lead só escreve código quando é `CORRECAO` (PROTOCOLO §2), então escrever código é o sinal.
- **Por agente** (`corrections`): `correction_files` (arquivos distintos), `correction_edits` (nº de eventos).
- **Por tarefa**: os do **executor** da tarefa. Só tarefas `level = "lead"` podem ter valor > 0.
- **Por lead (rodadas)**: `runs` = nº de tarefas `lead` no mesmo `agent_type` na sessão; `runs > 1` indica retrabalho ou nova rodada.
- **Projeto**: `correction_tasks` (tarefas com `correction_files > 0`), `correction_files` (distintos), por `agent_type`.
- **Unidade**: contagem. **Ausente**: `0`.

### M-14 Reverificações
Par distinto `(agente de QA, comando)` em que um agente `role` do time com `area = "qa"` roda com sucesso (`tool_end`) um `Bash`/`PowerShell` cujo `target` já falhou antes na sessão (`tool_error` com o mesmo `target`, de qualquer agente). `reverifications` = lista de `{ agent, agent_type, command }`; contagem = tamanho da lista.

### M-15 Gargalos (rankings; tamanho padrão 10)
Cada ranking é uma consulta única sobre agregados, não uma métrica nova. Itens trazem a chave, o valor e o motivo.
- **a) Agentes mais lentos**: agentes **fechados** (exceto a thread principal e visitantes em segundo plano com `status` assíncrono) por `duration_ms` decrescente.
- **b) Tarefas mais lentas**: tarefas com `duration_ms` por valor decrescente.
- **c) Caminho crítico de cada onda**: partindo do `critical_lead` (M-04), repetir "o filho de maior `end`" (filhos = agentes cujo `parent` é o atual) até não haver filho; a lista resultante é `critical_path` (de `agent_key`/`agent_type`). O último elemento é o que **segurou a onda**.
- **d) Agentes mais lentos por tipo** (projeto): para cada `agent_type` do time, `runs`, `total_ms`, `avg_ms`, `p50_ms`, `p95_ms` das execuções fechadas, e `share` (= `total_ms` / Σ `total_ms` de todos os tipos).
- **e) Mais correções**: tarefas/agentes por `correction_files` decrescente (> 0).
- **f) Mais erros**: agentes por `tool_errors` decrescente (> 0), desempate por `error_rate`.
- **g) Mais espera do usuário**: agentes por `user_wait_ms + paused_ms` decrescente (> 0).
- **h) Maiores lacunas**: agentes por `max_gap_ms` decrescente.
- **i) Ferramentas mais lentas**: eventos `tool_end`/`tool_error` por `duration_ms` decrescente (`tool`, `target`, `agent`, `duration_ms`). Só no escopo de sessão (no projeto, via `by_tool`).

### M-16 Ações do usuário (RF-21)
`user_actions` = contagem de eventos `user_action` por `action` e por `outcome` (`{ message: { queued: 2, delivered: 2 }, … }`), sessão e projeto. `messages_delivered_ratio` = `message/delivered` ÷ `message/queued` (`null` se não houve mensagem). A trilha detalhada vem do `getSessionTimeline` com `kinds: ["user_action"]`.

## 4. Escopos

| Escopo | Métricas |
|---|---|
| `agent` (sessão + agente) | M-01, M-05..M-11, M-13 |
| `task` | M-03, M-13 (do executor), tokens e erros do executor (e `tokens_subtree`) |
| `wave` | M-04, tokens da onda = Σ `tokens_subtree` dos executores |
| `session` | M-02, M-12, M-16; soma dos agentes (tokens com `tokens_coverage`, `tool_calls`, `tool_errors`, `user_wait_ms`); tarefas, ondas, M-14, M-15 a/b/c/e/f/g/h/i |
| `project` | Σ das sessões: `sessions`, `work_ms` (Σ M-02), `first_ts`, `last_ts`; tokens (`tokens_coverage` por sessão); `tool_calls`, `tool_errors`; ondas (contagem e duração média); M-13 e M-16 somados; M-15 d/e/f/g |

O projeto agrega **apenas agregados já calculados por sessão**; nunca varre `events`. Por isso a consulta de projeto custa o mesmo com 10 mil ou 10 milhões de eventos (RNF-07, ver `modelo.md`).

## 5. Forma do resultado

Os nomes seguem o `expected.json` (snake_case). O main converte para camelCase ao montar a resposta IPC (`MetricsV1`, pedido em `docs/techlead/pedidos/O1-DA-01.md`).

```ts
type Tokens = { input: number; output: number; cache_creation: number; cache_read: number; total: number };

interface AgentMetrics {
  agent_key: string;                 // "main" ou agent_id
  agent_id: string | null; agent_type: string | null;
  name: string;                      // agent_type; "techlead" ou "main" na thread principal
  role: 'techlead' | 'lead' | 'sub' | 'visitor'; area: string | null;
  parent: string | null;             // agent_key
  start: string; start_inferred: boolean; end: string | null;
  open: boolean;
  duration_ms: number | null;       // fechado: end − start; aberto: PARCIAL as_of − start (v1.1, P-8), marcado por open: true
  elapsed_ms: number | null;        // aberto: as_of − start (igual ao duration_ms parcial); fechado: null
  tool_calls: number; tool_errors: number; error_rate: number | null; interrupts: number;
  messages: number; tokens: Tokens | null; tokens_subtree: Tokens | null;
  tool_ms: number | null;
  user_wait_ms: number; user_waits: number; open_waits: number; paused_ms: number; stopped_by_user: boolean;
  max_gap_ms: number | null; max_gap_start: string | null; max_gap_end: string | null;
  files_written: string[]; files_read: number;
  correction_files: number; correction_edits: number;
  by_tool: Record<string, { calls: number; errors: number; total_ms: number | null; max_ms: number | null }>;
  by_category: Record<string, number>;
}

interface TaskMetrics {
  task_key: string; task_id: string | null; description: string; level: 'lead' | 'sub' | 'adhoc';
  caller: string; executor: string | null; executor_type: string | null;
  start: string; end: string | null; status: 'completed' | 'async' | 'error' | 'open';
  duration_ms: number | null; executor_duration_ms: number | null; wave_number: number | null;
  tool_calls: number; tool_errors: number; tokens_subtree: Tokens | null;
  correction_files: number; correction_edits: number;
}

interface WaveMetrics {
  index: number; id: string; leads: string[]; tasks: number;
  start: string; end: string | null; duration_ms: number | null; work_ms: number | null;
  critical_lead: string | null; critical_path: string[];
  tokens: Tokens | null;
}

interface SessionMetrics {
  session_id: string; project_dir: string | null;
  from: string; to: string; duration_ms: number; active: boolean;
  events: number; events_by_kind: Record<EventKind, number>; events_by_source: Record<EventSource, number>;
  agents: Record<string, AgentMetrics>;       // chave = agent_key, ordenado por start e chave
  tasks: TaskMetrics[]; waves: WaveMetrics[];
  corrections: { agent: string; agent_type: string | null; files: string[] }[];
  reverifications: { agent: string; agent_type: string | null; command: string }[];
  internal_agents: { agent_id: string; end: string }[];
  unfinished_tool_calls: number;
  user_actions: Record<string, Record<string, number>>; messages_delivered_ratio: number | null;
  totals: { agents: number; team_agents: number; visitors: number; tool_calls: number; tool_errors: number;
            tokens: Tokens | null; tokens_coverage: number | null; user_wait_ms: number };
  bottlenecks: {
    slowest_agents: Ranked[]; slowest_tasks: Ranked[]; most_corrected: Ranked[]; most_errors: Ranked[];
    most_waiting: Ranked[]; largest_gaps: Ranked[]; slowest_tools: Ranked[];
  };
}
type Ranked = { key: string; label: string; value: number; detail?: Record<string, string | number | null> };
```

`ProjectMetrics`: `project_id`, `sessions`, `first_ts`, `last_ts`, `work_ms`, `totals` (como acima, somados), `waves: { count, avg_duration_ms }`, `by_agent_type` (M-15d), `by_area` (tokens, tool_calls, tool_errors, duration somada), `corrections`, `user_actions`, `bottlenecks: { most_corrected, most_errors, most_waiting }`, `sessions_list` (id, from, to, duration_ms, totals resumidos — usado pela tela).

## 6. Algoritmo de referência (uma passada)

Ambas as implementações seguem esta ordem; o banco só troca "array" por "consulta ordenada por `(ts, seq)`".

```
1. dedup por dedupKey (primeiro vale).
2. ordenar por (ts, chegada).
3. para cada evento e (exceto source="app" nas métricas de agente):
     agente = get(e.agent_id ?? "main")           // cria no primeiro evento
     se e.kind = agent_end e agent_type = "" e agente sem agent_start: marca internal; continue
     session_start (main)  -> start do main (só o primeiro)
     session_end   (main)  -> end do main (o último)
     agent_start / agent_end -> start (primeiro) / end (último)
     prompt (main) com "/techlead"  -> main.role = techlead
     tool_start|question   -> tool_calls++, by_tool, by_category, abre(tool_use_id); se tool ∈ {Agent,Task}: cria tarefa
                              question: abre espera(tool_use_id)
     tool_end|tool_error   -> fecha(tool_use_id); duração em tool_ms/by_tool; fecha espera;
                              tool_error: tool_errors++ (guarda target se Bash/PowerShell p/ M-14)
                              tool_end: spawned_agent_id -> parent[filho] = emissor; fecha tarefa;
                                        Write/Edit/NotebookEdit -> files_written (+ correção, M-13);
                                        Read -> files_read; Bash/PowerShell com target que falhou antes e agente QA -> M-14
     permission_request    -> abre espera sem id (vira fechada no próximo tool_end/tool_error do agente)
     usage                 -> tokens (se message_id novo para o agente), by_model
     gap: delta com o evento anterior do agente (regra de M-11)
4. user_action (source="app"): conta por action/outcome; pause/resume -> paused_ms do alvo; stop_agent -> stopped_by_user
5. pós-processo: papel e nome; pais; tokens_subtree; ondas (componentes); critical_path; rankings; totais.
```

## 7. Valores de referência das fixtures

Conferidos à mão por **duas** vias independentes: o `expected.json` do gerador (calculado a partir do modelo da simulação) e um script
de contagem sobre o `.jsonl` bruto (sem usar o contrato nem o gerador). Os testes de `packages/db` e de `packages/core` embutem estes
números **literais**; qualquer divergência falha a suíte. Os valores marcados com ‡ são as extensões desta definição e são fixados
pelos testes do `packages/db` (e conferidos pelo lead-dados contra o JSONL).

| Fixture | Eventos no arquivo | Eventos após dedup | Agentes | `tool_calls` | `tool_errors` | tokens (input / output / cache_creation / cache_read) | Ondas | Correções (arquivos) | Reverificações |
|---|---|---|---|---|---|---|---|---|---|
| `landing-pequena` | 1.182 | ver nota | 11 (10 do time + 1 visitante) | 380 | 1 | 1.160 / 212.895 / 548.939 / 16.352.443 | 3 (O1, O2, O3) | 0 | 0 |
| `produto-medio` | 4.445 | ver nota | ver `expected.json` | ver `expected.json` | ver `expected.json` | ver `expected.json` | 4 | 1 (lead-backend, 1 arquivo) | 0 |
| `com-erro-e-correcao` | 1.623 | ver nota | 14 | ver `expected.json` | ver `expected.json` | ver `expected.json` | 4 | 1 (lead-backend, 2 arquivos) + lead-frontend | 3 |

Nota: "Eventos após dedup" = arquivo − usage repetidos (`landing-pequena` 54, `com-erro-e-correcao` 77, `produto-medio` 150) − duplicatas de `tool_use_id` (nenhuma nas fixtures);
os testes registram o número exato. Esta tabela é completada pelos testes de `packages/db` com os valores literais.

## 8. Casos de borda (todos com teste)

1. **Mesmo lote duas vezes** → mesmas métricas (idempotência).
2. **Evento fora de ordem** (um `usage` do transcript chega depois dos eventos seguintes) → métricas iguais às da ordem cronológica (o agregado é recalculado, nunca acumulado fora de ordem).
3. **Sessão sem `session_end`** (ainda ativa ou encerrada à força) → `active: true`, thread principal aberta, duração do agente principal **parcial** (`as_of − início`, `open: true`).
4. **Agente sem `agent_end`** → `open: true`, `duration_ms` **parcial** (`as_of − início`); a tarefa que o criou fica `open` (`duration_ms` da tarefa `null`), fora de `slowest_agents` e de `by_agent_type`.
5. **Sem eventos `usage`** → `tokens: null`, `messages: 0`, `tokens_coverage: 0`, nunca `0` token.
6. **Chamada negada pela parada** (`tool_start` sem fim + `user_action stop_agent`) → entra em `unfinished_tool_calls`, não em erros.
7. **Subagente interno** (`agent_type = ""` sem `agent_start`) → fora das métricas, em `internal_agents`.
8. **Tarefa assíncrona** (`async_launched`) → `status: async`, `end` = fim do executor, fora de `slowest_agents` enquanto não terminar.
9. **Descrição sem ID de tarefa** → `task_id: null`, `level` pelo tipo do agente (`adhoc` para `Explore`).
10. **`project_dir` nulo** → correções pela regra sem projeto (M-13).
11. **Visitante** (`general-purpose`, `Explore`) → conta em totais, `role: visitor`, fora de ondas e de correções.

## 9. Mudanças desta definição
Mudar uma fórmula é mudança de contrato: aumente a versão deste documento, o `metrics_version` gravado nos agregados (coluna **inteira** em `session_aggregates`, `>= 1`; a versão 1.0 deste documento é `metrics_version = 1` e a 1.1 é `metrics_version = 2`, constante `METRICS_VERSION` em `packages/db` e em `packages/core`, que têm de ser iguais;
agregados de versão antiga são recalculados na abertura, ver `modelo.md` §Agregados) e avise o lead-backend para atualizar `packages/core`.

- **1.1 (`metrics_version` 2, 2026-10-28, P-8):** duração parcial do agente aberto. Motivo: o frontend recebia `null` e mostrava "indisponível" para um agente que
  estava trabalhando; o techlead decidiu que a duração de um agente ainda aberto vem parcial (`as_of − início`) e marcada por `open: true`. A forma dos dados não muda
  (`duration_ms` continua `number | null`). Os agregados de versão 1 são recalculados na primeira abertura (os valores gravados nas tabelas não mudam: o parcial é calculado na leitura; a versão fecha a definição nas duas implementações).

## 10. Implementação no banco e leituras conservadoras
`packages/db` implementa esta definição (`src/metrics/compute.ts`) e fixa as extensões que o `expected.json` não cobre (tarefas, ondas, esperas, pausas, lacunas, `tokens_subtree`, categorias, ações) em `packages/db/src/metrics/testing/reference-literals.ts`; `packages/core` deve testar contra os mesmos números. Os pontos em que este texto é omisso e a leitura adotada estão em `docs/dados/qualidade.md` §9 (D-1 a D-19); mudar qualquer um exige subir o `metrics_version` (hoje 2, desde a 1.1) nas duas implementações.
