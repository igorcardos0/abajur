# Tarefa O1-FE-01a.1: Simulação do escritório (`packages/office-engine/src/sim/**`)
Para: frontend-ui | De: lead-frontend #1 | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
O Escritório é um app Electron + Next que mostra o time de agentes do Claude Code trabalhando ao vivo num escritório
isométrico em pixel art (1 techlead, 8 leads, 24 subs; sala do TechLead + 8 ilhas de 4 mesas; área de visitantes).
Plano: `docs/techlead/PLANO.md` (RF-07 a RF-14, RNF-04). **Não é site institucional: ignore SEO/CRO/Next aqui.**
O motor `packages/office-engine` (PixiJS) é dividido em 3 partes feitas em paralelo:
- **você: a simulação pura** (`src/sim/**`): lugares, A*, coreografia, máquina de animação, regras de exibição;
- outro sub: o renderer PixiJS e o `createOffice` (`src/render/**`, `src/office.ts`, `src/runtime/**`);
- outro sub: os sons WebAudio (`src/audio/**`) e a página de demonstração com as fixtures.

As três partes conversam **só** pelo contrato interno `packages/office-engine/src/internal/contracts.ts` (já escrito
pelo lead; leia inteiro). A API pública que o `apps/web` usa está em `packages/office-engine/API.md` e
`src/api.ts` (leia inteiro: o `SceneState` é a sua entrada, e o §2.2 diz o que é do motor).

## Objetivo
`createSimulation(opts): Simulation` (interface `Simulation` de `contracts.ts`) que, dado o `SceneState`, produz a cada
passo um `SimFrame` (posição contínua, direção, animação, quadro, balão, crachá, anel, halo de cada agente + estados dos
objetos) e os `SimEvent` (passos, teclas, entrega, chegada, saída, troca de estado), de forma **determinística**.

## Entregáveis
- `src/sim/index.ts` exportando `export const createSimulation: CreateSimulation` (e nada de PixiJS/DOM).
- Módulos sugeridos (organize como achar melhor, tudo em `src/sim/**`):
  - `grid.ts`: grade andável a partir de `layout.walkable` (`.` andável, `#` bloqueado, `s` assento só como destino,
    `D` porta), porta (`layout.door`, `outside`), assentos (`layout.seats[nome]`), entregas (`layout.deliver`),
    visitantes (`layout.visitors.seats`/`wait`), ilhas (`layout.islands`).
  - `astar.ts`: A* com vizinhança de 4, heurística Manhattan, **desempate determinístico** (ordem fixa de vizinhos e de
    fila), caminho entre centros de tile; assento e ponto de entrega como destino mesmo sendo `s`. Cache de caminhos
    por (origem, destino) é bem-vindo.
  - `anim.ts`: player de animação sobre `frameInfo(anim, dir, frame, { posture, reducedMotion })` de
    `@escritorio/brand-assets/pixel` (fps, loop, nº de quadros, eventos `footstep`/`keypress`/`deliver`/`pageturn`,
    versão reduzida de `walk`/`carry` com 2 quadros a 4 fps). Direção pelo segmento do caminho: `+x` = SE, `+y` = SW,
    `−y` = NE, `−x` = NW (`docs/design/pixel-art.md` §1.1). Sentado: a direção do assento (`seat.dir`).
  - `choreography.ts`: a máquina de estados de cada agente (abaixo).
  - `places.ts`: alocação de lugares.
  - `display.ts`: regras de balão, crachá, anel, halo, "Zzz".
  - `keys.ts`: rajadas de teclas.
  - `focus.ts`: ordem de foco e navegação por setas.
- Testes Vitest (ambiente node) junto do código: `src/sim/**/*.test.ts`.

## Regras de comportamento (fonte: `docs/design/ux/escritorio.md` §4.3, §5, §6, §7, §8, §14; `API.md` §2, §5, §6)
1. **Lugar de cada agente:** time com `instance` 1 → `layout.seats[name]` (o TechLead tem o dele). Visitante, ou
   `instance ≥ 2` → primeiro assento livre de `layout.visitors.seats` (ordem do array, por ordem de chegada); sem
   assento, primeiro ponto livre de `layout.visitors.wait` (de pé, `idle`/atividade de pé); sem ponto, entra e fica no
   contador `visitorsOverflow` (não é desenhado). Ao sair, o lugar libera e o próximo da fila de espera **não** se
   move sozinho (simples e previsível; se quiser promover, documente).
2. **Chegada:** agente novo `present` nasce em `layout.door.outside`, a porta fica `open` (estado `door` em
   `objectStates`, chave `"door"`) enquanto alguém está a ≤ 1 tile da porta, anda (A*) a 3 tiles/s até o lugar, senta
   (`posture: seated` nas animações sentadas) e emite `arrived`. O balão já aparece enquanto anda; a `activity` vale ao
   sentar. Com movimento reduzido e caminho > 12 tiles: teletransporte (aparece no lugar, emite `arrived`).
3. **Atividade no lugar:** `activity` do estado. `think`/`error`/`paused`/`wave` sentados no assento e de pé num ponto de
   espera; `idle` é de pé (C13, parado); `sit` é o ocioso sentado. Animação nova recomeça do quadro 0.
4. **Entrega (C15):** `delivery.id` novo (não visto antes) → levanta, `carry` até `layout.deliver[<nome do receptor>]`
   (receptor = agente `toId`; se ele é lead use `deliver[nome do lead]`, se é o TechLead use `deliver.techlead`; sem
   receptor presente ou sem ponto, `deliver.techlead`), vira para a direção do ponto, `handover` (não faz laço; evento
   `delivered` no quadro com evento `deliver` = quadro 1), o **receptor** faz `read` por 1,5 s (sobrepõe a atividade
   dele) e o entregador volta ao lugar (`walk`) e retoma a atividade do estado. Fila: se o ponto está ocupado por outra
   entrega, espera no tile andável livre mais perto do ponto (de pé, `idle`) até liberar. Cada id roda **uma vez**,
   mesmo que o `update` repita o mesmo `delivery`.
5. **Saída:** `presence: 'gone'` ou ausente do array → termina a entrega em curso, anda até a porta, atravessa até
   `outside`, emite `left` e some do `SimFrame`. Vários saindo no **mesmo** `update`: em ordem subs → leads →
   visitantes → TechLead, com 300 ms entre um e outro. Voltar a `present` durante a saída: dá meia-volta para o lugar.
6. **Comemoração:** `cue` novo (`kind: 'celebrate'`) → todos os presentes que não estão andando fazem `celebrate`
   (de pé) por `cycles` ciclos completos da animação e voltam à atividade.
7. **`update(state, { instant: true })`:** sem animar: novos no lugar, saídos somem, entregas novas marcadas como feitas
   (sem `delivered`), cues marcadas como tocadas, **sem** eventos `status`/`arrived`/`left`.
8. **Eventos `status`:** quando o `status` de um agente muda (incluindo a 1ª aparição, `from: null`), exceto em
   `instant`.
9. **Teclas (`keypress`):** enquanto o agente está sentado com `activity: 'type'`, um gerador de rajadas por agente com
   o `random` injetado: 6–11 teclas/s, rajadas de 4–18 teclas, pausas de 250–900 ms (`docs/design/sons.md` §3.1).
   Independente dos quadros (vale com movimento reduzido também). Passos (`footstep`) saem dos quadros de apoio de
   `walk`/`carry` (eventos do `frameInfo`), alternando pé.
10. **Estados dos objetos (`objectStates`, chave = `id` do objeto em `layout.objects`):** CRT do assento (`seat.crt`):
    ninguém no assento → `off`; presente sentado → `on`; `type` → `code`; `status: 'error'` → `error`; `sleep` → `off`.
    Abajures (`desk-lamp`) de uma ilha: `off` se nenhum agente daquela ilha está presente, ou se `ended`; os da área de
    visitantes: `off` sem visitante presente; os da sala do TechLead seguem a presença do TechLead, e o `floor-lamp`
    fica sempre `on`. `objectFrame`: CRT `code` 4 quadros a 4 fps (0 com movimento reduzido ou animações pausadas).
11. **Balões (`display.ts`)**, tokens de `@escritorio/design-tokens` (`durationMs['speech-balloon.min-ms']` = 1000,
    `['speech-balloon.max-ms']` = 6000, `numberValue['speech-balloon.max-visible']` = 6):
    - um balão por agente; `key` (padrão `kind + text + status`) novo espera o atual completar a duração mínima; se
      chegarem 3 em sequência, o do meio é pulado (só o mais recente fica pendente);
    - balão de texto some após `max-ms` sem `key` novo, **exceto** selecionado, hover, `status` `needs-you` ou `error`;
    - no máximo 6 balões de **texto** (`speech` e `thought`) por prioridade: precisa de você > erro > selecionado >
      hover > entrega (`carry`/`handover`, status `delivered`) > mais recente; balão `status` (só ícone) não conta e não
      some por tempo;
    - `thought` só no selecionado, no hover, ou se não há outro balão de texto visível na mesma ilha (área);
    - texto > 28 caracteres → truncado com "…" (rede de segurança);
    - `SimBalloon.priority` numérico consistente com a ordem acima; `pinned` = selecionado;
    - `frame`: reticências do pensamento (3 quadros a 3 fps) e ícone `needs-you` (2 quadros a 1,25 fps); 0 com movimento
      reduzido.
    - A colisão em tela (subir uma altura / esconder) e o recorte pelas bordas são do **renderer**, não seus.
12. **Crachá:** `badge = true` com zoom ≥ 2 para todos os desenhados; com zoom 1 só selecionado, hover e `needs-you`.
13. **Anel e halo:** `ring` `selected`/`hover`; `halo` para `status: 'needs-you'`: alfa 1 → 0,6 → 1 em ciclo de
    1,6 s (`NEEDS_YOU_PULSE` do kit e `motion.pulse.opacity-min`), fixo em 1 com movimento reduzido.
14. **"Zzz":** `activity: 'sleep'` → `zzz` com 2 quadros a 2 fps (0 com movimento reduzido).
15. **Pausar animações** (`setAnimationsPaused(true)`): quadros, movimento, timers da coreografia e pulso congelam; o
    estado lógico continua sendo aplicado nos `update` (balões e crachás continuam, CRT parado).
16. **Foco:** `focusOrder()` = ids desenhados na ordem de `state.agents`; `nextInOrder(±1)` a partir da seleção (sem
    seleção: o primeiro/último; no fim devolve `null`); `nearestToward(dir, project)` = o mais perto na tela dentro de
    um cone de ±60° na direção pedida, a partir do selecionado (sem seleção: do centro da tela não é conhecido → do
    primeiro da ordem). `select`/`hover` aceitam ids não desenhados e os ignoram (seleção vira `null`).
17. **Determinismo:** nada de `Date.now`, `performance.now`, `Math.random`. Tempo só do `step(dt)`; sorteio só do
    `random` injetado. Mesma sequência de `update`/`step` + mesma semente → mesmos frames e eventos (teste).

## Critérios de aceite (verificáveis)
- [ ] `createSimulation` implementa toda a interface `Simulation` de `src/internal/contracts.ts` sem alterá-la.
- [ ] Testes do **A***: menor caminho em grades pequenas; bloqueio; inalcançável → `null`; determinismo do desempate;
      no layout padrão, caminho finito da porta a cada um dos 33 assentos, aos pontos de `deliver`, aos assentos e
      pontos de espera de visitantes, e de qualquer assento a qualquer ponto de entrega.
- [ ] Testes da **máquina de animação**: fps, laço, `handover` sem laço, eventos de som nos quadros certos, postura,
      movimento reduzido (2 quadros em `walk`/`carry`, decorativas no quadro 0).
- [ ] Testes de **coreografia**: chegada → `arrived`; entrega completa → um único `delivered` mesmo com `update`
      repetido; receptor lê 1,5 s; fila no ponto; saída em ordem com 300 ms; `instant`; visitantes (assento, espera,
      `visitorsOverflow`); 2ª instância nos visitantes; volta a `present` no meio da saída; comemoração.
- [ ] Testes das **regras de exibição** (balões, crachás, halo, Zzz, CRT/abajures/porta) e do **foco**.
- [ ] Teste de **determinismo** (dois runs com a mesma semente → mesmos frames/eventos; semente diferente → teclas
      diferentes).
- [ ] Custo: um teste-bench com 33 agentes (todos andando ou digitando) mostra `step` + `frame` com média < 0,3 ms
      por quadro no Node (registre o número no relatório; o teste pode afirmar < 2 ms para não ser frágil).
- [ ] `pnpm --filter @escritorio/office-engine lint`, `typecheck` e `test` verdes (os erros em arquivos de outros subs
      que estiverem em andamento não são seus: diga quais eram no relatório).

## Escopo de arquivos
- Pode criar/alterar: `packages/office-engine/src/sim/**`.
- Não pode alterar: todo o resto, em especial `src/internal/contracts.ts`, `src/api.ts`, `API.md`, `src/render/**`,
  `src/audio/**`, `src/office.ts`, `src/runtime/**`, `demo/**`, `package.json`, `tsconfig.json`,
  `packages/brand-assets/**`, `packages/core/**`, `apps/web/**`. Precisa mudar o contrato? Pare e descreva no relatório
  (o lead decide); não contorne.
- Sem `pnpm install`/`add`.

## Entradas (contratos e referências)
- `packages/office-engine/src/internal/contracts.ts` — sua interface (fonte da verdade).
- `packages/office-engine/API.md`, `src/api.ts` — `SceneState` e semântica pública.
- `docs/design/pixel-art.md` — §1 (grid, direções, snapping), §5.5–5.6 (animações, espelho, eventos), §8 (layout,
  assentos, entregas, porta, visitantes, grade andável), §9 (UI).
- `packages/brand-assets/src/pixel/index.ts` (API do kit: `frameInfo`, `layoutData`, `objectDef`, `isoToScreen`,
  `depthKey`, `badgeLabelFor`, `NEEDS_YOU_PULSE`, tipos), `packages/brand-assets/pixel/layout/office-default.json`,
  `packages/brand-assets/pixel/characters/animations.json`, `packages/brand-assets/src/pixel/layout.test.ts` (o BFS de
  referência do design).
- `docs/design/ux/escritorio.md` §4.3, §5 (coreografia C1–C27), §6, §7, §8, §14.
- `packages/design-tokens/generated/ts/tokens.ts` via `import { durationMs, numberValue } from '@escritorio/design-tokens'`.
- `docs/design/sons.md` §3.1–3.2 (ritmo das teclas e passos).

## Restrições
- TypeScript estrito do repo (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), imports relativos com `.ts`,
  `import type` para tipos, só sintaxe apagável (`erasableSyntaxOnly`: sem `enum`, sem `namespace`, sem parameter
  properties). ESLint `strictTypeChecked` com `--max-warnings 0`.
- Puro: sem DOM, PixiJS, WebAudio, `node:*`. Só `@escritorio/brand-assets/pixel` e `@escritorio/design-tokens`.
- `frame()` é chamado a cada quadro de jogo: evite alocações desnecessárias (reaproveite arrays/objetos) e nada de
  recompor caminho por quadro.
- Código em inglês (nomes, comentários); relatório em PT-BR.

## Fora de escopo
- Renderização, câmera, input DOM, colisão de balões em tela, sons, mapeamento evento → `SceneState`, página de demo.

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-FE-01a.1-frontend-ui.md` (o que fez, decisões, números do bench,
evidências dos comandos) e retorne o resumo no formato do PROTOCOLO §6 (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md`).
