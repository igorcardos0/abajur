# Relatório O0-DS-01 — lead-design

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O0-DS-01 (Identidade, tokens, UX e kit de pixel art) | Lead: lead-design | Data: 2026-10-27

As ressalvas são decisões do usuário (nome, ouvir os sons) e lacunas de contrato de outras áreas. Nenhuma falha aberta no design.

## Delegações

| Sub | Frente | Rodada | Resultado |
|---|---|---|---|
| design-marca-artes | Nome (3 propostas), estratégia, guia de marca, paleta DTCG, logo, ícone do app + `.ico`, identidade sonora | 1 | CONCLUIDO_COM_RESSALVAS → aprovado. Relatório: `relatorios/O0-DS-01.1-design-marca-artes.md` (gravado pelo lead: o ambiente bloqueou o sub) |
| design-icones-fontes | Kit de pixel art como dados + schema + compositor puro, fonte pixel, fontes de UI, ícones de estado/área | 2 (paralelo) | CONCLUIDO_COM_RESSALVAS → aprovado com 1 correção do lead. Relatório: `relatorios/O0-DS-01.2-design-icones-fontes.md` |
| design-ux-ui | UX de todas as telas e estados, microcopy, dicionário de balões, diálogos nativos, notificações, tokens DTCG + Style Dictionary, contraste | 2 (paralelo) | CONCLUIDO_COM_RESSALVAS → aprovado. Relatório: `relatorios/O0-DS-01.3-design-ux-ui.md` |

Briefings: `tarefas/O0-DS-01.{1,2,3}-*.md`. Os dois subs da rodada 2 trabalharam com um **contrato compartilhado** fixado nos dois
briefings (ids de área, de estado e de animação, balão ≤ 28 caracteres, crachá ≤ 10 com os 33 rótulos, famílias de fonte,
retrato 16 × 16, estados da fachada, zoom, dia/noite, movimento reduzido). Conferi depois que os dois seguiram os mesmos valores.

Ajuste de divisão em relação à sugestão do techlead: os **sons** foram para o `design-marca-artes` (identidade sonora), para
equilibrar a carga da rodada 2.

## Marca (para o usuário decidir no fim da onda)

| Proposta | Ideia | Status |
|---|---|---|
| **Abajur** | A luz quente que acende o escritório à noite; curto, dito igual em qualquer frase ("O Abajur precisa de você") | **Recomendada, provisória em todo o material** |
| Serão | Trabalhar até tarde da noite | Alternativa |
| Batente | O ofício, o "pegar no batente" | Alternativa |

Detalhes e checagem de conflito: `docs/design/naming.md`. Comparativo visual: `docs/design/previews/marca/naming-comparativo.png`.
O símbolo ("A sala acesa": canto isométrico com abajur e janela com lua) não depende do nome; os 3 wordmarks já existem.
Identificadores técnicos não mudam (`@escritorio/*`, `%LOCALAPPDATA%\Escritorio`, `app://escritorio`).

## Revisão

Checklist da área (lead-design §7): **13/13 itens aplicáveis ok**; 2 não se aplicam (artes OG/redes sociais e tema React Native:
fora do escopo do projeto). Checklist universal do PROTOCOLO §7: ok.

| Item | Evidência que eu rodei ou abri |
|---|---|
| Entregáveis nos caminhos de contrato | Listagem de `packages/design-tokens`, `packages/brand-assets`, `docs/design/**` |
| SVGs limpos | `node scripts/check-svg.ts` → 11 logos ok (viewBox `0 0 w h`, sem `transform`/`<text>`/metadados); 17 ícones com `currentColor`, sem `transform` (grep) |
| Logo e ícone legíveis | Abri `logo-versoes.png`, `usos-proibidos.png`, `app-icon-taskbar.png` (16/24/32/48 em barra escura e clara), `app-icon-256.png` |
| `.ico` | `node scripts/verify-ico.ts app-icon/app.ico` → 16, 24, 32, 48, 64 (BMP 32 bpp), 128, 256 (PNG) · OK |
| Contraste AA calculado | 187 pares na paleta (guia, Apêndice A) e **513 pares** nos tokens (`docs/design/contraste.md`): 0 abaixo do alvo. Piores: texto 4,96:1, componente 3,07:1, foco 4,02:1 |
| Tokens em camadas + build | `tokens.json` com `primitive`/`semantic`/`component`; Style Dictionary 5.7.1 gera `generated/css/tokens.css` (691 variáveis, 0 primitivas emitidas), `css/shadcn.css`, `tailwind/theme.css` (`@theme inline`, Tailwind 4), `ts/tokens.ts`, `json/tokens.flat.json`; teste de frescor |
| Nenhum consumidor usa primitive | Teste do pacote varre `docs/design/ux/**`: só tokens `semantic`/`component`, nenhum hex |
| Fontes PT-BR | Rodei fontTools (venv `docs/design/.venv`) nos 8 arquivos: `missing=none` para á à â ã é ê í ó ô õ ú ü ç, maiúsculas, `…`, aspas, travessões, º ª; WOFF2 subsetados (cmap ≈ 230); `OFL.txt` em cada pasta. Specimens abertos |
| Ícones consistentes | Abri `icons.png`: grid 24, traço 2, pontas redondas, distinguíveis em P&B. Exportados como SVG, sprite e dados TS (`src/icons.ts`); o componente React fica com o frontend |
| Estados de UI | 8 specs de tela com tabela de estados (vazio, carregando, erro, ativo + específicos); matriz no relatório do sub |
| Responsividade | Wireframes ASCII nas faixas 1024 / 1280 / 1600 em cada tela |
| Acessibilidade | `docs/design/ux/acessibilidade.md`; lista acessível RF-22 em `escritorio.md`; movimento reduzido em cada tela |
| Direitos | Tudo desenhado pelo time como dados; só terceiros: fontes OFL (IBM Plex Sans, JetBrains Mono) e `lucide-react` (ISC, já no scaffold) para controles genéricos |
| Escopo | `git status`: só `packages/{brand-assets,design-tokens}/**`, `docs/design/**`, os relatórios e o `pnpm-lock.yaml` (via `pnpm install`). `git diff` de `pnpm-workspace.yaml`, `package.json`, `turbo.json`, `.gitignore`, `.prettierignore` vazio |

### Critérios de aceite do briefing

| Critério | Resultado |
|---|---|
| Folha de contato dos 33: pares distinguíveis e área reconhecível pela cor | **Ok.** Abri `contact-sheet.png` inteira e recortes a 4× em resolução nativa. Cada área tem 4 personagens com a mesma cor de camisa e silhuetas diferentes (cabelo + acessório); o lead tem crachá com borda dourada e peça por cima (colete/cardigã). Teste: distância mínima de 124 px no time (limite 100) e 208 px dentro da área (limite 150). Revisão por par no relatório do sub |
| `pixel/schema.json` valida todos os dados | **Ok.** `node scripts/validate-pixel.ts` → `20 arquivos, 20 válidos, 0 com erro · OK` (rodei de novo depois da minha correção) |
| Preview da cena exemplo | **Ok.** `scene-night.png`, `scene-day.png`, `scene-dusk.png`, `scene-dawn.png` gerados pelo compositor; abri noite e dia |
| Build dos tokens com CSS e preset Tailwind; contraste listado | **Ok.** Ver tabela acima e `docs/design/contraste.md` |
| Todas as telas com todos os estados; microcopy PT-BR | **Ok.** 18 arquivos em `docs/design/ux/`, 793 chaves de microcopy; adendo de segurança coberto (abaixo) |
| `.ico` gerado e verificado | **Ok.** 7 tamanhos |
| Sem asset de terceiros; fontes OFL registradas | **Ok** |

### Adendo v1.1 (segurança, ADR-009)

| Item | Onde |
|---|---|
| Diálogos nativos (texto e momento): aprovar para a sessão, modos permissivos, elevar modo, settings/MCP do projeto, chave da API (salvar/trocar/remover), hooks (instalar/reparar/desinstalar), parar agente, parar sessão, apagar histórico | `docs/design/ux/confirmacoes.md` C1–C12 (padrão = Cancelar, sem "não perguntar de novo", texto montado pelo main) |
| Pausa com limite visível (~9 min 30 s, de `maxPauseMs`/`expiresAt`), aviso com 1 min e aviso de liberação automática | `painel-agente.md` |
| Mensagem: rascunho → na fila → entregue / entrega não confirmada / falhou; "Chega na próxima ação do agente" | `painel-agente.md` |
| Hooks: instalado e íntegro, desatualizado, não instalado, adulterado; versão; "Verificar agora"; aviso REC-24d | `configuracoes.md` |
| Novo projeto sem `bypassPermissions`; modos permissivos com aviso; pré-voo de settings/MCP | `novo-projeto.md`, `console-sessao.md` (indicador permanente SR-114) |
| Modo apresentação e omissão de imagens | **Não especificados** (README da UX registra a decisão; um teste garante) |

## Correções feitas pelo lead

| Arquivo | O que e por quê |
|---|---|
| `docs/techlead/relatorios/O0-DS-01.1-design-marca-artes.md` | Gravado por mim a partir do hand-back (o ambiente bloqueou o sub de gravar) |
| `docs/design/brand-guide.md` §7.3 (v1.0.1) | A regra "≤ 64 cores, todas de `palette.json`" era impossível: a paleta da marca não tem pele nem cabelo. Exceção aprovada antes da rodada 2: rampas só da cena `skin.*`, `hair.*`, `foliage.*` no kit; total ≤ 160 |
| `packages/brand-assets/pixel/lighting.json` (`manha`, `tarde`) | **Achado na revisão visual:** com os abajures apagados e quase sem ganho de luz, a cena de dia ficava mais escura que a de noite. Abajures a 0,5 e `add` de `#161412`/`#181614` para `#201c18`/`#221e1a`. Previews regenerados e conferidos: o dia agora é mais claro e continua quente |
| `packages/brand-assets/src/pixel/compositor.test.ts` | O teste exigia "abajur apagado de dia"; agora exige luz de abajur presente e mais fraca que à noite |
| `docs/design/pixel-art.md` (v1.0.1) | Tabela de faixas e texto alinhados à correção |
| `docs/design/brand-guide.md` §3.2, exemplo 4 | O exemplo mostrava um comando inteiro no balão (`Rodando npm test`). Ele conflitava com a regra do dicionário: os balões aparecem em telas compartilhadas, então mostram só a classe ou o nome do programa |

## Evidências finais

| Comando | Resultado |
|---|---|
| `pnpm turbo run lint typecheck test build --filter=@escritorio/brand-assets --filter=@escritorio/design-tokens --force` | 7/7 tarefas; **102** testes (brand-assets) + **144** (design-tokens) |
| `pnpm exec prettier --check packages/brand-assets packages/design-tokens` | ok |
| `node scripts/validate-pixel.ts` | 20/20 válidos |
| `pnpm --filter @escritorio/design-tokens validate:baloes` | `baloes.json` válido (41 regras, 104 exemplos) |
| fontTools nos 8 arquivos de fonte | cobertura PT-BR completa, `missing=none` |
| `node scripts/verify-ico.ts app-icon/app.ico` | 7 entradas · OK |
| `pnpm verify` na raiz, antes das correções | verde, exit 0 |
| `pnpm verify` na raiz, depois das correções | **falha só no `prettier --check .`** em 2 arquivos de `.claude/agent-memory/lead-backend/` (memória do lead-backend, gravada em paralelo; fora do escopo do design). `pnpm turbo run lint typecheck test build` → **31/31** tarefas ok; o `prettier --check .` não acusa nenhum outro arquivo |
| `node scripts/pixel/bench.ts` (do sub) | compor os 33 × todos os quadros + objetos em 171–186 ms (meta < 1 s); personagens numa página de atlas 2048² (54 %) |

## Previews (abertos e conferidos)

- **Folha de contato dos 33:** `C:\Users\igord\Desktop\AGENTES\escritorio\docs\design\previews\pixel\contact-sheet.png`
- Cena: `docs/design/previews/pixel/scene-{night,day,dusk,dawn}.png`
- Animações: `docs/design/previews/pixel/animations-{techlead,lead-frontend,frontend-ui}.png`
- Kit: `docs/design/previews/pixel/{objects,status-icons,building,font-specimen}.png`
- Marca: `docs/design/previews/marca/{naming-comparativo,logo-versoes,logo-fundos,logo-tamanhos,logo-construcao,usos-proibidos,app-icon-taskbar,paleta,symbol-8x}.png`
- Fontes e ícones: `docs/design/previews/fontes/ui-specimen.png`, `docs/design/previews/icones/icons.png`
- Sons (WAV para ouvir): `docs/design/previews/sons/{teclado,passos,entrega,erro,precisa-de-voce,onda-concluida,projeto-entregue,ambiente}.wav`, `formas-de-onda.png`

## Contratos publicados

| Caminho | Para quem | O quê |
|---|---|---|
| `packages/design-tokens/tokens.json` + `generated/**` (exports `.`, `./css/tokens.css`, `./css/shadcn.css`, `./tailwind/theme.css`, `./tokens.json`) | frontend | Tokens DTCG, só tema escuro. **Desvio consciente do CONTRATOS §1:** as saídas ficam versionadas em `generated/`, não em `dist/`, porque o `pnpm verify` roda `typecheck` antes de `build` e o `pnpm dev` não constrói os pacotes. Teste de frescor garante que batem com o `tokens.json`. O README do pacote diz como trocar as variáveis padrão do shadcn no `globals.css` (3 ajustes) |
| `packages/brand-assets` → `@escritorio/brand-assets/pixel` | frontend (`office-engine`) | Compositor puro e determinístico (`composeCharacterFrame`, `composePortrait`, `composeObject`, `composeScene` como pipeline de luz de referência, `renderPixelText`, `lightingAt`, `isoToScreen`…), dados em `pixel/**` com `pixel/schema.json` |
| `packages/brand-assets/fonts/fonts.css` | frontend | IBM Plex Sans 400–700, JetBrains Mono 400–500, Escritorio Pixel (WOFF2 local) |
| `packages/brand-assets/icons/**` + `src/icons.ts` | frontend | 8 ícones de estado + 9 de área (SVG, sprite, dados) |
| `packages/brand-assets/app-icon/app.ico` (+ PNG 16–512) | infra (O4, instalador NSIS) | Ícone do app |
| `packages/brand-assets/sounds/sounds.json` + schema | frontend | Receitas WebAudio 1:1, barramentos `ui`/`cena`/`ambiente` |
| `docs/design/ux/baloes.json` (+ schema, 104 exemplos) | backend (`packages/core`, mapeamento ferramenta → frase) | Dicionário de balões; os exemplos servem de teste |
| `docs/design/brand-guide.md`, `naming.md`, `sons.md`, `pixel-art.md`, `tipografia.md`, `icones.md`, `contraste.md`, `docs/design/ux/*.md` | todos (frontend, qa, backend) | Guia, specs de tela, estados, microcopy, diálogos nativos, notificações, componentes, acessibilidade |

## Pendências, riscos e dependências de outras áreas

1. **Decisão do usuário: nome** (Abajur, Serão ou Batente). Trocar = mudar `RECOMMENDED`/`PROVISIONAL_NAME` no pacote e
   rodar `logos` + `previews`; a microcopy usa `{app}`.
2. **Decisão do usuário: ouvir os 8 WAVs.** Ninguém do time consegue ouvir; só medimos (picos ≤ −1 dBFS). Os pontos subjetivos
   são o volume do teclado e o timbre do `precisa-de-voce`.
3. **20 lacunas de contrato** (detalhe no relatório do `design-ux-ui`, L-01 a L-20). Para a **O1/O2 do lead-backend e do
   lead-dados**. As que pesam no adendo de segurança: **L-06** (estado de pausa/parada depois de recarregar e evento de
   liberação automática), **L-07** (texto das mensagens do usuário depois de recarregar: guardar mascarado ou mostrar "Mensagem
   de N caracteres", decidir com o lead-seguranca), **L-08** (`getHostedSessionInfo` para o indicador permanente SR-114),
   **L-19** (`inspectProjectFolder` para a tela de pré-voo). Outras: **L-04** (som por barramento: o IPC só tem
   `muted` + `volume`), L-02 (quadro/`status.md`), L-09 (falas do TechLead no chat), L-13 (`MetricsV1`, lead-dados),
   L-18 (`formatAction` com orçamento de caracteres em `packages/core`).
4. **Propostas da UX para o techlead confirmar com o usuário:** com a janela em foco, toast dentro do app em vez da notificação
   do Windows (o RF-19 continua valendo com a janela fora de foco); regras de quando dispara a notificação de erro
   (`notificacoes.md`). Aprovei, por estarem na alçada do design, a interface até 150 % com zoom da janela até 200 % e o
   botão "Pausar as animações da cena" (WCAG 2.2.2).
5. **Nome nas constantes de segurança:** "Mensagem do usuário via Escritório" e "Parado pelo usuário via Escritório." (SR-036,
   SR-038) usam o nome de código. Se o usuário escolher outro nome, o lead-backend decide se troca (os agentes leem esse texto).
6. **Rótulos de crachá ≠ rótulos do catálogo:** o crachá usa os 33 `badgeLabel` do kit (≤ 10 caracteres); as listas da UI usam
   o `label` longo de `packages/contracts/src/agents.ts`. Está documentado nos dois lados.
7. **Para o lead-infra:**
   - com `catalogMode: prefer`, o `pnpm --filter … add` grava no catálogo do `pnpm-workspace.yaml` da raiz. Os subs
     reverteram e passaram a editar o `package.json` do pacote. Vale uma nota no runbook §7;
   - o `prettier --check .` varre `.claude/agent-memory/**` (memória dos agentes): hoje 2 arquivos do lead-backend quebram o
     `pnpm verify`. Sugestão: `.claude/` no `.prettierignore`, ou cada agente formata a própria memória;
   - o venv de Python do design fica em `docs/design/.venv` (ignorado por `docs/design/.gitignore`), porque dentro de
     `packages/**` o Prettier e o ESLint varreriam os `.json`/`.md`/`.js` do pip.
8. **Para o lead-frontend (O1):** reproduzir o pipeline de luz do `pixel-art.md` §4.3 (o `composeScene` é a referência);
   pré-renderizar o piso (756 tiles); a `Escritorio Pixel` só foi renderizada pelo resvg, então conferir num navegador real;
   importar `fonts.css` e os CSS dos tokens no `globals.css` conforme o README do `design-tokens`.
9. **Riscos menores:** paleta da cena quase cheia (159/160 cores); com muitos agentes, os crachás e balões se sobrepõem (a regra
   de quando mostrar está em `escritorio.md`); os diagramas Mermaid não passaram por parser; os snapshots de hash do kit mudam com
   qualquer ajuste de arte (atualizar de propósito com `vitest -u`).
