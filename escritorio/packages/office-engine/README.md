# `@escritorio/office-engine`

Motor da cena do escritório (PixiJS 8, isométrico em pixel art). A API pública está em [`API.md`](API.md) e
[`src/api.ts`](src/api.ts); este README explica como rodar, testar e medir o pacote.

| Pasta           | O quê                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `src/office.ts` | `createOffice`: liga simulação, renderer e áudio; ticker, input, câmera, luz, estatísticas             |
| `src/render/`   | renderer PixiJS (atlas, piso pré-renderizado, luz, ordenação, culling, UI da cena) e a matemática pura |
| `src/runtime/`  | relógio, RNG (`mulberry32`), ticker (rAF ou manual), emissor de eventos, estatísticas, easing          |
| `src/sim/`      | simulação pura (lugares, A\*, coreografia, animação, regras de balão/crachá)                           |
| `src/audio/`    | síntese WebAudio (`sounds.json`)                                                                       |
| `demo/`         | páginas Vite: `index.html` (replay das fixtures), `bench.html` (RNF-04), `visual.html` (teste visual)  |
| `test/`         | `visual/` (comparação com os previews), `perf/` (medidor RNF-04), `electron/` (janela de medição)      |

## Comandos

```bash
pnpm --filter @escritorio/office-engine dev          # Vite: /index.html (replay), /bench.html, /visual.html
pnpm --filter @escritorio/office-engine build        # demo/dist/ (base './': abre por file://)
pnpm --filter @escritorio/office-engine test         # Vitest (node): unidades puras
pnpm --filter @escritorio/office-engine lint
pnpm --filter @escritorio/office-engine typecheck
pnpm --filter @escritorio/office-engine test:visual  # build + Electron + comparação com docs/design/previews/pixel
pnpm --filter @escritorio/office-engine perf:fps     # build + Electron 1920 × 1080 + RNF-04
```

`test:visual` e `perf:fps` abrem uma janela real do Electron (GPU de verdade, `file://`, sem socket): não fazem
parte do `pnpm verify`. Os resultados ficam em `test/visual/out/` e `test/perf/out/` (ignorados pelo git).

## Renderer: decisões

- **WebGL só** (`preference: ['webgl']`), `antialias: false`, `roundPixels: true`, `resolution: 1`, texturas
  `nearest`, canvas em px físicos (`css × devicePixelRatio`), zoom inteiro no contêiner do mundo e origem da câmera
  arredondada para px físico inteiro. Posições de sprite: `Math.round(isoToScreen(...))` antes do zoom.
- **Pipeline de luz = `composeScene`** (pixel-art.md §4.3). A máscara "pixel do escritório" do compositor é o alfa
  do framebuffer: o canvas começa transparente, piso/paredes/objetos/personagens gravam alfa 1, e as poças, os
  brilhos e o lift usam um blend próprio `rgb += src × dstAlpha` (alfa preservado). No fim, um retângulo
  `neutral.950` com blend "por trás" (`1 − dstAlpha`) pinta o fundo e deixa o canvas opaco. Custo: dois pares de
  fatores de blend registrados no `GlStateSystem` (de novo a cada `contextChange`), nenhum render texture, nenhum
  filtro.
- **Luzes assadas** por faixa a partir do próprio `lightAt` (mesmos centros de pixel `x + 0,5 − cx`), uma imagem por
  (fonte, fase subpixel): 81 luzes do layout viram poucas texturas. Troca de faixa = re-assar + `tint`.
- **Atlas**: páginas 2048² com 1 px de borda, upload só das linhas novas (`BufferImageSource.update(início, fim)`).
  Personagens: os 72 quadros únicos do agente na 1ª aparição; SW/NW = mesma textura com `scale.x = −1`. Objetos:
  todas as (face, estado, quadro, parte, base/emissivo) do layout no início; vidro da janela por faixa. Textos
  (balões, quadro, "+N") em texturas avulsas com LRU (192). Nada é composto por quadro.
- **Piso pré-renderizado** (756 tiles + tapetes) em duas texturas (base e emissivo) com o "último pixel vence" do
  compositor.
- **Ordenação** exatamente como §1.4; a parte estática é ordenada uma vez (`zIndex` fixo) e cada personagem recebe
  um `zIndex` entre dois objetos por busca binária: o PixiJS só reordena quando um personagem troca de vizinho.
- **Culling** por retângulo em px de arte para piso, paredes, objetos, luzes, personagens e UI.
- **Destroy** libera todas as texturas e o renderer, mas **não** perde o contexto WebGL de propósito: com React
  StrictMode o mesmo `<canvas>` recebe um segundo `createOffice` (testado no `visual.html`).

## Teste visual (`test:visual`)

Renderiza, com o renderer do motor e **sem a simulação**, o `SimFrame` montado à mão em `test/visual/plan.ts` (o
plano de `packages/brand-assets/scripts/preview-pixel.ts`: mesmos agentes, posições, animações, quadros, CRTs,
`objectFrame: 1`, zoom 2, quadro com 3 linhas) nas faixas noite, dia, 17:30 e 06:00, alinhado pela origem do mundo
do `composeScene` (margem 8 a 2×), e compara com `docs/design/previews/pixel/scene-*.png`.

- **Métrica:** por pixel, `d = máx |atual − esperado|` nos canais R, G, B. **Tolerância: d ≤ 2** (o produto do `tint`
  na GPU arredonda em 8 bits e pode diferir de 1 do `Math.round` do compositor; `tint.test.ts` prova o limite de 1).
- **Aprovação:** 100 % dos pixels fora da máscara com `d ≤ 2` e `d` máximo ≤ 2.
- **Máscara documentada** (`uiMask` em `test/visual/run.ts`): só diferenças de UI posicionada pelas regras da UX:
  (1) balão que subiu ou sumiu pela regra de colisão (retângulo natural e final); (2) ordem das camadas de UI: o
  motor desenha todos os crachás, depois "Zzz", depois os balões por prioridade (balão sempre legível); o preview
  empilha crachá → balão → "Zzz" por agente. Só a interseção de um balão/"Zzz" com o crachá de **outro** agente é
  mascarada.
- **Também verifica:** mesmo quadro duas vezes → mesmos pixels; perda e recuperação do contexto WebGL → mesmos
  pixels; `createOffice` determinístico (semente 42, `minuteOfDay`, `manualTicker`) com `renderNow()` duas vezes e
  duas instâncias → mesmos pixels; `destroy` + `createOffice` no mesmo canvas → mesmos pixels.
- **Saída:** `test/visual/out/scene-<faixa>-actual.png`, `scene-<faixa>-diff.png` (cinza = igual, amarelo = 0 < d ≤ 2,
  vermelho = d > 2, azul = máscara) e `summary.json` (contagens, histograma de `d`, retângulos e motivos da máscara).

## RNF-04 (`perf:fps`)

`demo/bench.html`: 33 agentes do time (+ visitantes entrando e saindo) a 1920 × 1080, zoom 2, noite; maioria
digitando, alguns lendo/pensando, ~7 andando o tempo todo (entregas ao lead/TechLead), balões e crachás visíveis.
Aquecimento 3 s, coleta 20 s. Expõe `window.__bench = { done, result }` e `window.__escritorioPerf = { ready,
agentCount }` (o gancho do medidor do lead-qa, `tests/perf`, que também mede esta página com `--page`).

| Métrica              | Definição                                                                                    | Meta    |
| -------------------- | -------------------------------------------------------------------------------------------- | ------- |
| intervalo de quadro  | tempo entre dois callbacks de `requestAnimationFrame` da página (ms)                         | —       |
| fps por quadro       | `1000 / intervalo`                                                                           | —       |
| fps p50              | `1000 / intervalo p50`                                                                       | ≥ 55    |
| fps p5               | `1000 / intervalo p95` (os 5 % de quadros mais lentos)                                       | ≥ 45    |
| CPU por quadro (p95) | tempo de CPU do quadro do motor: `sim.step` + áudio + `sim.frame` + `renderer.draw` (submit) | ≤ 16 ms |

"ms por quadro" é o **tempo de CPU**, não o intervalo: um intervalo p95 ≤ 16 ms contradiria o p5 ≥ 45 fps (22 ms).
Percentis por posto mais próximo (`src/runtime/stats.ts`), os mesmos de `getStats()`. O JSON
`test/perf/out/fps-<data>.json` traz também a máquina (CPU, GPU, renderer WebGL, tela, versões), as texturas no
início e no fim da coleta (estáveis = nada composto por quadro), draw calls e sprites visíveis, e um screenshot.
