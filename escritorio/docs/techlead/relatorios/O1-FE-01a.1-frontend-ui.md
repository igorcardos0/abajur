STATUS: CONCLUIDO
Tarefa: O1-FE-01a.1 | Agente: frontend-ui

## O que foi feito
- `createSimulation` (`packages/office-engine/src/sim/index.ts`) implementa **toda** a interface `Simulation` de
  `src/internal/contracts.ts` sem alterá-la. É TypeScript puro: só importa `@escritorio/brand-assets/pixel` e
  `@escritorio/design-tokens`. Não usa DOM, PixiJS, WebAudio, `node:*`, `Date.now`, `performance.now` nem `Math.random`.
  Um teste lê o código-fonte e garante isso.
- **Grade e A\*** (`grid.ts`, `astar.ts`):
  - grade lida de `layout.walkable`;
  - vizinhança de 4 com heurística Manhattan;
  - desempate determinístico: f menor, depois h menor, depois FIFO; vizinhos sempre na ordem +x, +y, −x, −y;
  - assento `s` só vale como destino (e como início, ao levantar);
  - buffers reaproveitados e cache por (origem, destino), que guarda também o "inalcançável".
  - A porta (`D`) e o tile `outside` (fora da grade) são tratados na coreografia: o caminho é `outside → porta → A*`.
- **Máquina de animação** (`anim.ts`):
  - `trackInfo` sobre `frameInfo` do kit (fps, laço, nº de quadros, postura resolvida, eventos por quadro), em cache;
  - `AnimPlayer`: recomeça no quadro 0 quando muda a animação ou a postura, e dispara os eventos de cada quadro em que
    entra, inclusive o quadro 0;
  - `handover` sem laço, com flag `done`;
  - trocar só o movimento reduzido mantém o tempo sem rajada de eventos; um passo enorme dispara no máximo 1 ciclo;
  - `dirOf`: +x = SE, +y = SW, −y = NE, −x = NW.
- **Coreografia** (`choreography.ts`): cada agente é uma máquina de estados
  `stand → walk(goal) → place | queue | handover | saída`. A função `decide` escolhe o objetivo nesta ordem: entrega
  (só depois de ter chegado uma vez), depois saída (presença `gone`, vez na fila de 300 ms, sem entrega pendente),
  depois o próprio lugar. Implementa:
  - **chegada:** nasce em `outside` com alfa 0, anda a 3 tiles/s, senta, emite `arrived`. O balão já aparece andando
    e a `activity` vale ao sentar. Com movimento reduzido e caminho > 12 tiles, teletransporta;
  - **entrega:** um único `delivered` por id, no quadro 1 do `handover`, mesmo com o `update` repetido. O ponto é o do
    lead ou `deliver.techlead`. Fila FIFO: quem chega com o ponto ocupado espera de pé (`idle`) no tile livre mais
    perto (BFS) e é chamado quando o ponto libera. O receptor faz `read` por 1,5 s e o entregador volta ao lugar;
  - **saída:** ordem subs → leads → visitantes → TechLead, com 300 ms entre um e outro, e a entrega pendente é feita
    antes. Se voltar a `present` no meio da saída, dá meia-volta: compara o custo de seguir com o de voltar pelo
    último nó. Se sair ainda entrando, volta para a porta sem emitir `arrived`;
  - **comemoração:** só os parados no lugar, de pé, por `cycles × 4/6 s`, e depois retomam a atividade. Cue repetido
    é ignorado;
  - **`instant`:** novos aparecem no lugar, saídos somem, entregas e cues são marcadas como feitas, quem estava
    andando vai para o lugar, sem eventos `status`, `arrived`, `left` ou `delivered`;
  - **eventos `status`:** a cada troca, com `from: null` na 1ª aparição, exceto em `instant`;
  - **teclas:** rajadas por agente com o `random` injetado (`keys.ts`): 6–11 teclas/s, rajadas de 4–18, pausas de
    250–900 ms. Só com o agente sentado e `type` em exibição; vale também com movimento reduzido;
  - **passos:** saem dos eventos `footstep` de `walk`/`carry`, com o pé vindo do kit.
- **Lugares** (`places.ts`):
  - assento próprio para quem tem `instance` 1. O papel techlead cai em `seats.techlead`; se o assento estiver tomado,
    o agente vai para os visitantes;
  - visitante e 2ª instância: assento de visitante, senão ponto de espera, senão `visitorsOverflow`;
  - zonas: área da ilha (pela caixa 4×4 de `layout.islands`), `techlead` ou `visitors`;
  - zona de cada abajur: pela mesa-pai, senão pelo lugar mais perto.
- **Regras de exibição** (`display.ts`), com os tokens `speech-balloon.*`, `motion.duration.pulse`,
  `motion.pulse.opacity-min` e a versão reduzida dele:
  - `BalloonTrack`: um balão por agente; duração mínima; do meio pulado quando chegam 3 seguidos; mesma `key` com
    outro texto só atualiza o texto; texto cortado com "…" acima de 28 code points;
  - `BalloonResolver`: some após 6 s, exceto selecionado, hover, `needs-you` e `error`; balão `status` não conta e não
    some; no máximo 6, por prioridade `tier + recência` (needs-you 6 > erro 5 > selecionado 4 > hover 3 >
    entrega 2 > recente 1); `thought` só no selecionado, no hover ou num máximo de 1 por zona sem outro balão de
    texto visível;
  - quadros das reticências (3 a 3 fps) e do ícone `needs-you` (2 a 1,25 fps), lidos do kit;
  - crachá, anel, halo (cosseno 1 → 0,6 → 1 em 1,6 s; fixo em 1 com movimento reduzido) e "Zzz" (2 a 2 fps).
- **Objetos** (em `index.ts`):
  - CRT de cada assento: `off`, `on`, `code`, `error`, e `off` com `sleep`; quadro de `code` a 4 fps, lido do kit;
  - abajures das ilhas: presença da zona, e `off` com `ended`;
  - abajures do TechLead e dos visitantes seguem a presença; `floor-lamp` sempre `on`;
  - `door` abre com alguém a ≤ 1 tile do centro da porta;
  - quadro truncado em 3 × 12 e `visitorsOverflow`.
- **Foco** (`focus.ts`):
  - `focusOrder` = desenhados na ordem de `state.agents`; os que saíram do array e ainda andam vão para o fim;
  - `nextInOrder` devolve `null` nas pontas;
  - `nearestToward` procura num cone de ±60° na tela, a partir da seleção ou, sem seleção, do primeiro da ordem;
  - `select`/`hover` de id não desenhado zeram.
- **Pausa:** congela o relógio de animação (movimento, quadros, timers da coreografia, teclas, pulso, CRT). O relógio
  da cena (`SimFrame.time`, tempos de balão) continua e os `update` seguem aplicando o estado.
- **Desempenho:** `frame()` reaproveita o array de atores, cada `ActorView`/`SimBalloon` e o objeto `objectStates`.
  Caminhos só são calculados nas transições.

## Arquivos
- criado: `packages/office-engine/src/sim/index.ts` — `createSimulation` (frames, objetos, foco, seleção)
- criado: `packages/office-engine/src/sim/grid.ts` — grade andável
- criado: `packages/office-engine/src/sim/astar.ts` — A* determinístico com cache
- criado: `packages/office-engine/src/sim/anim.ts` — trilhas, `AnimPlayer`, direções
- criado: `packages/office-engine/src/sim/choreography.ts` — máquina de estados dos agentes
- criado: `packages/office-engine/src/sim/places.ts` — lugares, alocação, zonas dos abajures
- criado: `packages/office-engine/src/sim/display.ts` — balões, crachá, anel, halo, Zzz
- criado: `packages/office-engine/src/sim/keys.ts` — rajadas de teclas
- criado: `packages/office-engine/src/sim/focus.ts` — ordem de foco e setas
- criado: `packages/office-engine/src/sim/test-utils.ts` — RNG com semente e construtores de agentes para os testes
- criado: `packages/office-engine/src/sim/{astar,anim,choreography,display,focus,sim}.test.ts` — 62 testes

## Verificação (evidência)
- `pnpm --filter @escritorio/office-engine test` → 12 arquivos, **188 testes passando** (os 62 de `src/sim/**` mais os
  das outras frentes).
- `npx vitest run src/sim` → 6 arquivos, 62 testes passando. O que eles cobrem:
  - **A\***: menor caminho, bloqueio, inalcançável → `null`, assento só como destino, desempate fixo. No layout
    padrão: porta → 33 assentos, 9 entregas, 6 assentos e 6 pontos de espera de visitantes; todo assento → toda
    entrega e → porta; e o comprimento é igual ao BFS de referência;
  - **animação**: fps e laço; `handover` sem laço com `deliver` aos 250 ms; passos alternando pé; postura; reduzido
    (2 quadros a 4 fps, decorativas no quadro 0);
  - **coreografia**: chegada com tempo = passos / 3 s e `status` → `arrived`; entrega única com `update` repetido;
    leitura de 1,5 s; fila; lead → TechLead; receptor ausente; saída em ordem com 300 ms; entrega antes da saída;
    meia-volta; desistir na entrada; `instant`; visitantes (assento, espera, `+N`, sem promoção); 2ª instância;
    comemoração; pausa; teletransporte;
  - **exibição**: balões, crachá, halo, Zzz, CRT, abajures, porta, quadro;
  - **foco** e **determinismo**: semente 42 duas vezes → logs idênticos de eventos e frames; semente 43 → teclas
    diferentes e todos os outros eventos iguais.
- **Bench** (`sim.test.ts`, Node, 33 agentes, média de `step` + `frame` por quadro, depois de 120 quadros de
  aquecimento): **digitando 0,0585 ms · andando 0,0568 ms · com entregas 0,0491 ms**, contra a meta de 0,3 ms.
  - O teste afirma < 2 ms.
  - Conferi à parte que 19 a 33 agentes estão andando durante a janela medida.
- `npx eslint src/sim --max-warnings 0` → 0 problemas.
- `pnpm --filter @escritorio/office-engine typecheck` → passou, sem erros.
- `pnpm --filter @escritorio/office-engine lint` → 3 erros, todos fora do meu escopo (`no-unnecessary-type-assertion`):
  - `src/render/lights.ts:98`;
  - `src/runtime/emitter.ts:12` e `:14`.
  - Numa rodada anterior também apareciam erros de lint em `demo/replay/mapping.test.ts` e um erro de typecheck nele
    (TS2554, linha 395), da frente de áudio/demo; já foram resolvidos por ela.

## Desvios do briefing
Nenhum desvio de contrato. Onde o briefing deixava espaço, decidi assim:
- **Liberação do lugar:** o lugar libera quando o agente **começa** a sair, e não ao emitir `left`. Assim, uma nova
  instância do mesmo tipo pode pegar a mesa. Se ele voltar, retoma o lugar se ainda estiver livre; senão, ganha outro
  pela regra de alocação.
- **Visitantes no `visitorsOverflow`:** não são desenhados e não emitem `arrived`, `left` nem `delivered` (nunca
  entram na cena desenhada). Também não são promovidos quando um lugar libera. Os eventos `status` continuam.
- **Entrega:** só começa depois que o agente chegou ao lugar uma vez. Um agente que recebe `gone` antes de chegar, mas
  tem entrega pendente, vai à mesa, entrega e só então sai.
- **Comemoração:** qualquer partida (entrega, saída) a cancela.
- **`idle`:** fica de pé no próprio tile do assento (não anda até o lado da mesa).
- **Animação sem versão de pé num ponto de espera:** animações sentadas (`sit`, `type`, `read`, `sleep`) mostram
  `idle` quando o agente está de pé num ponto de espera.
- **CRT:** fica `on` enquanto o dono está fora entregando e só apaga quando ele começa a sair. Mostra `code` só com o
  `type` em exibição. Fica `off` enquanto o dono ainda não sentou.
- **Zona dos balões e abajures:** é a do **lugar** físico, não a `area` do catálogo. Uma 2ª instância de `frontend`
  conta na zona dos visitantes.
- **`nearestToward` sem seleção:** parte do primeiro da ordem e o exclui do resultado, como o briefing descreve. O host
  pode preferir selecionar `focusOrder()[0]` nesse caso.
- **Tempos de balão:** usam o relógio da cena, que não congela na pausa. As decorações (reticências, sino, halo) usam
  o relógio de animação, que congela.
- **`pageturn` (de `read`) e `keypress` por quadro de `type`:** ignorados. Os `keypress` vêm do gerador de rajadas.

## Pendências e riscos
- **Ordem dos eventos dentro de um `step`:** é por agente, na ordem de criação, e não intercalada no tempo exato
  dentro do passo. Isso é irrelevante a 60 fps, mas fica registrado.
- **Entrega a um receptor que é 2ª instância de lead:** usa o `deliver[<nome do lead>]` da mesa, e não onde a
  instância está sentada (caso raro).
- **Contrato:** nenhuma mudança necessária em `contracts.ts`, `api.ts` ou `API.md`.
- Nenhum commit e nenhum `pnpm install`/`add`.
