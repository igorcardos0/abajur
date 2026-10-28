# Relatório O2-BE-03e.3 (backend-dados-cache): P-8, duração parcial do agente aberto

Para: lead-backend | De: backend-dados-cache | Onda 2 | IMPLEMENTACAO | Status: concluído, com ressalva de verificação (ver "Comandos")

## Resultado
`AgentMetrics.duration_ms` de agente aberto = `as_of − start` (inteiro ≥ 0, clamp em 0), com `open: true`. Agente fechado inalterado. `elapsed_ms` não mudou (continua `as_of − start` se aberto, `null` se fechado, e agora é igual ao `duration_ms` parcial). `METRICS_VERSION = 2` em `@escritorio/db` e em `@escritorio/core` (constante nova, exportada). core e db dão os mesmos números, fixados por literais idênticos nos dois pacotes.

## Decisão de desenho (importante)
A `0001` tem `CHECK ck_agent_metrics_open`: agente aberto **não pode** ter `duration_ms` gravado. Como o schema e as migrações não são meus, e o parcial depende de `as_of` (entrada de leitura), a coluna `agent_metrics.duration_ms` continua guardando **só a duração fechada**; `buildSession` (`queries.ts`) calcula o parcial ao montar o `AgentMetrics`. Efeito colateral bom: os roll-ups de projeto (`by_agent_type`, `by_area`), que leem a coluna, continuam só com fechados sem mudar uma linha de SQL.

## Arquivos alterados
- `packages/core/src/metrics/session.ts`: `duration_ms = span(start, end ?? asOf)`; `slowest_agents` filtra `!agent.open`.
- `packages/core/src/metrics/rollup.ts`: `rollupByAgentType` ignora `agent.open`.
- `packages/core/src/metrics/version.ts` (novo) + `index.ts`: `METRICS_VERSION = 2` exportado. `types.ts`, `README.md`: comentários e versão 1.1.
- `packages/db/src/metrics/queries.ts`: parcial na leitura (`Math.max(0, asOf − start_ms)`; `elapsed_ms` agora também com clamp, igual ao core), `slowest_agents` com `!a.open`, comentário no roll-up de projeto.
- `packages/db/src/metrics/oracle.ts`: oráculo de teste com a mesma regra. `definitions.ts` (`METRICS_VERSION = 2`), `types.ts`, `refresh.ts`: comentários.
- `packages/contracts/src/metrics-v1.ts`: só comentários de `durationMs`/`elapsedMs`/`asOf`. Não havia refinamento forçando `durationMs == null` com `open`.
- `apps/desktop/src/main/ipc/mappers.ts` (comentário; mapeamento passa o valor como está), `mappers.test-fixtures.ts` (`openAgentDb`, `openAgentMetricsDb`, `metrics_version: 2`), `mappers.test.ts`.
- Docs: `docs/dados/metricas.md` (v1.1, 2026-10-28: convenção 10, M-01 com bloco "Não muda", M-03, §5, §8 casos 3 e 4, §9 com a entrada da 1.1, §10), `docs/dados/qualidade.md` (cabeçalho, linha da versão, D-15), `docs/dados/modelo.md` (`agent_metrics`, só a frase da constraint), `docs/contratos/ipc.md` (uma frase em "Métricas v1").
- Testes: `core/.../metrics.test.ts`, `fixtures.test.ts`; `db/.../edge-cases.test.ts`, `fixtures.test.ts`, `refresh.test.ts`.

## O que NÃO mudou (conferido uso a uso)
`slowest_agents` (core e db: filtro `open`), `by_agent_type` (core: `rollupByAgentType` com `open`; db: coluna só fechada), `by_area` (db: coluna só fechada, aberto conta 0), `work_ms`, `task.duration_ms`, `wave.duration_ms`/`work_ms`, `critical_path` (usam `end`/`endT`, nunca a duração do agente). `slowest_tasks` usa a duração da tarefa. Nada em `rollup.ts` além de `rollupByAgentType` lê duração de agente.
`executor_duration_ms` segue M-01: **parcial** enquanto o executor está aberto (o `status` `open`/`async` da tarefa o marca). Nenhum ranking ou soma o usa, então não precisei manter `null`.

## Testes novos (mesmos números nas duas implementações)
Cenário: main 0; lead L 1100 (aberto); sub S 2000 (aberto); sub C 3000-4000 (fechado); último evento 6000.
(a) as_of padrão: L 4900, S 4000, main 6000, C 1000 fechado. (b) as_of 20000: L 18900, S 18000, main 20000; as_of < início = 0. (c) S fecha em 8000: S 6000 fechado, `elapsed_ms` null, L 6900. (d) sessão ativa: main 6000 parcial; com `session_end` em 7000: main 7000 fechado. (e) `slowest_agents` = [C]; `by_agent_type` sem L/S; tarefa `open` com `duration_ms` null e `executor_duration_ms` 4900; onda null; coluna gravada null para abertos; depois que S fecha entra nos rankings. (f) paridade sobre fixtures reais cortadas (`com-erro-e-correcao` após 300 eventos: 6 abertos, `landing-pequena` após 600: 3 abertos) com a mesma tabela de literais em `core/fixtures.test.ts` e `db/fixtures.test.ts` (o db também confere com o oráculo); fixtures completas: nenhum agente aberto.
Também: propriedade "as_of só mexe no parcial dos abertos" do core reescrita; linha com `metrics_version = 1` fica `stale`, é recalculada na leitura e no projeto (`edge-cases.test.ts`); paridade `METRICS_VERSION` core × db em `mappers.test.ts` (o desktop é o único pacote que depende dos dois; nem core nem db importam um ao outro).
Prova de que falham sem a correção: revertendo só `session.ts` e `rollup.ts`, 10 testes novos/alterados do core falharam; reaplicado, passam.

## Fixtures de chão
Nenhum `tests/fixtures/events/*.expected.json` fixa `duration_ms: null` para agente aberto (todos os agentes das 3 fixtures são fechados; conferido por script). Nada a relatar, nada editado.

## Comandos rodados
- `lint` e `typecheck` de core, db, contracts: limpos. `typecheck` de `@escritorio/desktop`: limpo. `eslint` nos 3 arquivos de `mappers`: limpo. `prettier --check` nos arquivos tocados: limpo (README do core reformatado).
- `vitest run --maxWorkers=4`: db 22 arquivos / 416 testes OK; contracts 9 / 552 OK; desktop `mappers.test.ts` 12 OK; core (`metrics`, `office-state`, `balloon`, `index`, `redacted`) 12 arquivos / 379 testes OK.
- Ressalva: a suíte **inteira** do core (inclui `src/redact`, fora do meu escopo e com testes pesados de ReDoS) passou de 10 minutos com outros subs rodando e não terminou no meu tempo; por isso rodei o core por pastas, sem `src/redact`.

## Riscos e pendências
- **Frontend (`apps/web`, não tocado):** `metrics-section.tsx` já usa `durationMs ?? elapsedMs` e passa a mostrar o número; falta o rótulo "em andamento" quando `open` for `true` em `metrics-section.tsx`, `metrics-view.tsx`/`model.ts` e fixtures `lib/fixtures/metrics-v1.ts`.
- `MetricsV0` de agente aberto agora carrega o parcial em `durationMs` com `to: null` (forma obsoleta, sem mudança de tipo).
- `elapsed_ms` do db ganhou o clamp em 0 (antes podia ser negativo com `asOf` explícito anterior ao início); alinha com o core.
- Não rodei `pnpm install`, `perf:fps`, nem abri janela; nada commitado. Nenhum subagente usado.
