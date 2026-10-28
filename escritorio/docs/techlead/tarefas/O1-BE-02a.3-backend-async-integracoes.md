# Tarefa O1-BE-02a.3 — Frase do balão (dicionário do design) e métricas puras
Para: backend-async-integracoes | De: lead-backend (#2) | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: sonnet

## Contexto
Escritório: app Electron + Next (Windows) que mostra o time de agentes do Claude Code num escritório em pixel art.
Cada agente tem um balão com a ação atual em PT-BR (RF-10) e o app mostra métricas de tempo, tokens, ações, erros e
gargalos (RF-14). `packages/core` é a lógica **pura** do domínio. Em paralelo, no mesmo pacote: backend-api faz o reducer
(`src/office-state`, que decide a **fase** do balão) e backend-dados-cache faz o `redact`. Plano: `docs/techlead/PLANO.md`
(RF-10, RF-14; §15 O1-BE-02 e O1-DA-01). Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.

## Objetivo
(A) `balloonFor` que transforma fase + ferramenta + alvo na saída de balão do design, consumindo `baloes.json`; (B) funções
puras de métricas a partir do stream de eventos. Faça **A primeiro** e **B por último**.

## Entregáveis
### A. Balão — `packages/core/src/balloon/`
- `index.ts` exportando `balloonFor(input: BalloonInput, budget?: BalloonBudget): BalloonOutput` (tipos em
  `packages/core/src/ports.ts`; orçamento 28 na cena, 60 na lista/painel) e o que mais for útil (ex.: `BALLOONS_VERSION`).
- O algoritmo é o de `docs/design/ux/baloes.md` (§5 regra, §6 extração segura, §7 comandos, garantia final de tamanho em
  pontos de código). **Consuma `docs/design/ux/baloes.json` como dado** (import JSON com `with { type: 'json' }`, caminho
  relativo a partir de `src/balloon/`): regras, templates, `fallbackTemplate`, `badgeLabels`, `commandParsing`,
  `commandClasses`, `genericCommand`, `extraction`. **Nenhuma frase** escrita no código. Valide a forma do JSON na carga
  (zod, já instalado) e falhe cedo se o formato mudar.
- `packages/design-tokens/scripts/lib/balloon-reference.ts` é uma referência executável do design: pode **ler** para tirar
  dúvida, mas **não importe** (não é para produção) e não copie cegamente — se discordar dela ou do `.md`, registre.
- Testes: **os 104 `examples` de `baloes.json` rodam e passam exatamente** (mesma entrada → mesma saída), mais testes das
  garantias de "Nunca no balão" (§2: sem argumentos de comando, texto de busca, pergunta, caminho/consulta/porta/credencial
  de URL, nomes fora do catálogo, nada com `[REDACTED:`), mais property-based com fast-check: para entradas arbitrárias a
  saída nunca passa do orçamento, nunca contém `[REDACTED:`, nunca lança.
- `README.md` da pasta.

### B. Métricas — `packages/core/src/metrics/`
- **Antes de começar B**, verifique se existe `docs/dados/metricas.md` (O1-DA-01, lead-dados, rodando em paralelo). Se
  existir, ele é a **definição oficial**: implemente exatamente o que ele define (nomes, unidades, regras de borda). Se não
  existir, implemente o mínimo a partir das definições de `tests/fixtures/README.md` ("Definições das métricas") e registre
  no relatório cada ponto em que a definição oficial pode divergir.
- `index.ts` com funções puras sobre `Iterable<RedactedEvent>` (ou um acumulador incremental `create/add/finish`), no mínimo:
  durações (por agente, por sessão, por onda), tokens por agente / lead (soma do lead + seus subs) / sessão, com
  **indisponível = `null`** quando não houver nenhum `usage` (nunca 0 inventado), deduplicando `usage` por `message_id`;
  contagem de ações (`tool_start` + `question`) e erros (`tool_error`); arquivos escritos/lidos; ondas; correções por
  tarefa/agente; reverificações; gargalos (os mais lentos, os com mais correções, onde travou: maior tempo sem progresso,
  pedido de permissão/pergunta mais demorado). Documente cada definição no `README.md` da pasta.
- Testes: para as 3 fixtures, os agregados batem **campo a campo** com `tests/fixtures/events/*.expected.json`
  (`agents`, `waves`, `corrections`, `reverifications`, `totals`, `kinds`, `sources`); mais casos de borda (sem tokens,
  agente sem fim, eventos de `source: "app"` não contam para o agente).

## Critérios de aceite (verificáveis)
- [ ] 104/104 exemplos de `baloes.json` passam; property tests verdes.
- [ ] Métricas batem com os 3 `.expected.json`; fonte da definição (oficial ou mínima) declarada no relatório.
- [ ] Entrada só `RedactedEvent` (SR-066): teste de tipos com `// @ts-expect-error` passando `NormalizedEvent` cru às
      métricas; o balão recebe `BalloonInput` (cujo `target` vem de evento mascarado).
- [ ] `pnpm --filter @escritorio/core lint`, `typecheck` e `test` sem erros nos seus arquivos.

## Escopo de arquivos
- Pode criar/alterar: `packages/core/src/balloon/**`, `packages/core/src/metrics/**`.
- Não pode alterar: qualquer outro caminho. Em especial `packages/core/package.json`, `tsconfig.json`, `vitest.config.ts`,
  `turbo.json`, `src/index.ts`, `src/ports.ts` (do lead: precisa mudar? escreva no relatório), `src/office-state/**`,
  `src/redact/**` (outros subs), `docs/**` (exceto o seu relatório; `baloes.json` é do design — achou erro nele? relate),
  `packages/design-tokens/**`, `packages/contracts/**`, `tests/**`. **Não rode `pnpm install`/`add`** (já instalados:
  `@escritorio/contracts`, `zod`, `fast-check`, `vitest`).

## Entradas
- `packages/core/src/ports.ts` — `BalloonInput`, `BalloonOutput`, `BalloonBudget`, `BalloonPhase`, `RedactedEvent`, `assumeRedacted`.
- `docs/design/ux/baloes.md`, `baloes.json`, `baloes.schema.json`.
- `packages/contracts/src/events.ts`, `agents.ts` (`resolveAgent`, catálogo); `docs/contratos/eventos.md`.
- `tests/fixtures/events/*.jsonl` + `*.expected.json`; `tests/fixtures/README.md`.
- `docs/dados/metricas.md` (se existir quando você chegar em B); `docs/design/ux/metricas.md` (tela de métricas: o que o
  frontend vai mostrar).

## Restrições
- TypeScript estrito; imports relativos com `.ts`; só sintaxe apagável. **Nenhum `node:*` no código de produção** (roda no
  renderer); em testes pode (`node:fs` para as fixtures). Determinístico: sem relógio, sem aleatoriedade, sem `localeCompare`.
- Outros subs editam o pacote ao mesmo tempo: erros fora das suas pastas não são seus. Rode
  `pnpm --filter @escritorio/core exec vitest run src/balloon src/metrics`.

## Fora de escopo
- Decidir a fase do balão (é do reducer), redact, banco, consultas SQL (lead-dados), telas.

## Entrega
Relatório em `docs/techlead/relatorios/O1-BE-02a.3-backend-async-integracoes.md` (PROTOCOLO §6, subagente → lead), com a
fonte das definições de métricas, divergências encontradas em `baloes.json`/`baloes.md` e em relação ao `metricas.md`.
