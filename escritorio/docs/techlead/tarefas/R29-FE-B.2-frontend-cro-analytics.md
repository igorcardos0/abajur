# Tarefa R29-FE-B.2: painel do agente com o personagem, "Como usar", o erro de ferramenta e o nome sem repetição
Para: frontend-cro-analytics | De: lead-frontend #2 | Rodada: R29 (2026-10-29) | Tipo: IMPLEMENTACAO + CORRECAO

## Contexto
Leia antes, nesta ordem:
1. `docs/techlead/tarefas/R29-FE-B._comum-subs.md`: regras, escopos, peças prontas, contratos em andamento e verificação;
2. `apps/web/src/components/agent-panel/agent-panel.tsx` inteiro e os testes da pasta (`agent-panel*.test.tsx`, `test-harness.tsx`);
3. `C:\Users\igord\.claude\time-dev\PROTOCOLO.md` §1 (hierarquia do time) e as descrições dos agentes em `C:\Users\igord\Desktop\AGENTES\agents\**\*.md`, **só leitura**, para escrever os personagens com fidelidade;
4. a tabela dos agentes de vídeo em `docs/techlead/tarefas/R29-VIDEO.md` e a de mídia social em `docs/techlead/tarefas/R29-SOCIAL.md`. Os arquivos deles podem ainda não existir em `agents/`.

O painel abre quando o usuário clica num agente acordado da cena, e também nas listas fora da cena. Agente dormindo não abre painel, mas isso é da cena (R29-FE-A). O usuário quer que, ao abrir, o painel diga **quem é** aquele agente (F7) e **como usar** ele (F12). Quer também ver o erro de ferramenta com o motivo (F6) e não ouvir o nome repetido no leitor de tela (F5).

## Objetivo
Entregar F7, F12 (parte do painel), F6 e a parte de F5 do cabeçalho do painel, com testes de componente.

## F7. Personagem de cada agente no topo do painel
- No topo do painel, logo abaixo da linha do título e dos chips e acima da barra de controle, entra um bloco curto, em primeira pessoa:
  - **1 frase**: "Eu sou o … e cuido de …";
  - **2 ou 3 traços** de personalidade de trabalho.
- **Tom leve e engraçado, sem forçar**, em PT-BR. Sem emoji, sem exclamação em toda frase e sem piada interna que o usuário não entenda. Fiel ao que o agente faz de verdade.
- **Orçamento:** a frase com até 140 caracteres; cada traço com até 50.
- **Quem ganha personagem:**
  - os **41** agentes do `AGENT_CATALOG`, lidos do contrato e não de uma lista fixa;
  - **"Claude Códigos"**: o visitante `main`, a thread principal de uma sessão que o usuário iniciou no chat do Claude Code sem `/techlead`. É uma piada do usuário: um visitante "da firma Claude Códigos". Capriche nele;
  - os ajudantes do Claude Code (`BUILTIN_AGENT_TYPES` do contrato): `claude`, `Explore`, `general-purpose`, `Plan` e `statusline-setup`;
  - o agente interno (motivo `internal`, `agent_type` vazio, como o resumidor do `/compact`);
  - o visitante genérico (motivo `plugin` ou `unknown`).
- **Textos** em `lib/i18n/texts.personas.ts`, com chaves literais tipadas (`persona.<id>.intro`, `persona.<id>.trait1` etc.).
- **Resolução** num módulo puro, `components/agent-panel/persona.ts`: `personaOf(agent: AgentView)`.
  - Membro do time: pelo `agent.catalog.name`.
  - Visitante: pelo `resolveAgent(agent.agentType)`, com `main` → Claude Códigos, `builtin` → o ajudante pelo nome, `internal` → interno e o resto → genérico.
- **Componente** `components/agent-panel/persona-card.tsx`:
  - uma `section` com nome acessível curto (ex.: "Quem é {rotulo}");
  - a frase num `<p>` e os traços num `<ul>`;
  - compacto, só com classes de token.
- **"Claude Códigos" bem mostrado** (confira e corrija no painel):
  - o título já vem "Claude Códigos" do core (`agent.label`);
  - a linha de papel hoje diz "Visitante · agente principal sem /techlead". Troque por um texto seu que cite a firma, por exemplo "Visitante da firma Claude Códigos · conversa aberta no chat sem /techlead";
  - o retrato hoje usa `agent.agentType ?? 'techlead'`, então o Claude Códigos aparece com a cara do TechLead. Para o visitante `main`, passe um nome fora do time (ex.: `'claude-codigos'`): o kit dá a ele o visual de visitante.
- **Testes:**
  - todo nome do `AGENT_CATALOG` tem personagem: frase começando com "Eu sou", 2 ou 3 traços e os orçamentos respeitados;
  - os extras existem;
  - o painel mostra o personagem de um membro do time, do Claude Códigos, de um ajudante (`Explore`) e de um visitante desconhecido;
  - o Claude Códigos não usa o retrato do TechLead;
  - axe sem violação séria.

## F12. Seção "Como usar" no painel
O usuário quer clicar no boneco e ver como usar aquele agente, de forma intuitiva e organizada.
- Nova seção **"Como usar"** no painel, com 5 itens, nesta ordem:
  1. Pra que eu sirvo
  2. Como pedir
  3. O que eu preciso de você
  4. O que eu entrego e onde
  5. Dica
- **Aberta por padrão no primeiro uso, depois recolhível:**
  - enquanto a preferência `agentGuideSeen` (já criada pelo lead em `lib/prefs`) for `false`, ela abre expandida;
  - na primeira vez que for mostrada aberta, grave `agentGuideSeen: true` com `usePrefs()`;
  - dali em diante, começa recolhida, e o usuário abre e fecha quando quiser.
  - Use o `Accordion` que o painel já usa nas outras seções, como primeiro item, ou um equivalente acessível.
- **Fonte dos textos:**
  - membros do time: `AGENT_GUIDES[nome]` de `lib/i18n/agent-guides.generated.ts`. Hoje é um marcador vazio; a B.3 escreve o gerador que o preenche a partir de blocos que outro agente está escrevendo em `agents/**/*.md`. A forma é `{ purpose, howToAsk, needs, delivers, tip }`;
  - membro do time **sem** guia: um texto padrão seu, útil e honesto. Algo como "Peça ao TechLead com /techlead seguido do pedido; ele me chama quando o trabalho é da minha área", "Meu relatório fica em docs/techlead/relatorios";
  - **Claude Códigos** e **visitante**: guias escritos à mão por você, no `texts.personas.ts`. Os ajudantes e o interno usam o do visitante, ou um próprio, se valer.
- Renderize **só como texto**: cada item é um rótulo mais um parágrafo, sem HTML e sem Markdown, mesmo sendo conteúdo nosso. Use uma lista de definições ou uma lista com rótulo em negrito por CSS.
- **Testes:**
  - com `agentGuideSeen: false`, abre expandida e grava `true`;
  - com `true`, começa recolhida e abre no clique;
  - usa o guia gerado quando existe (mocke o módulo gerado com um guia de teste) e o padrão quando não existe;
  - o Claude Códigos e um visitante mostram o guia escrito à mão;
  - teclado e axe OK.

## F6. Erro de ferramenta com o resumo, na timeline e no painel
- O R29-BE vai acrescentar ao evento `tool_error` um resumo curto e já redigido do erro (até uns 300 caracteres).
  - O nome proposto é o campo de topo `error_summary`, pedido BE-3 em `docs/techlead/pedidos/R29-FE-B.md`. O nome pode mudar.
- Em `components/agent-panel/model.ts`, crie **um único** acessor `errorSummaryOf(event): string | null`, marcado `// TODO(contrato R29)`:
  - lê `event.error_summary` de forma tolerante, sem depender do tipo do contrato, que ainda não tem o campo;
  - só aceita texto não vazio e corta em 300 pontos de código;
  - fora isso, `null`.
- `TimelineRow` ganha `errorSummary: string | null`, tirado do evento de fim quando é `tool_error`.
- **Timeline** (`timeline-section.tsx`), linha com erro **e** resumo: mostra "Erro em Bash:", que é a frase do dicionário mais dois-pontos, e o resumo logo abaixo da linha, **fora do `<button>`**, porque `figure` dentro de `button` é HTML inválido.
  - O resumo vai num `UntrustedContent variant="line"` com `origin={{ kind: 'tool-output', tool, agent }}` e `text={resumo}`.
  - Sem resumo, a linha fica como hoje.
- **Cabeçalho do painel:** quando o agente está em `error` e o último `tool_error` dele tem resumo, mostre o mesmo quadro de linha logo abaixo da frase de ação. Um helper puro em `model.ts` acha o último erro.
- O resumo é conteúdo **não confiável**. Nunca vai para `title`, `aria-label` ou rótulo de botão; siga o padrão de `agent-panel.security.test.tsx`.
- **Testes:**
  - o acessor (presente, vazio, longo, ausente, tipo errado);
  - a timeline com e sem resumo;
  - o cabeçalho;
  - o resumo só dentro do quadro não confiável.

## F5 (parte do painel). "TechLead, TechLead" no cabeçalho
Hoje, no painel do TechLead, o leitor de tela ouve o nome três vezes:
- `<h2>` "TechLead";
- a linha `techlead · TechLead`: o nome técnico em mono, lido igual ao rótulo, mais `painel.role.techlead`, que é "TechLead";
- o `AreaChip` "TechLead", porque a área do TechLead tem o nome dele.

Corrija:
- não mostre o nome técnico quando ele for igual ao rótulo, sem diferença de maiúsculas;
- a linha de papel do TechLead vira uma descrição, numa chave sua (ex.: "coordena o time");
- não mostre o `AreaChip` quando a área for `techlead`.
- **Teste que falha antes e passa depois:** o texto que o leitor percorre no cabeçalho do painel do TechLead, ou seja, o texto do DOM sem os nós `aria-hidden`, cita "TechLead" uma vez, sem diferença de maiúsculas.
- Os outros agentes continuam com o nome técnico e o chip de área.

## Entregáveis
- `components/agent-panel/persona.ts`, `persona-card.tsx` e a seção "Como usar" (componente próprio, ex.: `agent-guide.tsx`).
- `components/agent-panel/agent-panel.tsx`: o personagem, o "Como usar", o erro no cabeçalho, o F5 e o Claude Códigos.
- `components/agent-panel/model.ts` e `timeline-section.tsx` (F6).
- `lib/i18n/texts.personas.ts`: personagens, guias à mão, texto padrão, rótulos da seção e textos novos do painel.
- Testes novos na pasta `components/agent-panel/`.

## Critérios de aceite
- [ ] Os 41 agentes e os extras têm personagem; o painel mostra o personagem certo; o Claude Códigos aparece bem (título, papel e retrato).
- [ ] "Como usar" com os 5 itens, aberta no primeiro uso e recolhida depois, usando o gerado, o padrão ou o escrito à mão.
- [ ] Erro com resumo na timeline e no cabeçalho, sempre no quadro não confiável; sem resumo, como hoje.
- [ ] O cabeçalho do TechLead cita o nome uma vez no texto acessível.
- [ ] `vitest` de `components/agent-panel` e `lib/i18n` passa com `--maxWorkers=4`; `eslint` dos seus arquivos sai limpo; o typecheck não tem erro nos seus arquivos.

## Escopo de arquivos
- **Pode alterar:** `apps/web/src/components/agent-panel/**` e `apps/web/src/lib/i18n/texts.personas.ts`.
- **Pode ler (sem alterar):** `lib/i18n/agent-guides.generated.ts`, `lib/prefs`, `lib/scene/types.ts`, `C:\Users\igord\Desktop\AGENTES\agents\**` e `packages/contracts`.
- **Não pode alterar:** todo o resto. Isso inclui `lib/i18n/agent-guides.generated.ts` (é da B.3), `lib/prefs/**`, `components/agent/**`, `components/untrusted/**`, `components/office/**`, `lib/scene/**`, `lib/engine/**`, `apps/desktop/**`, `packages/**` e `agents/**`.

## Restrições
Modelo: sonnet. React 19, Tailwind 4, Radix (via `components/ui/*`), Vitest com jsdom. Sem dependência nova.

## Fora de escopo
A cena (dormindo, acordado), o gerador dos guias (B.3), o Parar/Retomar (B.3) e o console (B.1).

## Entrega
Relatório em `docs/techlead/relatorios/R29-FE-B.2-frontend-cro-analytics.md` e resumo de até 40 linhas no formato do protocolo.
