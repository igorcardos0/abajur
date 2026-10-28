# Tarefa O1-BE-02a.1 — Reducer `office-state` (estado do escritório, snapshot e seek)
Para: backend-api | De: lead-backend (#2) | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Escritório: app Electron + Next (Windows) que mostra o time de agentes do Claude Code (1 TechLead, 8 leads, 24 subs)
trabalhando num escritório isométrico em pixel art, ao vivo e em replay. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
Plano: `docs/techlead/PLANO.md` (§5 RF-03, RF-09, RF-10, RF-13; §6 RNF-05; §7 fluxo principal; §15 O1-BE-02).
`packages/core` é a lógica **pura** do domínio. O mesmo reducer alimenta a cena ao vivo (O2) e o replay com relógio
controlado (O1-FE-01, lead-frontend, que consome a sua API). Você faz o reducer. Em paralelo, no mesmo pacote:
backend-dados-cache faz `src/redact/**` e backend-async-integracoes faz `src/balloon/**` e `src/metrics/**`.

## Objetivo
Uma função pura e determinística que transforma o stream de eventos normalizados no estado de cada sessão e de cada
agente, com snapshot/retomada para o seek do replay (≤ 200 ms com 20 mil eventos).

## Entregáveis (todos em `packages/core/src/office-state/`)
- Código do reducer (arquivos à sua escolha dentro da pasta) e `index.ts` com a API pública (o lead já reexporta
  `src/office-state/index.ts` em `src/index.ts`).
- Testes Vitest `*.test.ts` na mesma pasta; bench `*.bench.ts` (Vitest bench, `pnpm --filter @escritorio/core bench`).
- `README.md` da pasta: API, forma do estado (é contrato para o lead-frontend), regras de transição, constantes de tempo.

## API pública (proposta; pode refinar, mas documente)
```ts
createOfficeState(options?: OfficeOptions): OfficeState
reduceOffice(state: OfficeState, event: RedactedEvent): OfficeState   // puro; NUNCA muta `state`
reduceAll(events: Iterable<RedactedEvent>, options?: OfficeOptions): OfficeState
deriveAgentView(state, sessionId, agentKey, nowMs): AgentView          // status/fase dependentes do tempo
deriveSessionView(state, sessionId, nowMs): SessionView                // agentes visíveis, alerta "precisa de você"
createSnapshot(state): OfficeSnapshot      // JSON puro (JSON.parse(JSON.stringify(s)) equivalente), com versão de formato
restoreSnapshot(snapshot): OfficeState
buildSeekIndex(events, { every }): SeekIndex
seek(index, events, position): OfficeState // = reduceAll(events.slice(0, position)), partindo do snapshot ≤ position
```
- Entrada: **só `RedactedEvent`** (tipo em `src/ports.ts`, SR-066). Inclua um teste de tipos com `// @ts-expect-error`
  passando um `NormalizedEvent` cru. Nos testes, leia as fixtures e use `assumeRedacted` (as fixtures são dados mascarados).
- `AgentView` traz no mínimo: `status: AgentStatus`, `balloon: BalloonInput` (tipos de `src/ports.ts`), lugar lógico,
  movimento, pai, crachá (nome, rótulo, sufixo de instância), contadores. **Não** chame o dicionário de balões: você só
  produz o `BalloonInput` (fase, tool, target, projectDir, parent). O lead liga `balloonFor` depois.

## Estado exigido (por sessão e por agente)
Chave do agente: `"main"` para a thread principal (evento sem `agent_id`), senão o `agent_id` (igual aos `.expected.json`).
- **Identidade**: `resolveAgent(agent_type)` de `@escritorio/contracts` → time (nome, área, papel, lead, rótulo) ou
  visitante (motivo). A thread principal é o **techlead** quando o primeiro `prompt` dela começa com `/techlead`; senão é
  visitante (motivo `main`). `agent_type: ""` = agente **interno** (ex.: `/compact`): fica no estado, mas fora da cena.
- **Segunda instância** (C4): `agent_start` de um agente do time cujo nome já tem uma instância **ativa** na sessão →
  instância 2 (sufixo `·2`), senta na área de visitantes. Instâncias sequenciais reusam a mesa
  (`com-erro-e-correcao` roda lead-frontend, lead-qa e qa-e2e duas vezes, em sequência).
- **Lugar lógico** (o motor `office-engine` faz o caminho A* e o tempo real de andar; você dá o destino e a intenção):
  mesa própria (pelo nome do catálogo, chave dos `seats` de `packages/brand-assets/pixel/layout/office-default.json`),
  sala do TechLead, assento de visitante (6, índice), ponto de espera de visitante (índice; quantidade por opção),
  excedente "+N", porta, fora. Movimento: chegando, levando relatório até quem chamou, voltando, saindo. Ao reduzir um
  histórico (seek/abrir sessão em andamento), o estado é o **atual**, sem refazer chegadas antigas.
- **Ação atual e fase do balão** pela coreografia de `docs/design/ux/escritorio.md` §5 (C1–C24) e pela tabela de fases de
  `docs/design/ux/baloes.md` §3. Fases que dependem do tempo são decididas em `deriveAgentView(…, nowMs)` a partir de
  carimbos no estado (nunca `Date.now()`): `tool-error` por 6 s ou até a próxima ação; `thinking` 1,5 s depois do
  `tool_end`; `reading-prompt` e `reading-message` 2 s; `delivered` 10 s, depois ocioso; `sleeping` após 5 min sem
  eventos do agente; sessão sem eventos há 10 min ou `session_end` → todos saem (C18, ordem subs → leads → TechLead).
  Ferramentas em paralelo: mantenha as pendentes por `tool_use_id`; a ação exibida é a mais recente ainda aberta.
- **Status** (8 estados do design, `AgentStatus`): working (ferramenta aberta), thinking, idle, paused, stopped, error,
  delivered, needs-you. Documente o mapeamento fase → status.
- **Pai na hierarquia**, nesta ordem de autoridade: `parent_agent_id` do evento (SDK/transcript) → `spawned_agent_id`
  do `tool_end` de `Agent`/`Task` (confirma; corrige uma inferência errada) → **inferido** no `agent_start`: a chamada
  `Agent`/`Task` ainda aberta e não vinculada, na mesma sessão, cujo `target` (= `subagent_type`) é o `agent_type` do
  filho (a mais antiga primeiro) → catálogo (sub → instância ativa do seu lead; lead → main) → desconhecido. Guarde a
  origem (`event`/`spawned`/`inferred`/`catalog`/`unknown`). `PostToolUse` de `Agent` com `status: "async_launched"` no
  payload **não** encerra o filho.
- **Controle** (`user_action`, `source: "app"`, alvo = `agent_id` do evento ou main): só `outcome: "applied"` muda
  estado em `pause`/`resume`/`stop_agent`/`stop_session`. `message`: `queued` conta mensagem na fila; `delivered` →
  `reading-message`. Depois de `stop_agent` aplicado, os `tool_start` ainda abertos do agente viram **negados** (as
  fixtures listam em `pending_tool_uses`). `question` (AskUserQuestion) e `permission_request` → needs-you até a
  ferramenta fechar / o próximo passo do agente (documente a regra exata; `permission_request` não tem `tool_use_id`).
  `notification` com `notification_type` `permission_prompt` → needs-you; `idle_prompt` → main ocioso.
- **Relatório**: `agent_end` com `payload.last_assistant_message` não vazio → "levando relatório" até o pai (C15); sem
  → ocioso (C16); visitante/2ª instância sai pela porta depois (C17). Guarde só **se** há relatório e o `event_id` do
  `agent_end` (o painel busca o texto); não copie o texto para o estado.
- **Contadores por agente e por sessão** (definições de `tests/fixtures/README.md` "Definições das métricas"):
  `tool_calls` = `tool_start` + `question`; `tool_errors` = `tool_error`; `messages` = `message_id` distintos dos
  `usage`; tokens somados **deduplicando por `message_id`** (as fixtures repetem a mesma `usage` de propósito); tokens
  `null` (indisponível) quando o agente não tem nenhum `usage` — nunca 0 inventado; arquivos escritos (distintos, de
  `tool_end` de Write/Edit/NotebookEdit/MultiEdit) e lidos (distintos, Read); início/fim (main: primeiro
  `session_start` / `session_end`); duração.
- **Sessão**: id, `project_dir`, status (ativa / turno encerrado (`stop` do main) / parando / parada / encerrada),
  agentes ativos, "precisa de você", totais. Sessão desconhecida é criada sob demanda (o app pode abrir no meio).
- **Robustez**: nenhum evento válido pelo schema lança exceção (evento fora de ordem, `agent_end` sem `agent_start` — o
  interno do compact —, `tool_end` sem `tool_start`, duplicata exata de `event_id` → ignorada). Determinístico: sem
  `Date.now`, `Math.random`, ordenação por locale ou iteração de `Set`/`Map` que dependa de algo além da ordem de chegada.

## Critérios de aceite (verificáveis)
- [ ] Teste dedicado para **cada um dos 15 `kind`** de `EVENT_KINDS` (e cada `action` de controle relevante).
- [ ] As 3 fixtures (`tests/fixtures/events/*.jsonl`) tocam até o fim sem exceção; o estado final de **cada agente**
      bate com o `.expected.json` (papel, nome, pai, início, fim, `tool_calls`, `tool_errors`, `messages`, tokens,
      `files_written`, `files_read`), a sessão termina encerrada, internos fora da cena, `pending_tool_uses` negados.
- [ ] Propriedade (fast-check, já instalado): para streams das fixtures cortados em posições aleatórias,
      `seek(index, events, k)` é igual em profundidade a `reduceAll(events.slice(0, k))`; e `createSnapshot` →
      `JSON.stringify` → `JSON.parse` → `restoreSnapshot` → continuar a redução dá o mesmo estado final.
- [ ] Pureza: o estado de entrada congelado em profundidade (`Object.freeze` recursivo) não quebra a redução.
- [ ] Bench com ≥ 20 mil eventos: use `generate(scenario, 202, 5)` exportado por `tests/fixtures/generator/run.ts`
      (cenário `produto-medio` em `tests/fixtures/generator/scenarios/`) **em memória**, sem gravar arquivo. Meça
      `reduceAll` completo, `buildSeekIndex` e `seek` para posições aleatórias (p50/p95). Meta: seek p95 ≤ 200 ms (alvo
      interno ≤ 20 ms). Registre os números e a máquina no relatório.
- [ ] Cobertura de `src/office-state/**` ≥ 90 % em linhas, ramos, funções e instruções
      (`pnpm --filter @escritorio/core test:coverage`; o limiar já está em `packages/core/vitest.config.ts`).
- [ ] `pnpm --filter @escritorio/core lint`, `typecheck` e `test` sem erros **nos seus arquivos**.

## Escopo de arquivos
- Pode criar/alterar: `packages/core/src/office-state/**`.
- Não pode alterar: qualquer outro caminho. Em especial `packages/core/package.json`, `tsconfig.json`,
  `vitest.config.ts`, `turbo.json`, `src/index.ts`, `src/ports.ts` (do lead: precisa mudar? escreva no relatório),
  `src/redact/**`, `src/balloon/**`, `src/metrics/**` (outros subs), `packages/contracts/**`, `tests/**`, `docs/**`
  (exceto o seu relatório). **Não rode `pnpm install`/`add`**: as dependências já estão instaladas
  (`@escritorio/contracts`, `zod`, `fast-check`, `vitest`, `@vitest/coverage-v8`). Faltou algo? Relate.

## Entradas
- `packages/core/src/ports.ts` — `RedactedEvent`, `assumeRedacted`, `AgentStatus`, `BalloonPhase`, `BalloonInput`.
- `packages/contracts/src/events.ts` (`NormalizedEvent`, `EVENT_KINDS`, `USER_ACTIONS`, `dedupKey`), `agents.ts`
  (`resolveAgent`, `AGENT_CATALOG`); `docs/contratos/eventos.md` (semântica de cada campo e origem).
- `tests/fixtures/events/*.jsonl` + `*.expected.json`; `tests/fixtures/README.md` (ordem real dos eventos, definições).
- `docs/design/ux/escritorio.md` §5 (coreografia), §8 (visitantes), §11 (estados); `docs/design/ux/baloes.md` §3.
- `packages/brand-assets/pixel/layout/office-default.json` (`seats`, `visitors.seats`/`wait`, `deliver`, `door`) —
  só como referência de nomes e capacidades; **não importe** brand-assets no código (capacidades entram por opção).

## Restrições
- TypeScript estrito do monorepo; imports relativos **com extensão `.ts`**; só sintaxe apagável (sem `enum`,
  `namespace`, parameter properties). Nenhum `node:*` no código de produção (o pacote roda no renderer); em testes e
  bench pode (`node:fs` para ler as fixtures).
- Outros subs editam o mesmo pacote ao mesmo tempo: erros de typecheck/lint em `src/redact|balloon|metrics` não são
  seus — filtre a saída. Rode os seus testes com `pnpm --filter @escritorio/core exec vitest run src/office-state`.
- Sem I/O, sem relógio, sem aleatoriedade no reducer.

## Fora de escopo
- Frase do balão (`balloonFor`), redact, métricas agregadas (ondas, gargalos, correções), leitura de `status.md`
  (fases `celebrating-*` ficam no tipo mas não precisam ser produzidas agora; documente), banco, IPC, Electron.

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02a.1-backend-api.md` (formato do PROTOCOLO §6, subagente → lead), com os
números do bench, a cobertura e qualquer pedido de mudança em `ports.ts` ou nos contratos.
