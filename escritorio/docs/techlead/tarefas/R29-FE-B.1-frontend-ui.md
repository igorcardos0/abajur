# Tarefa R29-FE-B.1: cartão de perguntas com 2 botões, tipo de projeto no Novo projeto, nome duplicado no texto acessível e sons desligados por padrão
Para: frontend-ui | De: lead-frontend #2 | Rodada: R29 (2026-10-29) | Tipo: IMPLEMENTACAO + CORRECAO

## Contexto
Leia antes, nesta ordem:
1. `docs/techlead/tarefas/R29-FE-B._comum-subs.md`: regras, escopos, contratos em andamento e verificação;
2. `docs/techlead/tarefas/R29-_comum.md`, seção "Contratos combinados";
3. o código citado abaixo.

O usuário usa o app hoje. Ele precisa:
- responder perguntas do TechLead mais rápido (F1);
- dizer que tipo de projeto está começando (F2);
- não ouvir o nome do agente repetido no leitor de tela (F5);
- e, palavras dele, que o app "pare de ficar fazendo barulhinho de apitando" (F10).

## Objetivo
Entregar F1, F2, F10, a parte de F5 do console e do quadro de conteúdo não confiável e a parte de F6 do cartão de permissão, com testes de componente.

## F1. Cartão de perguntas: "Aceitar recomendadas" e "Deixar o agente decidir"
Arquivos: `components/console/question-card.tsx` e `components/console/interaction-model.ts`.

**Lógica pura, em `interaction-model.ts`, com teste unitário:**
- A opção recomendada é a que tem no rótulo "(Recommended)", "(Recomendado)" ou "(Recomendada)", sem diferença de maiúsculas: `/\((?:recommended|recomendad[ao])\)/i`.
- Pergunta de escolha única: a primeira opção recomendada. Sem nenhuma marcada, a primeira opção (regra do AskUserQuestion).
- Múltipla escolha: todas as recomendadas, unidas como faz o `answerOf` (`', '`). Sem nenhuma marcada, só a primeira.
- `recommendedAnswers(questions)` monta o mesmo formato do `buildAnswers`: pergunta → rótulo(s). `delegateAnswers(questions)` responde cada pergunta com o texto fixo de delegar.
- O texto de delegar vai ao agente como resposta do usuário. Use uma chave sua, por exemplo `console.question.delegate.answer`:
  "Decida você: escolha a opção recomendada, ou a melhor para o projeto, e siga sem me perguntar de novo."
- Os comentários que o usuário já escreveu nas perguntas vão juntos, como `annotations`, igual ao `buildAnswers`.

**Tela:**
- Na linha de ações do cartão, ao lado de "Enviar respostas", entram dois botões:
  - **"Aceitar recomendadas"**, que responde todas com a recomendada e envia;
  - **"Deixar o agente decidir"**, que responde todas com o texto de delegar e envia.
- Cada botão tem um texto de ajuda **visível**, curto, ligado por `aria-describedby`:
  - Aceitar: algo como "Usa a opção marcada como recomendada em cada pergunta. Sem marca, vale a primeira.";
  - Delegar: algo como "O agente escolhe sozinho e segue sem perguntar de novo.".
- Os dois respeitam as **mesmas guardas** do "Enviar respostas": o `useApproveGuard` (700 ms com 50 % visível e janela em foco, SR-077), o `busy`, o cartão já resolvido e o `closedReason`.
  - Bloqueado = `aria-disabled` e o clique não faz nada, igual ao botão de enviar.
  - Diferença: **não** exigem o formulário completo (`formComplete`).
- Os dois ficam no foco do teclado, na ordem natural. A linha de botões quebra em telas estreitas.
- Depois de enviado, o cartão mostra o resumo como hoje. Junte entradas repetidas do resumo para não repetir 4 vezes o texto de delegar: `new Set`, no `resolvedExtra` ou onde o resumo é montado em `use-interactions.ts`.

**Testes**, num arquivo novo `components/console/question-card.r29.test.tsx`, reaproveitando os helpers de `session-console.cards.test.tsx` e `cards.guard.test.tsx`:
- os dois botões aparecem, têm o nome acessível certo e a descrição;
- bloqueados antes dos 700 ms: `aria-disabled` e nenhuma chamada a `answerQuestion`;
- "Aceitar recomendadas" manda os rótulos certos: escolha única com "(Recommended)" e com "(Recomendado)", múltipla e sem marca (a primeira);
- "Deixar o agente decidir" manda o texto para cada pergunta;
- axe sem violação séria;
- o caminho antigo de "Enviar respostas" continua passando nos testes existentes.

Para espionar a chamada, use `mountWithFixtures(ui, options, overrides)` de `components/confirm/test-support.tsx` com um `answerQuestion` que registra e repassa ao real. Para perguntas com rótulos controlados, monte o `QuestionCard` direto com props, como os testes existentes fazem.

## F2. "Novo projeto": tipo de projeto, e formato e ponto de partida no Vídeo
Arquivos: `components/new-project/**` e `lib/fixtures/handlers-hosted.ts` (com `lib/fixtures/hosted.test.ts`).

**Seção nova "1 · Tipo de projeto"**, a primeira do formulário. As outras viram 2 · Pasta, 3 · Acesso, 4 · Modo e 5 · Descrição; o pré-voo fica como está.
- Um `RadioGroup` (`aria-label` "Tipo de projeto") com `RadioCard` (`components/new-project/radio-card.tsx`). Grade de 2 colunas a partir da faixa `standard`, se couber. As setas do teclado continuam funcionando.
- **Nenhum escolhido por padrão.** Uma linha de ajuda por tipo:

  | valor | título | ajuda (sugestão; ajuste o tom se quiser) |
  |---|---|---|
  | `app` | Aplicativo | App para iOS e Android, com o time de mobile. |
  | `site` | Site ou landing page | Mais direto, time enxuto. |
  | `sistema-web` | Sistema web | Painel, área logada ou SaaS, com backend e banco de dados. |
  | `sistema-windows` | Sistema para Windows | Programa de computador para Windows. |
  | `design` | Design ou marca | Logo, identidade visual, ícones e artes. |
  | `video` | Vídeo | Reels, Stories, Shorts ou YouTube, com o time de vídeo. |
  | `social` | Mídia social (posts e cronograma) | Posts, carrosséis e stories prontos numa pasta. |
  | `outro` | Outro | Qualquer outro trabalho: o TechLead pergunta o que faltar. |

  - O `social` foi pedido pelo usuário depois do comum: são **8 tipos**.
  - O título e a ajuda do `social` são do usuário; mantenha.
  - O social não tem campos extras: as perguntas básicas são o TechLead que faz.
  - O rótulo de prompt dele, no `[Tipo: …]`, é "Mídia social (posts e cronograma)".

- **Vídeo** abre, logo abaixo, dois grupos de rádio obrigatórios, ambos sem escolha inicial:
  - **Formato**: Reels (Instagram, 9:16), Stories (9:16), Shorts (YouTube, 9:16) e YouTube (16:9). Valores `reels`, `stories`, `shorts` e `youtube`.
  - **Ponto de partida**: "Tenho o vídeo bruto (na pasta do projeto)" (`bruto`) e "Do zero, por prompt" (`prompt`).
  - Ao trocar para outro tipo, os dois somem e são limpos.

**Validação** (`model.ts`, puro, com teste):
- Erros novos `kind-missing`, `video-format-missing` e `video-source-missing`, na ordem do formulário. O foco vai ao primeiro inválido, como hoje.
- O "Começar" fica bloqueado até a escolha, com a mensagem **clara do que falta**. Por exemplo: "Para começar, falta escolher o tipo de projeto, a pasta e descrever o projeto." Monte a lista com `Intl.ListFormat('pt-BR', { type: 'conjunction' })` ou chaves fixas; o texto sai em PT-BR correto.
- Um `VALIDATION_FAILED` cujo `path` comece com `projectKind`, `videoFormat` ou `videoSource` cai na seção de tipo, em `placeRefusal`.
- **Limite da descrição.** O main monta `/techlead [Tipo: <rótulo>] <descrição>`. No vídeo: `/techlead [Tipo: Vídeo · Formato: <rótulo> · Ponto de partida: <rótulo>] <descrição>`. O `MAX_MESSAGE_CHARS` (8.000) vale para o **prompt montado**.
  - Faça um `promptPrefix(kind, videoFormat, videoSource)` puro, espelho do main, com os rótulos de prompt da tabela do `R29-_comum.md`. Esses rótulos são protocolo, não microcopy: ficam em constantes no `components/new-project/project-kind.ts`, com comentário dizendo que espelham o main.
  - O limite da descrição é `MAX_MESSAGE_CHARS − codePointLength(prefixo)`. Sem tipo escolhido, o prefixo é `'/techlead '`.
  - O contador mostra `{n} / {limite}` com o limite efetivo, numa chave sua.

**Envio:** `createHostedSession` recebe também `projectKind`, mais `videoFormat` e `videoSource` só no vídeo.
- Se o contrato ainda **não** tiver os campos, crie `components/new-project/contract-r29.ts` (`// TODO(contrato R29)`):
  - `CONTRACT_HAS_PROJECT_KIND`: `'projectKind' in` o `shape` do schema de entrada `IPC_CONTRACT.createHostedSession.input`, lido em tempo de execução;
  - `withProjectKind(input, campos)`: põe os campos **só** quando o contrato aceita. Assim, um build com o contrato antigo continua criando projetos, porque o schema é `strictObject` e rejeitaria campo a mais.
  - Os tipos `ProjectKind`, `VideoFormat` e `VideoSource` ficam locais.
  - O arquivo compila nos dois estados do contrato.
- Se o contrato **já** tiver os campos, use direto e não crie o shim.

**Fixture** (`lib/fixtures/handlers-hosted.ts`):
- quando a entrada traz `projectKind`, a fixture monta o prompt inicial com o prefixo, igual ao main;
- recusa com `VALIDATION_FAILED` (path `description`) se o prompt montado passar de `MAX_MESSAGE_CHARS`;
- passa o prompt montado ao roteiro da sessão hospedada.
- Leia os campos da entrada por um acessor que compile antes e depois do contrato. Teste em `hosted.test.ts`.

**Testes** (`components/new-project/*.test.tsx`):
- os 8 cartões com a ajuda; nenhum marcado; "Começar" bloqueado com o motivo citando o tipo;
- Vídeo mostra Formato e Ponto de partida, os dois obrigatórios; trocar de tipo esconde os dois;
- a entrada enviada ao `createHostedSession` traz os campos quando o contrato aceita, e nos dois estados nada quebra. Teste a função pura que monta a entrada; no teste de tela, condicione ao `CONTRACT_HAS_PROJECT_KIND`;
- o limite do contador encolhe com o prefixo;
- axe sem violação séria.
- **Os testes existentes que clicam em "Começar"** passam a escolher um tipo antes, com um helper no arquivo de teste. Atualize-os e explique no relatório. Procure também em `new-project.arrival.test.tsx`, `app/app-pages.test.tsx` e outros que montam `NewProjectScreen`.
- **E2E (`tests/e2e/**`, do QA, não mexa):** liste no relatório as specs e helpers que criam projeto pela tela e vão quebrar. Diga o passo a acrescentar: clicar no rádio "Site ou landing page" antes de "Começar". Comece por `grep -rn "novo.start\|Começar com o TechLead" tests/e2e`.

## F5 (parte do console). "TechLead, TechLead" no texto acessível
O leitor de tela repete o nome do agente.

**Causa já achada pelo lead**, em `components/untrusted/untrusted-content.tsx`:
- a `<figure>` tem `aria-label="{origem}, conteúdo de fora do app"` e a `<figcaption>` visível repete `{origem}`;
- no console, cada balão do TechLead é lido "TechLead · 21:41, conteúdo de fora do app, TechLead · 21:41…".

**Correção pedida:** o nome acessível da figura fica como está, para os testes que buscam `getByRole('figure', { name })`, e a legenda visível sai da árvore de acessibilidade (`aria-hidden="true"` na `figcaption`, ou equivalente).
- Teste que falha antes e passa depois: o texto que o leitor percorre num balão do TechLead (o texto do DOM sem os nós `aria-hidden`) contém o rótulo uma vez só.
- Rode os testes de `components/untrusted`, `components/console` e `components/agent-panel`, porque o quadro é usado em muitas telas.

**Varredura:** procure outros nomes repetidos no texto acessível do console (balões, cartões de pergunta, permissão e plano) e do Novo projeto.
- Corrija os seus.
- Liste no relatório, com arquivo e linha, o que achar em arquivos de outros: o painel é da B.2; o prédio, o shell e as métricas são da B.3.

## F6 (parte do console). Texto fixo em inglês no cartão de permissão
O motivo do cartão (`decisionReason`) passa a vir em PT-BR do main (R29-BE).
- Confira se `components/console/permission-card.tsx` e `interaction-model.ts` têm texto **fixo** em inglês visível ao usuário e traduza para uma chave sua.
- Nomes de ferramenta (Bash, Edit…) ficam como estão.
- O motivo continua no `UntrustedContent`.

## F10. Sons: desligados por padrão e no máximo 1 aviso por sessão a cada 2 minutos
Pedido do usuário agora: "para de ficar fazendo barulhinho de apitando". O R29-BE deixa as notificações do Windows sem som. O som de dentro do app é seu.

**Como o som funciona hoje** (o lead já leu):
- As preferências ficam no main, por `getSoundSettings` / `setSoundSettings`: `{ muted, volume, buses?: { ui, cena, ambiente } }`, cada barramento com `{ enabled, volume }`.
- No main (`apps/desktop/src/main/ipc/sound-settings.ts`), o padrão é `{ muted: false, volume: 0.6 }`, **sem `buses`**.
- Quem toca é o motor `@escritorio/office-engine`, criado em `lib/engine/office-canvas.tsx` (do R29-FE-A) **sem opções de som**. Ele usa o padrão dele:
  - `autoAlerts: true`: o próprio motor toca `erro` quando um agente entra em erro, e `precisa-de-voce` com repetição a cada 30 s, até 2 vezes, por pedido;
  - barramentos `ui` e `cena` ligados.
- `components/office/scene-workspace.tsx` (R29-FE-A) aplica ao motor **só** `muted` e `volume`. Os barramentos que o usuário escolhe em Configurações > Sons **nunca chegam ao motor**: é bug.
- A API pública do motor está em `packages/office-engine/src/api.ts`, `OfficeSound`:
  - `setMuted`, `setVolume` e `setBusEnabled(bus, enabled)`;
  - `play(id, { key })`, com `id` entre `erro`, `precisa-de-voce`, `onda-concluida` e `projeto-entregue`;
  - `silenceNeedsYou(key)`.
  - Atenção: `play('precisa-de-voce', { key })` liga a repetição do motor para aquela `key`. Chame `silenceNeedsYou(key)` logo depois para tocar uma vez só.

**O que você entrega (tudo no seu escopo):**
1. **`lib/sound/policy.ts`** (pasta nova, pura, com teste):
   - `DEFAULT_SOUND_BUSES`: **todos desligados** (`ui`, `cena` e `ambiente`, volume 1);
   - `effectiveBuses(settings)`: os barramentos salvos ou, sem `buses`, o padrão desligado;
   - `ALERT_MIN_INTERVAL_MS = 120_000`;
   - `createAlertGate({ minIntervalMs, now })`: deixa passar no máximo 1 aviso a cada 2 minutos. Uma instância por sessão.
2. **`lib/sound/use-scene-sound.ts`**, um hook que recebe `{ office: Office | null, settings: SoundSettings | null, agents: readonly AgentView[], sessionId }`:
   - aplica ao motor `setMuted`, `setVolume` e `setBusEnabled` para os 3 barramentos, com `effectiveBuses`;
   - com `ui` ligado, toca **no máximo 1 aviso por sessão a cada 2 minutos**:
     - quando um agente **entra** em `needs-you`, `play('precisa-de-voce', { key })` seguido de `silenceNeedsYou(key)`;
     - quando entra em `error`, `play('erro')`;
   - o gate descarta o que vier dentro da janela;
   - com `ui` desligado ou mudo, não toca nada.
   - Não importe nada de `components/office` nem de `lib/engine`. Os tipos `Office` e `SoundSettings` vêm de `@escritorio/office-engine` e do contrato; `AgentView` vem de `@/lib/scene/types`.
3. **Configurações > Sons** (`components/settings/sounds-section.tsx`):
   - o `DEFAULT_BUSES` local passa a vir do `lib/sound/policy.ts`, todos desligados;
   - a ajuda dos barramentos diz que vêm desligados e, no "Avisos", que tocam no máximo 1 por sessão a cada 2 minutos. Use chaves novas no seu arquivo de textos, sem editar o gerado.
   - Ligar "Avisos" salva `buses` com `ui.enabled: true` e mantém os outros, como já faz.
4. **Fixture** (`lib/fixtures/handlers-settings.ts`): o `defaultSound()` passa a sair com os 3 barramentos desligados, ou sem `buses`, igual ao main. Atualize `lib/fixtures/settings.test.ts`.
5. **O que você NÃO faz:** mexer em `lib/engine/**`, `components/office/**` ou `packages/office-engine/**`. O lead pede ao R29-FE-A as duas linhas que ligam o seu hook ao motor:
   - criar o motor com `sound: { autoAlerts: false, buses: { ui: false, cena: false, ambiente: false } }`;
   - trocar o efeito de mudo e volume do `scene-workspace` por `useSceneSound(...)`.
   - Escreva no relatório a assinatura final do hook e o trecho exato para essa ligação.

**Testes:**
- o `createAlertGate` deixa passar 1 aviso, segura os seguintes por 2 minutos e libera depois, com relógio injetado;
- o hook, com um `office` falso (objeto com `sound` espionado):
  - aplica os barramentos desligados quando `buses` falta;
  - não toca nada com `ui` desligado;
  - com `ui` ligado, toca 1 vez em 3 entradas seguidas em `needs-you` dentro de 2 minutos;
  - chama `silenceNeedsYou`;
  - volta a tocar depois de 2 minutos;
- a tela de Sons mostra os 3 interruptores desligados quando o main não tem `buses`; ligar "Avisos" salva `ui.enabled: true`;
- axe sem violação séria na seção.

## Entregáveis
- `components/console/question-card.tsx`, `interaction-model.ts` (e `use-interactions.ts`, se o resumo for montado lá), com testes novos.
- `lib/sound/policy.ts` e `use-scene-sound.ts`; `components/settings/sounds-section.tsx`; `lib/fixtures/handlers-settings.ts`. Todos com testes.
- `components/new-project/**`: a seção de tipo, o vídeo, a validação, o prefixo, o contador e o shim se precisar, com testes.
- `lib/fixtures/handlers-hosted.ts`, com teste.
- `components/untrusted/untrusted-content.tsx`, com teste.
- Textos em `lib/i18n/texts.r29-ui.ts`.

## Critérios de aceite
- [ ] F1: os dois botões funcionam, com as guardas, o teclado e a ajuda visível, e os testes passam.
- [ ] F2: o tipo é obrigatório; o vídeo exige formato e ponto de partida; a entrada sai certa nos dois estados do contrato; o limite efetivo aparece no contador; os testes existentes foram atualizados e os novos passam.
- [ ] F5: o rótulo aparece uma vez só no texto acessível do quadro não confiável, com teste.
- [ ] F10: os sons vêm desligados por padrão, o liga/desliga está em Configurações > Sons, e o hook toca no máximo 1 aviso por sessão a cada 2 minutos, com testes. O relatório traz o trecho de ligação para o R29-FE-A.
- [ ] `vitest` dos arquivos e pastas tocados passa com `--maxWorkers=4`; `eslint` dos seus arquivos sai limpo; o typecheck não tem erro nos seus arquivos.
- [ ] O relatório lista as specs E2E afetadas e os achados de F5 em arquivos de outros.

## Escopo de arquivos
- **Pode alterar:**
  - `apps/web/src/components/console/question-card.tsx`, `interaction-model.ts`, `use-interactions.ts` e `permission-card.tsx` (só texto);
  - `apps/web/src/components/console/*.test.tsx` e `*.test.ts`;
  - `apps/web/src/components/new-project/**`;
  - `apps/web/src/components/untrusted/untrusted-content.tsx` e `untrusted.test.tsx`;
  - `apps/web/src/lib/fixtures/handlers-hosted.ts`, `hosted-script.ts` (se o roteiro precisar do prompt) e `hosted.test.ts`;
  - `apps/web/src/lib/fixtures/handlers-settings.ts` (só `defaultSound`) e `settings.test.ts`;
  - `apps/web/src/lib/sound/**` (novo);
  - `apps/web/src/components/settings/**`;
  - `apps/web/src/lib/i18n/texts.r29-ui.ts`;
  - testes de outras pastas que montam o `NewProjectScreen` e clicam em "Começar".
- **Não pode alterar:** os demais arquivos de `lib/fixtures`, `lib/prefs/**`, `components/agent-panel/**`, `components/building/**`, `components/shell/**`, `components/office/**`, `lib/scene/**`, `lib/engine/**`, `lib/i18n/app-messages.ts`, os outros `texts.*.ts`, `apps/desktop/**`, `packages/**` e `tests/e2e/**`.

## Restrições
Modelo: sonnet. Next 16, React 19, Tailwind 4, Radix, Vitest com jsdom. Sem dependência nova.

## Fora de escopo
O painel do agente, o prédio, o Parar/Retomar e a cena.

## Entrega
Relatório em `docs/techlead/relatorios/R29-FE-B.1-frontend-ui.md` e resumo de até 40 linhas no formato do protocolo.
