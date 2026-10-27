# Guia de marca — Abajur (nome provisório)

| Versão | Data | Autor | Status |
|---|---|---|---|
| 1.0 | 2026-10-27 | design-marca-artes (O0-DS-01.1) | Rodada 1 do design: base para `design-icones-fontes` e `design-ux-ui` |

## Changelog

- **1.0.1 (2026-10-27, lead-design):** §7.3 — exceção para as rampas de pele, cabelo e folhagem, que são só da cena.
  §3.2 exemplo 4 — o balão de `Bash` mostra a classe do comando ou só o nome do programa, nunca argumentos (alinha com
  o dicionário de balões: os balões aparecem em telas compartilhadas).
- **1.0 (2026-10-27)**, versão inicial:
  - estratégia, territórios (recomendado: "Abajur aceso") e tom de voz;
  - símbolo "A sala acesa" e lettering;
  - paleta OKLCH gerada por script, com contraste, ΔE e daltonismo calculados;
  - ícone do app pixel-hinted;
  - identidade sonora (`docs/design/sons.md`).

> **Nome.** "Abajur" é a proposta recomendada e provisória (`docs/design/naming.md`). O usuário decide no fim da onda 0.
> Os identificadores técnicos não mudam (`@escritorio/*`, `%LOCALAPPDATA%\Escritorio`, `app://escritorio`). Neste guia,
> "o app" e "Abajur" são a mesma coisa.

## 0. Referência rápida (para quem vai aplicar)

| O quê | Onde | Regra curta |
|---|---|---|
| Paleta (DTCG 2025.10) | `packages/brand-assets/palette/palette.json` | Nunca edite à mão: `pnpm --filter @escritorio/brand-assets palette` |
| Análise da paleta | `packages/brand-assets/palette/palette-analysis.json` | Contraste, ΔE e daltonismo, gerados pelo mesmo script |
| Logos | `packages/brand-assets/logos/*.svg` | Sempre em múltiplos inteiros do grid (1×, 2×, 3×…) |
| Ícone do app | `packages/brand-assets/app-icon/app.ico` + `app-icon-<n>.png` | O instalador usa `app.ico` |
| Sons | `packages/brand-assets/sounds/sounds.json` + `docs/design/sons.md` | Receitas WebAudio, mudo por barramento |
| Pacote TS | `@escritorio/brand-assets` | `hex('area.qa.400')`, `color(...)`, `palette`, `sounds`, `PROVISIONAL_NAME` |
| Fundo do app | `neutral.950` `#18120e` | Superfície `neutral.900`, elevado `neutral.800`, selecionado `neutral.700` |
| Texto | `neutral.50` / `neutral.300` / `neutral.400` | Primário / secundário / terciário |
| Acento e foco | `primary.400` `#e39200` | Texto escuro (`neutral.950`) sobre ele |
| Cor de área ou de estado | `<família>.400` tom-base, `.300` texto, `.900` + `.200` chip suave | Nunca sozinha: sempre com ícone e rótulo |
| Previews | `docs/design/previews/marca/*.png`, `docs/design/previews/sons/*` | Material de revisão |

---

## 1. Estratégia

### 1.1 Posicionamento

**Para quem comanda um time de agentes do Claude Code, o Abajur é o escritório onde você vê, revê e conduz cada agente ao
vivo. O que era log vira um lugar aconchegante, acolhedor o bastante para você mostrar aos outros com orgulho.**

O diferencial frente às ferramentas de observabilidade e de agentes:
- **um lugar, não um painel:** o estado do time é espacial (quem está na mesa, quem anda até quem, quem está parado);
- **controle no mesmo lugar em que se olha:** mensagem, pausa e parada a partir do personagem;
- **100 % local.**

### 1.2 Público

| Quem | O que precisa | Como a marca responde |
|---|---|---|
| **O dono do time** (usuário único, técnico, fala PT-BR, usa o app todo dia) | Entender rápido, agir com segurança, confiar no que vê | Clareza antes de charme, texto direto, dados exatos, nada de "mágica" |
| **Quem assiste** (colegas, público de vídeos e telas compartilhadas) | Entender em segundos o que é aquilo e achar bonito | Cena legível de longe, cor das áreas clara, acabamento caprichado, nome fácil de dizer |

### 1.3 Personalidade

| Traço | É | Não é |
|---|---|---|
| **Aconchegante** | Luz quente, madeira, ritmo calmo, frases gentis | Fofo, infantil, cheio de emoji |
| **Competente** | Preciso, honesto sobre o que sabe e o que não sabe ("indisponível"), técnico quando precisa | Frio, jargão pelo jargão, falso otimismo |
| **Atento** | Avisa o que importa, na hora certa e uma vez só | Ansioso, alarmista, repetitivo |
| **Artesanal** | Pixel a pixel, arte própria, detalhes cuidados | Genérico, template, imitação de jogo conhecido |
| **Discreto** | Sai da frente quando o time está trabalhando | Protagonista, chamativo, barulhento |

### 1.4 Promessa

> "Você sempre sabe o que o seu time está fazendo e pode intervir no próximo passo, num lugar que dá gosto de ver."

---

## 2. Territórios criativos

Três direções foram exploradas. As três respeitam o plano: escuro aconchegante, pixel art isométrica e arte original.

### T1 — "Abajur aceso" (luz quente na noite fria) · **recomendado**

- **Conceito:** um canto de escritório à noite. A luz quente do abajur ilumina a madeira, e a janela mostra a noite azul lá
  fora. O contraste quente/frio é a assinatura: dentro é trabalho e conforto, fora é silêncio.
- **Paleta:**
  - neutros de madeira escura (`neutral`, matiz 58°);
  - âmbar do abajur como acento (`primary`, 70°);
  - azul da noite como contraponto (`night`, 262°);
  - verde de fósforo só nas telas CRT (`phosphor`, 162°).
- **Forma:**
  - isométrico 2:1;
  - cantos chanfrados em 1 px;
  - contorno seletivo marrom-escuro;
  - lettering com traço de 2 px e cantos chanfrados.
- **Exemplo de aplicação:**
  - o símbolo da sala com abajur;
  - o HUD escuro com chip âmbar para a ação primária;
  - a cena com janelas azuis e poças de luz no chão;
  - a notificação "Abajur · O TechLead precisa de você".

### T2 — "Fósforo" (terminal de madrugada)

- **Conceito:** o brilho verde de um monitor CRT numa sala escura. O time como linhas de terminal que ganham corpo.
- **Paleta:** quase preto, verde de fósforo como acento único e âmbar de terminal como secundário.
- **Forma:** pixel fino, scanlines, cursor piscando, tipografia mono em tudo.
- **Exemplo:** um logo de cursor `▌` dentro de um monitor e uma UI toda em mono.
- **Por que não:**
  - é o clichê do setor ("hacker verde");
  - é frio, o contrário de "aconchegante";
  - o piscar fere o princípio de movimento calmo;
  - a mono em tudo cansa em painel denso.
- **O que se aproveita:** o verde de fósforo virou família de apoio (`phosphor`), só para as telas da cena e para o estado
  `working`.

### T3 — "Planta baixa" (o escritório como projeto)

- **Conceito:** o escritório visto como desenho de arquitetura, com linhas de cota e papel vegetal. O time é organizado
  como planta.
- **Paleta:** azul de cianotipia, papel creme e grafite.
- **Forma:** traço fino isométrico, sem preenchimento, anotações à mão.
- **Exemplo:** um logo de cubo isométrico em linha com uma porta e a UI clara em azul e creme.
- **Por que não:**
  - é diurno e claro (o usuário pediu escuro aconchegante);
  - o traço fino some a 16 px;
  - o cubo isométrico em linha é lugar-comum (blocos, pacotes, blockchain).

### Recomendação: T1

O T1 é o único que atende os três objetivos de uma vez:
- **acompanhar:** clareza no escuro, contraste AA;
- **controlar:** um acento âmbar único para a ação;
- **mostrar:** uma cena que fica bonita num vídeo, com quente/frio e luz que conta a história.

Ele também casa com o nome recomendado e funciona com os outros dois (Serão = trabalho à noite, Batente = o ofício na
sala). **Todo o resto deste guia segue o T1.**

---

## 3. Tom de voz da microcopy (PT-BR)

O `design-ux-ui` escreve todos os textos com base nesta seção.

### 3.1 Regras

| Tema | Regra |
|---|---|
| Pessoa | **Você** (nunca "o usuário", "tu" ou "vós"). O app não fala em primeira pessoa ("eu"); quem fala nos balões são os agentes, na terceira pessoa implícita ("Editando…") |
| Formalidade | Conversa profissional e gentil: sem gíria, sem "por favor" em excesso, sem formalidade burocrática ("Prezado", "solicitamos") |
| Comprimento | Botões com 1–3 palavras e verbo no infinitivo ("Pausar", "Mandar mensagem"). Títulos com até 6 palavras. Mensagens com 1–2 frases curtas. Balões da cena com até ~28 caracteres; o resto vai no painel |
| Verbos nos balões | Gerúndio, começando com maiúscula: "Editando page.tsx", "Lendo PLANO.md", "Rodando testes", "Delegando ao frontend-ui", "Pensando…" |
| Reticências | Sempre o caractere único **"…"** (U+2026), nunca "...". Só em ação em andamento ("Pensando…", "Instalando dependências…") ou texto truncado |
| Maiúsculas | Só a inicial da frase e nomes próprios ("Abrir configurações", não "Abrir Configurações"). Nada de CAIXA ALTA para ênfase |
| Pontuação | Sem ponto final em botão, rótulo, título e balão. Com ponto final em frase completa de corpo de texto. Exclamação: no máximo uma, e só para comemorar entrega ("Projeto entregue!") |
| Termos técnicos | Nomes de ferramentas, comandos, arquivos e ids ficam como são, em `código`: `Bash`, `Edit`, `PreToolUse`, `npm test`, `frontend-ui`. Conceitos têm nome em PT-BR ("sessão", "onda", "permissão", "relatório", "subagente"). Sem tradução forçada ("hook" fica "hook") |
| Números | Separador decimal com vírgula ("1,5 s"), milhar com ponto ("12.480 tokens"), unidade com espaço ("3 min", "42 %"). Ausência de dado: "indisponível", nunca "0" nem estimativa disfarçada |
| Datas e horas | "hoje, 21:40", "ontem, 09:12", "27 out., 18:03". Relativo só até 1 h ("há 5 min") |
| Erro | Diga o que aconteceu, o efeito e o próximo passo, nessa ordem. Sem culpar ninguém ("você"/"o agente"), sem humor, sem "Ops!" |
| Risco e ação destrutiva | Diga o efeito concreto e irreversível no título; o botão repete o verbo ("Parar agente", não "OK"/"Sim"); o cancelar é "Cancelar". Cor de erro só na ação destrutiva, nunca no cancelar |
| Espera | Diga o que está esperando e por quanto tempo, quando souber ("Pausado · libera em 8 min") |
| Evitar | Exclamações em excesso, jargão sem necessidade, humor em erro, antropomorfizar o app ("Estou pensando"), urgência falsa ("AGORA!"), emoji na UI, voz passiva longa ("foi realizada a operação de…") |

### 3.2 Exemplos — assim / não assim

| # | Situação | Assim | Não assim |
|---|---|---|---|
| 1 | Balão de edição | Editando page.tsx | Estou editando o arquivo page.tsx agora... |
| 2 | Sem ferramenta | Pensando… | Processando dados... aguarde |
| 3 | Delegação | Delegando ao frontend-ui | Chamando o subagente FRONTEND-UI!!! |
| 4 | Ferramenta Bash | Rodando testes (só a classe do comando ou o nome do programa; nunca argumentos: `docs/design/ux/baloes.md`) | Executando comando de shell no terminal |
| 5 | Notificação: precisa de você | **Abajur** · O TechLead precisa de você: aprovar o plano da onda 1 | URGENTE!! Ação necessária imediatamente |
| 6 | Erro de ferramenta | O `Bash` do backend-api falhou (código 1). O agente vai tentar de novo; veja o log no painel. | Ops! Algo deu errado :( |
| 7 | Hooks ausentes | Os hooks não estão instalados. Sem eles, as sessões externas não aparecem aqui. **Instalar hooks** | Erro fatal: hooks não encontrados. |
| 8 | Confirmação de parar | **Parar o frontend-ui?** Os próximos passos dele vão ser negados. Ele não retoma sozinho. [Cancelar] [Parar agente] | Tem certeza? [Não] [Sim] |
| 9 | Apagar histórico | **Apagar o histórico do projeto "loja"?** 3 sessões e 18.240 eventos serão apagados deste computador. Não dá para desfazer. [Cancelar] [Apagar histórico] | Deseja realmente excluir? Esta ação é irreversível!!! [OK] |
| 10 | Mensagem na fila | Na fila · chega na próxima ação do agente | Mensagem enviada com sucesso! |
| 11 | Pausa com limite | Pausado · libera sozinho em 9 min | Agente pausado indefinidamente |
| 12 | Métrica sem dado | Tokens: indisponível nesta sessão | Tokens: 0 |
| 13 | Vazio do prédio | Nenhuma sessão ainda. Rode `/techlead` no Claude ou comece um **Novo projeto**. | Parece que está tudo muito quieto por aqui… 🦗 |
| 14 | Carregando o replay | Carregando 20.412 eventos… | Loading... |
| 15 | Entrega | Relatório entregue ao lead-design | Tarefa concluída com êxito pelo agente. |
| 16 | Projeto entregue | Projeto entregue! 4 ondas, 2 h 13 min | PARABÉNS!!! 🎉🎉 Você conseguiu!!! |
| 17 | Visitante | Visitante · `general-purpose` (fora do time) | Agente desconhecido!! |

---

## 4. Logo

### 4.1 Conceito: "A sala acesa"

O símbolo é um canto de escritório em isométrico 2:1, visto de cima:
- duas paredes e o piso de madeira;
- um **abajur** aceso que projeta uma poça de luz no chão;
- uma **janela** com a noite e a lua.

A parede esquerda é madeira na luz quente. A direita é a parede na luz fria da noite. O símbolo é um retrato em miniatura
da cena do app e **não depende do nome**: funciona com Abajur, Serão ou Batente.

### 4.2 Construção

Preview: `docs/design/previews/marca/logo-construcao.png`.

- **Grid:** 24 × 24 px de pixel art. O símbolo ocupa 24 × 22 (a origem é recortada: `viewBox="0 0 24 22"`).
- **Linhas isométricas:** 2:1 exatas, ou seja, degraus de 2 px na horizontal para 1 px na vertical.
  - Topo das paredes: do vértice (col. 11–12, linha 0) aos cantos (col. 0 e 23, linha 6).
  - Paredes: 10 px de altura.
  - Piso: losango 24 × 12.
- **Cores do símbolo (fundo escuro):**

  | Elemento | Token |
  |---|---|
  | Topo da parede esquerda | `primary.200` |
  | Topo da parede direita | `night.300` |
  | Parede esquerda | `primary.700` |
  | Parede direita | `night.700` |
  | Piso | `primary.800` |
  | Poça de luz | `primary.600` → `primary.500` → `primary.300` |
  | Cúpula do abajur | `primary.100` (topo) e `primary.300` |
  | Haste, pé e contorno inferior | `neutral.950` |
  | Junta parede/piso | `primary.950` |
  | Vidro da janela | `night.900` |
  | Lua | `primary.100` |

- **Contorno seletivo:**
  - Na versão para fundo escuro, os topos das paredes ficam sem contorno: eles são a luz.
  - Na versão para fundo claro (`*-on-light`), um contorno `neutral.950` de 1 px fecha também o topo.
- **Lettering:** feito à mão no mesmo grid (fonte: `logos/source/lettering.json`).
  - Métricas: traço de 2 px, altura de versal 11 px, altura-x 8 px, descendente 3 px.
  - Forma: cantos externos chanfrados em 1 px.
  - Espaçamento: 2 px entre letras, com kerning óptico em `aj` (−3: o j encaixa sob o a), `ra`/`rã` (−1) e `te` (−1).
  - O "a" tem dois andares, para não se confundir com o "o".
- **Lockup horizontal:** símbolo + 6 px + nome. A versal ocupa as linhas 7–17 do grid do símbolo (centrada), e o
  descendente do "j" desce até a linha 20.

### 4.3 Versões (todas em `packages/brand-assets/logos/`)

| Arquivo | Uso |
|---|---|
| `symbol.svg` | Símbolo colorido, fundo escuro (padrão do app) |
| `symbol-on-light.svg` | Símbolo colorido com contorno completo, fundo claro |
| `symbol-mono-light.svg` | Uma cor clara (`neutral.100`, via `currentColor`), fundo escuro ou foto escura |
| `symbol-mono-dark.svg` | Uma cor escura (`neutral.950`, via `currentColor`), fundo claro ou âmbar |
| `logo-horizontal.svg` | Símbolo + "Abajur" em `neutral.100`, fundo escuro |
| `logo-horizontal-on-light.svg` | Símbolo on-light + "Abajur" em `neutral.950`, fundo claro |
| `logo-horizontal-mono-light.svg` / `-mono-dark.svg` | Versões em uma cor (`currentColor`) |
| `wordmark-abajur.svg`, `wordmark-serao.svg`, `wordmark-batente.svg` | Só o nome, uma cor (`currentColor`, padrão `neutral.100`), caixa de 14 px de altura para trocar 1:1 |

- **Versões em uma cor:** pintam com `currentColor` e declaram `color` padrão no `<svg>`. Inline no HTML, basta definir
  `color` no CSS.
- **Versão estêncil:** o símbolo mono é desenhado à mão (`logos/source/symbol-mono.json`). É a silhueta cheia com a junção
  das paredes, a junta do piso, o abajur e a janela vazados.

Preview de todas as versões: `docs/design/previews/marca/logo-versoes.png`.

### 4.4 Área de proteção e tamanhos mínimos (só px)

- **Área de proteção:** **8 px de grid** (= altura-x do lettering) em volta do lockup e do símbolo, em todos os lados.
  Em 2× são 16 px de tela, em 3× são 24 px. Nada entra nessa área (texto, borda, outro logo). Preview:
  `logo-construcao.png`.
- **Escala:** use sempre **múltiplos inteiros** do grid (1×, 2×, 3×…), com `image-rendering: pixelated` quando for
  bitmap. Em escala não inteira o pixel borra, e isso é proibido.
- **Tamanhos mínimos:**

  | Peça | Mínimo | Abaixo disso |
  |---|---|---|
  | `symbol*.svg` | 22 px de altura (1×) | Use o PNG pixel-hinted do ícone: `app-icon-16.png` ou `app-icon-24.png` |
  | `logo-horizontal*.svg` | 22 px de altura (1×, 77 px de largura) | Use só o símbolo |
  | Wordmark sozinho | 14 px de altura (1×) | Não use |
  | Ícone do app | 16 px | — (desenhado para 16) |

- **Pixel art:** o símbolo foi desenhado para ser legível a 16 px no ícone dedicado. Preview: `logo-tamanhos.png`.

### 4.5 Uso sobre a cena e sobre fundo claro

| Contexto | Regra |
|---|---|
| Fundos escuros (`neutral.950`–`800`) e a cena | `logo-horizontal.svg` / `symbol.svg`. Sobre a cena, ponha o logo sobre uma área calma (parede, chão), nunca sobre personagens ou balões. Se a área for movimentada, use uma placa `neutral.950` com 8 px de proteção |
| Fundos claros (`neutral.50`–`200`) | Versões `*-on-light` |
| Fundo âmbar (`primary.300`–`500`) ou de cor de área | Só `*-mono-dark` |
| Foto ou vídeo | Versão colorida sobre trecho escuro; `*-mono-light` sobre foto escura com textura; nunca sobre trecho claro sem placa |

Preview: `docs/design/previews/marca/logo-fundos.png`.

### 4.6 Usos proibidos

Preview: `docs/design/previews/marca/usos-proibidos.png`.

1. Distorcer (esticar ou achatar).
2. Recolorir fora da paleta ou trocar as cores entre si.
3. Aplicar sombra projetada, brilho, gradiente ou desfoque.
4. Contornar ou envolver com traço.
5. Girar ou inclinar.
6. Escalar por fator não inteiro com suavização (antialias).
7. Pôr a versão colorida sobre fundo sem contraste (âmbar, cor de área, foto clara).
8. Reorganizar o lockup (nome em cima, nome à esquerda, mudar o espaçamento de 6 px).
9. Redesenhar o lettering com outra fonte ou digitar o nome com uma fonte qualquer no lugar do wordmark.

---

## 5. Paleta

### 5.1 Como é construída

A paleta é **gerada** por `packages/brand-assets/scripts/build-palette.ts`, a partir dos parâmetros em
`scripts/lib/palette-spec.ts`:
- L por degrau;
- C e H por família;
- deslocamento de L por família;
- curva de croma.

A saída é `palette/palette.json`, em W3C DTCG Format Module 2025.10:
- grupos com `$type: "color"`;
- `$value = { colorSpace: "oklch", components: [L, C, H], hex }`;
- descrições em `$description`;
- papéis em `$extensions["com.escritorio.brand"].roles`.

- **Lightness compartilhada** pelas famílias cromáticas:
  - 50 0,970 · 100 0,935 · 200 0,885 · 300 0,815 · 400 0,725 · 500 0,635;
  - 600 0,545 · 700 0,455 · 800 0,365 · 900 0,285 · 950 0,225.
- **Curva de croma** (multiplicador): 0,18 · 0,30 · 0,52 · 0,78 · 1 · 1 · 0,94 · 0,84 · 0,70 · 0,55 · 0,45.
- **Neutros**, com escala própria (densa no escuro, porque a UI é escura):
  - L: 0,965 · 0,925 · 0,860 · 0,785 · 0,690 · 0,585 · 0,480 · 0,380 · 0,295 · 0,235 · 0,190;
  - croma baixo: de 0,008 a 0,022;
  - matiz 58° (madeira e papel, nunca cinza puro).
- **Deslocamento de L por família** (`lShift`):
  - Áreas e estados recebem de −0,10 a +0,08.
  - Ele vale inteiro de 300 a 700 e diminui em direção a 50 e 950.
  - Os valores saíram de uma busca que maximiza o menor ΔE OKLab entre as cores, em visão normal e em protanopia,
    deuteranopia e tritanopia simuladas.
  - Resultado: os amarelos ficam mais claros, e os azuis e violetas, mais escuros. É a ordem natural de luminosidade, que
    ajuda quem tem daltonismo.
- **Gamut mapping:**
  1. A conversão para sRGB reduz C por bisseção, com L e H fixos.
  2. Os componentes são arredondados (L e C com 4 casas, H com 2).
  3. Se o arredondamento sair do gamut, C desce 0,0001 por vez.
  4. O `hex` é recalculado do valor arredondado.

  Por isso o `hex` é **exatamente** o OKLCH guardado; o teste confere isso.

Preview com todos os degraus: `docs/design/previews/marca/paleta.png`.

### 5.2 Papel de cada família

| Família | Matiz | Papel |
|---|---|---|
| `neutral` | 58° | Fundos, superfícies, bordas e texto. Madeira escura e papel |
| `primary` | 70° | **Âmbar do abajur**: o acento da marca. Ação primária, foco, link, destaque, seleção. É a única cor "de marca" na UI |
| `phosphor` | 162° | Apoio: brilho de tela CRT na cena (telas ligadas, código rolando). Na UI, só detalhes de terminal. Não é estado |
| `night` | 262° | Apoio: noite nas janelas, reflexos frios e contraluz da cena. Na UI, só ilustração. Nunca acento |
| `area.*` | 9 matizes | Cor de cada área: roupa na pixel art e chip/etiqueta na UI |
| `status.*` | 8 matizes | Cor de cada estado do agente: ponto, ícone e chip. Sempre com ícone e rótulo |

### 5.3 Papel de cada degrau (tema escuro)

**Neutros:**

| Degrau | Papel |
|---|---|
| `neutral.950` `#18120e` | Fundo do app (janela, cena fora do escritório) |
| `neutral.900` `#241c17` | Superfície: painéis, barras laterais, cartões |
| `neutral.800` `#332b24` | Elevado: hover, campos, menus, popovers |
| `neutral.700` `#4a4039` | Selecionado; divisória decorativa (não identifica componente) |
| `neutral.500` `#86796f` | Borda de componente (campo, botão secundário, checkbox) ≥ 3:1; texto desabilitado (isento de contraste pela WCAG) |
| `neutral.400` `#a6988e` | Texto terciário (metadados, carimbo de tempo): **só em 950/900/800** |
| `neutral.300` `#c3b6ad` | Texto secundário |
| `neutral.100` `#ede4df` / `neutral.50` `#f8f2ee` | Texto primário (100 é o padrão de corpo; 50 para títulos e números grandes) |

**Famílias cromáticas** (primary, área, estado):

| Degrau | Papel |
|---|---|
| `.300` | **Texto** e ícone da cor sobre 950/900/800 (≥ 5,4:1 em todas as famílias) |
| `.400` | **Tom-base**: ponto de estado, ícone, preenchimento do chip sólido, roupa na cena; anel de foco (`primary.400`) |
| `.300` (no preenchimento) | Hover do chip sólido ou do botão primário |
| `neutral.950` sobre `.400` | Texto no chip sólido e no botão primário (≥ 5:1) |
| `.900` + texto `.200` | **Chip suave** (preferido na UI densa): fundo 900, texto 200 (≥ 9,4:1), borda `.500` (≥ 3:1) |
| `.500`–`.700` | Sombras na pixel art; borda do chip suave (`.500`) |
| `.50`–`.100` | Só em fundo claro (raro) |

**Foco:** anel de 2 px em `primary.400` com afastamento de 2 px na cor do fundo, sempre ≥ 5,5:1 contra
950/900/800. Sobre um botão primário (âmbar), o afastamento na cor do fundo garante o contraste: o anel nunca encosta no
âmbar.

### 5.4 Cores das 9 áreas e dos 8 estados

**Áreas** (tom-base `.400`; texto `.300`; chip suave `.900` + `.200`):

| Área | Matiz | Ideia | 300 (texto) | 400 (base) | 600 (sombra) | 900 (chip) |
|---|---:|---|---|---|---|---|
| `techlead` | 84° | Ouro do abajur | `#f7cc74` | `#e3ac26` | `#a17700` | `#3e2c00` |
| `frontend` | 32° | Coral | `#ffbdaf` | `#ff8f79` | `#c15643` | `#501a11` |
| `backend` | 156° | Verde-folha | `#7fd9a3` | `#41c17d` | `#00864e` | `#00341b` |
| `dados` | 224° | Azul-petróleo | `#4eb8dc` | `#009cc4` | `#00637d` | `#002733` |
| `infra` | 280° | Anil | `#9ba1f2` | `#7d80e6` | `#4d4ba5` | `#1c1b48` |
| `design` | 346° | Rosa-framboesa | `#e894c2` | `#d66daa` | `#973a73` | `#40102e` |
| `qa` | 104° | Oliva | `#b6ad4e` | `#9c9100` | `#635b00` | `#272300` |
| `seguranca` | 300° | Lavanda-violeta | `#d0b7ff` | `#b891f9` | `#815cb8` | `#321f4d` |
| `mobile` | 192° | Verde-água | `#77f0ec` | `#01d7d3` | `#019895` | `#003938` |

**Estados** (ids fixos; tom de ponto e ícone `.400`; texto `.300`):

| Estado | Rótulo PT-BR | Matiz | Ideia | 300 | 400 | 900 |
|---|---|---:|---|---|---|---|
| `working` | trabalhando | 148° | Verde de fósforo (tela ligada) | `#9ae0a4` | `#6bc87b` | `#083715` |
| `thinking` | pensando | 292° | Lavanda | `#d6cfff` | `#baabff` | `#31294e` |
| `idle` | ocioso | 77° | Areia (discreto, quente) | `#c0b4a3` | `#a69782` | `#2c251c` |
| `paused` | pausado | 245° | Azul-aço (frio, calmo) | `#82b7e4` | `#569cd4` | `#042740` |
| `stopped` | parado | 270° | Ardósia escura (discreto, frio) | `#9da3b2` | `#80879a` | `#1d2029` |
| `error` | erro | 32° | Vermelho-telha macio | `#ed8570` | `#de5a43` | `#440600` |
| `delivered` | entregue | 80° | Dourado (relatório) | `#e5b560` | `#d19500` | `#372500` |
| `needs-you` | precisa de você | 354° | Rosa-chama claro: a maior saliência | `#ffccdf` | `#ff9cc5` | `#591036` |

**Regras dos estados (verificadas no teste):**
- `error` fica na família do vermelho (32°).
- `needs-you` tem a maior saliência (L + C). Está a ΔE ≥ 0,1 de `paused` e de `error` e sempre vem com pulso suave
  (§8), ícone próprio e rótulo.
- `idle` (quente, claro) e `stopped` (frio, escuro) são discretos e diferentes entre si: ΔE 0,088.
- `working` e `delivered` são diferentes entre si: ΔE 0,168.

**Cor nunca é o único portador.** Chip de área = ícone da área + nome. Estado = ícone do estado + rótulo. Na cena, o
estado também aparece no balão e na pose do personagem.

**Áreas × estados:** algumas cores de área ficam perto de cores de estado. Por exemplo, `area.frontend` está perto de
`status.error` e `area.design` perto de `status.needs-you`. Por isso:
- área e estado nunca usam o mesmo formato de chip lado a lado: área = etiqueta com ícone de área; estado = ponto/ícone
  + rótulo;
- a cor de estado nunca pinta a roupa na cena.

### 5.5 Contraste WCAG 2.2 (calculado)

A tabela completa (187 pares) está no **Apêndice A**. Ela é gerada por `build-palette.ts` e conferida pelo teste
`src/palette.test.ts`.

Alvos:
- texto ≥ 4,5:1;
- texto grande (≥ 24 px, ou ≥ 18,66 px em negrito) ≥ 3:1;
- componentes e foco ≥ 3:1.

| Par (grupo) | Pior caso | Resultado |
|---|---|---|
| Texto primário `neutral.50`/`100` sobre 950/900/800/700 | 8,05:1 | AA |
| Texto secundário `neutral.300` sobre 950/900/800/700 | 5,09:1 | AA |
| Texto terciário `neutral.400` sobre 950/900/800 | 4,96:1 | AA |
| Texto terciário `neutral.400` sobre **700** | 3,60:1 | **proibido para texto normal** (só texto grande) |
| `neutral.500` (desabilitado) | 2,39–4,40:1 | **proibido para conteúdo**: só para estado desabilitado (isento pela WCAG 1.4.3) |
| Divisória `neutral.700` sobre 900 | 1,66:1 | **decorativa**: nunca a única pista de um componente |
| Borda de componente `neutral.500` sobre 950/900/800 | 3,29:1 | Componente OK |
| Destaque/link `primary.300` sobre 950/900/800 | 7,68:1 | AA |
| Foco `primary.400` sobre 950/900/800 | 5,54:1 | Componente OK |
| `neutral.950` sobre `primary.400` (botão) | 7,40:1 | AA |
| Texto de área `.300` sobre 950/900/800 | 5,80:1 | AA |
| Texto de estado `.300` sobre 950/900/800 | 5,42:1 | AA |
| Ponto/ícone `.400` (área/estado) sobre 950/900/800 | 3,74:1 (`stopped` sobre 800) | Componente OK |
| Chip sólido: `neutral.950` sobre `.400` | 4,99:1 (`status.stopped`) | AA |
| Chip suave: `.200` sobre `.900` | 9,44:1 | AA |
| Borda do chip suave `.500` sobre 900 | 3,12:1 | Componente OK |
| Fundo claro: `neutral.950` sobre `neutral.50` · `primary.700` sobre `neutral.50` | 16,72:1 · 6,71:1 | AA |

### 5.6 Distância entre as áreas e daltonismo

O **Apêndice B** traz as matrizes completas de ΔE OKLab, com o tom-base 400.

- **Áreas:** o menor ΔE é **0,104** (infra × segurança). O alvo era ≥ 0,08.
- **Estados:** o menor ΔE é 0,088 (idle × stopped).
- **Simulação de daltonismo** (Machado, Oliveira e Fernandes, 2009, severidade 1,0, em sRGB linear): **nenhum par de área
  ou de estado colapsa** (ΔE < 0,04) em protanopia, deuteranopia ou tritanopia. Os pares que ficam próximos (0,04–0,08)
  estão no Apêndice B.
  - Áreas: o pior par é dados × infra em deuteranopia (0,060).
  - Estados: o pior par é working × idle em deuteranopia (0,077).
  - Esses pares não podem depender de cor: são exatamente os casos em que o ícone e o rótulo resolvem.

---

## 6. Tipografia (decisão)

Todas as fontes são OFL 1.1, empacotadas localmente via npm `@fontsource/*` pelo `design-icones-fontes`. Nada vem de CDN.

| Uso | Fonte | Pacote | Pesos | Por quê |
|---|---|---|---|---|
| UI (painéis, botões, textos) | **IBM Plex Sans** | `@fontsource/ibm-plex-sans` 5.x (ou `@fontsource-variable/ibm-plex-sans`) · OFL-1.1 | 400, 500, 600 (700 só em número grande) | Ver abaixo |
| Mono (comandos, caminhos, ids, logs, métricas tabulares) | **JetBrains Mono** | `@fontsource/jetbrains-mono` 5.x (ou `-variable`) · OFL-1.1 | 400, 500 | Ver abaixo |
| Crachás e balões da cena | **Escritorio Pixel** (própria) | a desenhar pelo `design-icones-fontes` (OFL, autoria do time) | 1 peso | Coerente com o lettering do logo; nítida em escala inteira |

**IBM Plex Sans:**
- É humanista com personalidade: curvas com tensão e terminais retos, quente sem ser fofa.
- Tem altura-x confortável e espaçamento firme para painéis densos a 13–14 px.
- Tem números tabulares (`font-variant-numeric: tabular-nums`) para métricas.
- Cobre o latim estendido, ou seja, PT-BR completo (á à â ã é ê í ó ô õ ú ü ç e as maiúsculas).

**JetBrains Mono:**
- Foi feita para código.
- Tem altura-x alta e formas de `0/O` e `1/l/I` claramente distintas (o `design-icones-fontes` confere no specimen; se
  algum par falhar, o plano B é IBM Plex Mono, OFL).
- **Desligue as ligaduras** (`font-variant-ligatures: none`): comando mostrado tem que ser exatamente o executado.

**Escala da UI** (mobile não se aplica; desktop, base 14 px):

| Nível | Tamanho / altura de linha | Peso | Tracking | Uso |
|---|---|---|---|---|
| Display | 32 / 40 px | 600 | −0,5 % | Número grande de métrica, vazio de tela |
| Título 1 | 24 / 32 px | 600 | −0,25 % | Título de tela |
| Título 2 | 20 / 28 px | 600 | 0 | Título de painel |
| Título 3 | 16 / 24 px | 600 | 0 | Seção de painel |
| Corpo | 14 / 20 px | 400 | 0 | Texto padrão |
| Corpo forte | 14 / 20 px | 500 | 0 | Rótulo, botão |
| Pequeno | 13 / 18 px | 400 | +0,25 % | Metadado, tabela densa (mínimo para texto corrido) |
| Legenda | 12 / 16 px | 500 | +0,5 % | Etiqueta, chip, carimbo de tempo (nunca frase longa) |
| Mono | 13 / 20 px | 400 | 0 | Comandos, caminhos, logs |

### 6.1 Direção da fonte pixel `Escritorio Pixel` (para o `design-icones-fontes`)

- **Base:** o lettering do logo (`logos/source/lettering.json`) é o "corpo grande" da família. A fonte da cena é a mesma
  ideia **em meia resolução**:
  - traço de 1 px;
  - altura de versal 7 px, altura-x 5 px, descendente 2 px;
  - acentos em até 2 px acima da versal (o til em 2 px, como no logo);
  - entrelinha de 11 px.
- **Forma:**
  - cantos externos chanfrados em 1 px quando a letra tiver 4+ px de largura (como no logo);
  - "a" de dois andares;
  - "g" de um andar;
  - "0" com barra ou ponto, distinto de "O";
  - "1" com pé, distinto de "l" e "I";
  - largura proporcional e 1 px entre letras.
- **Conjunto mínimo:**
  - ASCII imprimível;
  - acentos do PT-BR (á à â ã é ê í ó ô õ ú ü ç e as maiúsculas);
  - «…» como **um** glifo de 3 px;
  - — – " " ' ' º ª · • ×;
  - setas ← → ↑ ↓.
- **Render:** só em escala inteira (1×, 2×, 3×), sem antialias (`image-rendering: pixelated`), na cor
  `neutral.100` sobre placa `neutral.950` (balão) ou na cor do crachá.
- **Uso:** crachá com nome (até ~14 caracteres a 1×; o resto vai no painel) e balão da cena. Nunca em painel de UI.
- **Licença:** OFL 1.1, autoria do time, registrada no `docs/design/pixel-art.md`.

---

## 7. Direção de arte da pixel art (para o `design-icones-fontes`)

### 7.1 Clima

É um escritório à noite, aconchegante e silencioso. É **um lugar habitado**: canecas, papéis, plantas, livros tortos na
estante. A luz quente vem de dentro (abajures, telas) e a noite fria fica nas janelas. O ritmo é calmo. No modo dia
(horário local), a janela clareia e a luz geral sobe, mas o app continua no tema escuro.

### 7.2 Fontes de luz

| Fonte | Cor | Efeito na cena |
|---|---|---|
| Abajur de mesa e de chão | `primary.100`–`300` na cúpula; poça `primary.500`–`600` no chão | Poça elíptica 2:1 no piso, com 2–3 degraus de cor e sem gradiente suave. É a luz principal de cada ilha |
| Janela | `night.900`–`700` à noite (lua e estrelas em `primary.100`/`night.300`); `night.300`–`200` de dia | Contraluz frio na parede e nas bordas dos objetos virados para a janela |
| Monitor CRT | `phosphor.300`–`500` na tela (código rolando em linhas de 1 px) | Rebate de 1–2 px verde no rosto e nas mãos do personagem sentado |
| Luz geral (ambiente) | Dia: neutros sobem 1 degrau. Noite: base | Muda por faixa de horário, em degraus (sem interpolação contínua) |

### 7.3 Contorno, sombreamento e saturação

- **Contorno seletivo:**
  - A silhueta externa usa um marrom muito escuro (`neutral.950` ou `primary.950`), nunca `#000`.
  - Linhas internas usam um degrau mais escuro da cor local (ex.: camisa `area.X.400` → linha `area.X.600`).
  - Do lado iluminado, o contorno some (como nos topos das paredes do símbolo).
- **Sombreamento:**
  - 3 tons por material: luz `.300`, base `.400`/`.500`, sombra `.600`/`.700`.
  - **Mudança de matiz:** as sombras puxam para a noite (`night`) e as luzes puxam para o âmbar.
  - Não use dithering em personagens. Em superfícies grandes, no máximo xadrez 2×2.
- **Saturação:** moderada. As cores saturadas ficam para a roupa (cor da área), as telas e a luz. O resto (madeira,
  paredes, móveis) é neutro quente.
- **Paleta da cena:** o **cenário** (móveis, piso, paredes, luz, UI da cena) usa ≤ 64 cores indexadas, todas vindas de
  `palette.json` (indexe os tokens; não crie hex soltos). Isso ajuda o atlas e o RNF-04.
  - *Exceção aprovada pelo lead-design (1.0.1):* `palette.json` não tem pele nem cabelo. O kit de pixel art define as
    rampas **só da cena** `skin.*` (≥ 6 tons) e `hair.*` (≥ 10 cores), e, se precisar, `foliage.*` (plantas), em OKLCH + hex
    no próprio `packages/brand-assets/pixel/palette.json`, com o mesmo método de rampa. Roupa de área continua vindo de
    `area.*`. O total da cena com personagens fica ≤ 160 cores.

### 7.4 Personagens

- **Proporção:** legíveis a 16–24 px de largura (2 a 2,5 cabeças de altura).
  - Cabeça com ~40 % da altura.
  - Corpo simples com mãos de 1–2 px.
  - Olhos de 1 px, ou 2 px de altura quando piscam.
- **Leitura:** cada personagem é reconhecível pela silhueta (cabelo e acessório) e pela cor da roupa (área).
- **Cor da área na roupa:**
  - A peça principal (blusa, camisa ou moletom) usa a família da área: base `.400`, sombra `.600`, luz `.300`.
  - A calça é neutra (`neutral.700`–`800`).
  - Nenhum outro elemento do personagem usa a cor da área. Assim a área se lê de longe.
- **Hierarquia:**

  | Papel | Diferença visual |
  |---|---|
  | **Subagente** | Roupa da área, sem detalhe extra |
  | **Lead** | Mesma roupa da área + uma peça por cima em `.600` da área (colete, cardigã ou lenço) + crachá com borda dourada (`area.techlead.400`) |
  | **TechLead** | Roupa em `area.techlead` (ouro) com blazer ou cardigã `.600`, caneca própria, sala própria com abajur de chão. É o único com abajur de chão |
  | **Visitante** | Roupa neutra (`neutral.500`/`600`) sem cor de área, crachá "visitante" em `neutral.300`, um acessório de "fora" (mochila ou casaco) |

- **Estados na cena:**
  - balão com ícone em pixel (cores de `status.*`, sempre com ícone);
  - pose: sentado digitando (`working`), mão no queixo (`thinking`), recostado (`idle`), congelado com ícone de pausa
    (`paused`), de pé e quieto com ícone de quadrado (`stopped`), ícone de alerta (`error`), segurando papel
    (`delivered`), acenando com pulso rosa (`needs-you`).

### 7.5 O que não fazer

- Não imitar jogos, franquias ou obras existentes (personagens, móveis icônicos, paletas assinadas, tipografia de jogo).
  Referências só por princípio: "isométrico 2:1", "contorno seletivo", "luz quente de abajur", "poucas cores".
- Não usar preto puro, branco puro, gradiente suave, antialias, sub-pixel, rotação livre ou escala não inteira.
- Não usar cor de estado na roupa e não usar cor de área em balão de estado.
- Não usar asset de terceiros, imagem gerada por IA ou fonte comercial. Tudo é desenhado pelo time como dados.

---

## 8. Movimento e som

- **Movimento calmo:**
  - transições de 120–240 ms com `ease-out` na UI;
  - na cena, animação em quadros (4–8 fps para personagens) e luz em degraus.
- **Nada de piscar agressivo:**
  - Alerta pisca no máximo 1 vez por segundo, com amplitude suave: o pulso do `needs-you` é uma opacidade de 100 → 60 %
    num ciclo de 1,6 s.
  - Nunca mais de 3 flashes por segundo (WCAG 2.3.1).
  - Cursor e telas CRT na cena "rolam", não piscam.
- **`prefers-reduced-motion: reduce`:**
  - Sem pulso: `needs-you` fica com halo fixo + ícone.
  - Personagens se teleportam em vez de andar, ou andam com 2 quadros.
  - Sem rolagem de código no CRT.
  - Transições de UI viram cortes ou fades de até 80 ms.
  - O som continua: é independente do movimento.
- **Identidade sonora:**
  - São sons procedurais (WebAudio), macios e de madeira e papel: teclado, passos, entrega, erro, precisa de você, onda
    concluída, projeto entregue e um ambiente noturno opcional.
  - Há mudo global e mudo por barramento (`ui`, `cena`, `ambiente`).
  - O `precisa-de-voce` é o único que abaixa a cena e se repete no máximo 2 vezes.
  - Spec completa: **`docs/design/sons.md`**. Receitas: `packages/brand-assets/sounds/sounds.json`.

---

## 9. Iconografia (direção)

- **UI:**
  - Controles genéricos usam `lucide-react` (ISC, já no scaffold).
  - Os ícones de **estado** (8) e de **área** (9) são próprios (`design-icones-fontes`), no mesmo grid do Lucide:
    - 24 × 24 px, área viva de 20 px;
    - traço 2 px, pontas e junções arredondadas;
    - sem preenchimento, salvo um ponto de 2–4 px quando for parte do significado;
    - cor por `currentColor`.
  - Tamanhos de uso: 16 px (densidade alta, traço 1,5 px proporcional), 20 px e 24 px.
- **Ideias de ícone de estado** (a forma é do `design-icones-fontes`, que é quem decide):

  | Estado | Ideia |
  |---|---|
  | `working` | Teclado ou cursor |
  | `thinking` | Balão com reticências |
  | `idle` | Xícara ou lua |
  | `paused` | Duas barras |
  | `stopped` | Quadrado |
  | `error` | Triângulo com exclamação |
  | `delivered` | Folha com visto |
  | `needs-you` | Mão levantada ou sino |

  Cada um precisa ser distinguível só pela forma, em preto e branco.
- **Ícones de área:** pictogramas simples ligados ao ofício (ex.: janela de navegador para frontend, engrenagem ou
  servidor para backend, cilindro para dados, nuvem ou rack para infra, pincel para design, lupa com visto para qa, cadeado
  para segurança, celular para mobile, abajur para TechLead).
- **Cena:** ícones em pixel (balões e crachás) no grid da pixel art, com 1 px de traço, na paleta da cena e sem
  antialias.

---

## 10. Ícone do app

- **Conceito:** o símbolo "A sala acesa" com **forma própria** (sem placa): a silhueta hexagonal do canto isométrico,
  com fundo transparente. Lê bem na barra de tarefas escura e clara.
  - Na barra escura, quem desenha a silhueta são os topos das paredes, a madeira e a parede azul.
  - Na barra clara, quem desenha é o contorno inferior marrom-escuro.
- **Desenho por tamanho (pixel-hinted):**
  - 16, 24, 32, 48 e 64 px são desenhados no próprio grid (fontes em `app-icon/source/icon-<n>.json`; o 24 é o
    `logos/source/symbol.json`);
  - 128, 256 e 512 px são o mestre de 64 escalado por 2×, 4× e 8× (vizinho mais próximo).
  - A partir do 32 entram as tábuas do piso, a moldura e o mainel da janela e estrelas. No 16 ficam só a silhueta, a
    cúpula, a haste, a poça e a janela com a lua.
- **Regras:**
  - Nunca reduzir um tamanho grande para gerar um pequeno: cada tamanho pequeno é desenhado à mão.
  - Sem antialias: o alfa é 0 ou 255 (o teste confere isso).
  - `app.ico` tem 16, 24, 32, 48 e 64 em BMP 32 bpp e 128 e 256 em PNG. O instalador NSIS e o atalho usam esse arquivo.
  - Não pôr texto, selo ou cantos arredondados de "app de celular" no ícone.
- **Gerar e verificar:**
  - `pnpm --filter @escritorio/brand-assets app-icon`;
  - `pnpm --filter @escritorio/brand-assets ico:verify`.
- **Preview:** `docs/design/previews/marca/app-icon-taskbar.png`. Mostra barra escura e clara do Windows 11, em 100 % e
  ampliada 4×.

---

## 11. Origem e licença dos assets

| Asset | Origem | Licença |
|---|---|---|
| Símbolo, lettering, ícone do app (todos os tamanhos), versões do logo | Desenhados pixel a pixel pelo time (design-marca-artes), como dados JSON em `logos/source/` e `app-icon/source/` | Próprios do projeto |
| Paleta | Gerada por script a partir de parâmetros OKLCH próprios | Própria do projeto |
| Sons | Receitas procedurais próprias; WAVs sintetizados pelo `render-sounds.ts` | Próprios do projeto |
| Previews (PNG) | Renderizados por `render-previews.ts` (`@resvg/resvg-js`, MPL-2.0, só ferramenta de dev). As legendas usam a fonte do sistema (Segoe UI), que **não** é distribuída | Material de revisão |
| Fontes de UI (a empacotar na rodada 2) | IBM Plex Sans, JetBrains Mono, via `@fontsource/*` | OFL-1.1 |

**Nenhum asset de terceiros, nenhuma foto de banco, nenhuma imagem gerada por IA.** Figma e Canva não foram usados.

---

## Apêndice A — Contraste WCAG 2.2 de todos os pares documentados

Gerado por `node scripts/build-palette.ts` (mesmo conteúdo em `palette/palette-analysis.json`). "só texto grande" e "proibido para texto" marcam os pares que **não** podem ser usados para texto normal.

| Grupo | Uso | Frente | Fundo | Razão | Alvo | Resultado |
|---|---|---|---|---:|---:|---|
| texto | texto primário | `neutral.50` #f8f2ee | `neutral.950` #18120e | 16,72:1 | 4,50 | ok (AA) |
| texto | texto primário | `neutral.50` #f8f2ee | `neutral.900` #241c17 | 15,10:1 | 4,50 | ok (AA) |
| texto | texto primário | `neutral.50` #f8f2ee | `neutral.800` #332b24 | 12,52:1 | 4,50 | ok (AA) |
| texto | texto primário | `neutral.50` #f8f2ee | `neutral.700` #4a4039 | 9,08:1 | 4,50 | ok (AA) |
| texto | texto primário (alternativo) | `neutral.100` #ede4df | `neutral.950` #18120e | 14,81:1 | 4,50 | ok (AA) |
| texto | texto primário (alternativo) | `neutral.100` #ede4df | `neutral.900` #241c17 | 13,37:1 | 4,50 | ok (AA) |
| texto | texto primário (alternativo) | `neutral.100` #ede4df | `neutral.800` #332b24 | 11,09:1 | 4,50 | ok (AA) |
| texto | texto primário (alternativo) | `neutral.100` #ede4df | `neutral.700` #4a4039 | 8,05:1 | 4,50 | ok (AA) |
| texto | texto secundário | `neutral.300` #c3b6ad | `neutral.950` #18120e | 9,38:1 | 4,50 | ok (AA) |
| texto | texto secundário | `neutral.300` #c3b6ad | `neutral.900` #241c17 | 8,47:1 | 4,50 | ok (AA) |
| texto | texto secundário | `neutral.300` #c3b6ad | `neutral.800` #332b24 | 7,02:1 | 4,50 | ok (AA) |
| texto | texto secundário | `neutral.300` #c3b6ad | `neutral.700` #4a4039 | 5,09:1 | 4,50 | ok (AA) |
| texto | texto terciário | `neutral.400` #a6988e | `neutral.950` #18120e | 6,63:1 | 4,50 | ok (AA) |
| texto | texto terciário | `neutral.400` #a6988e | `neutral.900` #241c17 | 5,99:1 | 4,50 | ok (AA) |
| texto | texto terciário | `neutral.400` #a6988e | `neutral.800` #332b24 | 4,96:1 | 4,50 | ok (AA) |
| texto | texto terciário | `neutral.400` #a6988e | `neutral.700` #4a4039 | 3,60:1 | 4,50 | **só texto grande (≥ 18,66 px negrito / 24 px)** |
| texto | texto desabilitado (não é conteúdo) | `neutral.500` #86796f | `neutral.950` #18120e | 4,40:1 | 4,50 | **só texto grande (≥ 18,66 px negrito / 24 px)** |
| texto | texto desabilitado (não é conteúdo) | `neutral.500` #86796f | `neutral.900` #241c17 | 3,97:1 | 4,50 | **só texto grande (≥ 18,66 px negrito / 24 px)** |
| texto | texto desabilitado (não é conteúdo) | `neutral.500` #86796f | `neutral.800` #332b24 | 3,29:1 | 4,50 | **só texto grande (≥ 18,66 px negrito / 24 px)** |
| texto | texto desabilitado (não é conteúdo) | `neutral.500` #86796f | `neutral.700` #4a4039 | 2,39:1 | 4,50 | **proibido para texto** |
| marca | texto de destaque / link | `primary.300` #f8b35f | `neutral.950` #18120e | 10,25:1 | 4,50 | ok (AA) |
| foco | anel de foco (2 px) | `primary.400` #e39200 | `neutral.950` #18120e | 7,40:1 | 3,00 | ok (componente) |
| borda | borda de campo/componente | `neutral.500` #86796f | `neutral.950` #18120e | 4,40:1 | 3,00 | ok (componente) |
| marca | texto de destaque / link | `primary.300` #f8b35f | `neutral.900` #241c17 | 9,26:1 | 4,50 | ok (AA) |
| foco | anel de foco (2 px) | `primary.400` #e39200 | `neutral.900` #241c17 | 6,68:1 | 3,00 | ok (componente) |
| borda | borda de campo/componente | `neutral.500` #86796f | `neutral.900` #241c17 | 3,97:1 | 3,00 | ok (componente) |
| marca | texto de destaque / link | `primary.300` #f8b35f | `neutral.800` #332b24 | 7,68:1 | 4,50 | ok (AA) |
| foco | anel de foco (2 px) | `primary.400` #e39200 | `neutral.800` #332b24 | 5,54:1 | 3,00 | ok (componente) |
| borda | borda de campo/componente | `neutral.500` #86796f | `neutral.800` #332b24 | 3,29:1 | 3,00 | ok (componente) |
| borda | divisória (decorativa) | `neutral.700` #4a4039 | `neutral.900` #241c17 | 1,66:1 | 3,00 | **decorativa (não identifica componente)** |
| marca | texto no botão primário | `neutral.950` #18120e | `primary.400` #e39200 | 7,40:1 | 4,50 | ok (AA) |
| marca | texto no botão primário (hover) | `neutral.950` #18120e | `primary.300` #f8b35f | 10,25:1 | 4,50 | ok (AA) |
| claro | texto sobre fundo claro | `neutral.950` #18120e | `neutral.50` #f8f2ee | 16,72:1 | 4,50 | ok (AA) |
| claro | destaque âmbar sobre fundo claro | `primary.700` #794b00 | `neutral.50` #f8f2ee | 6,71:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.techlead.300` #f7cc74 | `neutral.950` #18120e | 12,23:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.techlead.300` #f7cc74 | `neutral.900` #241c17 | 11,04:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.techlead.300` #f7cc74 | `neutral.800` #332b24 | 9,16:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.techlead.400` #e3ac26 | `neutral.950` #18120e | 9,01:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.techlead.400` #e3ac26 | `neutral.900` #241c17 | 8,13:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.techlead.400` #e3ac26 | `neutral.800` #332b24 | 6,74:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.techlead.400` #e3ac26 | 9,01:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.techlead.200` #fcdfa8 | `area.techlead.900` #3e2c00 | 10,39:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.techlead.500` #c29101 | `neutral.900` #241c17 | 5,86:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.frontend.300` #ffbdaf | `neutral.950` #18120e | 11,62:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.frontend.300` #ffbdaf | `neutral.900` #241c17 | 10,49:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.frontend.300` #ffbdaf | `neutral.800` #332b24 | 8,70:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.frontend.400` #ff8f79 | `neutral.950` #18120e | 8,36:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.frontend.400` #ff8f79 | `neutral.900` #241c17 | 7,54:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.frontend.400` #ff8f79 | `neutral.800` #332b24 | 6,26:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.frontend.400` #ff8f79 | 8,36:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.frontend.200` #ffd6ce | `area.frontend.900` #501a11 | 10,53:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.frontend.500` #e46f59 | `neutral.900` #241c17 | 5,36:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.backend.300` #7fd9a3 | `neutral.950` #18120e | 10,92:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.backend.300` #7fd9a3 | `neutral.900` #241c17 | 9,86:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.backend.300` #7fd9a3 | `neutral.800` #332b24 | 8,17:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.backend.400` #41c17d | `neutral.950` #18120e | 8,08:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.backend.400` #41c17d | `neutral.900` #241c17 | 7,30:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.backend.400` #41c17d | `neutral.800` #332b24 | 6,05:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.backend.400` #41c17d | 8,08:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.backend.200` #b0e9c4 | `area.backend.900` #00341b | 10,15:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.backend.500` #13a563 | `neutral.900` #241c17 | 5,26:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.dados.300` #4eb8dc | `neutral.950` #18120e | 8,14:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.dados.300` #4eb8dc | `neutral.900` #241c17 | 7,35:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.dados.300` #4eb8dc | `neutral.800` #332b24 | 6,09:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.dados.400` #009cc4 | `neutral.950` #18120e | 5,79:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.dados.400` #009cc4 | `neutral.900` #241c17 | 5,23:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.dados.400` #009cc4 | `neutral.800` #332b24 | 4,33:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.dados.400` #009cc4 | 5,79:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.dados.200` #95d4ed | `area.dados.900` #002733 | 9,65:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.dados.500` #007fa0 | `neutral.900` #241c17 | 3,62:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.infra.300` #9ba1f2 | `neutral.950` #18120e | 7,75:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.infra.300` #9ba1f2 | `neutral.900` #241c17 | 7,00:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.infra.300` #9ba1f2 | `neutral.800` #332b24 | 5,80:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.infra.400` #7d80e6 | `neutral.950` #18120e | 5,39:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.infra.400` #7d80e6 | `neutral.900` #241c17 | 4,87:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.infra.400` #7d80e6 | `neutral.800` #332b24 | 4,04:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.infra.400` #7d80e6 | 5,39:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.infra.200` #bfc5fc | `area.infra.900` #1c1b48 | 9,70:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.infra.500` #6465c8 | `neutral.900` #241c17 | 3,38:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.design.300` #e894c2 | `neutral.950` #18120e | 8,35:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.design.300` #e894c2 | `neutral.900` #241c17 | 7,54:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.design.300` #e894c2 | `neutral.800` #332b24 | 6,25:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.design.400` #d66daa | `neutral.950` #18120e | 5,86:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.design.400` #d66daa | `neutral.900` #241c17 | 5,29:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.design.400` #d66daa | `neutral.800` #332b24 | 4,38:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.design.400` #d66daa | 5,86:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.design.200` #f6bbda | `area.design.900` #40102e | 9,79:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.design.500` #b8518e | `neutral.900` #241c17 | 3,67:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.qa.300` #b6ad4e | `neutral.950` #18120e | 8,02:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.qa.300` #b6ad4e | `neutral.900` #241c17 | 7,24:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.qa.300` #b6ad4e | `neutral.800` #332b24 | 6,00:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.qa.400` #9c9100 | `neutral.950` #18120e | 5,71:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.qa.400` #9c9100 | `neutral.900` #241c17 | 5,16:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.qa.400` #9c9100 | `neutral.800` #332b24 | 4,28:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.qa.400` #9c9100 | 5,71:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.qa.200` #d2cd91 | `area.qa.900` #272300 | 9,71:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.qa.500` #7f7500 | `neutral.900` #241c17 | 3,55:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.seguranca.300` #d0b7ff | `neutral.950` #18120e | 10,51:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.seguranca.300` #d0b7ff | `neutral.900` #241c17 | 9,49:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.seguranca.300` #d0b7ff | `neutral.800` #332b24 | 7,87:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.seguranca.400` #b891f9 | `neutral.950` #18120e | 7,47:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.seguranca.400` #b891f9 | `neutral.900` #241c17 | 6,75:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.seguranca.400` #b891f9 | `neutral.800` #332b24 | 5,59:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.seguranca.400` #b891f9 | 7,47:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.seguranca.200` #e1d2ff | `area.seguranca.900` #321f4d | 10,33:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.seguranca.500` #9c76da | `neutral.900` #241c17 | 4,80:1 | 3,00 | ok (componente) |
| area | texto/rótulo da cor | `area.mobile.300` #77f0ec | `neutral.950` #18120e | 13,66:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.mobile.300` #77f0ec | `neutral.900` #241c17 | 12,33:1 | 4,50 | ok (AA) |
| area | texto/rótulo da cor | `area.mobile.300` #77f0ec | `neutral.800` #332b24 | 10,23:1 | 4,50 | ok (AA) |
| area | ponto/ícone/tom-base | `area.mobile.400` #01d7d3 | `neutral.950` #18120e | 10,30:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.mobile.400` #01d7d3 | `neutral.900` #241c17 | 9,30:1 | 3,00 | ok (componente) |
| area | ponto/ícone/tom-base | `area.mobile.400` #01d7d3 | `neutral.800` #332b24 | 7,71:1 | 3,00 | ok (componente) |
| area | chip sólido (texto escuro) | `neutral.950` #18120e | `area.mobile.400` #01d7d3 | 10,30:1 | 4,50 | ok (AA) |
| area | chip suave (texto) | `area.mobile.200` #adf7f3 | `area.mobile.900` #003938 | 10,58:1 | 4,50 | ok (AA) |
| area | borda do chip suave | `area.mobile.500` #00b7b3 | `neutral.900` #241c17 | 6,72:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.working.300` #9ae0a4 | `neutral.950` #18120e | 11,99:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.working.300` #9ae0a4 | `neutral.900` #241c17 | 10,83:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.working.300` #9ae0a4 | `neutral.800` #332b24 | 8,98:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.working.400` #6bc87b | `neutral.950` #18120e | 8,99:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.working.400` #6bc87b | `neutral.900` #241c17 | 8,12:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.working.400` #6bc87b | `neutral.800` #332b24 | 6,73:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.working.400` #6bc87b | 8,99:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.working.200` #bfedc4 | `status.working.900` #083715 | 10,29:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.working.500` #4eab60 | `neutral.900` #241c17 | 5,84:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.thinking.300` #d6cfff | `neutral.950` #18120e | 12,57:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.thinking.300` #d6cfff | `neutral.900` #241c17 | 11,35:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.thinking.300` #d6cfff | `neutral.800` #332b24 | 9,41:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.thinking.400` #baabff | `neutral.950` #18120e | 9,15:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.thinking.400` #baabff | `neutral.900` #241c17 | 8,26:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.thinking.400` #baabff | `neutral.800` #332b24 | 6,85:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.thinking.400` #baabff | 9,15:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.thinking.200` #e5e1ff | `status.thinking.900` #31294e | 10,62:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.thinking.500` #9f8ee1 | `neutral.900` #241c17 | 5,93:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.idle.300` #c0b4a3 | `neutral.950` #18120e | 9,10:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.idle.300` #c0b4a3 | `neutral.900` #241c17 | 8,22:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.idle.300` #c0b4a3 | `neutral.800` #332b24 | 6,81:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.idle.400` #a69782 | `neutral.950` #18120e | 6,51:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.idle.400` #a69782 | `neutral.900` #241c17 | 5,88:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.idle.400` #a69782 | `neutral.800` #332b24 | 4,88:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.idle.400` #a69782 | 6,51:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.idle.200` #d8d0c4 | `status.idle.900` #2c251c | 9,90:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.idle.500` #8b7c68 | `neutral.900` #241c17 | 4,13:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.paused.300` #82b7e4 | `neutral.950` #18120e | 8,70:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.paused.300` #82b7e4 | `neutral.900` #241c17 | 7,85:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.paused.300` #82b7e4 | `neutral.800` #332b24 | 6,51:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.paused.400` #569cd4 | `neutral.950` #18120e | 6,28:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.paused.400` #569cd4 | `neutral.900` #241c17 | 5,67:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.paused.400` #569cd4 | `neutral.800` #332b24 | 4,70:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.paused.400` #569cd4 | 6,28:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.paused.200` #b0d3f2 | `status.paused.900` #042740 | 9,82:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.paused.500` #3a80b7 | `neutral.900` #241c17 | 3,95:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.stopped.300` #9da3b2 | `neutral.950` #18120e | 7,35:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.stopped.300` #9da3b2 | `neutral.900` #241c17 | 6,63:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.stopped.300` #9da3b2 | `neutral.800` #332b24 | 5,50:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.stopped.400` #80879a | `neutral.950` #18120e | 5,17:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.stopped.400` #80879a | `neutral.900` #241c17 | 4,67:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.stopped.400` #80879a | `neutral.800` #332b24 | 3,87:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.stopped.400` #80879a | 5,17:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.stopped.200` #c2c5d0 | `status.stopped.900` #1d2029 | 9,44:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.stopped.500` #666d7f | `neutral.900` #241c17 | 3,24:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.error.300` #ed8570 | `neutral.950` #18120e | 7,24:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.error.300` #ed8570 | `neutral.900` #241c17 | 6,53:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.error.300` #ed8570 | `neutral.800` #332b24 | 5,42:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.error.400` #de5a43 | `neutral.950` #18120e | 4,99:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.error.400` #de5a43 | `neutral.900` #241c17 | 4,51:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.error.400` #de5a43 | `neutral.800` #332b24 | 3,74:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.error.400` #de5a43 | 4,99:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.error.200` #fcb3a4 | `status.error.900` #440600 | 9,53:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.error.500` #bf3d27 | `neutral.900` #241c17 | 3,12:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.delivered.300` #e5b560 | `neutral.950` #18120e | 9,82:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.delivered.300` #e5b560 | `neutral.900` #241c17 | 8,86:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.delivered.300` #e5b560 | `neutral.800` #332b24 | 7,35:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.delivered.400` #d19500 | `neutral.950` #18120e | 7,08:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.delivered.400` #d19500 | `neutral.900` #241c17 | 6,39:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.delivered.400` #d19500 | `neutral.800` #332b24 | 5,30:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.delivered.400` #d19500 | 7,08:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.delivered.200` #f1d19c | `status.delivered.900` #372500 | 10,05:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.delivered.500` #ae7c00 | `neutral.900` #241c17 | 4,53:1 | 3,00 | ok (componente) |
| status | texto/rótulo da cor | `status.needs-you.300` #ffccdf | `neutral.950` #18120e | 13,21:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.needs-you.300` #ffccdf | `neutral.900` #241c17 | 11,93:1 | 4,50 | ok (AA) |
| status | texto/rótulo da cor | `status.needs-you.300` #ffccdf | `neutral.800` #332b24 | 9,89:1 | 4,50 | ok (AA) |
| status | ponto/ícone/tom-base | `status.needs-you.400` #ff9cc5 | `neutral.950` #18120e | 9,56:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.needs-you.400` #ff9cc5 | `neutral.900` #241c17 | 8,63:1 | 3,00 | ok (componente) |
| status | ponto/ícone/tom-base | `status.needs-you.400` #ff9cc5 | `neutral.800` #332b24 | 7,15:1 | 3,00 | ok (componente) |
| status | chip sólido (texto escuro) | `neutral.950` #18120e | `status.needs-you.400` #ff9cc5 | 9,56:1 | 4,50 | ok (AA) |
| status | chip suave (texto) | `status.needs-you.200` #ffdfeb | `status.needs-you.900` #591036 | 10,96:1 | 4,50 | ok (AA) |
| status | borda do chip suave | `status.needs-you.500` #fd63ac | `neutral.900` #241c17 | 6,03:1 | 3,00 | ok (componente) |

Pares: 187 · abaixo do alvo: 6

## Apêndice B — ΔE OKLab e simulações de daltonismo

Simulação: Machado, Oliveira e Fernandes (2009), severidade 1,0, aplicada em sRGB linear; ΔE medido em OKLab sobre as cores simuladas.

### ΔE OKLab entre as áreas (tom-base 400)

| | techlead | frontend | backend | dados | infra | design | qa | seguranca | mobile |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **techlead** | — | 0,127 | 0,184 | 0,287 | 0,325 | 0,247 | 0,140 | 0,289 | 0,233 |
| **frontend** | 0,127 | — | 0,259 | 0,287 | 0,270 | 0,146 | 0,202 | 0,212 | 0,274 |
| **backend** | 0,184 | 0,259 | — | 0,174 | 0,277 | 0,302 | 0,148 | 0,286 | 0,115 |
| **dados** | 0,287 | 0,287 | 0,174 | — | 0,129 | 0,239 | 0,224 | 0,191 | 0,167 |
| **infra** | 0,325 | 0,270 | 0,277 | 0,129 | — | 0,166 | 0,287 | 0,104 | 0,249 |
| **design** | 0,247 | 0,146 | 0,302 | 0,239 | 0,166 | — | 0,247 | 0,131 | 0,303 |
| **qa** | 0,140 | 0,202 | 0,148 | 0,224 | 0,287 | 0,247 | — | 0,298 | 0,241 |
| **seguranca** | 0,289 | 0,212 | 0,286 | 0,191 | 0,104 | 0,131 | 0,298 | — | 0,240 |
| **mobile** | 0,233 | 0,274 | 0,115 | 0,167 | 0,249 | 0,303 | 0,241 | 0,240 | — |

Mínimo: **infra × seguranca = 0,104**

### ΔE OKLab entre os estados (tom-base 400)

| | working | thinking | idle | paused | stopped | error | delivered | needs-you |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **working** | — | 0,249 | 0,153 | 0,207 | 0,206 | 0,291 | 0,168 | 0,266 |
| **thinking** | 0,249 | — | 0,180 | 0,147 | 0,185 | 0,270 | 0,267 | 0,129 |
| **idle** | 0,153 | 0,180 | — | 0,144 | 0,088 | 0,155 | 0,115 | 0,176 |
| **paused** | 0,207 | 0,147 | 0,144 | — | 0,095 | 0,271 | 0,257 | 0,236 |
| **stopped** | 0,206 | 0,185 | 0,088 | 0,095 | — | 0,188 | 0,196 | 0,222 |
| **error** | 0,291 | 0,270 | 0,155 | 0,271 | 0,188 | — | 0,151 | 0,201 |
| **delivered** | 0,168 | 0,267 | 0,115 | 0,257 | 0,196 | 0,151 | — | 0,210 |
| **needs-you** | 0,266 | 0,129 | 0,176 | 0,236 | 0,222 | 0,201 | 0,210 | — |

Mínimo: **idle × stopped = 0,088**

### Simulação de daltonismo — áreas

| Simulação | Par mais próximo | Colapsam (ΔE < 0,04) | Próximos (0,04–0,08) |
|---|---|---|---|
| protanopia | frontend×backend (0,061) | — | frontend×backend (0,061), dados×design (0,062), infra×seguranca (0,073) |
| deuteranopia | dados×infra (0,060) | — | techlead×frontend (0,066), frontend×backend (0,062), dados×infra (0,060) |
| tritanopia | techlead×frontend (0,064) | — | techlead×frontend (0,064), frontend×design (0,068), backend×dados (0,066), dados×infra (0,064) |

### Simulação de daltonismo — estados

| Simulação | Par mais próximo | Colapsam (ΔE < 0,04) | Próximos (0,04–0,08) |
|---|---|---|---|
| protanopia | idle×stopped (0,077) | — | idle×stopped (0,077), paused×needs-you (0,079) |
| deuteranopia | working×idle (0,077) | — | working×idle (0,077), idle×error (0,078) |
| tritanopia | idle×stopped (0,079) | — | idle×stopped (0,079) |



## Apêndice C — Paleta completa (hex · L C H)

**Marca e apoio**

| Degrau | neutral | primary | phosphor | night |
|---|---|---|---|---|
| 50 | `#f8f2ee` 0.965 0.008 58.0 | `#fff3e6` 0.970 0.022 70.0 | `#e8faf0` 0.970 0.023 162.0 | `#f0f5ff` 0.970 0.013 262.0 |
| 100 | `#ede4df` 0.925 0.012 58.0 | `#ffe5c8` 0.935 0.048 70.0 | `#d4f2e2` 0.935 0.039 162.0 | `#e1eaf9` 0.935 0.022 262.0 |
| 200 | `#d9cfc7` 0.860 0.016 58.0 | `#fed09b` 0.885 0.086 70.0 | `#b2e8cc` 0.885 0.068 162.0 | `#cbdaf4` 0.885 0.039 262.0 |
| 300 | `#c3b6ad` 0.785 0.020 58.0 | `#f8b35f` 0.815 0.129 70.0 | `#83d7ae` 0.815 0.101 162.0 | `#aec3e9` 0.815 0.059 262.0 |
| 400 | `#a6988e` 0.690 0.022 58.0 | `#e39200` 0.725 0.157 70.0 | `#49bf8d` 0.725 0.130 162.0 | `#8da7d6` 0.725 0.075 262.0 |
| 500 | `#86796f` 0.585 0.022 58.0 | `#bf7900` 0.635 0.138 70.0 | `#22a272` 0.635 0.130 162.0 | `#728bb9` 0.635 0.075 262.0 |
| 600 | `#675b52` 0.480 0.021 58.0 | `#9b6200` 0.545 0.118 70.0 | `#00855a` 0.545 0.119 162.0 | `#5a709a` 0.545 0.070 262.0 |
| 700 | `#4a4039` 0.380 0.019 58.0 | `#794b00` 0.455 0.099 70.0 | `#006745` 0.455 0.100 162.0 | `#43577a` 0.455 0.063 262.0 |
| 800 | `#332b24` 0.295 0.017 58.0 | `#583600` 0.365 0.079 70.0 | `#004b31` 0.365 0.080 162.0 | `#2f3e5a` 0.365 0.052 262.0 |
| 900 | `#241c17` 0.235 0.015 58.0 | `#3d2400` 0.285 0.062 70.0 | `#003320` 0.285 0.063 162.0 | `#1f2a3f` 0.285 0.041 262.0 |
| 950 | `#18120e` 0.190 0.013 58.0 | `#2a1700` 0.225 0.049 70.0 | `#002314` 0.225 0.049 162.0 | `#131c2c` 0.225 0.034 262.0 |

**Áreas (1/2)**

| Degrau | techlead | frontend | backend | dados | infra |
|---|---|---|---|---|---|
| 50 | `#fff7e7` 0.978 0.023 84.0 | `#fff4f2` 0.976 0.012 32.0 | `#e7fbee` 0.970 0.027 156.0 | `#e0f5fe` 0.958 0.025 224.0 | `#eef0ff` 0.958 0.020 280.0 |
| 100 | `#fdedcd` 0.950 0.045 84.0 | `#ffe7e2` 0.947 0.027 32.0 | `#d2f3dd` 0.935 0.045 156.0 | `#c5e8f7` 0.911 0.042 224.0 | `#dbdfff` 0.911 0.044 280.0 |
| 200 | `#fcdfa8` 0.915 0.078 84.0 | `#ffd6ce` 0.909 0.047 32.0 | `#b0e9c4` 0.885 0.078 156.0 | `#95d4ed` 0.837 0.073 224.0 | `#bfc5fc` 0.837 0.078 280.0 |
| 300 | `#f7cc74` 0.865 0.117 84.0 | `#ffbdaf` 0.855 0.079 32.0 | `#7fd9a3` 0.815 0.117 156.0 | `#4eb8dc` 0.735 0.109 224.0 | `#9ba1f2` 0.735 0.117 280.0 |
| 400 | `#e3ac26` 0.775 0.150 84.0 | `#ff8f79` 0.765 0.140 32.0 | `#41c17d` 0.725 0.150 156.0 | `#009cc4` 0.645 0.121 224.0 | `#7d80e6` 0.645 0.150 280.0 |
| 500 | `#c29101` 0.685 0.141 84.0 | `#e46f59` 0.675 0.150 32.0 | `#13a563` 0.635 0.150 156.0 | `#007fa0` 0.555 0.104 224.0 | `#6465c8` 0.555 0.150 280.0 |
| 600 | `#a17700` 0.595 0.122 84.0 | `#c15643` 0.585 0.141 32.0 | `#00864e` 0.545 0.132 156.0 | `#00637d` 0.465 0.087 224.0 | `#4d4ba5` 0.465 0.141 280.0 |
| 700 | `#805e00` 0.505 0.104 84.0 | `#9d4131` 0.495 0.126 32.0 | `#00683b` 0.455 0.110 156.0 | `#00495d` 0.375 0.070 224.0 | `#373481` 0.375 0.126 280.0 |
| 800 | `#5c4300` 0.400 0.082 84.0 | `#742b1f` 0.393 0.105 32.0 | `#004c2a` 0.365 0.088 156.0 | `#003646` 0.309 0.058 224.0 | `#282663` 0.309 0.105 280.0 |
| 900 | `#3e2c00` 0.305 0.063 84.0 | `#501a11` 0.301 0.083 32.0 | `#00341b` 0.285 0.069 156.0 | `#002733` 0.253 0.048 224.0 | `#1c1b48` 0.253 0.083 280.0 |
| 950 | `#291c00` 0.237 0.049 84.0 | `#380e08` 0.235 0.068 32.0 | `#002310` 0.225 0.054 156.0 | `#001b24` 0.205 0.038 224.0 | `#121135` 0.205 0.068 280.0 |

**Áreas (2/2)**

| Degrau | design | qa | seguranca | mobile |
|---|---|---|---|---|
| 50 | `#ffedf6` 0.963 0.023 346.0 | `#f4f2de` 0.958 0.027 104.0 | `#f7f3ff` 0.972 0.016 300.0 | `#e6fefd` 0.981 0.025 192.0 |
| 100 | `#fcd9eb` 0.920 0.045 346.0 | `#e6e4c2` 0.911 0.045 104.0 | `#eee6ff` 0.938 0.035 300.0 | `#d1faf8` 0.956 0.042 192.0 |
| 200 | `#f6bbda` 0.855 0.078 346.0 | `#d2cd91` 0.837 0.078 104.0 | `#e1d2ff` 0.891 0.062 300.0 | `#adf7f3` 0.927 0.073 192.0 |
| 300 | `#e894c2` 0.765 0.117 346.0 | `#b6ad4e` 0.735 0.117 104.0 | `#d0b7ff` 0.825 0.103 300.0 | `#77f0ec` 0.885 0.109 192.0 |
| 400 | `#d66daa` 0.675 0.150 346.0 | `#9c9100` 0.645 0.136 104.0 | `#b891f9` 0.735 0.150 300.0 | `#01d7d3` 0.795 0.136 192.0 |
| 500 | `#b8518e` 0.585 0.150 346.0 | `#7f7500` 0.555 0.117 104.0 | `#9c76da` 0.645 0.150 300.0 | `#00b7b3` 0.705 0.121 192.0 |
| 600 | `#973a73` 0.495 0.141 346.0 | `#635b00` 0.465 0.098 104.0 | `#815cb8` 0.555 0.141 300.0 | `#019895` 0.615 0.105 192.0 |
| 700 | `#762557` 0.405 0.126 346.0 | `#484300` 0.375 0.079 104.0 | `#654694` 0.465 0.126 300.0 | `#007a78` 0.525 0.090 192.0 |
| 800 | `#591941` 0.330 0.105 346.0 | `#363100` 0.309 0.065 104.0 | `#49306f` 0.372 0.105 300.0 | `#005755` 0.414 0.071 192.0 |
| 900 | `#40102e` 0.265 0.083 346.0 | `#272300` 0.253 0.053 104.0 | `#321f4d` 0.289 0.083 300.0 | `#003938` 0.313 0.054 192.0 |
| 950 | `#2d081f` 0.212 0.068 346.0 | `#1b1800` 0.205 0.043 104.0 | `#221337` 0.228 0.068 300.0 | `#002625` 0.242 0.042 192.0 |

**Estados (1/2)**

| Degrau | working | thinking | idle | paused |
|---|---|---|---|---|
| 50 | `#ecfced` 0.975 0.025 148.0 | `#f8f7ff` 0.979 0.011 292.0 | `#f5f3ee` 0.964 0.006 77.0 | `#e8f4ff` 0.962 0.019 245.0 |
| 100 | `#daf5dd` 0.944 0.042 148.0 | `#efedff` 0.953 0.024 292.0 | `#eae5de` 0.923 0.011 77.0 | `#d3e7f9` 0.918 0.033 245.0 |
| 200 | `#bfedc4` 0.903 0.073 148.0 | `#e5e1ff` 0.921 0.041 292.0 | `#d8d0c4` 0.861 0.018 77.0 | `#b0d3f2` 0.852 0.057 245.0 |
| 300 | `#9ae0a4` 0.845 0.109 148.0 | `#d6cfff` 0.875 0.067 292.0 | `#c0b4a3` 0.775 0.027 77.0 | `#82b7e4` 0.760 0.086 245.0 |
| 400 | `#6bc87b` 0.755 0.140 148.0 | `#baabff` 0.785 0.119 292.0 | `#a69782` 0.685 0.035 77.0 | `#569cd4` 0.670 0.110 245.0 |
| 500 | `#4eab60` 0.665 0.140 148.0 | `#9f8ee1` 0.695 0.120 292.0 | `#8b7c68` 0.595 0.035 77.0 | `#3a80b7` 0.580 0.110 245.0 |
| 600 | `#378d49` 0.575 0.132 148.0 | `#8374bf` 0.605 0.113 292.0 | `#6f6350` 0.505 0.033 77.0 | `#226597` 0.490 0.103 245.0 |
| 700 | `#247036` 0.485 0.118 148.0 | `#695c9c` 0.515 0.101 292.0 | `#554a3a` 0.415 0.029 77.0 | `#0e4b76` 0.400 0.092 245.0 |
| 800 | `#135223` 0.386 0.098 148.0 | `#4b4073` 0.407 0.084 292.0 | `#3e3629` 0.337 0.025 77.0 | `#063759` 0.327 0.077 245.0 |
| 900 | `#083715` 0.297 0.077 148.0 | `#31294e` 0.309 0.066 292.0 | `#2c251c` 0.269 0.019 77.0 | `#042740` 0.263 0.060 245.0 |
| 950 | `#02250b` 0.233 0.063 148.0 | `#201a36` 0.240 0.054 292.0 | `#1e1911` 0.215 0.016 77.0 | `#021a2e` 0.211 0.050 245.0 |

**Estados (2/2)**

| Degrau | stopped | error | delivered | needs-you |
|---|---|---|---|---|
| 50 | `#eff0f4` 0.955 0.005 270.0 | `#ffece8` 0.957 0.022 32.0 | `#fef3e1` 0.968 0.027 80.0 | `#fff7f9` 0.982 0.010 354.0 |
| 100 | `#dddfe6` 0.905 0.009 270.0 | `#ffd6cd` 0.908 0.048 32.0 | `#f8e5c7` 0.930 0.045 80.0 | `#ffebf2` 0.959 0.023 354.0 |
| 200 | `#c2c5d0` 0.825 0.016 270.0 | `#fcb3a4` 0.831 0.088 32.0 | `#f1d19c` 0.876 0.078 80.0 | `#ffdfeb` 0.933 0.038 354.0 |
| 300 | `#9da3b2` 0.715 0.023 270.0 | `#ed8570` 0.725 0.133 32.0 | `#e5b560` 0.800 0.117 80.0 | `#ffccdf` 0.895 0.062 354.0 |
| 400 | `#80879a` 0.625 0.030 270.0 | `#de5a43` 0.635 0.170 32.0 | `#d19500` 0.710 0.147 80.0 | `#ff9cc5` 0.805 0.127 354.0 |
| 500 | `#666d7f` 0.535 0.030 270.0 | `#bf3d27` 0.545 0.170 32.0 | `#ae7c00` 0.620 0.128 80.0 | `#fd63ac` 0.715 0.200 354.0 |
| 600 | `#4e5364` 0.445 0.028 270.0 | `#9c230f` 0.455 0.160 32.0 | `#8d6300` 0.530 0.110 80.0 | `#d84b8f` 0.625 0.188 354.0 |
| 700 | `#373b49` 0.355 0.025 270.0 | `#761000` 0.365 0.138 32.0 | `#6d4c00` 0.440 0.091 80.0 | `#b23774` 0.535 0.168 354.0 |
| 800 | `#282c37` 0.295 0.021 270.0 | `#5b0900` 0.302 0.114 32.0 | `#503600` 0.354 0.073 80.0 | `#832152` 0.421 0.140 354.0 |
| 900 | `#1d2029` 0.245 0.017 270.0 | `#440600` 0.249 0.093 32.0 | `#372500` 0.279 0.058 80.0 | `#591036` 0.317 0.110 354.0 |
| 950 | `#14161c` 0.200 0.013 270.0 | `#310300` 0.203 0.076 32.0 | `#261800` 0.221 0.046 80.0 | `#3e0623` 0.245 0.090 354.0 |
