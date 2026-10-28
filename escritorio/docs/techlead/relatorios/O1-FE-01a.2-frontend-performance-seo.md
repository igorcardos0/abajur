STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-FE-01a.2 | Agente: frontend-performance-seo (para o lead-frontend #1)

Renderer PixiJS 8.22, `createOffice` completo, banco RNF-04 e teste visual determinístico em
`packages/office-engine`. As ressalvas são pequenas e estão listadas em "Pendências e riscos". Não fiz nenhum commit.

## O que foi feito

### Renderer (`src/render/**`)

- **Inicialização.** `Application` com `preference: ['webgl']` (nenhuma alternativa WebGPU ou canvas), `antialias:
  false`, `roundPixels: true`, `resolution: 1`, `TextureSource.defaultOptions.scaleMode = 'nearest'`, canvas em px
  físicos e `autoStart: false`. Uso o meu ticker. Se `isWebGLSupported` falhar, se o init falhar ou se o renderer
  não for WebGL, sai `WebGlUnavailableError`, que vira `OfficeError('webgl-unavailable')`. Qualquer outra falha vira
  `init-failed`.
- **Pipeline de luz igual ao `composeScene`.** Usei o alfa do framebuffer como a máscara "pixel do escritório":
  - o canvas começa transparente;
  - piso, paredes, objetos e personagens gravam alfa 1;
  - poças, brilhos e lift usam o blend `office-light` = `[DST_ALPHA, ONE, ZERO, ONE]`, ou seja, `rgb += luz ×
    dstAlpha` com o alfa preservado;
  - no fim, o sprite `office-behind` = `[1−DST_ALPHA, ONE, 1−DST_ALPHA, ONE]` pinta `neutral.950` onde o alfa ainda é
    0 e deixa o canvas opaco;
  - a UI vem por cima, sem luz.

  O custo é zero: dois pares de fatores registrados no `GlStateSystem.blendModesMap`, reinstalados no runner
  `contextChange` depois de perda de contexto. Não uso render texture nem filtro. A ordem é a do compositor: fundo →
  piso e tapetes × mul → paredes (base × mul, emissivo × cinza) → anéis de chão → poças → ordenados (base e emissivo
  logo depois) → brilhos → lift → UI.
- **Luzes.** São assadas por faixa direto do `lightAt`, com os mesmos limites de laço e centros `x + 0,5 − cx`, numa
  imagem por (fonte, fase subpixel). As 81 luzes do layout viram poucas texturas. `activeLights` vale para abajur e
  CRT `off`; paredes sempre coletam. Troca de faixa = re-assar e trocar o `tint`.
- **Atlas.** `TextureStore` com páginas 2048² e 1 px de borda. Só as linhas novas sobem para a GPU, com
  `BufferImageSource.update(início, fim)`, que o Pixi 8.22 transforma em `texSubImage2D`.
  - Personagens: os 72 quadros únicos são compostos na 1ª aparição do nome (visitantes também); SW/NW usam
    `scale.x = −1`.
  - Objetos: todas as (face, estado, quadro, parte, base/emissivo) do layout entram no início; o vidro da janela é
    composto por faixa, só na troca.
  - UI: crachá por (nome, instância), anéis, "Zzz".
  - Textos (balões, quadro, "+N") ficam em texturas avulsas com LRU de 192.
  - Quadros recortados aos `opaqueBounds`; lit sprites com alfa forçado a 255, como o `putLit`.
  - Tudo cabe em **1 página** de atlas.
- **Piso pré-renderizado.** Os 756 tiles e os tapetes vão para duas texturas (base e emissivo), com o "último pixel
  vence" do compositor.
- **Ordenação (§1.4).** A parte estática é ordenada uma vez com o mesmo código de chaves do `scene.ts` e recebe um
  `zIndex` fixo. Cada personagem recebe um `zIndex` entre dois objetos por busca binária (empate → depois do objeto).
  O `zIndex` só é escrito quando muda, então o Pixi só reordena quando alguém troca de vizinho.
- **Culling** por retângulo em px de arte para piso, paredes, partes de objeto, luzes, personagens (corte grosso
  antes do `frameInfo`) e toda a UI.
- **UI da cena.** Escala `max(2, zoom)`.
  - Crachá 1 px acima do topo opaco do quadro.
  - Balão com a ponta `gapAboveHead` (2) acima do crachá, ou da cabeça sem crachá.
  - "Zzz" e quadro RF-11 (`renderPixelText` na área `content`, escala do mundo).
  - "+N" sobre a área de visitantes.
  - Anel de seleção (`floor-ring.ring`) e de hover (`floor-ring.hover`) recoloridos a partir do
    `composeSelectionRing`; halo com `floor-ring.needs-you-halo` e alfa = `ActorView.halo`.
  - Colisão de balões (`ui-layout.ts`): o de menor prioridade sobe uma altura e some se ainda colidir; `pinned` nunca
    some nem é coberto; os balões ficam presos na área livre (canvas menos `insets`).
- **Câmera (`camera.ts`, pura).** Inclui:
  - zoom automático `clamp(round(H/540), 1, 4)` limitado ao que cabe; `fitAll`;
  - zoom ancorado e pan em px CSS (com DPR);
  - limite = escritório + 64 px de arte;
  - `ensureVisible` com o mínimo de deslocamento;
  - `centerOn` com `motion.easing.move` / `motion.duration.slow` (corte seco com movimento reduzido) e `follow`;
  - origem arredondada para px físico; `Math.round` na arte antes do zoom.

### Runtime (`src/runtime/**`)

- RNG `mulberry32`; relógio injetável.
- Ticker rAF com teto de fps; modo manual em passos fixos de 1000/60 ms com resto.
- Emissor tipado (um listener que lança não derruba o quadro).
- `FrameStats`: fps do último segundo, p50/p95/max da CPU nos últimos 300 quadros, percentil por posto mais próximo.
- Easing `cubic-bezier` e áudio nulo para `sound.enabled: false`.

### `src/office.ts` (toda a API.md)

- **Quadro:** `sim.step(dt × timeScale)` → `audio.handle(eventos, { center, isVisible })` → `audio.tick()` →
  `sim.frame({ zoom })` → `renderer.draw`. Os eventos `arrived`/`delivered`/`left` saem dos `SimEvent`.
- **Input:**
  - clique: o da frente ganha (caixa opaca + 4 px de arte); chão vazio desmarca; clique no quadro emite `board`;
  - duplo clique emite `activate`; hover emite `hover` com `box`;
  - roda ±1 zoom ancorada (limiar de 100 px para trackpad); `Ctrl+roda` igual; `Shift+roda` horizontal;
  - arrastar: esquerdo no chão vazio (limiar 3 px) ou botão do meio.
- **Observadores:** `ResizeObserver` e checagem de DPR por quadro; `matchMedia` de movimento reduzido.
- **Luz:** `'auto'` reavaliado a cada ≥ 1 s pelo `clock` ou pelo `minuteOfDay` fixo.
- **Tempo e foco:** 30 fps fora de foco; `setTimeScale` com clamp de 0,5 a 16, repassado ao áudio.
- **Contexto WebGL:** eventos `context` perdido/recuperado; as texturas voltam das cópias de CPU.
- **Leitura:** `readPixels` renderiza e lê na mesma tarefa (RGBA de cima para baixo, opaco).
- **`destroy`:** idempotente; depois dele, `update` é ignorado e o resto lança `OfficeError('destroyed')`. De
  propósito, ele **não** perde o contexto WebGL, para o React StrictMode poder recriar o motor no mesmo `<canvas>`
  (testado).
- **Ganchos internos** para o banco: `createOfficeWith` e `officeInternals`, que não são exportados pelo pacote.

### Banco, medidor e teste visual

- `demo/bench.*` e `test/perf/run-fps.ts` (`perf:fps`): Electron 1920 × 1080 com o mesmo endurecimento do harness
  do lead-qa; grava `test/perf/out/fps-<data>.json` e um screenshot.
- `demo/visual.*` e `test/visual/**` (`test:visual`): o plano dos previews montado à mão em `plan.ts` e a comparação
  com pngjs; as imagens de diferença ficam em `test/visual/out/`.
- `demo/vite.config.ts`: multipágina, `base: './'`, abre por `file://` sem modulepreload.

## Decisões de render e números

### RNF-04

Medição: `pnpm --filter @escritorio/office-engine perf:fps`, aquecimento de 3 s e coleta de 20 s, 2719 quadros.

Máquina: i5-13420H (12 threads), 15,7 GiB, Windows 11 26300. GPU ativa: **Intel UHD Graphics integrada** (a RTX
3050 estava inativa, então este é o pior caso desta máquina). WebGL: ANGLE D3D11. Tela de 1920 × 1080 a 144 Hz,
escala 1. Electron 45, Chromium 156.

| Métrica                        | Antes                                    | Depois (5 rodadas)            | Meta    |
| ------------------------------ | ---------------------------------------- | ----------------------------- | ------- |
| fps p50                        | sem renderer (stub); compositor de CPU ≈ 15 fps* | **144,9** (vsync de 144 Hz)   | ≥ 55    |
| fps p5                         | —                                        | **135–141** (uma rodada: 73)  | ≥ 45    |
| intervalo p95                  | —                                        | 7,1–7,4 ms (uma: 13,7)        | —       |
| CPU por quadro p50 / p95       | `composeScene` 58–70 ms/quadro*          | **0,6–0,8 / 1,1–1,4 ms**      | ≤ 16 ms |
| CPU por quadro máx.            | —                                        | 4,1–6,2 ms                    | —       |
| draw calls por quadro          | —                                        | **6**                         | —       |
| sprites visíveis               | —                                        | 510                           | —       |
| texturas GPU no início → fim   | —                                        | 18 → 19 (um texto de balão novo) | estável |
| composições durante a coleta   | —                                        | 1 (texto novo)                | 0 por quadro |
| agentes / andando              | —                                        | 33 (+2 visitantes) / 7,1 (7–8) | 33 / 6–8 |
| balões de texto visíveis       | —                                        | 6 (`max-visible`)             | —       |

\* Linha de base: antes desta tarefa o `createOffice` era o stub. O compositor de referência na CPU (Node,
`composeScene` da cena dos previews a 2×) leva de 58 a 70 ms por quadro, cerca de 15 fps.

- **Medidor do lead-qa.** `tests/perf/src/measure-fps.ts --page …/demo/dist/bench.html` funciona: a página expõe
  `__escritorioPerf`. Resultado: **PASS** pelo trace (fps p50 144,2, p5 119,2, ms p95 8,39), cross-check trace × rAF
  OK, 0 quadros longos. O JSON ficou no scratchpad, nada foi gravado em `tests/perf`. Para o M6 vale o `--app` com o
  app real.
- **Quadros longos isolados.** Apareceram de 28 a 382 ms em algumas rodadas, com CPU do quadro ≤ 6 ms. Ficam fora do
  trabalho do motor (GC, compositor do SO ou outra janela) e não movem os percentis.

### Teste visual

Medição: `pnpm --filter @escritorio/office-engine test:visual`. Imagens de diferença conferidas.

| Faixa | Pixels comparados | Iguais (d = 0) | d máx | Fora da tolerância | Máscara |
| ----- | ----------------- | -------------- | ----- | ------------------ | ------- |
| noite | 1.888.156 | **1.888.156** (100 %) | 0 | 0 | 4.196 px (0,22 %), 3 retângulos |
| dia   | 1.888.156 | 1.877.728 | 1 | 0 | idem |
| 17:30 | 1.888.156 | 1.888.052 | 1 | 0 | idem |
| 06:00 | 1.888.156 | 1.887.460 | 1 | 0 | idem |

- **Métrica:** `d = máx |Δ|` em R, G e B.
- **Tolerância:** d ≤ 2, com 100 % dos pixels fora da máscara dentro dela e d máximo ≤ 2. O d = 1 vem do arredondamento
  de 8 bits do `tint` na GPU (`mul` e `cinza(0,9)`); `tint.test.ts` prova que o pior caso é 1.
- **Máscara:** são 3 interseções em que um balão cobre o crachá de **outro** agente. O motor desenha todos os crachás,
  depois o "Zzz", depois os balões por prioridade; o preview empilha os três por agente. Neste plano nenhum balão
  colide, então a regra de colisão não mascara nada.
- **Verificações extras, todas PASS:**
  - o mesmo quadro duas vezes dá os mesmos pixels;
  - perder e recuperar o contexto WebGL dá os mesmos pixels;
  - `createOffice` determinístico (semente 42, `minuteOfDay`, `manualTicker`): `renderNow()` duas vezes e duas
    instâncias dão os mesmos pixels;
  - `destroy` seguido de `createOffice` no mesmo canvas dá os mesmos pixels.

## Arquivos

- criado: `packages/office-engine/src/render/`:
  - `renderer.ts`: renderer PixiJS e pipeline de luz;
  - `textures.ts`: atlas na GPU e LRU;
  - `atlas.ts`: packer e chaves;
  - `compose.ts`: o que entra no atlas; anéis e "+N";
  - `floor.ts`: piso pré-renderizado;
  - `lights.ts`: coleta e assar;
  - `depth.ts`: ordenação;
  - `camera.ts`: matemática da câmera;
  - `hit.ts`: hit test;
  - `ui-layout.ts`: colisão de balões;
  - `tint.ts`: conversões de luz;
  - testes `*.test.ts`.
- criado: `packages/office-engine/src/runtime/`:
  - `rng.ts`, `clock.ts`, `ticker.ts`, `emitter.ts`, `stats.ts`, `easing.ts`, `null-audio.ts`;
  - teste `runtime.test.ts`.
- alterado: `packages/office-engine/src/office.ts`: `createOffice` completo (substitui o stub).
- criado: `packages/office-engine/demo/vite.config.ts`, `demo/bench.html`, `demo/bench.ts`, `demo/visual.html`,
  `demo/visual.ts`.
- criado: `packages/office-engine/test/electron/main.mjs` e `test/electron/launch.ts`: janela de medição.
- criado: `packages/office-engine/test/perf/run-fps.ts`: medidor RNF-04.
- criado: `packages/office-engine/test/visual/plan.ts`, `compare.ts`, `compare.test.ts` e `run.ts`: teste visual.
- criado: `packages/office-engine/README.md` e `packages/office-engine/.gitignore` (`test/visual/out/`,
  `test/perf/out/`).
- alterado: `packages/office-engine/package.json`: scripts `test:visual` e `perf:fps`; nenhuma dependência nova.
- alterado: `packages/office-engine/eslint.config.mjs`: global `process` para o `.mjs` do Electron.
- Fiquei dentro do escopo. Não mexi em `src/api.ts`, `API.md`, `contracts.ts`, `src/sim/**`, `src/audio/**`,
  `demo/index.html`, `demo/main.ts`, `demo/replay/**` nem em nada fora do pacote.

## Verificação (evidência)

- `pnpm --filter @escritorio/office-engine lint` → exit 0 (`--max-warnings 0`).
- `pnpm --filter @escritorio/office-engine typecheck` → exit 0.
- `pnpm --filter @escritorio/office-engine test` → 20 arquivos e 248 testes passando. Os meus cobrem câmera,
  ordenação (cadeira `seat`/`back` SW e NE, filhos, personagem atrás e na frente da mesa, empate), luz assada =
  `lightAt` pixel a pixel nas 7 faixas, tints, 72 quadros por agente com espelhos sem textura nova, packer, hit test,
  colisão de balões, RNG, percentis, ticker, emissor e a métrica visual.
- `pnpm --filter @escritorio/office-engine build` → exit 0.
- `pnpm --filter @escritorio/office-engine test:visual` → `visual test PASSED` (tabela acima).
- `pnpm --filter @escritorio/office-engine perf:fps` → `RNF-04 PASS` (tabela acima).
- Fiz um smoke da página de replay do outro sub (`demo/dist/index.html`) com `createOffice` real (rAF, simulação,
  áudio): 144 fps, nenhum erro de página. Clique, duplo clique, follow, arrasto e roda geram os eventos e estados
  esperados.
- O comando único `pnpm --filter … lint typecheck test build` do briefing passa `typecheck test build` como
  argumentos ao ESLint e falha por isso. Rodei cada script separado.

## Desvios do briefing

- `zoom: <número>` nas opções conta como zoom escolhido (`userZoomed: true`), então redimensionar não o troca;
  `resetZoom()` volta ao automático.
- `office.hover(id)` (o hover vindo da lista) não emite o evento `hover`, que existe para o tooltip do ponteiro. Ele
  mostra o mesmo anel, balão e crachá.
- Ordem da UI: todos os crachás, depois "Zzz", depois os balões por prioridade (o mais importante por cima). O preview
  empilha por agente. Essa diferença está na máscara documentada.
- `destroy()` não perde o contexto WebGL (motivo em "O que foi feito").

## Pendências e riscos

- Ainda não fiz o escurecimento opcional da cena com `ended`. A cena já fica um degrau mais escura pelos estados dos
  abajures.
- O pulso de alfa 100 → 60 % do ícone `needs-you` dentro do balão não é aplicado. O ícone troca de quadro pelo
  `SimBalloon.frame`, e o halo do chão usa `ActorView.halo`.
- Balão preso na borda da área livre: a caixa inteira (com a ponta) é deslocada, então a ponta pode deixar de
  apontar para a cabeça.
- Uma vez, no smoke do replay, vi a câmera pular para o canto do limite durante um arrasto. Não consegui reproduzir em
  4 tentativas; o fluxo equivalente (duplo clique → follow → arrasto) sai correto.
- O RNF-04 foi medido na página de banco com GPU integrada. Para o M6 falta medir o app real
  (`tests/perf … --app`), que é do lead-qa.
- A simulação e o áudio são dos outros subs e já estão no disco (`createSimulation`, `createAudioEngine`), ligados e
  exercitados. O `prettier --check` da raiz ainda acusa 13 arquivos deles (`src/sim/**`, `src/audio/**`,
  `demo/main.ts`, `demo/replay/**`). Os meus estão formatados.
- Contrato (`contracts.ts`): nenhuma mudança necessária.
