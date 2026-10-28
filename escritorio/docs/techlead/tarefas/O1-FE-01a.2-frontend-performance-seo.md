# Tarefa O1-FE-01a.2: Renderer PixiJS, `createOffice`, banco de desempenho e teste visual
Para: frontend-performance-seo | De: lead-frontend #1 | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
O Escritório é um app Electron + Next que mostra o time de agentes do Claude Code trabalhando ao vivo num escritório
isométrico em pixel art (33 personagens, sala do TechLead, 8 ilhas de 4 mesas, dia/noite, sons). Plano:
`docs/techlead/PLANO.md` (RF-07 a RF-14, RF-20, **RNF-04**). ADR: `docs/techlead/adr/ADR-006-renderizacao-isometrica.md`.
**Não é site institucional: SEO, Lighthouse, CDN e Next não se aplicam aqui. Sua especialidade que conta: desempenho
de renderização (batching, atlas, culling, medição de quadro).**

O motor `packages/office-engine` é feito em 3 partes em paralelo:
- outro sub: a **simulação pura** `src/sim/**` (`createSimulation`): lugares, A*, coreografia, animação, regras de
  balão/crachá; entrega um `SimFrame` por quadro;
- outro sub: os **sons** `src/audio/**` (`createAudioEngine`) e a **página de replay** `demo/index.html` +
  `demo/main.ts` + `demo/replay/**`;
- **você: o renderer, o `createOffice` e as ferramentas de medição.**

As partes conversam **só** pelo contrato interno `packages/office-engine/src/internal/contracts.ts` (leia inteiro). A
API pública está em `packages/office-engine/API.md` e `src/api.ts` (leia inteiro): é ela que você implementa. Hoje
`src/office.ts` é um stub que rejeita; você o substitui.

## Objetivo
`createOffice(canvas, options)` completo conforme `API.md`, com um renderer PixiJS que reproduz **exatamente** o
pipeline de luz do compositor de referência (`composeScene`), a ≥ 55 fps com 33 agentes em 1080p, medido.

## Entregáveis
1. **`src/render/**`** (PixiJS 8.22.0, já instalado):
   - Inicialização: `Application` com WebGL (`preference: 'webgl'`), `antialias: false`, `roundPixels: true`,
     `TextureSource.defaultOptions.scaleMode = 'nearest'` (ou por textura), canvas em **px físicos**
     (`css × devicePixelRatio`) e `resolution: 1` no Pixi; zoom inteiro aplicado no contêiner do mundo.
     Falha de WebGL → `OfficeError('webgl-unavailable')`.
   - **Atlas/cache de texturas** a partir do kit `@escritorio/brand-assets/pixel` (PixelImage RGBA → textura; nunca
     PNG): personagens com `composeAllFrames`/`usedPoses` (72 quadros únicos por agente; SW/NW por `scale.x = −1`,
     `anchor.x = 0,5`, pixel-art.md §5.5), compostos uma vez por agente na 1ª aparição (visitantes sob demanda, pelo
     nome); objetos com `composeObject(id, { face, state, frame, part, layer: 'base' | 'emissive' })` (166 texturas);
     UI com `composeBalloon`, `composeBadge(nome, instância)`, `composeStatusIcon`, `composeSelectionRing`,
     `composeZzz`, `renderPixelText` (cache por texto, com limite e descarte LRU). Use poucas páginas de atlas
     (≥ 1 px de borda) para manter os *draw calls* baixos.
   - **Piso pré-renderizado** numa textura por cena (756 tiles; pixel-art.md §11) e **paredes** em base + emissivo
     (o vidro da janela depende da faixa: `composeObject('wall-right-window', { lighting })`, recompor só na troca de
     faixa).
   - **Pipeline de luz idêntico ao `composeScene`** (`packages/brand-assets/src/pixel/scene.ts` e pixel-art.md §4.3),
     nesta ordem: fundo `neutral.950` sem luz → piso e tapetes `tint = mul` → paredes (base × `mul`, emissivo ×
     `cinza(emissive)`) → poças (`pool`, aditivo) → objetos e personagens ordenados (base `tint = mul` + emissivo logo
     depois `tint = cinza(emissive)`) → brilhos (`glow`, aditivo) → lift (`add`, aditivo) → UI sem luz. Detalhes que
     importam para bater com a referência:
     - poças, brilhos e lift só somam sobre **pixels do escritório** (o compositor usa uma máscara: pixels já pintados
       pelo piso/paredes/objetos/personagens); fora dele o fundo fica `neutral.950` puro. Escolha a técnica (máscara
       de silhueta, filtro com offset no contêiner do mundo com fundo transparente, etc.) e meça o custo;
     - cada luz é uma elipse 2:1 de anéis em degrau com o valor `lightAt(source, band, dx, dy)` (cor × intensidade ×
       `lights[kind]`, com *clamp*). Recomendo **assar** as texturas de luz por faixa a partir do próprio `lightAt`
       (mesmos centros de pixel `x + 0,5 − cx`) e desenhá-las com `blendMode: 'add'`; recalcular só na troca de faixa;
     - luzes ativas como `activeLights` do `scene.ts` (abajur `off` e CRT `off` não iluminam);
     - estados de objeto vêm de `SimFrame.objectStates` (porta, CRT, abajures) por cima dos do layout.
   - **Ordenação por profundidade** exatamente como pixel-art.md §1.4 e o `scene.ts`: `depthKey` da pegada + `depthBias`
     por parte; filhos (`parent`) logo depois do pai (`chave do pai + n · 0,001`, a parte do filho **não** soma bias);
     personagem `x + y` contínuo; empate pela ordem de inserção (objetos do layout antes dos personagens). Reordene só
     quando uma chave mudar (personagens andando), não o mundo todo a cada quadro.
   - **Culling**: nada fora da área visível é desenhado nem atualizado (personagens, objetos, luzes, UI).
   - **UI da cena** (sem luz), em espaço de tela com escala `max(2, zoom)` px físicos por px de arte, inteira:
     crachá 1 px acima do topo opaco do quadro (`opaqueBounds`), balão com a ponta `gapAboveHead` (2 px) acima do
     crachá (pixel-art.md §9.1, §9.3), ícones, "Zzz", anel de seleção/hover (`floor-ring.ring`/`floor-ring.hover`) no
     chão sob o personagem (camada de UI de chão, antes dos ordenados), halo `needs-you` (`floor-ring.needs-you-halo`,
     alfa = `ActorView.halo`), quadro RF-11 (`SimFrame.board` com `renderPixelText` na área `content` do objeto
     `board`), placa "+N" de visitantes (`visitorsOverflow`). **Colisão de balões em tela** (escritorio.md §7): o de
     menor `priority` sobe uma altura de balão; se ainda colidir, some; `pinned` nunca é coberto; balões ficam dentro
     da área visível e fora dos `insets`.
2. **`src/render/camera.ts`** (matemática pura, testada): zoom automático `clamp(round(alturaFísica / 540), 1, 4)`
   limitado ao que cabe; zoom ancorado num ponto; pan em px CSS; limites (centro dentro do escritório + 64 px de arte);
   `fitAll`; `ensureVisible`; `follow`; `centerOn` com easing `motion.easing.move` em `motion.duration.slow`
   (`@escritorio/design-tokens`; corte seco com movimento reduzido); `insets`; posições sempre em px inteiros
   (`Math.round` depois de converter para tela e antes do zoom, pixel-art.md §1.1).
3. **`src/runtime/**`**: relógio e RNG injetáveis (padrão `Date.now`; `mulberry32(seed)` no modo determinístico),
   ticker (rAF; com `deterministic.manualTicker` nada de rAF: `advance(ms)` em passos fixos de 1000/60 ms e
   `renderNow()`), emissor de eventos tipado, estatísticas (`getStats`: fps no último segundo, p50/p95/max do tempo de
   CPU por quadro nos últimos 300 quadros, sprites visíveis, draw calls se o Pixi expuser, texturas).
4. **`src/office.ts`**: `createOffice` completo. Liga `createSimulation` (`src/sim/index.ts`) e `createAudioEngine`
   (`src/audio/index.ts`), que estão sendo escritos em paralelo: programe contra `contracts.ts`; os arquivos aparecem
   durante a sua tarefa. Se no fim algum ainda não existir, deixe a ligação escrita, diga no relatório e o lead
   integra. Responsabilidades do `office.ts`: input no canvas com `interactive` (clique seleciona o personagem da
   frente: caixa do sprite + 4 px de arte, chão vazio desmarca; duplo clique → `activate`; hover → `hover` com `box`;
   clique no quadro → `board`; roda ±1 zoom ancorado no cursor, `Ctrl+roda` igual, `Shift+roda` horizontal; arrastar
   com o esquerdo no chão vazio ou com o do meio = pan), `ResizeObserver` em `resizeTo`, `select/hover/focusNext/
   focusToward/getAgentScreenBox`, iluminação (`'auto'` = faixa do minuto local do `clock`, ou
   `deterministic.minuteOfDay`; reavaliar a cada minuto; `setLighting`), `setReducedMotion` (padrão `matchMedia`),
   `setAnimationsPaused`, `setWindowFocused` (fora de foco: limita a 30 fps e repassa ao áudio), `setTimeScale`
   (0,5–16; multiplica o `dt` da simulação e repassa ao áudio), `setInsets`, `resize`, perda/recuperação de contexto
   WebGL (evento `context`, recompõe texturas), `readPixels()` (RGBA não pré-multiplicado do canvas), `destroy()`
   idempotente (ticker, listeners, observers, áudio, texturas; depois dele `update` é ignorado e o resto lança
   `OfficeError('destroyed')`). Cada quadro: `sim.step(dt)` → `audio.handle(eventos, { center, isVisible })` →
   `audio.tick()` → `sim.frame({ zoom })` → render; eventos públicos `arrived`/`delivered`/`left` saem dos `SimEvent`.
5. **Página de banco** `demo/bench.html` + `demo/bench.ts`: 33 agentes animados em 1920 × 1080 a 2× (mistura
   realista: maioria digitando, alguns lendo/pensando, 6–8 andando o tempo todo em entregas e idas e vindas, balões e
   crachás visíveis, noite), aquecimento de 3 s e coleta de 20 s; expõe `window.__bench = { done, result }` com fps
   p50/p5, intervalo de quadro p50/p95/p99 e tempo de CPU por quadro p50/p95.
6. **Infra de demo**: `demo/vite.config.ts` (multipágina: `index.html` — feita pelo outro sub —, `bench.html`,
   `visual.html`; saída em `demo/dist/`, já ignorada por `dist/` no `.gitignore`/`.prettierignore`/ESLint da raiz;
   `base: './'` para abrir por `file://`; acesso de leitura a `tests/fixtures/events/*.jsonl` via `?raw`). Os scripts
   `build` (`vite build --config demo/vite.config.ts`) e `dev` já existem no `package.json`; você pode acrescentar
   scripts (`test:visual`, `perf:fps`).
7. **Medidor RNF-04** `test/perf/**`: abre o `demo/dist/bench.html` num Electron 1920 × 1080 (`force-device-scale-
   factor=1`, `disable-renderer-backgrounding`, janela visível; mesmo endurecimento do `tests/perf/harness/main.mjs`
   do lead-qa, que você pode ler e imitar, sem alterar) via `playwright-core` (`_electron`), espera o
   `__bench.done` e grava `test/perf/out/fps-<data>.json`. Script `perf:fps`. Documente a definição das métricas: fps
   por quadro = 1000 / intervalo entre rAF; p5 de fps = p95 do intervalo; "ms por quadro" = **tempo de CPU** do quadro
   (sim + áudio + render submit), porque o intervalo p95 ≤ 16 ms contradiria o p5 ≥ 45 fps. Se o `tests/perf`
   ganhar um medidor durante a sua tarefa (`tests/perf/src/measure-fps.ts`), diga no relatório se dá para usá-lo.
8. **Teste visual determinístico** `test/visual/**` + `demo/visual.html`/`demo/visual.ts`: renderiza com **o seu
   renderer**, sem a simulação, um `SimFrame` montado à mão igual ao plano dos previews do design
   (`packages/brand-assets/scripts/preview-pixel.ts`, funções `PLAN`/`sceneActors`/`scenes`: mesmos agentes, posições,
   animações, quadros, estados de CRT, `objectFrame: 1`, zoom 2, faixas noite/dia/17:30/06:00, quadro com as 3 linhas
   do preview), lê os pixels e compara com `docs/design/previews/pixel/scene-{night,day,dusk,dawn}.png` (pngjs). O
   preview tem margem 8 px a 2×: alinhe pela origem do mundo (`SceneImage.origin` do `composeScene`). Métrica e
   tolerância **documentadas** (ex.: % de pixels com diferença ≤ 2 por canal e máximo absoluto), com imagens de
   diferença em `test/visual/out/` (ignorado por um `.gitignore` dentro do pacote). Diferenças conhecidas e justificadas
   (ex.: UI posicionada pelas regras da UX em vez do preview) entram numa máscara documentada, não numa tolerância
   frouxa. Script `test:visual`.
9. **Testes unitários (Vitest, node)** do que é puro: câmera, ordenação (casos de §1.4: cadeira `seat`/`back`, filhos,
   personagem atrás/na frente da mesa), assar das luzes = `lightAt` pixel a pixel, conversões de tint (`mul` →
   número, `cinza(emissive)`), chaves e contagem do atlas (72 quadros por agente, espelhos sem textura nova), hit test
   (o da frente ganha), colisão de balões, RNG determinístico, estatísticas (percentis).
10. `README.md` do pacote: como rodar `dev`, `build`, `test`, `test:visual`, `perf:fps`, e onde ficam os números.

## Critérios de aceite (verificáveis)
- [ ] `createOffice` cumpre **toda** a `API.md` (cada método e evento, com o comportamento descrito) sem alterar
      `src/api.ts`.
- [ ] **RNF-04 medido** no banco com 33 agentes animados em 1920 × 1080: fps p50 ≥ 55, fps p5 ≥ 45, CPU por quadro
      p95 ≤ 16 ms. Números e máquina (CPU/GPU) no relatório e no JSON. Se não bater, diga onde está o custo e o que tentou.
- [ ] Teste visual: o screenshot determinístico bate com os 4 previews dentro da tolerância documentada (números por
      faixa no relatório, imagens de diferença conferidas).
- [ ] Dois `renderNow()` com a mesma semente/estado dão os mesmos pixels (teste).
- [ ] Testes unitários listados acima existem e passam.
- [ ] `pnpm --filter @escritorio/office-engine lint typecheck test build` verdes (erros em arquivos de outros subs em
      andamento não são seus: diga quais no relatório).
- [ ] Nenhuma textura composta por quadro (só no início, na 1ª aparição de um agente, em texto novo de balão e na
      troca de faixa de luz); `getStats().textures` estável durante o banco.

## Escopo de arquivos
- Pode criar/alterar: `packages/office-engine/src/render/**`, `src/runtime/**`, `src/office.ts`, `src/index.ts`
  (só para acrescentar exports permitidos pela `API.md`), `demo/vite.config.ts`, `demo/bench.*`, `demo/visual.*`,
  `test/**`, `README.md`, `eslint.config.mjs`, `tsconfig.json` (se preciso para `test/`/`demo/`), `.gitignore`
  (dentro do pacote), `package.json` (scripts; dependência nova só se indispensável e com a trava abaixo).
- Não pode alterar: `src/api.ts`, `API.md`, `src/internal/contracts.ts` (precisa mudar? pare e descreva no relatório),
  `src/sim/**`, `src/audio/**`, `demo/index.html`, `demo/main.ts`, `demo/replay/**`, nada fora de
  `packages/office-engine/**` (em especial `packages/brand-assets/**`, `tests/perf/**`, `apps/web/**`, raiz).
- **Trava do pnpm** (outros leads instalam em paralelo), antes de qualquer `pnpm add/install/remove`:
  ```bash
  LOCK="$LOCALAPPDATA/Temp/escritorio-pnpm.lock"
  until mkdir "$LOCK" 2>/dev/null; do sleep 5; done
  trap 'rmdir "$LOCK"' EXIT
  pnpm install
  rmdir "$LOCK"; trap - EXIT
  ```
  Com `catalogMode: prefer`, `pnpm add` escreve no catálogo da raiz: edite o `package.json` do pacote à mão e rode
  `pnpm install`. Nunca instale dentro de laço de teste. Já instalados: `pixi.js` 8.22.0, `vite`, `vitest`,
  `playwright-core`, `electron`, `pngjs`, `@types/pngjs`, `@types/node`, `@escritorio/brand-assets`,
  `@escritorio/design-tokens`.

## Entradas (contratos e referências)
- `packages/office-engine/API.md`, `src/api.ts`, `src/internal/contracts.ts` — o que implementar e com quem falar.
- `docs/design/pixel-art.md` inteiro (grid, escala, paleta, luz §4, personagens §5, objetos §7, layout §8, UI §9,
  orçamento §11, API do kit §12).
- `packages/brand-assets/src/pixel/scene.ts`, `lighting.ts`, `iso.ts`, `objects.ts`, `ui.ts`, `character.ts` — a
  referência do pipeline; `packages/brand-assets/scripts/preview-pixel.ts` — o plano dos previews;
  `docs/design/previews/pixel/*.png`.
- `docs/design/ux/escritorio.md` §4.2 (câmera), §4.3 (seleção/hover), §6 (crachás), §7 (balões), §11 (estados), §14.
- `docs/techlead/relatorios/O0-DS-01-lead-design.md` item 8 dos riscos (pipeline de luz, piso pré-renderizado, fonte).
- `tests/perf/harness/main.mjs` (lead-qa) — modelo de janela Electron para medir.
- Documentação do PixiJS **8.22** (a instalada: `node_modules/pixi.js`, tipos `.d.ts`); não invente API.

## Restrições
- TypeScript estrito do repo (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), imports relativos com
  `.ts`, `import type`, só sintaxe apagável (sem `enum`/`namespace`/parameter properties). ESLint `strictTypeChecked`
  com `--max-warnings 0`.
- Nada roda no `import` do pacote (o `apps/web` pode importá-lo no servidor do Next): Pixi só dentro de `createOffice`
  (import dinâmico de `pixi.js` é bem-vindo para não pesar o bundle inicial).
- Pixel perfeito: zoom inteiro, `nearest`, sem filtro de suavização, posições inteiras.
- Segurança: o texto do quadro e dos balões é não confiável; só é desenhado com a fonte pixel do kit (nunca HTML).
- Código em inglês; relatório em PT-BR.

## Fora de escopo
- Lógica de coreografia/A*/regras de balão (é da simulação), síntese de som, página de replay com fixtures, telas do
  `apps/web`.

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-FE-01a.2-frontend-performance-seo.md` (decisões de render, números
do RNF-04 com a máquina, tolerância e resultados do teste visual, evidências dos comandos) e retorne o resumo no
formato do PROTOCOLO §6 (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md`).
