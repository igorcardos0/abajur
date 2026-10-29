# Tarefa R29-FE-A.2 — Motor 1.2.0: agentes dormindo sem interação, `showNames` e o orçamento dos 37 + "zzz"
Para: frontend-performance-seo | De: lead-frontend #1 | Onda: R29 | Tipo: IMPLEMENTACAO

Leia antes, inteiro: `docs/techlead/tarefas/R29-FE-A._regras-subs.md` (regras, proibições, verificação, entrega).

## Contexto
`packages/office-engine` é o motor da cena (PixiJS 8, WebGL, isométrico em pixel art): simulação pura em `src/sim/**`,
renderer em `src/render/**`, `createOffice` em `src/office.ts`, contrato público em `src/api.ts` e `API.md`, contrato
interno entre as partes em `src/internal/contracts.ts`, medições em `test/perf/**` e `demo/**`. Leia `README.md` e
`API.md` do pacote antes de tudo.

No R29 o web passa a mandar **sempre os 37 agentes do time** (um "dono de mesa" por nome do catálogo, com id estável) e
marca `asleep: true` em quem não está trabalhando. Quem dorme fica na mesa, em pose de cochilo, com "zzz", e **não tem
interação**. O lead já publicou o contrato **1.2.0** nos tipos de `src/api.ts` (leia os comentários de
`SceneAgent.asleep`, `OfficeOptions.showNames`, `Office.setShowNames` e do evento `hover`). Esta frente implementa esse
contrato no motor e garante que o desempenho com 37 agentes e os "zzz" continua dentro do RNF-04.

Em paralelo: a frente R29-FE-A.1 está mudando o kit (`packages/brand-assets`): o layout padrão ganha a sala de Vídeo e os
assentos dos 4 novos (37 assentos), o `AreaId` ganha `video`, os quadros do "zzz" (`sceneUiData.zzz`) mudam para uma
animação flutuante de 4 a 5 quadros (o quadro 0 é um "z" parado, para o movimento reduzido). A frente R29-FE-A.3 está
mudando o web para mandar o `SceneState` novo. Nenhuma das duas mexe no `office-engine`.

## Objetivo
O motor implementa a API 1.2.0 (dormindo sem interação, `showNames`, `hover.asleep`, cursor de mão só no que é
clicável) e mantém o RNF-04 com 37 agentes visíveis e os "zzz", com testes e medição antes e depois.

## Entregáveis

### 1. Antes de mudar qualquer coisa: a linha de base
- `pnpm --filter @escritorio/office-engine bench` (custo de `step + frame` da simulação, headless) e anote os números
  no relatório. Rode logo no início: o kit muda em paralelo e o número precisa ser do código de hoje.

### 2. API 1.2.0 (comportamento exato nos comentários de `src/api.ts`)
- `OFFICE_API_VERSION = '1.2.0'` (`src/errors.ts`) e o `src/index.test.ts`.
- **`SceneAgent.asleep`** (padrão `false`):
  - agente novo com `asleep: true` nasce **no lugar dele**, mesmo num `update` sem `instant` (sem porta, sem `arrived`);
  - no lugar sentado toca `sleep`, seja qual for o `activity`; num lugar de pé (ponto de espera) fica `idle`, sem "zzz".
    Precedência no lugar: comemoração do próprio agente acordado > leitura de entrega recebida (1,5 s) > dormindo >
    `activity`. **Quem dorme não comemora** (os `cues` só pegam os acordados);
  - "zzz" só para quem dorme, no lugar, tocando `sleep` (com movimento reduzido: quadro 0, parado). Frames e fps vêm do
    kit (`sceneUiData.zzz`), nunca fixos no código;
  - sem balão, sem halo de "precisa de você", CRT da mesa desligado (`off`);
  - andando (uma entrega com `delivery` novo, a volta para a mesa), anima como hoje (`walk`, `carry`, `handover`) e, ao
    chegar ao lugar, volta a dormir. Continua sem interação enquanto `asleep` for `true`;
  - acordar (`asleep` passa a `false` no mesmo id) não move ninguém: só troca a animação, na hora.
- **Sem interação para quem dorme**:
  - clique e duplo clique do ponteiro **atravessam** o adormecido: valem para o acordado mais à frente sob o ponteiro, ou
    para o quadro, ou para o chão vazio (desmarca), como se o adormecido não estivesse lá. Um `pointerdown` sobre ele
    pode virar arrasto da câmera, como no chão;
  - `hover` do ponteiro: o acordado sob o ponteiro ganha (anel de hover, `asleep: false`); se só houver adormecido, o
    evento sai com `agentId`, `box` e `asleep: true`, **sem anel de hover** e sem revelar balão; `null` fora de todos;
  - cursor do canvas: `pointer` sobre um acordado e sobre o quadro (que também é clicável); o padrão no resto, inclusive
    sobre quem dorme. Com `interactive: false`, o motor nunca mexe no cursor;
  - `focusNext`, `focusToward` e a ordem de foco pulam quem dorme. Com a seleção num adormecido (vinda da lista),
    `Tab` vai ao próximo acordado depois dele na ordem;
  - `select(id)` e `hover(id)` da API continuam aceitando o adormecido (anel de seleção / hover vindos da lista).
- **`showNames`** (opção `OfficeOptions.showNames`, padrão `true`, e `office.setShowNames(b)`): com `false`, crachá só no
  selecionado e no hover (do ponteiro ou da API). A regra de 1× de hoje continua valendo quando `true`.
- O contrato interno (`src/internal/contracts.ts`, `ActorView` etc.) é seu: mude o que precisar.
- `API.md` 1.2.0: changelog e as seções afetadas (§1 opções, §2.1/§2.2 `asleep`, §3 `hover`, §5 foco e seleção, §6
  `setShowNames`, §9.1 o número de agentes). README do pacote (RNF-04 com 37).

### 3. Desempenho (RNF-04 com 37 + "zzz")
- **Quem dorme custa menos que quem trabalha**: animação de 2 fps (troca de textura), nada de recompor textura por
  quadro, e o caminho dos adormecidos assentados sem trabalho extra a cada `step` (ex.: pular o `decide` de quem está
  assentado, dormindo, sem entrega nem saída pendente).
- **"zzz" como partícula com teto e sem alocação por quadro**: sprites do pool de UI, textura do quadro em cache, um teto
  constante e documentado (`MAX_ZZZ`, por exemplo 48) e recorte pelo que está na tela.
- **Sem alocação por quadro no caminho que cresce com o número de agentes** em `renderer.draw` e no `sim.frame`: reuse os
  arrays e objetos (lista de desenhados, caixas de balão, `drawn()`, retângulos de debug), sem `new Map` / literais de
  array por quadro nesse caminho. O resultado de `draw` para o mesmo `SimFrame` tem de ser **idêntico pixel a pixel** ao
  de hoje (o teste visual compara com o compositor do kit; o lead roda no fim).
- **Medição** depois das mudanças, no `test/perf/sim-cost.ts` (cenários antigos + os do R29, com os 37 do kit quando ele
  chegar; derive os nomes do kit, não fixe 33 nem 37):
  - 37 donos de mesa, todos acordados digitando/andando (pior caso);
  - realista do R29: uns 6 acordados (digitando, pensando, 1 ou 2 entregando) + 31 dormindo + 2 visitantes;
  - compare com a linha de base e diga no relatório.
- Opcional, se for simples: CPU por quadro de `renderNow()` (simulação + submit do renderer) numa janela **oculta** do
  harness (`test/electron/launch.ts` com `hidden: true`, pela trava do Electron:
  `node scripts/electron-lock.mjs run --wait 3600 --owner r29-fe-a-engine -- <comando>` da raiz). É CPU, não fps.
- `demo/bench.ts` (a página do RNF-04; o techlead mede o fps depois, **não rode `perf:fps`**): 37 agentes do time (os
  nomes com assento no layout), mistura do R29 com `?asleep=<n>` (padrão representativo, documentado), visitantes como
  hoje, `exposePerfHook` com `expectedAgents` = quantos desenha; `test/perf/run-fps.ts` com o limite de agentes novo.
  Garanta que o `vite build` do demo continua passando (`pnpm --filter @escritorio/office-engine build`, que grava só
  `packages/office-engine/demo/dist`).

### 4. Testes
- Simulação: nasce no lugar sem `instant`; `sleep` no assento e `idle` de pé; "zzz" (inclusive o quadro parado com
  movimento reduzido); sem balão/halo; CRT `off`; não comemora; entrega andando e volta a dormir; acordar não move; ordem
  de foco e `nextInOrder`/`nearestToward` pulam quem dorme; seleção pela API num adormecido.
- Ponteiro: a regra "acordado ganha" e "clique atravessa" como função pura testável (por exemplo em `render/hit.ts`), e a
  carga do `hover` com `asleep`.
- Exibição: crachá com `showNames` `false`/`true` × zoom × selecionado × hover.
- Testes que fixavam 33 (assentos, agentes do bench, "heavy scenarios") passam a derivar do kit, com o motivo no
  relatório. O `astar.test.ts` ("reaches the 33 seats") vira "todos os assentos do layout".

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/office-engine typecheck`, `lint` e `test -- --maxWorkers=4` passam.
- [ ] `pnpm --filter @escritorio/office-engine bench` antes e depois, com os números e a comparação no relatório; o
      cenário realista do R29 custa no máximo o mesmo que o "typing" de 33 da linha de base.
- [ ] `pnpm --filter @escritorio/office-engine build` (demo) passa.
- [ ] `API.md` 1.2.0 e README atualizados.
- [ ] Nenhum arquivo fora de `packages/office-engine/**` alterado; `test/visual/plan.ts` e `test/visual/run.ts` intactos.

## Escopo de arquivos
- Pode criar/alterar: `packages/office-engine/**`, exceto `test/visual/plan.ts` e `test/visual/run.ts`.
- `src/api.ts`: só comentários e implementação do que já está lá; mudar a forma de um tipo público exige falar com o lead
  (escreva no relatório o porquê).
- Não pode alterar: `packages/brand-assets/**`, `packages/design-tokens/**`, `apps/**`, os outros pacotes, `tests/**`.

## Entradas
- `packages/office-engine/src/api.ts` (1.2.0), `API.md`, `README.md`.
- `docs/design/ux/escritorio.md` §4.3 (seleção, hover, foco), §5 (coreografia), §7 (balões), §13 (acessibilidade).
- `docs/design/pixel-art.md` §5.6 (animação `sleep`), §9.4 ("Zzz"), §11 (orçamento).
- `packages/brand-assets/src/pixel/**` (dados do kit: `sceneUiData`, `layoutData`, `recipeData`, `TEAM_AGENTS`).

## Restrições
- Simulação pura (sem DOM, `Date.now`, `Math.random`); modo determinístico intacto (mesma semente → mesmos pixels).
- Nada composto por quadro; texturas estáveis durante a coleta (o README do pacote explica).
- Robustez à frente paralela do kit: nada de contagem fixa de assentos ou de agentes nos testes; prefira layouts de teste
  ou números derivados de `layoutData`/`TEAM_AGENTS`.

## Fora de escopo
- Mapear o reducer para o `SceneState` (é do web, R29-FE-A.3); desenho de personagem, sala de Vídeo e quadros do "zzz"
  (kit, R29-FE-A.1); o tooltip HTML (web).
- `perf:fps` e `test:visual` (o lead e o techlead rodam no fim).

## Entrega
Relatório em `docs/techlead/relatorios/R29-FE-A.2-frontend-performance-seo.md` e resumo de até 40 linhas (PROTOCOLO
§6), com: a linha de base e os números depois (por cenário), o que mudou em alocação por quadro, o teto dos "zzz", a
tabela "comportamento → teste que prova" da API 1.2.0, e qualquer desvio do contrato.
