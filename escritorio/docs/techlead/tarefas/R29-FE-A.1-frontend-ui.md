# Tarefa R29-FE-A.1 — Kit de pixel e tokens: área Vídeo, 4 personagens novos, sala de Vídeo e "zzz"
Para: frontend-ui | De: lead-frontend #1 | Onda: R29 | Tipo: IMPLEMENTACAO

Leia antes, inteiro: `docs/techlead/tarefas/R29-FE-A._regras-subs.md` (regras, proibições, verificação, entrega).

## Contexto
O escritório pixel-art do Abajur passa a mostrar **sempre os 37 agentes** do catálogo, cada um na sua mesa. O catálogo
(`packages/contracts/src/agents.ts`) já tem a área `video` e 4 agentes novos. O kit de pixel art (`packages/brand-assets`)
e os tokens (`packages/design-tokens`) ainda conhecem 9 áreas e 33 agentes: hoje o `apps/web` nem compila porque o
`AreaId` do kit não tem `video`. Esta frente leva o catálogo novo ao kit, desenha os 4 personagens de vídeo, cria a sala
de Vídeo no layout e melhora o "zzz" de quem dorme. O motor (`packages/office-engine`) e o web consomem os dados do kit
direto (JSON importado), sem mudança de API: eles mudam em paralelo, noutras frentes.

Contrato do kit, leia antes de mexer: `docs/design/pixel-art.md` (§3 paleta, §5 personagens, §6 receitas, §7 móveis,
§8 layout, §9.4 "Zzz", §11 orçamento, §13 "Como estender"). README do pacote: `packages/brand-assets/README.md`.

## Objetivo
O kit e os tokens suportam o time de 37 com a área `video` (cor, ícone, personagens), a sala de Vídeo no layout padrão e
um "zzz" flutuante, com todos os testes e previews regenerados.

## Entregáveis, NESTA ORDEM de prioridade (as outras frentes dependem do P1)

### P1 — desbloqueia o web e o motor (faça primeiro, nesta ordem)
1. **`AREA_IDS` com `video`** (no fim da lista, depois de `mobile`, a mesma ordem do `AGENT_AREAS` dos contratos) em
   `packages/brand-assets/src/index.ts`, `packages/brand-assets/src/pixel/types.ts` e
   `packages/design-tokens/src/index.ts`, e em todo enum de área do `pixel/schema.json` e dos scripts
   (`scripts/pixel/gen-palette.ts`, `scripts/preview-pixel.ts`, `scripts/render-previews.ts`…). `grep` por `'mobile'`.
2. **Cor da área `video`** na paleta da marca: entrada nova em `AREAS` de `scripts/lib/palette-spec.ts` (hue, chroma,
   lShift e descrição em PT-BR, ex.: "Vídeo: …"). Escolha por busca, como as outras áreas (maximize o menor ΔE OKLab
   contra as 9 áreas, em visão normal e nas simulações de daltonismo do `cvdReport`); o teste exige ≥ 0,08 entre os tons
   400 de todas as áreas. Evite confundir com as cores de estado (erro é vermelho-telha, precisa de você é rosa).
   Regenere com `pnpm --filter @escritorio/brand-assets palette` (`palette/palette.json` + `palette-analysis.json`).
3. **design-tokens**: `pnpm --filter @escritorio/design-tokens sync:palette`; acrescente a área `video` em todo lugar de
   `tokens.json` onde as 9 áreas aparecem (cores de área, `semantic.color.chart.area.*`, chips, o que existir); os pares
   de contraste novos em `contrast-pairs.json` (texto do chip sobre a placa da área etc.), passando nas metas;
   `pnpm --filter @escritorio/design-tokens build` (regera `generated/**`). Testes do pacote verdes (freshness,
   contraste, tokens, paleta, valores). **Liste no relatório** os nomes exatos dos tokens, variáveis CSS e classes
   Tailwind da área `video` (o R29-FE-B usa no `area-chip`, nas métricas e na legenda). Pedido dele
   (`docs/techlead/pedidos/R29-FE-B.md`, FA-5): as classes seguem o padrão das outras áreas, ou seja
   `area-video-soft-*`, `area-video-solid-*` e `chart-area-video`; e o ícone `area-video` em `ICONS`
   (`packages/brand-assets/src/icons.ts`), que alimenta o `AreaChip` e o `areaLabel` (item 9 abaixo).
4. **Receitas dos 4 novos** em `pixel/characters/recipes.json`, nomes exatos `lead-video`, `video-editor`,
   `video-finalizador`, `video-motion-designer`, receita explícita (pele, cabelo, cor, roupa, peça de lead para o lead,
   acessórios, calça). Crachás (≤ 10 caracteres): `lead-video` "Vídeo", `video-editor` "Editor", `video-finalizador`
   "FFmpeg", `video-motion-designer` "Motion" (atualize a tabela `BADGES` do teste). **Cara de vídeo, cada um
   trabalhado**: crie acessórios novos em `pixel/characters/accessories.json` (vistas `front`/`back`, camada, grupo,
   `silhouette`, `incompatibleHair` quando cabível). Sugestão (a escolha final é sua, desde que leia bem a 2×):
   - `lead-video` (o videomaker e diretor): boina de diretor (`beret`) + peça de lead (lenço ou colete);
   - `video-editor` (Editor e Roteirista): fone com microfone (`headset`) ou lápis atrás da orelha;
   - `video-finalizador` (FFmpeg, mixagem, loudness): fone de estúdio grande (`studio-headphones`), diferente do
     `headphones` atual;
   - `video-motion-designer`: algo de ilustrador (gorro, caneta/stylus atrás da orelha, óculos de armação colorida).
   Todas as regras de `src/pixel/recipes.test.ts` valem (distância ≥ 100 px no time, ≥ 150 px na mesma área, silhueta de
   cabeça única na área, ≥ 2 traços diferentes, grupos exclusivos, diversidade de pele: nenhum tom com mais de 6
   pessoas, sem `#000000`/`#ffffff`, cor de área só na roupa). Os testes que fixavam 33 passam a esperar 37, com o
   motivo no relatório.
5. **Sala de Vídeo no layout** (`scripts/pixel/gen-layout.ts` → `pnpm --filter @escritorio/brand-assets pixel:generate`):
   - uma ilha de 4 mesas da área `video` no mesmo arranjo das outras (mesas `a`/`b`/`c`/`d`, lead na `a`), com
     `seats` para os 4 nomes, `islands.video` e `deliver['lead-video']` (ao lado da cadeira do lead, olhando para SE);
     o motor descobre a ilha pelo `islands` (zona de 4 × 4 tiles a partir de `x, y`) e o assento pelo nome;
   - lugar: a frente direita do escritório está vazia (linhas 21–26, `x ≥ 9`, hoje só com vasos de planta). Uma ilha
     com `y = 22` cabe sem crescer a grade; o corredor da linha 21 fica livre. Mova os vasos que atrapalharem;
   - **mantenha a grade 28 × 27** (a 2× em 1080p o escritório inteiro cabe com `W + H ≤ 57`, `pixel-art.md` §2). Se for
     impossível, explique e ajuste o mínimo;
   - a grade andável, o BFS da porta a todos os assentos, entregas e lugares de visitante, e a regra de ordenação por
     profundidade (pegadas quadradas ou ≤ 2 tiles) continuam passando (`src/pixel/layout.test.ts`; os "33 assentos"
     viram 37).

### P2 — a sala com cara de estúdio e o "zzz"
6. **Objetos de vídeo** em `scripts/pixel/gen-objects.ts` (primitivas de `scripts/pixel/iso-draw.ts`, no estilo do kit):
   2 ou 3 entre luz de estúdio (softbox no tripé; categoria `lamp` com `lights[]` de poça e brilho, como o `floor-lamp`,
   para iluminar a sala), câmera no tripé, mesa de som, monitor de edição largo no suporte. Pegada 1 × 1 ou 2 × 1,
   bloqueando, cores do cenário já existentes (o cenário tem teto de 64 cores da marca). Dê à sala uma identidade de
   "sala": um tapete-decalque de estúdio ou uma variante de piso (escura, acústica) só na área da sala. Itens de mesa de
   vídeo nas mesas da ilha (claquete, mesa digitalizadora) são bem-vindos no lugar da caneca/papéis.
7. **"Zzz" flutuante** (`scripts/pixel/gen-ui.ts` → `pixel/ui/scene-ui.json`): quadro 0 = um "z" pequeno e parado (é o
   que aparece com movimento reduzido); depois 3 a 4 quadros com os "z" subindo e crescendo, em laço, a 2–3 fps. Todos os
   quadros do mesmo tamanho; mantenha o contrato do `composeZzz(frame)` (âncora no canto inferior esquerdo); cores
   `neutral.*` da marca. Confira a pose `sleep` (`sleep.a`/`sleep.b`, cabeça sobre os braços) nas vistas SW (fileira de
   trás) e NE (fileira da frente) a 2×: só redesenhe se não ler bem.
8. **Orçamento da paleta indexada**: `pixel/palette.json` tem 159 de 160 cores. As rampas da roupa de `video` (300, 400,
   600, 700) estouram o teto. Suba o teto o mínimo necessário (schema, teste e `pixel-art.md` §3, com a justificativa:
   o motor usa atlas RGBA, o teto é de projeto) ou corte cores sem uso; o cenário continua ≤ 64.
9. **Ícone `area-video`** (`src/icons.ts` → `pnpm --filter @escritorio/brand-assets icons:build`: SVG, sprite e
   preview), no mesmo traço dos 9 ícones de área (claquete ou câmera). `svg:check` e `src/fonts-icons.test.ts` verdes.

### P3 — previews, evidências e documentação
10. **Previews** (`scripts/preview-pixel.ts` → `pixel:preview`, regrava `docs/design/previews/pixel/*.png`): no plano da
    cena, **acrescente** os 4 de vídeo na sala nova (pelo menos 1 dormindo com "zzz" e 1 digitando) sem embaralhar o
    plano dos outros 33 (o lead espelha esse plano no teste visual do motor, `packages/office-engine/test/visual/plan.ts`;
    se o layout mexer em posições existentes, diga quais). Contact sheet com os 37.
11. **Evidências** em `docs/qa/evidencias/r29/escritorio/` (PNG pelo compositor, `composeScene`; um script pequeno ou
    uma opção no `preview-pixel.ts`): (a) close da sala de Vídeo a 3–4×; (b) um agente dormindo com "zzz" a 4×, nas
    duas vistas; (c) o escritório cheio à noite com os 37, a maioria dormindo e uns 5 trabalhando (a realidade do R29);
    (d) a folha de contato dos 4 novos (idle SE/NE, retrato, crachá). Nomes de arquivo descritivos.
12. **Docs**: `docs/design/pixel-art.md` com changelog 1.1 (R29: 37 agentes, área vídeo, sala de Vídeo, "zzz", teto da
    paleta, objetos novos) e as tabelas que mudaram (§6.3 com os 4 novos, §7, §8, §11); README do pacote com as contagens.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/brand-assets typecheck`, `lint` e `test -- --maxWorkers=4` passam.
- [ ] `pnpm --filter @escritorio/design-tokens typecheck`, `lint` e `test -- --maxWorkers=4` passam.
- [ ] `pnpm --filter @escritorio/brand-assets pixel:validate` e `svg:check` passam.
- [ ] `recipeFor('video-editor')` etc. devolvem as receitas novas (não o visitante); `composeCharacterFrame` dos 37 sem erro.
- [ ] `layoutData.seats` tem os 37 nomes do catálogo; `islands.video` e `deliver['lead-video']` existem; grade 28 × 27.
- [ ] `pixel:bench` roda: personagens dos 37 + objetos com tempo total registrado no relatório (meta < 1 s) e o atlas
      de personagens ainda em 1 página 2048².
- [ ] PNGs de evidência (a)–(d) gravados e listados no relatório; previews regenerados.
- [ ] Nenhum arquivo fora do escopo alterado (`git status --short` no relatório, filtrado pelos seus caminhos).

## Escopo de arquivos
- Pode criar/alterar: `packages/brand-assets/**`, `packages/design-tokens/**`, `docs/design/pixel-art.md`,
  `docs/design/previews/**`, `docs/qa/evidencias/r29/escritorio/**`.
- Não pode alterar: `packages/office-engine/**`, `packages/contracts/**` e os outros pacotes, `apps/**`, `tests/**`,
  `scripts/**` da raiz, `docs/techlead/**` (a não ser o seu relatório), `docs/design/ux/**`.

## Entradas
- `packages/contracts/src/agents.ts` — catálogo (37), rótulos e áreas.
- `docs/techlead/tarefas/R29-VIDEO.md` — o que cada agente de vídeo faz (inspiração para o visual).
- `docs/design/pixel-art.md`, `docs/design/brand-guide.md` (§5–§9), `docs/design/contraste.md`, `docs/design/icones.md`.
- Previews atuais em `docs/design/previews/pixel/` (veja `scene-night.png` e `contact-sheet.png` antes de desenhar).

## Restrições
- Arte própria, gerada por dados e script (nada de terceiros, nada de IA de imagem, nada que imite jogo ou franquia).
- JSON gerado não se edita à mão (regere pelo script). `src/**` do kit é puro (sem `node:*`, sem DOM: regra do ESLint).
- Modelo: você roda em Opus; capriche no visual, é o que o usuário vai ver primeiro ("cada personagem trabalhado").

## Fora de escopo
- Motor, renderer, coreografia, regras de quem dorme ou acorda (frente R29-FE-A.2) e o web (R29-FE-A.3).
- Fontes (`fonts:build`, precisa do venv Python): não rode.
- `test/visual/plan.ts` do motor: o lead sincroniza.

## Entrega
Relatório em `docs/techlead/relatorios/R29-FE-A.1-frontend-ui.md` e resumo de até 40 linhas (PROTOCOLO §6). No relatório,
inclua: a cor escolhida para `video` (OKLCH, hex dos tons 300/400/600/700, menor ΔE contra as outras áreas), os tokens e
classes da área `video`, a tabela dos 4 personagens (como a §6.3 do `pixel-art.md`), as coordenadas da sala e das
mesas, o teto novo da paleta e o número de cores, e o tempo do `pixel:bench`.
