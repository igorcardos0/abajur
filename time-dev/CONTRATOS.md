# Contratos entre Áreas

Contrato = artefato que uma área **publica** e outras **consomem**. Ninguém consome "de cabeça":
lê o arquivo do contrato. Ninguém altera contrato de outra área: pede ao techlead, que roteia ao dono.

---

## 1. Mapa de contratos

| Contrato | Produtor | Consumidores | Caminho | Formato |
|---|---|---|---|---|
| Plano mestre | techlead | todos | `docs/techlead/PLANO.md` | Markdown |
| Decisões de arquitetura | techlead | todos | `docs/techlead/adr/ADR-NNN-*.md` | MADR |
| Design tokens | lead-design | frontend, mobile | `packages/design-tokens/tokens.json` (+ builds em `dist/`) | W3C DTCG JSON |
| Guia de marca | lead-design | frontend, mobile, todos | `docs/design/brand-guide.md` | Markdown |
| Assets de marca | lead-design | frontend, mobile | `packages/brand-assets/{logos,icons,fonts,og}/` | SVG otimizado, WOFF2/OTF/TTF, PNG |
| Especificação de UX/UI | lead-design | frontend, mobile, qa | `docs/design/ux/*.md` (fluxos, wireframes, estados, `componentes.md`) | Markdown + Mermaid/SVG |
| Guia de ícones e tipografia | lead-design | frontend, mobile | `docs/design/icones.md`, `docs/design/tipografia.md` | Markdown |
| Modelo de dados | lead-dados | backend, qa | `docs/dados/modelo.md` + `packages/db/prisma/schema.prisma` | Markdown + Mermaid ERD + Prisma |
| Catálogo de eventos/analytics | lead-dados (com frontend) | frontend, mobile, backend | `docs/dados/eventos.md` | Markdown (tabela) |
| Definição de métricas e dicionário de dados | lead-dados | techlead, frontend, backend | `docs/dados/metricas.md`, `docs/dados/dicionario.md` | Markdown |
| Contrato da API | lead-backend | frontend, mobile, qa, seguranca | `docs/contratos/openapi.yaml` | OpenAPI 3.1 |
| Cliente da API | lead-backend | frontend, mobile | `packages/api-client/` | TypeScript gerado |
| Eventos assíncronos | lead-backend | dados, backend | `docs/contratos/eventos-async.md` (ou AsyncAPI) | Markdown/AsyncAPI |
| Plano de tracking | lead-frontend | dados, mobile | `docs/frontend/tracking-plan.md` | Markdown |
| Estratégia de renderização/cache | lead-frontend | infra | `docs/frontend/rotas.md` | Markdown |
| Catálogo de variáveis de ambiente | lead-infra | todos | `docs/infra/env.md` + `.env.example` | Markdown |
| Topologia e runbook | lead-infra | todos | `docs/infra/arquitetura.md`, `docs/infra/runbook.md` | Markdown + Mermaid |
| Processo de release mobile | lead-mobile | techlead, infra, qa | `docs/mobile/release.md` | Markdown |
| Threat model e requisitos de segurança | lead-seguranca | todos | `docs/seguranca/threat-model.md` (requisitos numa seção do mesmo arquivo) | Markdown (STRIDE) |
| Relatório de segurança | lead-seguranca | techlead | `docs/seguranca/relatorio-<data>.md` | Markdown |
| Estratégia e relatório de QA | lead-qa | techlead | `docs/qa/estrategia.md`, `docs/qa/relatorio-<data>.md` | Markdown |

---

## 2. Fluxo típico de dependências

```mermaid
flowchart LR
  TL[techlead: PLANO + ADRs] --> DS[design: tokens + marca + UX]
  TL --> DA[dados: modelo]
  TL --> SE[seguranca: threat model]
  TL --> IN0[infra: fundação do repo + CI]
  DA --> BE[backend: OpenAPI + API]
  SE --> BE
  DS --> FE[frontend]
  DS --> MO[mobile]
  BE --> FE
  BE --> MO
  FE --> QA[qa + seguranca: gates]
  MO --> QA
  BE --> QA
  QA --> IN[infra: deploy + autoscaling + carga]
```

---

## 3. Regras de mudança de contrato

1. Quem precisa da mudança escala ao techlead com: contrato, mudança desejada, motivo, impacto.
2. O techlead decide e envia tarefa ao **dono** do contrato.
3. Mudança incompatível (breaking) exige: versão nova (ex.: `/v2`, token renomeado com alias), lista de consumidores afetados e tarefa de migração para cada um.
4. O dono atualiza o artefato **e** registra a mudança no topo do arquivo (seção "Changelog").

---

## 4. Regras de formato

- **OpenAPI**: todo endpoint com `operationId`, schemas reutilizáveis em `components`, exemplos, respostas de erro RFC 9457, segurança declarada.
- **Tokens DTCG**: camadas `primitive` → `semantic` → `component`; consumidores usam só `semantic`/`component`.
- **Modelo de dados**: cada entidade com propósito, chaves, índices, volume estimado, política de retenção e classificação LGPD (pessoal / sensível / nenhum).
- **Eventos**: nome `objeto_acao` em snake_case (ex.: `lead_submitted`), propriedades tipadas, quem dispara, onde é consumido.

---

## 5. Vídeo

Contratos do setor de vídeo, citados pelos agentes como **CV.n**. Dono: `lead-video` (`video/**`, `docs/video/**`).
Padrões técnicos na PADROES-TECNICOS, seção Vídeo (itens PV).

### CV.1 Estrutura de pastas e donos

```
video/                         (vários vídeos no projeto: video/<slug>/, com a mesma estrutura)
├── 00-briefing.md
├── 01-roteiro.md
├── 02-assets/
│   ├── bruto/                 material do usuário: gravações de tela, vídeos de câmera (só leitura)
│   ├── telas/                 capturas feitas pelo time (screenshots em alta e clipes)
│   ├── musica/
│   ├── sfx/
│   ├── narracao/              WAVs + narracao.json (texto e parâmetros de cada arquivo)
│   ├── imagens/               fotos, ilustrações, logos do projeto; b-roll em imagens/broll/
│   ├── fontes/                arquivos de fonte + licença
│   └── creditos.json
├── 03-edicao/
│   ├── edl.json               variante a (principal)
│   ├── edl.<variante>.json    demais variantes
│   ├── decupagem.md  transcricao/  previa/
│   ├── captura/               script e roteiro de captura executável
│   ├── motion/                mockups/, cenas/, render/, guias/, overlays.json, build.*
│   ├── legendas/              build_captions.py, .srt e .ass
│   ├── render.py
│   └── verify.py
├── 04-render/                 video/, audio/, grafos/, logs/, medicoes/, conferencia/, repro/
└── 05-entrega/                vídeos, capas, thumbnails, .srt, legenda do post, VARIANTES.md, CREDITOS.md, MANIFESTO.sha256
```

| Caminho | Dono |
|---|---|
| `00-briefing.md` | lead-video |
| `01-roteiro.md`, `03-edicao/{edl*.json,decupagem.md,transcricao/,previa/}`, `02-assets/{musica,sfx,narracao,imagens}/`, `05-entrega/*_legenda-post_*.md`, `05-entrega/VARIANTES.md` | video-editor |
| `02-assets/{telas,fontes}/`, `03-edicao/{captura,motion,legendas}/`, `05-entrega/*_capa_*` e `*_thumb_*` | video-motion-designer |
| `03-edicao/{render.py,verify.py}`, `04-render/**`, `05-entrega/{*.mp4,*.srt,CREDITOS.md,MANIFESTO.sha256}` | video-finalizador |
| `02-assets/bruto/` | usuário (o time só lê) |
| `02-assets/creditos.json` | quem adiciona o asset registra a entrada; em rodadas paralelas, cada um só acrescenta as próprias entradas |

### CV.2 Nomes de arquivo

- Tudo em kebab-case ASCII, sem espaço nem acento. `slug` com até 40 caracteres (ex.: `agendafacil-lancamento`).
- Vídeo: `<slug>_<formato>_<variante>_<L>x<A>_v<NN>.mp4` (ex.: `agendafacil-lancamento_reels_a_1080x1920_v01.mp4`);
  partes de Stories: `..._v01_p01.mp4`, `..._v01_p02.mp4`.
- Capa: `<slug>_<formato>_<variante>_capa_<L>x<A>_v<NN>.jpg`; thumbnail: `<slug>_youtube_<variante>_thumb_<L>x<A>_v<NN>.jpg`.
- Legenda: `<slug>_<formato>_<variante>_pt-BR_v<NN>.srt` (o `.ass` correspondente fica em `03-edicao/legendas/`).
- Copy do post: `<slug>_<formato>_legenda-post_v<NN>.md`, com todas as variantes no mesmo arquivo.
- Assets de terceiros: `<origem>-<id-ou-autor>-<titulo>.<ext>` (ex.: `pixabay-123456-tech-upbeat.mp3`,
  `freesound-98765-whoosh.wav`, `pexels-4567-escritorio.mp4`).
- Narração `c<cena>-n<nn>.wav`; telas `t<nn>-<tela>-<estado>.png` e `t<nn>-<fluxo>.webm`; cenas de motion
  `03-edicao/motion/render/c<nn>_<formato>.mov` (ou `.mp4` sem alfa).
- `v<NN>` sobe a cada reentrega com mudança. Nunca `final`, `novo`, `ok` ou datas no nome.

### CV.3 `video/00-briefing.md` (lead-video)

Seções: Produto (o que é, para quem, URL, momentos "uau") · Objetivo (anúncio, orgânico, crescer perfil) e oferta ·
CTA · Formatos (principal e versões) · Ponto de partida · Variações pedidas · Duração alvo · Marca · Som e voz ·
Acesso de demonstração (como entrar e o **nome** da variável de ambiente; nunca a senha) · Specs e boas práticas do
momento (tabela com item, valor, URL e data de acesso) · Decisões do lead (o que foi assumido sem resposta).

### CV.4 `video/01-roteiro.md` (video-editor)

- Cabeçalho: produto, público, objetivo, CTA, formato principal e versões, duração, tom, trilha, narração, idioma.
- Ganchos propostos (3–5) e o escolhido, com justificativa.
- Tabela por cena: `#`, início–fim (s), visual, texto na tela, fala/narração, som, notas.
- Roteiro de captura: cena, URL ou rota, estado a mostrar, ações, dado de demonstração, viewport (celular ou desktop),
  o que recebe zoom e destaque.
- Variações: id, variável testada (gancho, CTA ou duração), o que muda em relação à `a`.

### CV.5 EDL — `03-edicao/edl.json` e `03-edicao/edl.<variante>.json` (video-editor)

Cada variante tem uma EDL completa (não um remendo). JSON puro em UTF-8, sem comentários; caminhos relativos a
`video/` com `/`; tempos em segundos com até 3 casas, alinhados ao frame (múltiplos de 1/fps). Exemplo encurtado
(a trilha `video` real cobre de 0 até `duration`, sem buraco):

```json
{
  "edl_version": 1,
  "slug": "agendafacil-lancamento",
  "variant": "a",
  "tests": null,
  "source_mode": "prompt",
  "formats": ["reels", "feed"],
  "fps": 30,
  "duration": 24.0,
  "story_splits": [],
  "video": [
    {
      "id": "c01",
      "src": {"reels": "03-edicao/motion/render/c01_reels.mov", "feed": "03-edicao/motion/render/c01_feed.mov"},
      "pending": "motion",
      "in": 0.0, "out": 3.0, "at": 0.0, "speed": 1.0,
      "audio_gain_db": null,
      "transition_in": null,
      "note": "gancho: agenda do celular se enchendo sozinha; texto 'Sua agenda se enche sozinha'"
    },
    {
      "id": "c02",
      "src": "02-assets/bruto/demo-painel.mp4",
      "in": 12.4, "out": 18.4, "at": 3.0, "speed": 1.5,
      "audio_gain_db": null,
      "reframe": {"reels": {"mode": "blur"}, "feed": {"mode": "crop", "x": 0.5}},
      "transition_in": null,
      "note": "demo do painel, acelerada no carregamento"
    }
  ],
  "audio": {
    "voice": [],
    "music": [{"id": "m01", "src": "02-assets/musica/pixabay-123456-tech-upbeat.mp3", "in": 0.0, "at": 0.0, "duration": 24.0, "gain_db": -6, "fade_in": 0.0, "fade_out": 2.0, "duck": false}],
    "sfx": [{"id": "s01", "src": "02-assets/sfx/freesound-98765-whoosh.wav", "at": 2.9, "gain_db": -8}],
    "ambience": []
  },
  "intentional_silences": [],
  "captions": {"srt": null, "ass": {}, "burn": {"reels": false, "feed": false}},
  "overlays": "03-edicao/motion/overlays.json",
  "mix": {"integrated_lufs": -14, "true_peak_dbtp": -1.5, "lra_max": 11}
}
```

| Campo | Regra |
|---|---|
| `variant`, `tests` | `a` é o principal (`tests: null`); nas demais, a variável testada: `gancho`, `cta` ou `duracao` |
| `source_mode` | `bruto` ou `prompt` |
| `formats` | valores da PADROES PV.1 (`reels`, `feed`, `stories`, `shorts`, `youtube`) |
| `story_splits` | tempos (s) onde começa cada nova parte de Stories; vazio se não houver |
| `video[].src` | caminho, ou mapa por formato quando a cena é composta por formato |
| `video[].pending` | `"motion"` enquanto a cena não foi entregue; o render recusa EDL com `pending` |
| `video[].in`, `out` | tempo na fonte; `at` = início na timeline; duração na timeline = (`out` − `in`) / `speed` |
| `video[].audio_gain_db` | ganho do som original do clipe; `null` = mudo |
| `video[].reframe` | por formato: `{"mode": "crop", "x": 0..1}`, `{"mode": "blur"}` ou `{"mode": "fit"}`; cenas de motion já vêm no formato |
| `video[].still` | imagem parada: `{"motion": "zoom_in", "amount": 0.08}`; `motion` aceita `zoom_in`, `zoom_out`, `pan_left` ou `pan_right` |
| `video[].transition_in` | `null` = corte seco; ou `{"type": "fade", "duration": 0.2}`; `type` aceita `fade` ou `xfade` (o `xfade` sobrepõe o clipe anterior) |
| `audio.*[]` | `src`, `in`, `at`, `duration`, `gain_db`, `fade_in`, `fade_out`; `duck: true` na trilha quando houver voz |
| `intentional_silences` | `[{"start": s, "end": s, "reason": "..."}]` para todo silêncio ≥ 1 s desejado |
| `captions` | `srt` (caminho), `ass` (mapa formato → caminho), `burn` (mapa formato → booleano) |
| `overlays` | caminho do `overlays.json` (CV.6) |
| `mix` | alvos da PADROES PV.7 |

### CV.6 Telas, motion e legendas (video-motion-designer)

- Capturas em `02-assets/telas/`, feitas pelo script de `03-edicao/captura/`, com URL e data registradas.
- Cena entregue em `03-edicao/motion/render/c<nn>_<formato>.(mov|mp4)`: duração igual à da EDL (±1 frame), resolução
  e fps do formato; alfa em ProRes 4444 ou PNG sequência. O motion designer tira o `pending` da cena na entrega
  (única edição dele na EDL) ou o lead faz isso na revisão.
- `03-edicao/motion/build.(mjs|py)` regera todo o `motion/render/` a partir das fontes.
- `03-edicao/motion/overlays.json` (ordem da lista = ordem de empilhamento; a legenda fica sempre por cima;
  `x` e `y` em pixels do quadro do formato):

```json
{
  "overlays": [
    {"id": "o01", "type": "image", "src": "03-edicao/motion/render/logo-canto.png", "start": 0.0, "end": 24.0, "x": 72, "y": 300, "formats": ["reels"], "variants": ["a", "b"]},
    {"id": "o02", "type": "video_alpha", "src": "03-edicao/motion/render/cta_reels.mov", "start": 20.5, "end": 24.0, "x": 0, "y": 0, "formats": ["reels"], "variants": ["a", "b"]},
    {"id": "o03", "type": "ass", "src": "03-edicao/motion/titulos_reels_a.ass", "formats": ["reels"], "variants": ["a"]}
  ]
}
```

- Legendas em `03-edicao/legendas/`: `<slug>_<formato>_<variante>_pt-BR.srt` e `.ass` por formato, geradas por
  `build_captions.py` a partir das EDLs e das transcrições, sempre no tempo da timeline final.

### CV.7 Créditos — `02-assets/creditos.json` → `05-entrega/CREDITOS.md`

```json
{
  "assets": [
    {
      "file": "02-assets/musica/pixabay-123456-tech-upbeat.mp3",
      "kind": "music",
      "title": "Tech Upbeat",
      "author": "<autor>",
      "source_url": "<URL da página do item>",
      "license": "Pixabay Content License",
      "license_url": "https://pixabay.com/service/license-summary/",
      "accessed": "2026-10-29",
      "attribution": null,
      "notes": ""
    }
  ]
}
```

- `kind`: `music`, `sfx`, `ambience`, `voice_tts`, `voice_user`, `image`, `broll`, `screen_capture`, `mockup`, `font`,
  `logo`, `generated`, `raw_user`. `attribution` traz o texto exigido pela licença (CC BY) ou `null`.
- `CREDITOS.md` é gerado pelo `render.py` só com os assets usados nas entregas, em seções: Música · Efeitos sonoros ·
  Imagens, b-roll e mockups · Fontes · Narração (motor, voz e licença) · Telas (produto, URL e data da captura) ·
  Material do usuário · Texto de atribuição para colar na legenda do post ou na descrição.

### CV.8 Scripts

| Script | Dono | Interface |
|---|---|---|
| `03-edicao/render.py` | video-finalizador | `python 03-edicao/render.py --formato reels\|feed\|stories\|shorts\|youtube\|todos --variante a\|b\|...\|todas [--do-zero] [--saida <dir>] [--dry-run]` |
| `03-edicao/verify.py` | video-finalizador | `python 03-edicao/verify.py [--formato <f>] [--variante <v>] [--creditos] [--repro]`; OK/FALHA por item; sai com 0 só se tudo passar |
| `03-edicao/captura/capture.(mjs\|py)` | video-motion-designer | executa o roteiro de captura; credencial de demonstração só por variável de ambiente |
| `03-edicao/motion/build.(mjs\|py)` | video-motion-designer | regera `motion/render/**`; chamado pelo `render.py --do-zero` |
| `03-edicao/legendas/build_captions.py` | video-motion-designer | regera `.srt` e `.ass` a partir das EDLs e das transcrições |

Todos rodam a partir de `video/`, sem passo manual. Python só com a biblioteca padrão; Node só com as dependências do
projeto (ex.: Playwright), nada global. Mesma entrada na mesma máquina e versão de FFmpeg → mesmo `streamhash`.

### CV.9 Entrega do lead-video ao techlead

Relatório no formato do PROTOCOLO §6 (`docs/techlead/relatorios/<ID>-lead-video.md`), com a seção "Entrega de vídeo":

- Tabela: formato · variante · arquivo · resolução · fps · duração · LUFS integrado · true peak · peso.
- Capas e thumbnails (arquivo, tamanho, peso); legendas `.srt`; legenda do post de cada formato.
- `VARIANTES.md`: o que cada variação testa e como montar o teste (mesmo público e orçamento, uma variável, métrica).
- `CREDITOS.md` e as atribuições que o usuário precisa colar na legenda ou na descrição.
- Como refazer: `python video/03-edicao/render.py --formato todos --variante todas --do-zero`.
- Para publicar: orientações ao usuário (capa a escolher no app, legenda a colar, link na bio, variações no mesmo
  teste A/B). Publicar ou impulsionar só com autorização explícita do usuário.
- Specs ou boas práticas que mudaram em relação à PADROES PV.2 (para o techlead atualizar os padrões).
- Pendências: OK de instalação, asset atrás de login, aprovação de gancho, oferta ou voz.

---

## 6. Mídia social

Contratos do setor de Mídia Social, citados pelos agentes como **CS.n**. Dono: `lead-social` (`social/**`, exceto
`social/referencias/**`). Sigla das tarefas: `SO` (ex.: `O1-SO-01`; sub-tarefas `O1-SO-01.1`). Padrões técnicos na
PADROES-TECNICOS, seção Mídia social (itens PS).

### CS.1 Entradas e limites

- **Do techlead**: o pedido escrito do usuário (o que falar, o conteúdo, o período) e as **5 respostas básicas**:
  1. objetivo e público;
  2. estilo de arte;
  3. referências (links, ou imagens em `social/referencias/`);
  4. marca (cores, fontes, logo, ou "criar um estilo simples");
  5. período e frequência, com os formatos.
- **Do usuário, na pasta**: `social/referencias/` (imagens de referência) e `social/referencias/marca/` (logo, fontes,
  manual). Só leitura para o time: nunca mover, renomear, editar ou apagar.
- **De outra área**: `docs/design/brand-guide.md` e `packages/brand-assets/`, quando o `lead-design` já fez a marca
  (o social consome, não redesenha).
- **Limites**: Reels e vídeos são do `lead-video`; marca do zero é do `lead-design`. O lead-social só aponta no relatório
  ("o post de 12/11 pede um Reels"); quem combina os setores é o techlead. Nada é publicado, agendado ou impulsionado e
  não há integração com conta do Instagram.

### CS.2 Estrutura da pasta `social/` e donos

```
social/
├── LEIA-ME.md                  como publicar: ordem dos posts, o que colar onde, onde fica o texto alternativo
├── 00-briefing.md              pedido, 5 respostas, decisões do lead, pesquisa do momento (fonte e data)
├── estrategia.md               objetivo, público, tom de voz, pilares, frequência, formatos, hashtags, pesquisa do nicho
├── pautas.md                   uma seção por post: objetivo, pilar, formato, mensagem, CTA, referência
├── cronograma.md               o calendário legível
├── cronograma.csv              o mesmo calendário em planilha (CS.4)
├── estilo.md                   guia visual do projeto: o que veio de cada referência, paleta com contraste, fontes, grade
├── previa-grade.png            prévia da grade do perfil (recorte 3:4, o post mais novo primeiro)
├── fontes-e-creditos.md        fontes, imagens e ícones de terceiros, com licença (CS.6)
├── referencias/                do usuário (só leitura); marca/ para logo, fontes e manual
├── posts/
│   └── AAAA-MM-DD-<slug>/
│       ├── arte-01.png …       feed (uma arte) ou carrossel (na ordem de publicação)
│       ├── stories-01.png …    se houver
│       ├── capa-reels.png      se houver
│       ├── legenda.md          legenda pronta para colar, ficha, variação e textos dos stories (CS.5)
│       └── alt.txt             texto alternativo, uma linha por imagem (CS.5)
└── _fonte/                     para refazer ou criar novas artes
    ├── templates/              um HTML por formato (PADROES PS.4)
    ├── estilo.css              cores, fontes (@font-face local), margens e zonas seguras
    ├── fontes/                 arquivos de fonte + licença
    ├── marca/                  cópias do logo e de assets da marca usados nas artes
    ├── imagens/                fotos, ilustrações e ícones usados nas artes
    ├── conteudo/               AAAA-MM-DD-<slug>.json: o texto de cada arte, fonte única do render
    ├── conferencia/            versões com guias e repro (pode ser apagada e refeita)
    └── render.mjs              node social/_fonte/render.mjs [post] [pasta-de-saida] (PADROES PS.5)
```

| Caminho | Dono |
|---|---|
| `LEIA-ME.md`, `00-briefing.md`, coluna `status` final do cronograma | lead-social |
| `estrategia.md`, `pautas.md`, `cronograma.md`, `cronograma.csv` | social-estrategista |
| `posts/*/legenda.md`, `_fonte/conteudo/*.json` | social-redator |
| `estilo.md`, `previa-grade.png`, `posts/*/{arte-*,stories-*,capa-reels}.*`, `posts/*/alt.txt`, `fontes-e-creditos.md`, `_fonte/**` (exceto `conteudo/`) | social-designer |
| `referencias/**` | usuário (o time só lê) |

- O designer roda depois do redator e pode, no JSON, só quebrar linha ou marcar destaque. Texto que não cabe volta ao
  lead (corte ou reescrita é do redator, ou do lead na correção).
- Atribuição exigida por licença (CC BY) vai também na `legenda.md`: o designer passa o texto ao lead, que confere.

### CS.3 Nomes e valores

- Pasta do post: `AAAA-MM-DD-<slug>`, com a data planejada de publicação e `slug` em kebab-case ASCII, sem acento, até
  40 caracteres (`2026-11-03-tres-erros-no-cafe`). Dois posts no mesmo dia: o slug diferencia.
- Imagens: `arte-01.png` … `arte-20.png` (feed único = `arte-01.png`), `stories-01.png` …, `capa-reels.png`; dois
  dígitos, na ordem de publicação. JPG só para foto (`arte-01.jpg`). Nunca `final`, `novo`, `v2` no nome.
- `formato`: `feed-4x5` · `feed-1x1` · `feed-3x4` · `carrossel-4x5` · `carrossel-1x1` · `stories` · `capa-reels` ·
  `reels` (vídeo, do lead-video). Combinação com `+` no cronograma (`carrossel-4x5+stories`).
- `status`: `planejado` → `texto-pronto` → `arte-pronta` → `pronto`; `pede-video` para Reels que dependem do lead-video
  (sem pasta). `publicado` só o usuário marca.
- Assets de terceiros: `<origem>-<id-ou-autor>-<titulo>.<ext>` (ex.: `pexels-4567-xicara.jpg`, `lucide-coffee.svg`).

### CS.4 Cronograma

`cronograma.csv`: UTF-8 com BOM e separador `;` (abre direto no Excel em PT-BR), datas `AAAA-MM-DD`, horário `HH:MM`:

```
data;horario;formato;pilar;tema;status;pasta
2026-11-03;19:00;carrossel-4x5+stories;Educação;3 erros que deixam seu café amargo;pronto;2026-11-03-tres-erros-no-cafe
2026-11-05;12:00;reels;Bastidores;Como torramos o café;pede-video;
```

- `cronograma.md`: a mesma tabela com o dia da semana, a legenda dos pilares, o ritmo semanal e a origem do horário
  (Insights da conta ou "ponto de partida, ajustar pelos Insights").
- As duas versões têm as mesmas linhas, e toda `pasta` preenchida existe em `posts/` (PADROES PS.6).

### CS.5 Arquivos de cada post

`legenda.md` (social-redator), sempre com estas seções, nesta ordem:

```markdown
# 2026-11-03 · 3 erros que deixam seu café amargo
Formato: carrossel-4x5 (6 artes) + stories (2) · Pilar: Educação · Horário sugerido: 19:00

## Legenda
Seu café amarga? O problema quase nunca é o pó.
(corpo em parágrafos curtos)
Salve este post e manda para quem faz o café da casa.
#cafe #cafecoado #baristaemcasa

## Ficha
- Objetivo: salvar e compartilhar
- Gancho: Seu café amarga? O problema quase nunca é o pó.
- CTA: Salve este post e manda para quem faz o café da casa.
- Hashtags: 3/5 · Caracteres: 412/2200

## Variação B
Gancho: "Você está queimando o seu café (e nem sabe)." Hipótese: a dor direta gera mais salvamentos.

## Stories
- stories-01: "Qual desses erros você já cometeu?" + figurinha de enquete

## Observações
- (atribuições exigidas por licença, aviso de imagem gerada por IA, "este post pede um Reels" ou "nenhuma")
```

- `## Legenda` contém só o texto exato para colar, nada mais. A linha `- CTA:` repete o CTA como está na legenda (a
  conferência procura um dentro do outro).
- `alt.txt` (social-designer): uma linha por imagem, `arte-01: <descrição>`, na ordem dos arquivos; 1 a 2 frases, até
  100 caracteres, com o texto principal da arte e o que a imagem mostra, sem "imagem de".
- `_fonte/conteudo/AAAA-MM-DD-<slug>.json` (social-redator): campos `post`, `formato`, `artes[]` (cada uma com `modelo`
  e os textos: `titulo`, `texto`, `apoio`, `cta`, `itens`), `stories[]` e `capaReels` (objeto ou `null`), como no
  exemplo da PADROES PS.4. JSON puro em UTF-8, sem comentários.

### CS.6 `fontes-e-creditos.md` (social-designer)

Tabela única: arquivo (caminho em `social/`) · tipo (fonte, foto, ilustração, ícone, logo do usuário, gerada por IA) ·
item e autor · origem (URL da página do item) · licença · data de acesso · atribuição exigida (texto ou "não"). Seções
finais: "Material do usuário" (o que veio de `referencias/`) e "Texto para colar na legenda" (atribuições, se houver).

### CS.7 `LEIA-ME.md` (lead-social)

Curto e para o usuário: o que tem na pasta; como publicar cada post (abrir `posts/` na ordem do cronograma, subir as
artes na ordem dos números, colar a seção "Legenda" do `legenda.md`, colar cada linha do `alt.txt` em "Configurações
avançadas" > "Acessibilidade" > "Escrever texto alternativo", stories com a figurinha indicada); como pedir ajustes e
como refazer as artes (`node social/_fonte/render.mjs`).

### CS.8 Entrega do lead-social ao techlead

Relatório no formato do PROTOCOLO §6 (`docs/techlead/relatorios/<ID>-lead-social.md`), com a seção "Entrega de mídia social":

- Tabela: data · formato · pasta · nº de imagens · tamanho conferido · peso máximo · caracteres da legenda · hashtags · status.
- O que veio das 5 respostas e as decisões do lead (o que foi assumido com o padrão do time).
- Pesquisa do momento: o que mudou em relação à PADROES PS.2 (para o techlead atualizar os padrões).
- Posts que pedem Reels ou vídeo (para o techlead combinar com o `lead-video`) e pedidos de marca que são do `lead-design`.
- Licenças e atribuições que o usuário precisa colar; material que falta (logo em alta, fotos reais, aprovação).
- Como refazer: `node social/_fonte/render.mjs`; pacotes locais instalados (se houver) e pendências de instalação.
- Lembrete: nada foi publicado; o `LEIA-ME.md` explica como publicar.
