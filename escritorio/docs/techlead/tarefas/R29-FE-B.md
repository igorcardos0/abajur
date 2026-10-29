# R29-FE-B: lead-frontend #2. Telas: cartão de perguntas, Novo projeto com tipo, Parar/Retomar, contador, acessibilidade e personagens

Leia antes o `R29-_comum.md`.

**Seus caminhos:** `apps/web/**`, **exceto** `components/office/**`, `lib/engine/**` e `lib/scene/**`, que são do R29-FE-A.
- Se precisar de algo da cena, peça no relatório com arquivo e formato, ou combine pelo `docs/techlead/pedidos/R29-FE-B.md`.
- Não mexa em `apps/desktop` nem em `packages/*`.

## Itens (todos com teste de componente)

### F1. Cartão de perguntas: dois botões novos
- **"Aceitar recomendadas"**: responde todas as perguntas do cartão com a opção recomendada de cada uma e envia.
  - A recomendada é a marcada "(Recommended)" ou "(Recomendado)" no rótulo.
  - Se nenhuma estiver marcada, vale a primeira opção, regra do AskUserQuestion. Avise isso no texto de ajuda do botão.
- **"Deixar o agente decidir"**: responde cada pergunta com um texto livre, algo como "Decida você: escolha a opção recomendada, ou a melhor para o projeto, e siga sem me perguntar de novo."
- Valem as guardas que já existem: os 700 ms do SR-077, os 50 % visível e a confirmação, se houver.
- Os dois botões ficam visíveis e acessíveis por teclado, com o rótulo claro.
- O `answers` do contrato já aceita texto livre por pergunta.

### F2. "Novo projeto": tipo de projeto
- Seletor de tipo com cartões de rádio (`radio-card.tsx`): Aplicativo, Site ou landing page, Sistema web, Sistema para Windows, Design ou marca, Vídeo e Outro.
  - Uma linha de ajuda por tipo. Exemplo: "Site ou landing page: mais direto, time enxuto".
  - O padrão é nenhum selecionado. O usuário escolhe um, e o Começar fica bloqueado até a escolha, com a mensagem clara.
- **Vídeo** abre dois campos obrigatórios antes de começar:
  - **Formato**: Reels (Instagram, 9:16), Stories (9:16), Shorts (YouTube, 9:16) ou YouTube (16:9);
  - **Ponto de partida**: "Tenho o vídeo bruto (na pasta do projeto)" ou "Do zero, por prompt".
- Manda `projectKind`, `videoFormat` e `videoSource` no `createHostedSession`, conforme os "Contratos combinados" do comum. Se o contrato ainda não tiver os campos quando você chegar, use um tipo local `// TODO(contrato R29)` e mande do mesmo jeito.
- O resto da tela (pasta, modo, pré-voo) não muda.

### F3. Parar e Retomar sessão externa
- O botão "Parar a sessão" deixa claro **qual** sessão vai parar, antes da confirmação nativa: nome da pasta, origem (Claude Code externo ou hospedada) e início. Por exemplo, "Parar a sessão de galetos (Claude Code, iniciada às 00:16)".
- Sessão externa parada:
  - mostra "Parada pelo Abajur às HH:MM" e um botão **"Retomar"**, que chama `resumeSession` (contrato combinado);
  - diz que mandar uma nova mensagem no Claude Code também retoma;
  - depois de retomada, o estado volta.
- Use o `sessionStoppedAt` do `getControlState` para mostrar a parada depois de recarregar.
- O "Parar" de sessão hospedada continua como está.

### F4. Contador inflado e "1 agente ativo"
- "22 trabalhando / 11 pensando / 11 ocioso" com um time de uns 8 agentes. A causa provável é a fonte duplicada, que o R29-BE corrige.
- Confira se o web também soma errado: contagem por instância e não por agente, ou somando sessões. `state-count-chip.tsx` e quem passa os números.
- O contador conta cada agente real uma vez.
- Teste com um estado que tenha agentes repetidos por fonte.

### F5. "TechLead, TechLead" no texto acessível
- O nome sai duplicado no texto acessível: rótulo mais nome, ou `aria-label` mais conteúdo visível.
- Ache todos os lugares onde isso acontece (painel, cartão de sessão, lista, cena fora do canvas, que é do R29-FE-A: aponte) e corrija os seus.
- Teste com axe ou com o nome acessível calculado.

### F6. Erro de ferramenta com a mensagem e motivo do cartão em PT-BR
- A timeline e o painel mostram "Erro em <ferramenta>: <resumo>" quando o evento traz o resumo, que o R29-BE vai acrescentar. Sem resumo, o texto de hoje.
- O motivo do cartão de permissão vem em PT-BR do R29-BE.
- Se o web tiver texto fixo em inglês nesse caminho, traduza.
- O resumo é conteúdo não confiável: renderize pelo componente de conteúdo não confiável que já existe.

### F7. Personagem de cada agente, mais o "Claude Códigos"
- Ao clicar num agente **acordado**, o painel mostra no topo o personagem dele, curto e em primeira pessoa:
  - 1 frase "Eu sou o/a … e cuido de …";
  - 2 ou 3 traços de personalidade de trabalho.
- Escreva os 37 do time e mais estes:
  - **"Claude Códigos"**: o visitante `main`, a thread principal de uma sessão que o usuário iniciou no chat do Claude Code sem /techlead. É uma piadinha do usuário, um visitante "da firma Claude Códigos";
  - os ajudantes do Claude Code (`general-purpose`, `Explore`, `Plan`…);
  - o visitante genérico.
- Tom leve e engraçado, sem forçar, em PT-BR. Os textos ficam no i18n do web.
- O rótulo "Claude Códigos" já vem do contrato (`resolveAgent(undefined).label`). Confira se alguma tela ainda escreve "Agente principal" ou "Visitante" para o `main`, e se o portrait ou chip de visitante mostra bem esse nome.
- Agente dormindo não abre painel; isso é do R29-FE-A, na cena. Nas listas fora da cena (cartões e tabelas), o painel continua abrindo como hoje.

### F8. Catálogo novo no web
Os mapas `Record<AgentArea, …>` dos seus caminhos ganham a área `video`: `area-chip`, `status-meta`, métricas e a legenda. A cor vem do token `video`, que o R29-FE-A acrescenta ao `design-tokens`. Até ele chegar, use o token mais próximo com `// TODO(R29-FE-A)`.

### F9. "Esconder os nomes"
O R29-FE-A vai expor na cena uma opção `showNames` para os nomes em cima dos agentes. Ligue o botão "Esconder os nomes" / "Mostrar os nomes" do trilho (`components/shell`) para que ele também esconda e mostre esses nomes, além de recolher o trilho. Se a opção ainda não existir, deixe o ponto pronto com `// TODO(R29-FE-A)`.

## Achados da QA-REV-USO
Se o techlead mandar achados de tela no meio do caminho, eles entram como F10 em diante.
