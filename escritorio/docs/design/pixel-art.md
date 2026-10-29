# Kit de pixel art da cena — contrato com o frontend

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-icones-fontes (O0-DS-01.2) | Rodada 2 do design: contrato do `packages/office-engine` |

## Changelog

- **1.0.1 (2026-10-27, lead-design):** faixas `manha` e `tarde` com abajures a 0,5 e `add` um pouco maior, para o dia
  ler mais claro que a noite (antes os abajures apagavam e o dia ficava mais escuro). Previews regenerados.
- **1.0 (2026-10-27)**, versão inicial:
  - grid isométrico 2:1 (tile 32 × 16), regra de ordenação por profundidade e pegadas;
  - paleta indexada da cena (159 cores: 57 do cenário + 102 de personagem/rampas da cena);
  - luz em 7 faixas de horário, poças elípticas em degraus e pipeline exato do motor;
  - personagens em camadas (24 × 40), 13 animações × 4 direções, 33 receitas explícitas + visitantes por FNV-1a;
  - 31 objetos, layout padrão 28 × 27 com 33 assentos, porta, entregas e visitantes;
  - UI da cena (balões, ícones de estado, crachás, anel de seleção, "Zzz", fachada do prédio);
  - fonte pixel `Escritorio Pixel` como dados (e compilada em TTF/WOFF2, ver `tipografia.md`);
  - compositor de referência puro em TypeScript (`@escritorio/brand-assets/pixel`), orçamento medido.

> **Onde está tudo.** Dados: `packages/brand-assets/pixel/**` (validados por `pixel/schema.json`). Compositor:
> `packages/brand-assets/src/pixel/**`. Previews: `docs/design/previews/pixel/*.png`. Base de arte: guia de marca §5–§9.
> Licença: arte e fonte são próprias do projeto (a fonte é OFL-1.1, sem nome reservado). Nada de terceiros, nada gerado
> por IA de imagem, nada que imite jogos ou franquias.

## 0. Referência rápida

| O quê | Valor |
|---|---|
| Tile | 32 × 16 px a 1× (losango 2:1) |
| Mundo → tela | `sx = (x − y) · 16`, `sy = (x + y) · 8 − z` |
| Parede | 56 px de altura, 4 px de espessura (0,25 tile) |
| Quadro de personagem | 24 × 40, âncora (12, 39) nos pés |
| Direções desenhadas | `SE` e `NE`; `SW` = espelho de `SE`, `NW` = espelho de `NE` (`scale.x = −1`) |
| Zoom | inteiro 1×–4×, `nearest`, sem antialias; padrão 2× em 1080p |
| Layout padrão | 28 × 27 tiles = 880 × 512 px a 1× (1760 × 1024 a 2×) |
| Ordenação | soma do centro da pegada + `depthBias` da parte; filho logo depois do pai |
| Luz | `piso × mul → poças (add) → objetos × mul / emissivos × k → brilhos (add) → lift (add) → UI` |
| Composição de tudo | 171 ms no Node (33 agentes × 72 quadros + 166 sprites de objeto) |

---

## 1. Grid isométrico 2:1

### 1.1 Coordenadas

- **Mundo:** `x` cresce para SE (direita-baixo na tela), `y` cresce para SW (esquerda-baixo), `z` para cima, em px.
  O tile `(i, j)` cobre `[i, i+1) × [j, j+1)`.
- **Tela a 1×:** `isoToScreen(x, y, z) = { x: (x − y) · 16, y: (x + y) · 8 − z }`.
  - Vértice de cima do tile `(i, j)`: `isoToScreen(i, j)`.
  - Centro do tile: `isoToScreen(i + 0,5, j + 0,5)` = `((i − j) · 16, (i + j + 1) · 8)`.
- **Inverso** (plano do chão): `screenToIso(sx, sy) = { x: (sx/16 + sy/8) / 2, y: (sy/8 − sx/16) / 2 }`;
  `screenToTile` faz `floor`. O motor aplica depois a câmera (deslocamento inteiro) e o zoom inteiro.
- **Direções de tela:** `+x` = SE `(+16, +8)`, `+y` = SW `(−16, +8)`, `−y` = NE `(+16, −8)`, `−x` = NW `(−16, −8)`.
- **Tile de chão:** 32 × 16, linhas `[16 − (1 + 2r), 15 + (1 + 2r)]` para `r = 0…7` e espelhado embaixo. Encaixa sem
  sobra nem buraco nos deslocamentos `(±16, ±8)`. Origem do sprite = vértice de cima.
- **Snapping:** toda posição de sprite vai para pixel inteiro (`Math.round`) **depois** de converter para tela e
  **antes** do zoom. Personagem andando: posição contínua no mundo, desenho arredondado.

### 1.2 Altura de parede e cortes

- Só as paredes de fundo existem: **esquerda** ao longo de `x = 0` (face para SE, madeira quente) e **direita** ao longo
  de `y = 0` (face para SW, azul da noite). Paredes da frente não são desenhadas (corte).
- Segmento de parede = 1 tile de comprimento, 56 px de altura, 4 px de espessura com o topo claro (`primary.600` à esquerda,
  `night.400` à direita), rodapé de 3 px e lambri até 18 px.
- Paredes, porta e janelas fazem parte da **camada de parede**: desenhadas antes de tudo o que é ordenado.

### 1.3 Pegada (footprint) e âncora

- Objeto colocado no tile `(x, y)` com pegada `(w, h)` ocupa `[x, x+w) × [y, y+h)`.
- **Âncora do objeto** = vértice de cima da pegada no chão, `isoToScreen(x, y)`. Cada sprite traz `x/y` = posição do
  seu pixel superior esquerdo relativa a essa âncora; `composeObject` devolve `anchor = (−x, −y)` para o PixiJS
  (`sprite.anchor.set(anchor.x / width, anchor.y / height)`).
- **Âncora do personagem** = pés, pixel (12, 39) do quadro, posicionada em `isoToScreen(px, py)` onde `(px, py)` é a
  posição contínua do personagem (centro do tile quando parado).
- `elevation`: px acima do chão para itens apoiados (CRT, teclado, abajur e itens de mesa: 10 px = altura da mesa). O
  sprite já vem desenhado com a elevação; o motor não soma nada.

### 1.4 Ordenação por profundidade (regra exata)

1. **Camadas fixas, nesta ordem:** fundo → piso → decalques de piso (tapetes) → paredes → anéis de seleção (UI de chão)
   → **objetos e personagens ordenados** → UI da cena.
2. **Chave de ordenação** de cada parte de objeto: `depthKey = (x + w/2) + (y + h/2) + depthBias`. Maior = desenhado
   depois (mais perto). Personagem: `px + py` da posição contínua (parado: `i + j + 1`).
3. **Partes:** um objeto pode ter partes com `depthBias` próprio. A cadeira tem `seat` (−0,3, sempre antes de quem
   senta) e `back` (−0,4 quando o encosto fica atrás de quem senta, faces `SW`/`SE`; **+0,4** quando fica na frente,
   face `NE`). O sofá segue a mesma regra.
4. **Filhos:** objeto com `parent` (monitor, teclado, abajur, caneca e papéis sobre a mesa) é desenhado **logo depois do
   pai**, na ordem em que aparece em `layout.objects`: `chave = chave do pai + n · 0,001`. Assim nenhum personagem
   fica entre a mesa e o que está em cima dela.
5. **Empate:** ordem estável de inserção (objetos do layout antes dos personagens). O teste garante que o layout padrão
   não depende de empate em nenhuma sobreposição real.
6. **Pegadas permitidas** para objetos ordenados: quadradas (`w = h`) ou com no máximo 2 tiles no eixo maior. Pegada
   alongada (3 × 1) quebra a soma do centro nas duas pontas (um tile à frente e outro atrás empatam): por isso a mesa do
   TechLead é 2 × 2. Teste: `layout.test.ts` → "sorted objects have square or ≤ 2-tile footprints".
7. **Personagem sentado atrás da mesa** (fileira de trás, olhando para SW): o assento está em `y`, a mesa em `y + 1`;
   chave do personagem `i + j + 1` < chave da mesa 2 × 1 `i + j + 2,5` → a mesa cobre a parte de baixo do corpo.
   **Sentado na frente da mesa** (olhando para NE): assento em `y + 3`, mesa em `y + 2` → o personagem é desenhado
   depois da mesa, e o encosto da cadeira (+0,4) depois do personagem.
8. **Verificação:** para cada objeto e cada tile andável cujo retângulo do personagem se sobrepõe ao sprite, a ordem pela
   chave coincide com a regra do eixo separador (objeto atrás se `x+w ≤ i` ou `y+h ≤ j`). Teste:
   "orders by footprint center sum consistently with the separating-axis rule wherever sprites overlap" (0 conflitos).

## 2. Escala

- Zoom **só inteiro**: 1×, 2×, 3×, 4×. Padrão **2×** em 1920 × 1080. Textura com `scaleMode = 'nearest'`,
  `antialias: false`, `roundPixels: true`; nada de escala fracionária nem de filtro de suavização.
- **Quanto cabe:** a 2×, a janela 1920 × 1080 mostra 960 × 540 px de mundo. Com um HUD de 48 px de altura no topo
  (área útil 1920 × 1032 → 960 × 516 de mundo), cabe um losango com `W + H ≤ 57` tiles na largura
  (`(W + H) · 16 ≤ 960 − margem`) e `(W + H) · 8 + 56 (parede) ≤ 516` → `W + H ≤ 57`. O layout padrão tem
  `28 + 27 = 55`: inteiro na tela, 1760 × 1024 px a 2× (`scene-night.png`, com 8 px de margem: 1792 × 1056).
- A 1080p a 1× o escritório ocupa 880 × 512 (sobra espaço); a 3× (4K) ocupa 2640 × 1536.

## 3. Paleta indexada — `pixel/palette.json`

- **Até 176 cores** no total (limite 160 até a R29; subiu 16 com as áreas Vídeo e Mídia Social, em 2026-10-29). O índice de cada cor é a posição no array `colors`.
  - **Marca (91):** cópia de `palette/palette.json`, com `token` = caminho (`area.qa.400`). O gerador
    `scripts/pixel/gen-palette.ts` só inclui os tokens que algum arquivo de `pixel/**` usa e copia o hex da paleta da
    marca (o teste confere hex a hex). Nenhum hex solto.
  - **Cenário: 57 cores, todas da marca** (≤ 64): madeira e paredes (`neutral.*`, `primary.*`), noite (`night.*`), telas
    (`phosphor.*`), luzes, UI da cena (ícones de estado, crachás, balões, fachada). Teste: "keeps the scenery … within
    64 brand colors".
  - **Personagens:** roupa da área (`area.<área>.300/.400/.600/.700`), calças e sapatos neutros, + rampas só da cena.
- **Rampas só da cena** (guia §7.3, exceção 1.0.1), em OKLCH + hex, com o mesmo gamut mapping e arredondamento da paleta
  da marca (`finalizeColor` de `scripts/lib/palette-build.ts`):
  - `skin.1`…`skin.7` (**7 tons × 4 degraus**: `light`, `base`, `shade`, `line`), de porcelana (L 0,90) a retinta
    (L 0,41), com matizes 40°–76°. Degraus: luz `ΔL +0,05, ΔH +6°` (puxa para o âmbar); sombra `ΔL −0,09, ΔH −10°`;
    linha `ΔL −0,19, ΔH −16°` (puxa para o vermelho/noite).
  - `hair.*` (**12 cores × 3 degraus**): black, ink (preto-azulado), espresso, brown, chestnut, auburn, copper, honey,
    blonde, platinum, gray, silver. Luz `ΔL +0,10, ΔH +6°`; sombra `ΔL −0,07, ΔH −8°`. Nenhuma cor de cabelo é
    saturada a ponto de competir com a cor de área.
  - `foliage.*` (4 degraus para as plantas, matiz 128°–172°, croma moderado para não lembrar `area.backend`).
- **Proibido:** `#000000` e `#ffffff` (o teste confere), cor de estado na roupa, cor de área fora da roupa (exceção: a
  peça de lead em `.600`, a caneca dourada do TechLead e os crachás).

## 4. Luz dia e noite — `pixel/lighting.json`

### 4.1 Faixas (em degraus, sem interpolação)

| Faixa (`id`) | Início | `mul` | `add` | Céu (topo / base) | Lua · estrelas | Abajur · CRT · janela | Luz da janela | Emissivo |
|---|---|---|---|---|---|---|---|---|
| `madrugada` | 00:00 | `#b4b8d8` | `#000000` | `night.950` / `night.900` | sim · sim | 1 · 1 · 0,7 | `night.500` | 1 |
| `amanhecer` | 05:00 | `#d6cfd8` | `#000000` | `night.600` / `primary.300` | não · não | 1 · 1 · 0,9 | `primary.400` | 1 |
| `manha` | 07:00 | `#ffffff` | `#221e1a` | `night.300` / `night.200` | não · não | 0,5 · 0,7 · 1,8 | `night.200` | 0,9 |
| `tarde` | 12:00 | `#ffffff` | `#201c18` | `night.400` / `night.200` | não · não | 0,5 · 0,7 · 1,6 | `primary.100` | 0,9 |
| `fim-de-tarde` | 17:00 | `#f2e8dc` | `#0c0806` | `night.500` / `primary.300` | não · não | 1 · 1 · 1,2 | `primary.300` | 1 |
| `anoitecer` | 18:30 | `#eae6f2` | `#000000` | `night.800` / `night.600` | não · sim | 1 · 1 · 0,9 | `night.400` | 1 |
| `noite` | 20:00 | `#ffffff` | `#000000` | `night.950` / `night.900` | sim · sim | 1 · 1 · 0,8 | `night.400` | 1 |

- A faixa vale do seu `from` até o `from` da próxima (`lightingAt(minuto)` pega a última com `from ≤ minuto`).
- **Modos do app:** "automático pelo horário" → `lightingAt(minuto local)`; "sempre noite" → `lightingAt('night')` =
  `noite`; "sempre dia" → `lightingAt('day')` = `tarde`. A noite é o visual principal: **os sprites são pintados na luz
  da noite** (`mul` branco, `add` zero). O dia sobe pouco mais de 1 degrau dos neutros (`add ≈ #201c18`, guia §7.2) e
  deixa os abajures **acesos a meia força** (`lights.lamp = 0,5`): sem eles, as ilhas perdem a luz principal e o dia fica
  mais escuro que a noite (achado da revisão do lead, 1.0.1). O motor troca o estado dos `desk-lamp`/`floor-lamp` para
  `off` só quando `lights.lamp = 0`.
- `mul`/`add` são **parâmetros de luz** em hex, não cores da paleta.

### 4.2 Fontes de luz (por objeto)

Cada objeto declara `lights[]`: `{ layer: pool | glow, kind: lamp | crt | window, offset: [dx, dy] (tiles, a partir do
tile do objeto), radius (px a 1×; raio vertical = metade), color, rings: [{ r, intensity }] }`.

| Objeto | Poça (`pool`, no chão) | Brilho (`glow`, sobre os objetos) |
|---|---|---|
| `desk-lamp` (2 por ilha, TechLead, visitantes) | r 58, `primary.500`, anéis 1 → 0,14 · 0,68 → 0,24 · 0,36 → 0,36 | r 32, `primary.400`, 0,07 / 0,12 |
| `floor-lamp` (só TechLead) | r 72, mesmos anéis | r 40 |
| `crt` (34) | — | r 14, `phosphor.500`, 0,06 / 0,12 |
| `wall-right-window` (por segmento) | r 30, cor da faixa (`windowLight`), 0,10 / 0,16 | — |

**Forma:** elipse 2:1 com **2–3 anéis de intensidade constante** (o pixel recebe a intensidade do anel mais interno que
o contém; não há gradiente suave). Valor aditivo = `cor × intensidade × lights[kind]` da faixa.

### 4.3 Como o motor aplica (ordem exata, igual ao compositor `composeScene`)

1. Fundo `neutral.950` fora do escritório (sem luz).
2. **Piso e tapetes** com `tint = mul` (multiplicação por canal, `c × mul / 255`).
3. **Paredes**: pixels base × `mul`; pixels **emissivos** (vidro da janela) × `emissive` (`tint = cinza(emissive)`).
4. **Poças** (`layer: pool`): sprites com `blendMode = 'add'` entre o piso e os objetos ordenados.
5. **Objetos e personagens ordenados** (§1.4): cada objeto = sprite base com `tint = mul` + sprite emissivo logo em
   seguida com `tint = cinza(emissive)` (tela do CRT, cúpula e lâmpada do abajur, vidro da janela, luz do vão da porta).
   `composeObject(id, { layer: 'base' | 'emissive' })` devolve as duas texturas.
6. **Brilhos** (`layer: glow`): `blendMode = 'add'` por cima dos objetos.
7. **Lift**: retângulo aditivo da cor `add` sobre a área do escritório (`add` = 0 à noite).
8. **UI da cena** (anéis de seleção ficam no chão, item da camada 1; crachás, balões, ícones, "Zzz", texto do quadro)
   **sem luz nenhuma**, sempre legível.

A janela é composta já com as cores da faixa: `composeObject('wall-right-window', { lighting })` resolve os slots
`@sky.top`, `@sky.bottom`, `@star` (`night.200` ou céu) e `@moon` (`primary.100` ou céu). Previews: `scene-night.png`,
`scene-dusk.png` (17:30), `scene-dawn.png` (06:00), `scene-day.png`.

## 5. Personagens em camadas

### 5.1 Quadro, proporção e camadas

- **Quadro 24 × 40**, âncora (12, 39). Figura de pé com 27–31 px de altura e 14–18 px de largura (com o contorno);
  cabeça 12 × 12 (≈ 42 % da altura), mãos de 2 × 2, olhos de 1 × 2 (1 px quando piscam/fechados).
- **Ordem de composição** (`composePose`):
  `cabelo.under → acessório de costas.under (mochila na vista de frente) → item.under → corpo (pernas, tronco, braços)
  → acessório de pescoço (gravata, borboleta, cachecol, lenço de lead) → acessório de costas.over (vista de costas)
  → cabeça → rosto (barba, bigode, sardas) → cabelo.over → óculos e brinco → cabeça (boné, gorro, fone, faixa)
  → mochila (alça, vista de frente) → item.over → mãos de novo (seguram o item) → contorno`.
- **Contorno seletivo:** o compositor aplica 1 px de `neutral.950` em volta da **silhueta inteira** (vizinhança de 4),
  depois de todas as camadas. As linhas internas usam o degrau mais escuro do material (`clothShade`, `hairShade`,
  `skinLine`), e os braços ficam separados do tronco por 1 px de contorno. Nada de preto puro, sem dithering.
- **Cabelo e acessórios por vista de cabeça** (`front` = SE, `back` = NE), posicionados pela âncora `head` de cada pose:
  o número de desenhos de cabelo não cresce com os quadros.

### 5.2 Slots de cor

| Slot | Origem (receita) |
|---|---|
| `skin`, `skinShade`, `skinLight`, `skinLine`, `hand` | `skin.<tom>.base/shade/light/line` |
| `hair`, `hairShade`, `hairLight` | `hair.<cor>.base/shade/light` |
| `cloth`, `clothShade`, `clothLight` | `area.<área>.400 / .600 / .300` (visitante: `neutral.500 / .600 / .400`) |
| `lead`, `leadShade` | `area.<área>.600 / .700` (peça de lead; TechLead: blazer) |
| `pants`, `pantsShade` | `neutral.700/800`, `neutral.800/900` ou `neutral.600/700` (`pants` da receita) |
| `shoe`, `shoeLight`, `outline`, `eye`, `badgeGold` | `neutral.900`, `neutral.600`, `neutral.950`, `neutral.950`, `area.techlead.400` |
| Zonas do corpo: `vest`, `vestShade`, `neck`, `collarBack`, `waist`, `sleeve`, `sleeveShade`, `forearm`, `forearmShade` | A **roupa** (`outfits.json`) liga cada zona a um slot base; a **peça de lead** sobrepõe zonas |

### 5.3 Roupas, peças de lead, TechLead e visitante

- **Subs** (cor da área, sem detalhe extra): `tee` (camiseta, antebraço de pele), `longsleeve`, `hoodie` (gola de capuz),
  `shirt` (colarinho claro, cinto na cor da calça).
- **Lead** = roupa de sub + **peça em `.600`**: `vest` (colete: painéis da frente e costas), `cardigan` (colete +
  mangas), `scarf` (lenço `lead-scarf`). O crachá do lead tem **borda dourada** (`area.techlead.400`).
- **TechLead** (único): `techlead` = camisa ouro (`area.techlead.400`) + blazer `area.techlead.600`, barba prateada,
  **caneca própria** dourada (`mug-techlead`), sala própria com **abajur de chão** (o único) e mesa maior 2 × 2.
- **Visitante:** `visitor` (neutro `neutral.500/600`) com mochila, ou `visitor-coat` (casaco `night.700`); crachá
  "Visitante" em `neutral.300`.

### 5.4 Cabelo (13 estilos) e acessórios (14)

- **Estilos** (`hair.json`, com classe de silhueta): `crop` (curto · short), `sidepart` (repartido · swoop), `buzz`
  (raspado · flat), `afro` (black power · round-big), `curly` (cacheado · bumpy), `bob` (chanel · bob), `long` (longo
  liso · long), `ponytail` (rabo de cavalo · tail), `bun` (coque · top), `braids` (tranças · braids), `quiff` (topete ·
  tall-front), `wavy` (ondulado · medium-wavy), `bald` (careca com laterais · bald).
- **Acessórios** (`accessories.json`, camada · grupo exclusivo): óculos redondos e retos (eyewear · eyes), fone de ouvido
  (head · ears, silhueta), boné e gorro (head · hat, silhueta; incompatíveis com afro/coque/topete), faixa de cabelo
  (head · hat), gravata, gravata-borboleta, cachecol e lenço de lead (neck · neck), barba e bigode (face · face, na cor do
  cabelo), sardas (face · skin), brinco (eyewear · ears), mochila (back · back, silhueta).

### 5.5 Direções e espelho

- Desenhadas: **SE** (3/4 de frente, rosto para a direita) e **NE** (de costas). `animations.json → mirror` declara
  `SW → SE` e `NW → NE`: o motor usa a textura de SE/NE com `scale.x = −1` e `anchor.x = 0,5` (12/24), o que dá
  exatamente os mesmos pixels de `composeCharacterFrame(…, 'SW', …)` (teste "SW and NW are the mirror…").
- Assimetrias (lado do repartido, brinco, mochila) espelham junto, o que é aceitável a esta escala.

### 5.6 As 13 animações

| id | Postura | Quadros (por direção) | fps | Loop | Essencial | Eventos de som | Movimento reduzido |
|---|---|---:|---:|---|---|---|---|
| `idle` | de pé | 8 (3 poses: parado, respira, pisca) | 4 | sim | não | — | congela no quadro 0 |
| `walk` | de pé | 4 (contato, passagem, contato, passagem) | 8 | sim | **sim** | `footstep` no 0 (direito) e no 2 (esquerdo) | **2 quadros a 4 fps**, `footstep` em 0 e 1 |
| `sit` | sentado | 8 | 4 | sim | não | — | quadro 0 |
| `type` | sentado | 4 | 8 | sim | não | `keypress` em todos (8 teclas/s; o motor faz as rajadas e pausas de `sons.md`) | quadro 0, sem som de tecla por quadro |
| `read` | sentado | 4 | 2 | sim | não | `pageturn` no 3 (sem som hoje) | quadro 0 |
| `think` | sentado (padrão) ou de pé | 4 | 2 | sim | não | — | quadro 0 |
| `carry` | de pé | 4, com o relatório | 8 | sim | **sim** | `footstep` 0 e 2 | **2 quadros a 4 fps** |
| `handover` | de pé | 4 (aproxima, estende, segura, recolhe) | 4 | **não** | **sim** | `deliver` no 1 (som `entrega`) | toca normal |
| `celebrate` | de pé | 4 (agacha, sobe, alto, sobe) | 6 | sim | não | — | quadro 0 |
| `error` | sentado (padrão) ou de pé | 2 (mãos na cabeça) | 4 | sim | não | — | quadro 0 |
| `sleep` | sentado | 4 (cabeça sobre os braços) | 2 | sim | não | — | quadro 0 |
| `paused` | sentado (padrão) ou de pé | 1 (congelado) | 1 | não | não | — | — |
| `wave` | sentado (padrão) ou de pé | 2 (braço erguido acenando) | 4 | sim | não | — | quadro 0 (braço erguido) |

- **Sentadas** (`sit`, `type`, `read`, `think`, `sleep`, `paused`, `error`, `wave`) existem nas 4 direções; o layout
  usa **SW** (fileira de trás, rosto visível) e **NE** (fileira da frente, de costas, com a tela do CRT à vista).
- `frameInfo(anim, dir, frame, { posture, reducedMotion })` devolve pose, espelho, fps, loop, eventos e a contagem.
- Folhas: `animations-techlead.png`, `animations-lead-frontend.png`, `animations-frontend-ui.png` (13 × 4 × quadros a 4×).

### 5.7 Retrato

`composePortrait(nome)` = recorte 16 × 16 do `idle`/SE quadro 0, centrado na cabeça (`x = head.x − 2`,
`y = head.y − 2`): cabeça e ombros. Cabelos volumosos (afro, coque) perdem 1–3 px no topo, de propósito: o
enquadramento é igual para todos. Exibir a 2× ou 3×.

## 6. Receita dos 33 — `pixel/characters/recipes.json`

### 6.1 Regras (verificadas em `src/pixel/recipes.test.ts`)

- Entrada **explícita** por nome (`area`, `role`, `badgeLabel`, `skin`, `hairStyle`, `hairColor`, `outfit`,
  `leadPiece`, `accessories`, `pants`). Determinística, sem sorteio.
- Os 33 pares são todos diferentes; no time todo, cada par difere em ≥ 2 de {área, estilo, cor de cabelo, pele,
  acessórios}.
- **Na mesma área** (mesma cor de roupa) cada par difere em ≥ 2 de {estilo, cor de cabelo, pele, acessórios} **e** a
  silhueta da cabeça (classe do estilo + acessório de cabeça com silhueta) é diferente.
- Lead tem `leadPiece`; sub não tem; só o TechLead usa a roupa `techlead`.
- **Distância de pixels:** no quadro `idle`/SE composto, quaisquer 2 personagens diferem em **≥ N = 100 pixels**, e
  dois da mesma área em **≥ 150**. Justificativa: a silhueta opaca tem ≈ 400 px (TechLead: 403); 100 px ≈ ¼ da figura
  (só a troca da cor da roupa já muda ~90 px de tronco e braços); 150 px na mesma área exigem que a diferença venha de
  cabelo, pele e acessório, não da roupa. Medido: mínimo global **124** (`backend-async-integracoes × qa-performance-carga`),
  mínimo na mesma área **208** (`infra-iac-cloud × infra-cicd-observabilidade`).
- Diversidade: 7 tons de pele (nenhum com mais de 6 pessoas), 12 cores e 13 estilos de cabelo usados.

### 6.2 Visitantes (nome fora do time)

`visitorRecipe(nome)`: `h = FNV-1a 32 bits` sobre os bytes UTF-8 do nome (base `0x811c9dc5`, primo `0x01000193`).
Os índices saem por divisões sucessivas: `skin = h mod 7; h = ⌊h/7⌋; hairStyle = h mod 11; h = ⌊h/11⌋; hairColor = h mod 12;
h = ⌊h/12⌋; accessory = h mod 6 ("none", óculos redondos, óculos retos, barba, cachecol, bigode); h = ⌊h/6⌋;
extra = h mod 2 (mochila | casaco)`. Sempre roupa de visitante, crachá "Visitante". Segunda instância simultânea do
mesmo agente: mesmo personagem, `badgeLabelFor(nome, 2)` = rótulo + `·2`.

### 6.3 Revisão visual da distinção (contact sheet)

Conferido em `contact-sheet.png` (idle SE e NE, retrato e crachá a 4×). Cada área se lê pela cor da roupa; dentro dela,
o que separa cada um:

| Agente | Crachá | Cabelo (silhueta) | Cor | Pele | Acessórios | Roupa |
|---|---|---|---|---|---|---|
| **techlead** | | | | | | |
| `techlead` | TechLead | Repartido de lado (swoop) | silver | 4 (oliva) | Barba | techlead (ouro + blazer) |
| **frontend** | | | | | | |
| `lead-frontend` | Frontend | Coque (top) | auburn | 2 (clara) | Óculos redondos | longsleeve + cardigã |
| `frontend-ui` | UI | Black power (round-big) | black | 6 (marrom) | Brinco | tee |
| `frontend-performance-seo` | Perf/SEO | Curto (short) | brown | 3 (trigueira) | Fone de ouvido | hoodie |
| `frontend-cro-analytics` | CRO | Longo liso (long) | blonde | 1 (porcelana) | Sardas | shirt |
| **backend** | | | | | | |
| `lead-backend` | Backend | Raspado (flat) | black | 7 (retinta) | Barba | shirt + colete |
| `backend-api` | API | Rabo de cavalo (tail) | espresso | 4 (oliva) | Óculos retos | tee |
| `backend-dados-cache` | Cache | Cacheado curto (bumpy) | copper | 2 (clara) | Sardas | hoodie |
| `backend-async-integracoes` | Async | Careca com laterais (bald) | gray | 5 (morena) | Fone de ouvido | longsleeve |
| **dados** | | | | | | |
| `lead-dados` | Dados | Chanel (bob) | ink | 3 (trigueira) | — | shirt + lenço |
| `dados-modelagem` | Modelagem | Tranças (braids) | black | 6 (marrom) | Óculos redondos | longsleeve |
| `dados-pipelines` | Pipelines | Repartido de lado (swoop) | honey | 1 (porcelana) | Gravata-borboleta | shirt |
| `dados-warehouse-qualidade` | Warehouse | Curto (short) + boné | chestnut | 4 (oliva) | Boné | tee |
| **infra** | | | | | | |
| `lead-infra` | Infra | Ondulado médio (medium-wavy) | brown | 5 (morena) | Brinco | longsleeve + colete |
| `infra-iac-cloud` | IaC/Cloud | Raspado (flat) + gorro | blonde | 2 (clara) | Gorro | hoodie |
| `infra-kubernetes-escala` | K8s | Black power (round-big) | espresso | 7 (retinta) | Óculos retos | tee |
| `infra-cicd-observabilidade` | CI/CD | Topete (tall-front) | black | 3 (trigueira) | Bigode | shirt |
| **design** | | | | | | |
| `lead-design` | Design | Chanel (bob) | platinum | 1 (porcelana) | Óculos redondos | longsleeve + cardigã |
| `design-marca-artes` | Marca | Coque (top) | black | 6 (marrom) | Brinco | tee |
| `design-icones-fontes` | Ícones | Cacheado curto (bumpy) + fone | chestnut | 4 (oliva) | Fone de ouvido | hoodie |
| `design-ux-ui` | UX/UI | Rabo de cavalo (tail) | auburn | 2 (clara) | Faixa de cabelo | shirt |
| **qa** | | | | | | |
| `lead-qa` | QA | Curto (short) | gray | 6 (marrom) | Óculos retos, bigode | shirt + colete |
| `qa-unit-integracao` | Unit | Longo liso (long) | black | 3 (trigueira) | — | tee |
| `qa-e2e-visual-a11y` | E2E/A11y | Ondulado médio (medium-wavy) | copper | 1 (porcelana) | Óculos redondos | longsleeve |
| `qa-performance-carga` | Carga | Raspado (flat) + fone | black | 5 (morena) | Fone de ouvido | hoodie |
| **seguranca** | | | | | | |
| `lead-seguranca` | Segurança | Repartido de lado (swoop) | black | 4 (oliva) | Gravata | shirt + colete |
| `seguranca-codigo` | Código | Tranças (braids) + gorro | espresso | 7 (retinta) | Gorro | hoodie |
| `seguranca-auth-dados` | Auth | Curto (short) | blonde | 2 (clara) | Óculos retos | longsleeve |
| `seguranca-infra-supplychain` | Supply | Coque (top) | chestnut | 5 (morena) | Brinco | tee |
| **mobile** | | | | | | |
| `lead-mobile` | Mobile | Black power (round-big) | brown | 3 (trigueira) | Brinco | longsleeve + cardigã |
| `mobile-app` | App | Topete (tall-front) | copper | 1 (porcelana) | Sardas | tee |
| `mobile-dados-offline` | Offline | Longo liso (long) | ink | 6 (marrom) | Óculos redondos | shirt |
| `mobile-release-eas` | Release | Raspado (flat) + boné | espresso | 4 (oliva) | Boné | hoodie |

Pontos de atenção da revisão: `lead-dados` (lenço) tem a peça de lead mais discreta das oito, mas a borda dourada do
crachá e o chanel preto-azulado o separam dos subs; olive (`qa`) é a cor de roupa mais escura, por isso o QA recebeu
cabelos de contraste (grisalho, acobreado, preto longo).

## 7. Móveis e cenário — `pixel/objects/*.json`

Gerados por `scripts/pixel/gen-objects.ts` a partir de primitivas isométricas exatas (`scripts/pixel/iso-draw.ts`:
caixa com faces de topo, SW e SE amostradas no centro do pixel → bordas em degrau 2:1 perfeito) + detalhes desenhados no
script (abajur, folhas, caneca). O JSON é versionado; não edite à mão. Catálogo: `objects.png`.

| Objeto | Pegada | Faces · estados | Partes / luz / interações |
|---|---|---|---|
| `floor-wood` | 1 × 1 | `a`, `b`, `c` (tábuas ao longo de x, emendas defasadas) | piso |
| `floor-carpet` | 1 × 1 | `a` (sala do TechLead) | piso |
| `rug-techlead`, `rug-visitors` | 4 × 3, 5 × 4 | decalques de piso | piso |
| `wall-left` / `wall-right` | 1 × 1 | `plain`, `end` (fecha a ponta) | parede |
| `wall-right-window` | 1 × 1 (par de segmentos) | `stars-left/right`, `moon-left/right`; vidro emissivo com slots de céu | poça `window` |
| `door` | 1 × 1 (parede esquerda) | `closed`, `open` (vão escuro com luz quente) | `use` |
| `wall-corner` | — | `plain` | parede |
| `desk` | 2 × 1 | `SW` (pessoa olha para SW: painéis fechados), `NE` (vão das pernas na face visível) | — |
| `desk-techlead` | 2 × 2 | `SW` | — |
| `chair` | 1 × 1 | `SW`, `NE`, `SE` | `seat` (−0,3) + `back` (−0,4 / +0,4); `seat` |
| `crt` | 1 × 1, elevação 10 | `SW` (tela à vista), `NE` (traseira), `SE`; `off`, `on`, `code` (4 quadros, 4 fps, linhas rolando), `error` | brilho `crt` |
| `keyboard` | 1 × 1, elevação 10 | `SW`, `NE`, `SE` (lado de quem digita) | — |
| `desk-lamp` | 1 × 1, elevação 10 | `on`, `off` (cúpula emissiva) | poça + brilho `lamp` |
| `floor-lamp` | 1 × 1 | `on`, `off` (só TechLead) | poça + brilho `lamp` |
| `bookshelf` | 1 × 2 (parede esquerda) | `SE` · `a`, `b` (livros gerados) | — |
| `bookshelf-wide` | 2 × 1 (parede direita) | `SW` · `a`, `b` | — |
| `sofa` | 1 × 1 por peça | `SW`, `NE` · `left`, `mid`, `right` | `seat` + `back`; `seat` |
| `armchair` | 1 × 1 | `SW` (sala do TechLead) | `seat` |
| `coffee-table`, `side-table` | 2 × 1, 1 × 1 | — | — |
| `board` | 2 × 1 | `SW`; **quadro de pé, frontal** | `content` (RF-11) |
| `plant-tall`, `plant-bush`, `plant-desk` | 1 × 1 (a última na mesa) | — | — |
| `water-cooler`, `coffee-station` | 1 × 1 | — | — |
| `mug`, `mug-techlead`, `papers` | 1 × 1 na mesa | — | — |

**Quadro (RF-11):** área de conteúdo `content = { x: −23, y: −40, width: 62, height: 33, lines: 3, maxChars: 12,
color: neutral.200 }` relativa à âncora do objeto. O motor escreve a onda e as tarefas com `renderPixelText` (11 px por
linha, 3 linhas, até 12 caracteres; truncar com "…"). O quadro é desenhado **de frente para a tela** (de pé, encostado na
parede direita) porque um texto de 5 px inclinado em 2:1 vira escada ilegível.

## 8. Layout padrão — `pixel/layout/office-default.json`

Gerado por `scripts/pixel/gen-layout.ts`. Grid **28 × 27**.

- **Piso:** um caractere por tile (`a`/`b`/`c` madeira, `t` carpete). **Paredes:** `walls.left[y]` e `walls.right[x]`
  (`objeto:estado`), canto em (0, 0). Janelas em pares nos x 1–2, 3–4 (sala do TechLead), 13–14, 21–22, 25–26.
- **Sala do TechLead** (x 0–9, y 0–7, carpete): mesa 2 × 2 em (3, 3), cadeira em (4, 2) olhando para SW, CRT, teclado,
  abajur de mesa, caneca dourada, papéis, estante na parede esquerda, estante larga, poltrona, **abajur de chão** (8, 0),
  plantas e tapete.
- **8 ilhas** de 4 mesas (uma por área: lead + 3 subs), 4 × 4 tiles cada, em x ∈ {2, 9, 16, 23} × y ∈ {10, 17}:
  fileira 1 frontend, backend, dados, infra; fileira 2 design, qa, segurança, mobile. Em cada ilha (coordenadas locais):
  mesas `a` (0–1, 1) e `b` (2–3, 1) com assentos (1, 0) e (3, 0) olhando para **SW**; mesas `c` (0–1, 2) e `d`
  (2–3, 2) com assentos (0, 3) e (2, 3) olhando para **NE**. Lead na mesa `a`. Dois abajures por ilha (mesas `a` e `d`).
- **Assentos:** `seats[agente] = { x, y, dir, chair, desk, crt }` para os 33.
- **Entregas:** `deliver[lead] = (ilha.x, ilha.y)` olhando para SE (ao lado da cadeira do lead): o sub vai até lá e
  entrega. `deliver.techlead = (6, 2)` olhando para NW: os leads entregam ao TechLead.
- **Porta:** `(0, 23)` na parede esquerda, olhando para SE; `outside = (−1, 23)` (o motor surge ali com a porta `open`).
- **Visitantes:** 6 assentos em dois sofás de 3 lugares (y 22 olhando SW e y 24 olhando NE) com mesa de centro, abajur
  na mesinha lateral, tapete, e 6 pontos de espera para o excedente.
- **Grade andável** (`walkable`): `.` andável, `#` bloqueado, `s` assento (só como destino), `D` porta. **Regra de
  bloqueio:** todo objeto `blocking` sem `parent` bloqueia toda a pegada; objetos de categoria `seat` viram `s`;
  decalques de piso, paredes e itens de mesa não bloqueiam. Teste: a máscara bate com a derivada das pegadas.
- **Caminhos (teste BFS, vizinhança de 4):** da porta a todos os 33 assentos, aos 9 pontos de entrega, aos 6 assentos e
  6 pontos de espera de visitantes, todos com custo finito; cada assento tem vizinho andável ligado à porta (logo, toda
  mesa alcança toda outra).

## 9. UI da cena — `pixel/ui/*.json`

Nada da UI recebe luz (é desenhada depois da etapa 7 de §4.3).

### 9.1 Balões (`balloons.json`)

- **Uma linha**, até **28 caracteres** (texto e truncamento são do `design-ux-ui`). Placa `neutral.950`, borda 1 px
  `neutral.600`, texto `neutral.100` na fonte pixel (contraste 14,8:1).
- **9-slice:** `nine.rows` é a caixa mínima e `slice = [esq, topo, dir, base]` as bordas fixas; a linha e a coluna do meio
  esticam. Cantos chanfrados (fala e estado) ou arredondados (pensamento).
- **Padding** (borda da caixa → conteúdo): fala `[3, 1, 3, 1]`, pensamento `[4, 1, 4, 1]`, estado `[2, 2, 2, 2]`.
  Conteúdo da fala: ícone de estado 9 × 9 + 3 px + texto (11 px de altura) → caixa de **13 px** + ponta = **15 px**.
- **Largura:** `pl + ícone + 3 + largura do texto + pr`. "Editando page.tsx" = 93 px; "Delegando ao frontend-ui" = 128 px;
  o pior caso de 28 caracteres ("m" × 28, 167 px de texto) = 185 px. `maxContentWidth = 168`.
- **Ponta:** 3 linhas centradas embaixo (pensamento: duas bolinhas para a esquerda). **Âncora do balão = ponta da cauda**;
  o motor a coloca `gapAboveHead` (2 px) acima do topo do crachá, que fica acima da cabeça.
- `status`: só o ícone, placa 13 × 13. `thought` sem texto mostra as reticências animadas (`thinkingDots`, 3 quadros a
  3 fps; decorativo).

### 9.2 Ícones de estado em pixel (`status-icons.json`)

- **8 ícones de 9 × 9**, traço de 1–2 px, distinguíveis só pela forma, nas cores `status.<id>.400` (preenchimento),
  `.300` (luz), `.600` (sombra). Mesmas metáforas dos SVGs (`icones.md`): teclado, balão com reticências, xícara com
  vapor, duas barras, quadrado, triângulo com exclamação, folha com visto, sino tocando.
- `needs-you`: **2 quadros** (com halo / sem halo) a 1,25 fps; o motor aplica alfa **100 % → 60 %** (`NEEDS_YOU_PULSE`,
  ciclo de 1,6 s, guia §8). Com movimento reduzido: quadro do halo fixo (`reducedFrame = 0`), sem pulso.
- Preview: `status-icons.png` (1× a 4× e dentro dos balões).

### 9.3 Crachá (`scene-ui.json → badge`)

- Placa de **15 px** de altura (contorno `neutral.950` + borda + 11 px de texto), largura = texto + 8 px. Texto
  `neutral.950` sobre `area.<área>.400` (chip sólido, ≥ 5:1 pelo guia §5.5).
- **Lead:** borda interna `area.techlead.400` (dourada). **TechLead:** placa `area.techlead.400` com borda
  `primary.100`. **Visitante:** placa `neutral.300`, texto "Visitante".
- Âncora no centro da base; o motor coloca 1 px acima do topo opaco do quadro do personagem
  (`opaqueBounds(frame).y`, que inclui cabelo e chapéu).

### 9.4 Seleção, "Zzz", reticências

- **Anel de seleção/foco** (`composeSelectionRing`): elipse 2:1 de raio 13 px (29 × 16), anel de 2 px `primary.300` com
  contorno `neutral.950`, desenhado no chão sob o personagem. Contraste contra os pisos: ≥ 5,9:1 (teste: ≥ 3:1 com
  `neutral.800/900`, `primary.800/900/950`).
- **"Zzz"** (`composeZzz`, 2 quadros a 2 fps, decorativo) acima de quem dorme; **"…"** do pensamento no balão de
  pensamento.

### 9.5 Fachada do prédio (`building.json`)

- Desenho frontal (não isométrico) para o cabeçalho da tela "prédio": **módulo de andar 26 × 22** (tijolos, uma janela
  14 × 15 com peitoril em (6, 4)) que repete na horizontal e na vertical, cornija de 6 px, térreo de 24 px com porta e
  **letreiro opcional com o símbolo** (copiado pixel a pixel de `logos/source/symbol.json`).
- **Janela por sessão**, 4 estados do contrato: `off` (vidro noturno com reflexo), `active` (acesa, quente, com abajur
  e mesa em silhueta), `needs-you` (acesa + sinal rosa `status.needs-you.400`, 2 quadros a 1,25 fps; reduzido: quadro 0),
  `ended` (acesa fraca, âmbar escuro). `composeBuilding({ windows, columns, floors, sign })`. Preview: `building.png`.

## 10. Fonte pixel `Escritorio Pixel` — `pixel/font/escritorio-pixel.json`

- **Métricas (guia §6.1):** célula de 11 linhas — 0–1 acentos das maiúsculas, 2–8 versal (**7**), 4–8 altura-x (**5**),
  linha de base abaixo da 8, 9–10 descendente (**2**); **entrelinha 11**; 1 px entre letras; largura proporcional
  (1 px no `i`, 5 px no `M`).
- **Forma:** meia resolução do lettering do logo: traço de 1 px, cantos externos chanfrados nas letras com 4+ px, "a" de
  dois andares, "g" de um andar, "0" com ponto (≠ "O"), "1" com bandeira e pé (≠ "l", que tem cauda, ≠ "I", com serifas).
- **Conjunto:** ASCII imprimível (95) + `ı`, NBSP, `… — – “ ” ‘ ’ º ª · • × ← → ↑ ↓` + 44 acentuadas (todas do PT-BR,
  maiúsculas e minúsculas, mais `ä ö ñ è ì ò ù î û` e maiúsculas). 113 glifos-base + 44 compostos = **157 caracteres**.
- **Acentos como componentes:** `composites[ch] = { base, mark, position }` com marcas `acute`, `grave`, `circumflex`,
  `tilde` (2 px, como no logo), `diaeresis`, `cedilla`. Posição `high` (linhas 0–1, sobre maiúsculas), `low` (1–2,
  sobre minúsculas, com 1 px de folga) e `below` (9–10). `í` usa o `ı` sem pingo.
- **Reserva:** caixa 5 × 7 vazada (`fallback`), usada para caractere ausente **e** para controles C0/C1, bidi
  (U+061C, U+200E–U+200F, U+202A–U+202E, U+2066–U+2069), zero-width, separadores de linha, BOM e marcas combinantes
  soltas. O texto passa por NFC antes. Nada disso é desenhado como tal.
- **Kerning** opcional: −1 em `Ta Te To Tu Ty Ya Ye Yo Va Ve Vo r. r, f. LT LY`.
- `"…"` é **um glifo** de 5 px (três pontos de 1 px separados por 1 px; o guia fala em "glifo de 3 px": a 1 px de
  traço os três pontos precisam de 5 colunas — registrado como desvio).
- Compilada em TTF/WOFF2 (`fonts/escritorio-pixel/`, `tipografia.md`). Specimen: `font-specimen.png`.

## 11. Orçamento de desempenho (RNF-04)

Medido com `pnpm --filter @escritorio/brand-assets pixel:bench` (Node 24, Windows 11):

| Medida | Valor |
|---|---|
| Quadros únicos por personagem (SE + NE desenhados; o resto é espelho) | **72** |
| Quadros de personagem compostos para os 33 | 2.376 (+ 2.376 espelhos, que o motor não precisa gerar) |
| Tempo: 33 agentes × todos os quadros + espelho | **164 ms** |
| Pixels de personagem | 2.280.960 px ≈ 8,7 MiB RGBA |
| Atlas dos personagens | **1 página 2048 × 2048** (54 % ocupada; sem padding — use 1 px de borda e ainda cabe) |
| Sprites de objeto (faces × estados × quadros × partes × base/emissivo) | 166 · 0,6 MiB |
| Tempo: todos os objetos | 7 ms |
| **Tempo total** (personagens + objetos) | **171 ms** (meta < 1 s) |
| Fontes de luz no layout padrão | 81 (29 poças, 52 brilhos; inclui os 10 segmentos de janela), todas sprites aditivos num único lote |
| Objetos no layout padrão | 208 |

**O que o motor deve fazer:**
- **Cache de texturas**: compor cada (agente, direção desenhada, pose) **uma vez** e guardar num atlas (`composeAllFrames`
  lista o conjunto; `usedPoses()` dá os 72 ids). Espelho por `scale.x = −1`, não por textura nova.
- Objetos: uma textura por (objeto, face, estado, quadro, parte, base/emissivo); 166 no total. O CRT `code` tem
  4 quadros: anime por troca de textura, sem recompor.
- Sprites por quadro de jogo: ~280 (floor 756 tiles devem ir para **uma** textura de piso pré-renderizada por cena, ou
  um `ParticleContainer`/`Mesh`), 208 objetos (+ partes e emissivos ≈ 330), 33 personagens, ~81 luzes, UI ≈ 33 crachás
  + balões visíveis. Tudo em poucos atlas → poucos *draw calls*.
- Luz: troca de faixa = trocar `tint` e alternar estados dos abajures. Não recompor nada.
- Movimento reduzido: `frameInfo(…, { reducedMotion: true })` já devolve os 2 quadros de `walk`/`carry` e congela as
  decorativas; CRT parado no quadro 0 (`code` sem rolagem) e `needs-you` sem pulso.
- Texto pixel (balões, crachás, quadro): `renderPixelText` é barato (≈ µs), mas cacheie por texto.

## 12. API do compositor — `@escritorio/brand-assets/pixel`

Puro e determinístico: sem DOM, sem `node:*`, sem dependências de runtime (regra `no-restricted-imports` e
`no-restricted-globals` do ESLint em `src/**`). Os JSON são importados como módulos.

| Função | Retorno | Notas |
|---|---|---|
| `recipeFor(nome)` | `Recipe` | Explícita para os 33; `visitorRecipe` (FNV-1a) para o resto |
| `badgeLabelFor(nome, instância = 1)` | `string` | `"UI·2"` na segunda instância |
| `frameInfo(anim, dir, quadro, { posture?, reducedMotion? })` | `FrameInfo` | pose, espelho, fps, loop, essencial, eventos, nº de quadros |
| `composeCharacterFrame(nome, anim, dir, quadro, opts?)` | `CharacterFrame` (`PixelImage` + `points.headTop`, `headCenterX`) | RGBA 24 × 40, âncora nos pés; cache interno por pose |
| `composePortrait(nome)` | `PixelImage` 16 × 16 | |
| `composeAllFrames(nome)` / `usedPoses()` | quadros únicos | para montar o atlas |
| `composeObject(id, { face?, state?, frame?, part?, layer?, lighting? })` | `PixelImage` | âncora = vértice de cima da pegada; `layer: 'base' | 'emissive' | 'all'` |
| `objectParts(id, face, state)` / `objectDef(id)` / `objectIds()` | metadados | partes com `depthBias`, luzes, interações, `content` |
| `renderPixelText(texto, { color? })` / `measurePixelText(texto)` / `pixelGlyphs(texto)` | imagem 11 px de altura / `{ width, height, glyphs }` | reserva para ausente, controle e bidi |
| `composeBalloon(tipo, { text?, status?, frame? })` | `PixelImage` (âncora na ponta) | `speech`, `thought`, `status` |
| `composeStatusIcon(estado, quadro, { reducedMotion? })` · `NEEDS_YOU_PULSE` | 9 × 9 | |
| `composeBadge(nome, instância?)` · `composeSelectionRing()` · `composeZzz(quadro)` | UI da cena | |
| `composeBuilding({ windows, columns?, floors?, frame?, sign? })` · `composeBuildingWindow(estado, quadro)` | fachada | |
| `lightingAt(minuto | 'auto' | 'night' | 'day', minuto?)` | `LightingState` (faixa + `mulRgb`, `addRgb`) | `lightAt`, `windowSlots`, `bandById` |
| `isoToScreen(x, y, z?)` · `screenToIso(sx, sy)` · `screenToTile` · `depthKey` · `snap` | geometria | §1 |
| `composeScene({ lighting, actors?, states?, overlays?, objectFrame?, zoom?, layout? })` | cena inteira | referência do pipeline (previews e testes; o motor real é o PixiJS) |
| Tipos | `AnimId`, `Dir`, `DrawnDir`, `AreaId`, `StatusId`, `Posture`, `Role`, `Recipe`, `PixelImage`, `LayoutFile`… | ids do contrato |

## 13. Como estender

- **Novo acessório:** adicione a entrada em `pixel/characters/accessories.json` (camada, grupo, `silhouette`, legenda com
  slots ou cores da paleta da cena, desenho por vista `front`/`back` relativo à âncora da camada). Use-o numa receita.
  Rode `pnpm --filter @escritorio/brand-assets pixel:generate` (atualiza a paleta se usar cor nova), `pixel:validate`,
  `test` e `pixel:preview`; confira o `contact-sheet.png`.
- **Novo estilo de cabelo:** entrada em `hair.json` com `silhouette` (classe usada pela regra de unicidade), `front` e
  `back` (`under` atrás do corpo, `over` por cima). Coordenadas relativas à cabeça 12 × 12; o contorno é automático.
- **Nova pose/animação:** pose em `body-parts.json` (pernas, tronco e traços dos braços `ombro → cotovelo → mão`, `dy`
  para pulo/balanço, item na mão), `node scripts/pixel/gen-body.ts`, e a animação em `animations.json` (mesmo número de
  quadros em SE e NE, eventos dentro do comprimento). Ids de animação são do contrato: animação nova pede acordo com o
  frontend e o `design-ux-ui`.
- **Novo móvel:** função em `scripts/pixel/gen-objects.ts` com `box`/`topFace`/`swFace`/`seFace` (e `stamp` para
  detalhes), pegada quadrada ou ≤ 2 tiles, partes com `depthBias` se alguém senta, `lights`/`interactions` se precisar;
  coloque-o em `gen-layout.ts`. Rode `pixel:generate`; o teste de ordenação acusa qualquer conflito com tiles andáveis.
- **Nova cor:** só da marca (`palette/palette.json`) para o cenário; o gerador copia o token. Rampas só da cena ficam em
  `gen-palette.ts`. O total tem de continuar ≤ 176 e o cenário ≤ 64 (testes).

## 14. Fontes, licenças e ferramentas

| Item | Origem | Licença |
|---|---|---|
| Personagens, objetos, layout, UI, ícones de estado em pixel, fachada | Desenhados pelo `design-icones-fontes` como dados e por script próprio | Próprios do projeto |
| Símbolo no letreiro da fachada | Cópia de `logos/source/symbol.json` (rodada 1) | Próprio do projeto |
| Fonte `Escritorio Pixel` | Desenhada como dados (`gen-font.ts`), compilada com fontTools | OFL-1.1, autoria do projeto, sem nome reservado |
| Previews PNG | `scripts/preview-pixel.ts` com o próprio compositor + `pngjs` (MIT, dev) | Material de revisão |

Nenhuma imagem de terceiros, nenhuma imagem gerada por IA, Figma e Canva não usados.
