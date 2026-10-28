STATUS: CONCLUIDO
Tarefa: O1-BE-02a.1 | Agente: backend-api

## O que foi feito
- Reducer `office-state` puro e determinístico em `packages/core/src/office-state/`: `createOfficeState`,
  `reduceOffice`, `reduceMany`, `reduceAll`, `deriveAgentView`, `deriveSessionView`, `createSnapshot`,
  `restoreSnapshot`, `buildSeekIndex`, `seek`, `resolveOfficeOptions` (API pública em `index.ts`, reexportada pelo
  `src/index.ts` do lead).
- Entrada só `RedactedEvent` (teste com `@ts-expect-error` passando um `NormalizedEvent` cru).
- Estado por sessão e por agente: identidade (`resolveAgent`; main = techlead pelo 1º prompt `/techlead`, senão
  visitante `main`; `agent_type: ""` interno fora da cena), 2ª instância simultânea (`·2`, área de visitantes, sai
  depois do fim) e reuso sequencial da mesa, lugar lógico (mesa / sala do TechLead / lugar e espera de visitante /
  "+N" / entrega / porta / fora / oculto) e movimento (chegando, levando relatório, voltando, saindo, realocando),
  fase do balão e status pelos 8 estados do design, pai com origem (`event` → `spawned` → `inferred` → `catalog` →
  `unknown`, com correção de inferência errada), controles (`pause`/`resume`/`stop_agent`/`stop_session` só com
  `applied`; mensagens na fila/entregues; `approve`/`deny`), relatório (só o `event_id`), contadores e totais.
- Tudo que depende do tempo (tool-error 6 s, linger 1,5 s, leituras 2 s, delivered 10 s, sleeping 5 min, sessão
  inativa 10 min, saída em ordem subs → leads → TechLead a cada 300 ms) é decidido nas views a partir de carimbos do
  estado e do `nowMs` recebido.
- Deduplicação por `dedupKey` do contrato (sem o id da sessão) num conjunto persistente (trie 64 × 64 com
  compartilhamento estrutural): repetição de `event_id`, mesma fase de ferramenta de outra origem, `usage` repetida por
  `message_id`.
- Snapshot JSON puro com `format`/`version` (`OFFICE_STATE_VERSION = 1` = `stateVersion` do `ReplaySnapshot` do IPC),
  validação zod estrita + referências cruzadas na restauração (`OfficeSnapshotError` com `UNKNOWN_FORMAT`,
  `UNSUPPORTED_VERSION`, `INVALID_SNAPSHOT`); seek por checkpoints em memória a cada N eventos.
- README da pasta (contrato para o lead-frontend): API, forma do estado e das views, precedência das fases, fase →
  status, regras de transição, constantes de tempo, contadores, limitações.

## Arquivos
- criado: `packages/core/src/office-state/types.ts` — tipos do estado, views, opções, constantes de tempo.
- criado: `packages/core/src/office-state/reducer.ts` — reducer (criação, regras por `kind`, controles).
- criado: `packages/core/src/office-state/derive.ts` — `deriveAgentView` / `deriveSessionView` (tempo, fase, status, lugar, movimento).
- criado: `packages/core/src/office-state/timeline.ts` — partida/saída compartilhada por reducer e views.
- criado: `packages/core/src/office-state/snapshot.ts` — snapshot, restauração validada, índice de seek e `seek`.
- criado: `packages/core/src/office-state/dedup.ts` — conjunto persistente de chaves de deduplicação.
- criado: `packages/core/src/office-state/records.ts` — acesso seguro a registros (`__proto__`, `constructor`).
- alterado: `packages/core/src/office-state/index.ts` — API pública (antes `export {}`).
- criado: `packages/core/src/office-state/README.md` — contrato e regras.
- criado: `packages/core/src/office-state/reducer.test.ts` — 56 testes: os 15 `kind` e cada ação de controle, robustez.
- criado: `packages/core/src/office-state/derive.test.ts` — views, sono, sessão inativa, ordem, entrega.
- criado: `packages/core/src/office-state/fixtures.test.ts` — 3 fixtures × (expected, fim, pureza, determinismo, 2 propriedades, views).
- criado: `packages/core/src/office-state/snapshot.test.ts` — snapshot/restauração, seek, dedup.
- criado: `packages/core/src/office-state/office-state.bench.ts` — bench com 21 664 eventos gerados em memória.
- criado: `packages/core/src/office-state/test-utils/events.ts`, `test-utils/office.ts` — construtores de eventos
  válidos pelo schema, leitura das fixtures, congelamento profundo (fora da cobertura pelo `vitest.config.ts`).
- criado: `docs/techlead/relatorios/O1-BE-02a.1-backend-api.md` — este relatório.

## Verificação (evidência)
- `pnpm --filter @escritorio/core exec vitest run src/office-state` → 4 arquivos, **94 testes passando**.
- Fixtures: `landing-pequena`, `produto-medio`, `com-erro-e-correcao` tocam até o fim sem exceção; cada agente bate
  com o `.expected.json` (papel, nome, pai, início, fim, duração, `tool_calls`, `tool_errors`, `messages`, tokens,
  `files_written`, `files_read`), sem agentes fantasmas; sessão termina `ended`; interno do `/compact` fora da cena
  (`place: hidden`) com o `end` esperado; `toolu_01prtfImBket1Dw1sn0siYwH` negado (não pendente); nenhuma ferramenta
  aberta nem chamada `Agent` pendurada; totais da sessão iguais a `totals`; 60 s depois do fim, cena vazia.
- Propriedades (fast-check, sementes fixas): `seek(index, events, k)` igual em profundidade a
  `reduceAll(events.slice(0, k))` (25 posições por fixture); `createSnapshot` → `JSON.stringify` → `JSON.parse` →
  `restoreSnapshot` igual ao estado e, continuando a redução, igual ao estado final (15 posições por fixture).
- Pureza: estado congelado em profundidade a cada evento das 3 fixtures reduz ao mesmo resultado; reduzir duas vezes
  dá o mesmo estado; reaplicar o stream inteiro só conta duplicatas.
- `pnpm --filter @escritorio/core test:coverage` → 10 arquivos, 344 testes passando, limiar atendido;
  `src/office-state`: **statements 99,38 % · branches 93,7 % · functions 100 % · lines 100 %**.
- `pnpm --filter @escritorio/core lint` → 0 erros, 0 avisos (pacote inteiro).
- `pnpm --filter @escritorio/core typecheck` → 0 erros na última execução (numa execução anterior só havia erros em
  `src/metrics/index.ts`, de outro sub; nenhum nos meus arquivos).
- `prettier --check packages/core/src/office-state` → ok.
- `pnpm --filter @escritorio/core bench` → passa (falha se o seek p95 > 200 ms). Números com
  `vitest bench --run --silent=false --reporter=verbose` (o script padrão não mostra o `stderr`):
  - Máquina: 13th Gen Intel Core i5-13420H × 12 threads, 15,7 GiB, Windows 11, Node v24.22.0 (com outros agentes
    rodando em paralelo, por isso as duas medições).
  - Stream: `generate(produtoMedio, 202, 5)` em memória = **21 664 eventos**; checkpoint a cada 500.

    | Medida | Execução 1 | Execução 2 |
    |---|---|---|
    | `reduceAll` (10×) | p50 108,7 ms · p95 154,2 ms | p50 250,7 ms · p95 382,1 ms |
    | `buildSeekIndex` (10×) | p50 107,7 ms · p95 179,4 ms | p50 248,6 ms · p95 327,7 ms |
    | `seek` (400 posições aleatórias) | **p50 1,01 ms · p95 2,68 ms** · máx 4,4 ms | **p50 2,18 ms · p95 8,20 ms** · máx 33,8 ms |
    | `deriveSessionView` (200×) | p50 0,07 ms · p95 0,20 ms | p50 0,23 ms · p95 0,52 ms |

    Meta RNF-05 (seek p95 ≤ 200 ms) e alvo interno (≤ 20 ms) atendidos. Tabela do Vitest (exec. 1): seek média
    1,20 ms, p99 3,71 ms (831 amostras); `reduceAll` média 142 ms.

## Desvios do briefing
- API acrescida (compatível com a proposta): `reduceMany(state, events)`, `resolveOfficeOptions`; `deriveAgentView` e
  `deriveSessionView` devolvem `null` para sessão/agente inexistente; `restoreSnapshot(snapshot: unknown)` valida e
  lança `OfficeSnapshotError`; `buildSeekIndex(events, { every, options })` com `every` padrão 500; o snapshot leva
  também `position`.
- Movimento extra `relocating` (visitante promovido da espera para um lugar ou do "+N" para a espera).
- Status da sessão guardado `active`/`turn-ended`/`stopped`/`ended`; `stopping` é derivado na view quando há
  `stop_session` `queued`/`delivered`/`unconfirmed` ainda não aplicado (o briefing diz que só `applied` muda o estado: o
  pedido pendente não mexe nos agentes, só no selo "Parando…").
- Regras exatas que o briefing deixou para documentar: permissão pendente termina no próximo passo do agente
  (`tool_start`/`question`/`tool_end`/`tool_error`/`prompt`/`stop`/`compact`/`agent_end`), num `approve`/`deny`
  `applied`/`delivered`, num `stop_agent` ou no fim — nunca por `usage`/`notification`; `notification`
  `permission_prompt` sem `agent_id` só marca o main se nenhum outro agente já espera permissão (evita dois alertas
  para o mesmo pedido); agente com ferramenta aberta não dorme (lead esperando o sub dentro de `Agent`); agentes
  terminados não dormem; agente interno terminado tem fase `ended`.
- Orçamentos de caminhada (`carryMs`, `arriveMs`, `returnMs`, `leaveMs` 8 s; `handoverMs` 1,5 s; `relocateMs` 4 s)
  não estavam no briefing: são constantes de `DEFAULT_TIMING`, configuráveis por opção.
- Nomes de tipo `OfficeTokens` e `SessionViewTotals` (em vez de `Tokens`/`SessionTotals`) porque `src/metrics` já
  exporta esses nomes e o `export *` do `src/index.ts` daria conflito (TS2308).
- `celebrating-wave`/`celebrating-project` não são produzidas (dependem do `status.md`, fora de escopo), como previsto.

## Pendências e riscos
- Nenhum pedido de mudança em `ports.ts` ou nos contratos.
- Sugestão ao lead (não alterei): o script `bench` do `package.json` poderia usar `--silent=false` para mostrar os
  percentis do console.
- Mapeamento para o `SessionStatusSchema` do IPC (decisão do lead/frontend): `active` → `active`, `turn-ended` →
  `idle`, `stopping`/`stopped`/`ended` iguais, `waiting_user` ← `SessionView.needsYou.count > 0`.
- Risco de colisão futura de nomes exportados pelo `export *` do `src/index.ts` entre os três módulos (ex.:
  `AgentState`, `SessionState`, `Place`): o `tsc` acusa na hora; vale o lead combinar prefixos.
- Limitações documentadas no README: main só é TechLead se o primeiro `prompt` visto for `/techlead` (sessão aberta no
  meio vira visitante); o lugar do visitante é liberado no `agent_end` (antes de ele terminar de levar o relatório);
  "pausa expirada" (C12) não tem evento no contrato; o receptor lendo 1,5 s e a fila de entregas ficam no motor.
- O bench importa `tests/fixtures/generator/` por caminho relativo (só no `*.bench.ts`, nunca no código de produção).
