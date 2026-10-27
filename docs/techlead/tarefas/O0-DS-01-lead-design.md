# Tarefa O0-DS-01: Identidade, tokens, UX e kit de pixel art
Para: lead-design | De: techlead | Onda: 0 | Tipo: IMPLEMENTACAO

## Contexto
O Escritório é um app desktop para Windows, em Electron + Next.js. Ele mostra o time de agentes do Claude Code trabalhando ao vivo num **escritório isométrico em pixel art original**, no clima de um escritório aconchegante à noite: luz quente de abajures e janelas, estantes de livros, monitores CRT, plantas, chão de madeira. O app permite acompanhar, rever (replay), medir e controlar os agentes.

O time é composto por:
- 1 TechLead;
- 8 leads: frontend, backend, dados, infra, design, qa, seguranca, mobile;
- 24 subagentes, 3 por lead.

Os nomes exatos estão em `C:/Users/igord/.claude/time-dev/PROTOCOLO.md` §1 e na tabela de `C:/Users/igord/.claude/skills/techlead/SKILL.md`.

- Raiz do projeto: `C:\Users\igord\Desktop\AGENTES\escritorio`.
- Plano: `docs/techlead/PLANO.md`. Leia §3, §4, §5 (RF-06 a RF-22), §6 (RNF-04, RNF-10) e o ADR-006.

O usuário escolheu:
- identidade do app criada do zero;
- tema escuro aconchegante;
- pixel art isométrica;
- personagem único por agente;
- animações de andar e entregar relatório;
- sons;
- dia e noite pelo horário.

Os objetivos dele: acompanhar, controlar e **mostrar o time para outras pessoas**. O acabamento visual importa.

## Objetivo
Entregar a identidade do app e tudo de que o frontend precisa para desenhar a cena e as telas sem inventar nada.

## Entregáveis
1. **Marca**
   - 3 propostas de nome, com justificativa, e uma recomendada. O usuário decide no fim da onda; use a recomendada como provisória em todo o material.
   - Logo em SVG (horizontal e símbolo) e ícone do app: `packages/brand-assets/app-icon/` com PNG em 16, 32, 48, 64, 128, 256 e 512 px e um `.ico` multi-tamanho para o instalador Windows.
   - `docs/design/brand-guide.md`.
2. **Tokens W3C DTCG**: `packages/design-tokens/tokens.json` com build via Style Dictionary para CSS variables e preset Tailwind.
   - Tema escuro aconchegante, com tons quentes.
   - Cor de cada área: techlead, frontend, backend, dados, infra, design, qa, seguranca, mobile.
   - Estados do agente: trabalhando, pensando, ocioso, pausado, parado, erro, entregue, precisa de você.
   - Tipografia (fonte de UI open source com PT-BR completo e uma fonte pixel para crachás e balões, se for usada; subset WOFF2, licença registrada).
   - Espaçamentos, raios e sombras.
   - Contraste WCAG 2.2 AA verificado.
3. **UX**: `docs/design/ux/*.md` com fluxos, wireframes e a spec de cada tela com **todos** os estados (vazio, carregando, erro, ativo):
   - prédio (todas as sessões);
   - escritório da sessão, com o HUD e a lista acessível espelhando a cena (RF-22);
   - painel do agente;
   - replay com linha do tempo;
   - métricas;
   - console da sessão hospedada: chat, formulário de pergunta do TechLead, aprovação de plano, cartões de permissão;
   - novo projeto: pasta, acesso (login do Claude Code ou chave de API), modo de permissão;
   - configurações: hooks, acesso, sons, aparência;
   - confirmações destrutivas: parar agente, apagar histórico;
   - notificações do Windows (textos).

   Inclua `componentes.md` (inventário) e a microcopy toda em PT-BR. Inclua também o **dicionário ferramenta → frase do balão**, com as ferramentas do Claude Code e as variações por alvo:
   - Read, Grep e Glob: "Lendo…" ou "Procurando…";
   - Edit e Write: "Editando <arquivo>";
   - Bash e PowerShell: comando genérico, ou testes, build, instalação;
   - WebSearch e WebFetch;
   - Agent: "Delegando ao <agente>";
   - AskUserQuestion, Skill, TodoWrite e demais;
   - sem ferramenta: "Pensando…".
4. **Kit de pixel art como DADOS**: `docs/design/pixel-art.md` + `packages/brand-assets/pixel/**`. É o contrato com o frontend, com schema JSON. O motor (PixiJS) compõe as texturas a partir desses dados; você não entrega PNGs de sprites como fonte, só previews.
   - **Especificação:** grid isométrico 2:1 (tamanho do tile em px), escala, paleta indexada e regras de luz dia e noite (cores e intensidade por faixa de horário).
   - **Personagens em camadas:** corpo e pose, pele (pelo menos 6 tons), cabelo (pelo menos 10 estilos e cores), roupa na cor da área, acessório (óculos, fone, boné, gravata e outros).
     - 4 direções isométricas (NE, NO, SE, SO).
     - Animações com frames e fps: parado, andar, sentar, digitar, ler, pensar, entregar (segurando papel), comemorar, erro, dormir/ocioso, pausado.
   - **Receita dos 33 personagens:** determinística, nome do agente → combinação de camadas, garantindo que todos sejam únicos e distinguíveis. Personagens de um mesmo lead compartilham a cor de roupa da área.
   - **Móveis e cenário:** tiles de chão e parede, mesa, monitor CRT (ligado, desligado e com código rolando), cadeira, teclado, abajur, estante, planta, quadro na parede, porta, janela e sala do TechLead.
   - **Layout padrão:** sala do TechLead e 8 ilhas de 4 mesas; coordenadas no grid; caminhos andáveis; ponto da porta.
   - **Balões, ícones de estado, crachá com nome** e o "visitante", para agentes de fora do time.
   - **Validação e preview:** um schema JSON dos dados (`pixel/schema.json`) e um script de preview que renderiza os dados para PNG (folha de contato com os 33 personagens e uma cena exemplo), para a revisão visual. Use Node com uma lib de canvas, ou Python com Pillow num venv do projeto, nunca global.
5. **Sons**: `docs/design/sons.md`, com a spec de cada som para síntese procedural em WebAudio (forma de onda, envelope, duração, volume relativo): teclado, passos, entrega, erro, notificação "precisa de você", onda concluída, projeto entregue e ambiente opcional.

## Critérios de aceite (verificáveis)
- [ ] Folha de contato com os 33 personagens: todos os pares são distinguíveis (revisão visual registrada) e cada área é reconhecível pela cor.
- [ ] `pixel/schema.json` valida todos os arquivos de dados (evidência: comando de validação passando).
- [ ] Preview da cena exemplo gerado em PNG.
- [ ] Build dos tokens gerando CSS e preset Tailwind; contraste AA conferido e listado.
- [ ] Todas as telas da lista com todos os estados especificados; microcopy PT-BR.
- [ ] Ícone `.ico` gerado e verificado (tamanhos contidos).
- [ ] Nenhum asset de terceiros; fontes com licença OFL registrada.

## Escopo de arquivos
- **Pode criar/alterar:** `packages/design-tokens/**`, `packages/brand-assets/**`, `docs/design/**`.
- **Não pode alterar:** qualquer outro caminho, exceto o seu relatório. Em especial `apps/**`, `packages/contracts/**` (o lead-backend está criando em paralelo) e os arquivos da raiz.
  - Se precisar de uma dependência de dev para os seus pacotes, declare-a no `package.json` do seu próprio pacote e rode `pnpm install` na raiz.
  - Não edite o `package.json` da raiz.

## Entradas
- `docs/techlead/PLANO.md`, `docs/techlead/adr/ADR-006-renderizacao-isometrica.md`.
- O monorepo criado na O0-IN-01: leia `docs/infra/runbook.md` e o relatório `docs/techlead/relatorios/O0-IN-01-lead-infra.md`.
- O catálogo de agentes oficial vai sair em `packages/contracts/src/agents.ts` (lead-backend, em paralelo). Use os nomes do PROTOCOLO, que são os mesmos.

## Restrições
- Arte original, no estilo cozy pixel art isométrica, sem copiar jogos ou obras existentes.
- Desempenho: a cena precisa rodar a ≥ 55 fps com 33 personagens (RNF-04), então mantenha o número de frames e de camadas razoável e documente o orçamento.
- Figma/Canva: não autorizados nesta tarefa.

## Fora de escopo
- Implementar o motor ou as telas.

## Adendo v1.1: segurança (ADR-009)
Leia `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md` e os requisitos do frontend em `docs/seguranca/threat-model.md`. A UX precisa cobrir:
- **Confirmações nativas do Windows**, que ficam fora da tela do app: texto e momento de cada uma (aprovar para a sessão, modos permissivos, chave da API, instalar ou remover hooks, parar agente, apagar histórico). Os cartões do app continuam para comandos e edições comuns.
- **Pausa com limite visível:** o máximo é cerca de 9,5 min nas sessões externas. Mostre o contador e o aviso quando o agente for liberado automaticamente.
- **Mensagem a agente:** estados "na fila" e "entregue", e o aviso de que a mensagem chega na próxima ação do agente.
- **Tela de hooks:** status (instalado, íntegro, desatualizado, ausente), versão e verificação de integridade. Inclua o aviso de que os transcripts do próprio Claude Code guardam o conteúdo bruto (REC-24d).
- **Novo projeto:** sem a opção `bypassPermissions`. Modos permissivos com aviso. Tela de pré-voo pedindo confirmação para usar settings e MCP do projeto.

O usuário **recusou** o modo apresentação e a omissão de imagens. Não especifique esses recursos.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O0-DS-01-lead-design.md`, com os caminhos dos previews PNG, e retorne o resumo no formato do protocolo (seção 6, Lead → techlead, até 40 linhas).
