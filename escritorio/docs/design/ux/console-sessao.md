# Console da sessão hospedada (RF-18)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

Conduzir pelo app uma sessão iniciada pelo {app} (Agent SDK): conversar com o TechLead, responder o questionário
(`AskUserQuestion`) em formulários, aprovar o plano e decidir cada permissão em **cartões**. Jornada 3, passos 2–4
(métrica M5: um `/techlead` inteiro sem abrir o app Claude).

**Só existe em sessões hospedadas** (`origin: "hosted"`). Nas externas, a aba não aparece; perguntas e permissões são
respondidas na própria sessão do Claude (premissa P5), e o painel do agente diz isso.

**Entradas:** fim do Novo projeto (abre aqui); aba **Console**; cartão do prédio com pedido pendente; notificação.
**Saídas:** aba Escritório; Parar sessão (nativo C8); Métricas.

## 2. Wireframes

### 2.1 Padrão (1440 × 900)

```text
┌nav┬──────────────────────────────────────────────────────────────────────────────────────────────────┐
│   │ [Escritório] [Console] [Métricas]                                         [Rever] [⋯]            │
│   ├──────────────────────────────────────────────────────────────────────────────────────────────────┤
│   │ ⚑ Modo: Padrão · pede permissão para comandos e edições   │ Settings do projeto: não carregados │  │
│   │   Acesso: login do Claude Code                [Mudar modo ▾] [Interromper] [Parar sessão]        │ ModeIndicator (fixo)
│   ├───────────────────────────────────────────────────────────────┬──────────────────────────────────┤
│   │  Você · 21:40                                                  │ Pendências (2)                   │
│   │  ┌ Quero uma landing para a loja, com… ─────────────────────┐  │ ● Pergunta do TechLead · 21:42   │
│   │  └──────────────────────────────────────────────────────────┘  │   expira em 28 min               │
│   │  TechLead · 21:41                                              │ ● Bash · frontend-ui · 21:50     │
│   │  ┆ Vou fazer algumas perguntas antes de montar o plano.    ┆  │   expira em 29 min               │
│   │  ┌ Pergunta do TechLead ─────────────────────────────────────┐ │──────────────────────────────────│
│   │  │ [Público] Quem é o público principal da loja?             │ │ Sessão                           │
│   │  │ ○ Clientes finais   Pessoas que compram pelo site         │ │ Iniciada hoje, 21:40             │
│   │  │ ○ Lojistas          Revendedores com login                │ │ Pasta: …\projetos\loja           │
│   │  │ ○ Outro: [________________]                               │ │ 4 agentes ativos                 │
│   │  │ Comentário (opcional) [______________]                    │ │                                  │
│   │  │                                   [Enviar respostas]      │ │                                  │
│   │  └────────────────────────────────────────────────────────────┘│                                  │
│   │  ┌ O Bash quer rodar um comando ──────── Pedido de UI · frontend-ui ┐                              │
│   │  │ ┌──────────────────────────────────────────────────────────┐    │                              │
│   │  │ │ pnpm add react-hook-form@7.66.0                          │    │                              │
│   │  │ └──────────────────────────────────────────────────────────┘    │                              │
│   │  │ Confira antes de aprovar…                                        │                             │
│   │  │ [Negar]   [Aprovar para a sessão]   [Aprovar uma vez]  expira em 29 min                        │
│   │  └──────────────────────────────────────────────────────────────────┘                             │
│   │ ┌ Mensagem para o TechLead ───────────────────────────────────┐                                   │
│   │ │                                                              │  0 / 8.000   [Mandar]            │
│   │ └──────────────────────────────────────────────────────────────┘                                   │
└───┴──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Compacta

A coluna "Pendências / Sessão" vira um botão **Pendências (2)** na barra do modo, que abre uma gaveta à direita. O
indicador de modo continua fixo no topo (em 2 linhas se precisar). A conversa ocupa a largura toda, até
`chat.max-width`.

### 2.3 Ampla

Igual à padrão, com a conversa centralizada em `chat.max-width` e a coluna direita mostrando também o mini-escritório
(contagem por estado, como o HUD) com link para a aba Escritório.

## 3. Componentes

`ModeIndicator`, `ChatThread`, `ChatBubble` (variante `UntrustedContent` para o TechLead), `MarkdownView`,
`QuestionForm` (`RadioGroup`, `CheckboxGroup`, `Input` para "Outro", `Textarea` de comentário, painel de preview),
`PlanCard`, `PermissionCard`, `CommandBlock` (comando e diff), `SecretChip`, `ApproveGuard` (trava de 700 ms + foco),
`PendingList`, `MessageComposer`, `Button`, `Menu`, `Toast`, `InlineError`, `Skeleton`, `EmptyState`.

## 4. Dados

| Elemento | Fonte | Observação |
|---|---|---|
| Modo, acesso, settings do projeto | não há método para ler de uma sessão existente (lacuna **L-08**); hoje só o que a UI enviou em `createHostedSession` | Proposta: `getHostedSessionInfo(sessionId)` → `{ permissionMode, access, loadProjectSettings, projectItems }` |
| Suas mensagens | eventos `prompt` / `user_action` `message` + estado local | O texto é seu (não é conteúdo não confiável) |
| Falas do TechLead | não há `kind` para texto do assistente (lacuna **L-09**) | Proposta: `kind: "assistant_text"` mascarado, ou `getChat` |
| Pendências | `listPendingInteractions({ sessionId })` + `onInteractionRequest` / `onInteractionResolved` | `PendingInteraction` com `requestId`, `toolUseId`, `inputSha256`, `expiresAt` |
| Perguntas | `PendingInteraction.questions` (`question`, `header`, `multiSelect`, `options[{label, description, preview?}]`) | `preview` em Markdown (SR-094) |
| Plano | `PendingInteraction` de `ExitPlanMode` (assumido; confirmar, lacuna **L-11**) | Texto do plano no campo `plan` do `input` do pedido |
| Permissão | `PendingInteraction` `kind: "permission"`, `toolName`, `input`, `decisionReason?`, `sessionRule?` | `sessionRule` montada pelo main (SR-093) |
| Interromper | não existe (lacuna **L-10**) | Proposta: `interruptSession(sessionId)` (só `interrupt()`, sem `close()`) |

## 5. Indicador permanente do modo (SR-114)

Faixa fixa no topo do console (componente `ModeIndicator`), visível em qualquer rolagem, e repetida como chip no
cabeçalho da sessão (abas Escritório e Métricas) das sessões hospedadas.

| Modo (`permissionMode`) | Rótulo | Efeito (texto fixo) | Estilo |
|---|---|---|---|
| `default` | Padrão | pede permissão para comandos e edições | `mode-indicator.default-*` |
| `plan` | Planejar | só planeja; não edita nem roda comandos | `mode-indicator.restricted-*` |
| `dontAsk` | Não perguntar | nega o que não estiver liberado, sem perguntar | `mode-indicator.restricted-*` |
| `acceptEdits` | Aceitar edições | edita arquivos sem perguntar; comandos ainda pedem | `mode-indicator.permissive-*` + ícone `shield-alert` |
| `auto` | Automático | o Claude decide o que roda sem perguntar | `mode-indicator.permissive-*` + ícone `shield-alert` |

- `bypassPermissions` **não existe** no app (REC-10): não aparece em nenhum menu.
- **Settings do projeto:** "não carregados" (padrão, `mode-indicator.default-*`) ou "carregados: hooks, MCP, regras"
  (`mode-indicator.permissive-*`), com a lista do que foi carregado no tooltip.
- **Acesso:** "login do Claude Code" ou "chave da API".
- **Mudar modo** (menu): lista os 5 modos com o efeito. Escolher um modo **mais permissivo** que o atual chama
  `setSessionPermissionMode` e o main abre o **diálogo nativo C3**; um modo mais restrito aplica direto (toast
  `console.mode.applied`). Ordem de permissividade: `plan` < `dontAsk` < `default` < `acceptEdits` < `auto`.

## 6. Conversa com o TechLead

- Mensagens suas: balão à direita (`chat.user-*`), texto puro.
- Falas do TechLead: balão à esquerda dentro do `UntrustedContent` variante "bolha" (`chat.agent-bg`,
  `chat.agent-border`, etiqueta "TechLead · 21:41"), Markdown com as regras do README §8.
- Pedidos (perguntas, plano, permissões) entram **na conversa**, na ordem em que chegaram, e também na coluna
  **Pendências**; clicar numa pendência rola até o cartão e põe o foco nele.
- Composer no rodapé: igual ao do painel (`painel-agente.md` §5.1): vazio, 8.000 caracteres, `Ctrl+Enter`, aviso
  "O TechLead recebe na hora." (hospedada). Mensagens de outros agentes da sessão hospedada são mandadas pelo painel do
  agente (mesmo `sendMessage`).
- **Interromper** (L-10): para o que o TechLead está fazendo agora, sem encerrar a sessão; depois dele, o composer
  mostra `console.interrupted`.
- **Parar sessão**: diálogo nativo C8; depois, composer e cartões desabilitados.

## 7. Formulário de pergunta (`AskUserQuestion`)

- Cartão com o título fixo **"Pergunta do TechLead"** (ou "Pergunta de {rotulo}", se for outro agente). As perguntas
  (1–4) vêm em ordem, cada uma com o `header` num chip e o texto da pergunta dentro do `UntrustedContent` (sem moldura
  pesada: só a etiqueta "texto do agente" no primeiro item).
- Opções: `RadioGroup` (`multiSelect: false`) ou `CheckboxGroup` (`multiSelect: true`), cada opção com o `label` em
  destaque e a `description` em texto secundário. Ambos são texto do agente, exibidos como texto simples.
- **Outro:** sempre a última opção, com campo de texto; marcar "Outro" foca o campo; a resposta enviada é o texto
  digitado.
- **Preview:** se a opção tem `preview`, focar/passar o mouse mostra o preview (Markdown, `UntrustedContent`) num painel
  ao lado (padrão/ampla) ou abaixo da opção (compacta).
- **Comentário (opcional)** por pergunta → `annotations[pergunta].notes`.
- **Enviar respostas** (primária) habilita quando todas as perguntas têm resposta e depois da trava do `ApproveGuard`
  (§9). Envia `answerQuestion` com `answers` (pergunta → rótulo; múltipla = rótulos separados por vírgula) +
  `requestId`/`toolUseId`/`inputSha256`.
- Depois: o cartão vira um resumo só de leitura ("Respondido às 21:43: Clientes finais").

## 8. Cartão de aprovação do plano

- Título fixo **"O TechLead propôs um plano"**; o plano em `UntrustedContent` + `MarkdownView`, com altura máxima e
  rolagem interna (teto de 64 KB e "Mostrar mais").
- Ações: **Pedir mudanças** (secundária: abre um campo "O que mudar" — o texto é seu — e envia `answerPermission`
  `deny` com `message`) e **Aprovar o plano** (primária: `allow_once`). Mesma trava do §9.
- Depois: "Plano aprovado às 21:50" / "Mudanças pedidas às 21:50".

## 9. Cartão de permissão (SR-107, SR-077, REC-13)

### 9.1 Conteúdo

- **Título fixo, montado pelo app** com o nome estrutural da ferramenta (nunca com o conteúdo):

| `toolName` | Título |
|---|---|
| `Bash`, `PowerShell` | O `{ferramenta}` quer rodar um comando |
| `Edit`, `MultiEdit`, `NotebookEdit` | O `{ferramenta}` quer editar um arquivo |
| `Write` | O `Write` quer criar ou substituir um arquivo |
| `WebFetch` | O `WebFetch` quer abrir uma página |
| `WebSearch` | O `WebSearch` quer pesquisar na web |
| `mcp__<servidor>__<x>` | O conector {servidor} quer usar `{x}` |
| outra | O `{ferramenta}` quer rodar |

- Linha de origem: "Pedido de {rotulo} · `{nome}`" (catálogo; visitante: "Pedido de um visitante · `{tipo}`").
- **Corpo:**
  - comando: `CommandBlock` com o **comando inteiro** em mono, quebras de linha preservadas, ANSI removido, controles
    C0/C1, bidi e largura zero como escapes visíveis (`⟨U+202E⟩`, `⟨ESC⟩`); acima de 2.000 caracteres mostra o início e
    "+N caracteres" (expansível, nunca corte silencioso); com rolagem interna acima de `command-block.max-height`;
  - edição: caminho (mono, relativo ao projeto) + diff `old_string` → `new_string` no `CommandBlock` (linhas removidas
    com prefixo "−" e as adicionadas com "+", não só cor);
  - escrita: caminho + o conteúdo (64 KB + "Mostrar mais");
  - URL: a URL inteira em mono + o domínio em destaque;
  - outros: o `input` como JSON indentado no `CommandBlock`.
  - Segredos mascarados viram `SecretChip`.
- `decisionReason` (se houver): "Motivo informado: …" dentro do `UntrustedContent`.
- Validade: "expira em 29 min" (`expiresAt`).

### 9.2 Ações

| Botão | Variante | Chamada | Confirmação |
|---|---|---|---|
| **Negar** | secundária | `answerPermission` `deny` (+ "Dizer o motivo ao agente", opcional, texto seu → `message`) | — |
| **Aprovar para a sessão** | secundária | `answerPermission` `allow_session` | **Diálogo nativo C1** com a regra (`sessionRule`), que o cartão também mostra: "Vale para: `Bash(pnpm add:*)` nesta sessão" (`permission-card.rule-*`) |
| **Aprovar uma vez** | primária | `answerPermission` `allow_once` | O próprio cartão (REC-13) |

- **Trava (`ApproveGuard`):** os botões de aprovar só habilitam depois que o cartão ficou **≥ 50 % visível por
  `permission-card.approve-delay` (700 ms)** e com a **janela do {app} em foco**. Rolar o cartão para fora reinicia a
  contagem. Durante a trava: texto `console.permission.guard` ("Confira antes de aprovar…") e os botões com
  `aria-disabled`. Sem foco na janela: `console.permission.unfocused`. O main confere de novo (SR-077) e devolve
  `CARD_TOO_RECENT`/`WINDOW_NOT_FOCUSED`, mostrados como toast.
- Nenhum atalho de teclado aprova; `Enter` só aciona o botão focado. O foco inicial do cartão nunca cai num botão de
  aprovar (vai para o título do cartão).
- **Limite:** 5 respostas a cada 10 s por sessão; acima, `errors.rate-limited`.

### 9.3 Estados do cartão

| Estado | Visual | Texto |
|---|---|---|
| Pendente (trava) | borda `permission-card.border` (`permission-card.border-width`), botões de aprovar desabilitados | `console.permission.guard` |
| Pendente (pronto) | igual, botões habilitados | — |
| Janela sem foco | botões de aprovar desabilitados | `console.permission.unfocused` |
| Enviando | spinner no botão escolhido; os outros desabilitados | — |
| Diálogo nativo aberto (só aprovar para a sessão) | botões desabilitados | `console.permission.confirming` |
| Aprovado uma vez | recolhe para uma linha, borda `permission-card.border-resolved` | `console.permission.done.allow-once` |
| Aprovado para a sessão | idem | `console.permission.done.allow-session` |
| Negado | idem | `console.permission.done.deny` |
| Cancelado no nativo | volta a pendente | — |
| Expirou | idem, sem ações | `console.permission.expired` |
| Abortado pelo agente | idem | `console.permission.aborted` |
| Sessão fechou | idem | `console.permission.session-closed` |
| Já respondido | atualiza para o estado real | `console.permission.already-answered` |
| Entrada mudou (`INPUT_HASH_MISMATCH`) | recarrega o pedido de `listPendingInteractions` e reinicia a trava | `console.permission.changed` |

## 10. Estados da tela

| Estado | Quando | O que aparece |
|---|---|---|
| Iniciando | `createHostedSession` → `sessionId: null` | Conversa com a sua descrição e `console.starting`; modo e acesso já no indicador |
| Carregando | eventos da sessão chegando | `Skeleton` de 3 bolhas |
| Vazio | sessão começou, nada do TechLead ainda | `console.empty` |
| Ativo | — | Tudo |
| Precisa de você | há pendências | Coluna "Pendências (N)" no topo; título da janela com "(N)" |
| Interrompido | depois de Interromper | `console.interrupted` |
| Parando | `stopping` | Composer e cartões desabilitados; `console.stopping` |
| Encerrada | `ended`/`stopped` | Composer desabilitado; `console.ended`; pendências viram "A sessão terminou antes da resposta." |
| Host fora | `HOST_UNAVAILABLE` | `InlineError` `console.host-down.*` com **Tentar de novo** |
| Chave trocada/removida | `sessionsUsingPreviousKey > 0` | Faixa `console.key-previous` |
| Sessão externa | `origin: external` (acesso direto pela URL) | `EmptyState` `console.external.*` |
| Erro ao responder | `Problem` | Toast com o título + próximo passo; o cartão continua pendente quando dá para tentar de novo |

## 11. Microcopy

| Chave | Texto |
|---|---|
| `console.mode.label` | Modo: {modo} · {efeito} |
| `console.mode.default` | Padrão |
| `console.mode.default.effect` | pede permissão para comandos e edições |
| `console.mode.plan` | Planejar |
| `console.mode.plan.effect` | só planeja; não edita nem roda comandos |
| `console.mode.dontAsk` | Não perguntar |
| `console.mode.dontAsk.effect` | nega o que não estiver liberado, sem perguntar |
| `console.mode.acceptEdits` | Aceitar edições |
| `console.mode.acceptEdits.effect` | edita arquivos sem perguntar; comandos ainda pedem |
| `console.mode.auto` | Automático |
| `console.mode.auto.effect` | o Claude decide o que roda sem perguntar |
| `console.mode.change` | Mudar modo |
| `console.mode.applied` | Modo mudado para {modo}. |
| `console.mode.cancelled` | O modo continua {modo}. |
| `console.project-settings.off` | Settings do projeto: não carregados |
| `console.project-settings.on` | Settings do projeto: carregados ({itens}) |
| `console.access.login` | Acesso: login do Claude Code |
| `console.access.key` | Acesso: chave da API |
| `console.interrupt` | Interromper |
| `console.stop` | Parar sessão |
| `console.pending` | Pendências ({n}) |
| `console.pending.expires` | expira em {tempo} |
| `console.pending.empty` | Nada esperando você. |
| `console.session` | Sessão |
| `console.session.started` | Iniciada {quando} |
| `console.session.folder` | Pasta: {caminho} |
| `console.you` | Você · {hora} |
| `console.agent` | {rotulo} · {hora} |
| `console.composer.label` | Mensagem para o TechLead |
| `console.composer.placeholder` | Escreva para o TechLead… |
| `console.composer.hint` | O TechLead recebe na hora. |
| `console.composer.send` | Mandar |
| `console.question.title` | Pergunta do TechLead |
| `console.question.title.other` | Pergunta de {rotulo} |
| `console.question.other` | Outro |
| `console.question.other.placeholder` | Escreva a sua resposta |
| `console.question.notes` | Comentário (opcional) |
| `console.question.preview` | Prévia |
| `console.question.submit` | Enviar respostas |
| `console.question.incomplete` | Responda todas as perguntas para enviar. |
| `console.question.done` | Respondido às {hora}: {resumo} |
| `console.plan.title` | O TechLead propôs um plano |
| `console.plan.approve` | Aprovar o plano |
| `console.plan.changes` | Pedir mudanças |
| `console.plan.changes.label` | O que mudar |
| `console.plan.changes.send` | Mandar pedido de mudança |
| `console.plan.done.approved` | Plano aprovado às {hora} |
| `console.plan.done.changes` | Mudanças pedidas às {hora} |
| `console.permission.title.command` | O {ferramenta} quer rodar um comando |
| `console.permission.title.edit` | O {ferramenta} quer editar um arquivo |
| `console.permission.title.write` | O Write quer criar ou substituir um arquivo |
| `console.permission.title.fetch` | O WebFetch quer abrir uma página |
| `console.permission.title.search` | O WebSearch quer pesquisar na web |
| `console.permission.title.mcp` | O conector {servidor} quer usar {ferramenta} |
| `console.permission.title.other` | O {ferramenta} quer rodar |
| `console.permission.from` | Pedido de {rotulo} · {nome} |
| `console.permission.from.visitor` | Pedido de um visitante · {tipo} |
| `console.permission.reason` | Motivo informado: |
| `console.permission.more-chars` | +{n} caracteres |
| `console.permission.show-all` | Mostrar o comando inteiro |
| `console.permission.expires` | expira em {tempo} |
| `console.permission.deny` | Negar |
| `console.permission.deny.reason` | Dizer o motivo ao agente |
| `console.permission.deny.reason.label` | Motivo (opcional) |
| `console.permission.allow-session` | Aprovar para a sessão |
| `console.permission.allow-session.rule` | Vale para: {regra} nesta sessão |
| `console.permission.allow-once` | Aprovar uma vez |
| `console.permission.guard` | Confira antes de aprovar… |
| `console.permission.unfocused` | Volte à janela do {app} para aprovar. |
| `console.permission.confirming` | Confirmando no Windows… |
| `console.permission.done.allow-once` | Aprovado uma vez às {hora} |
| `console.permission.done.allow-session` | Aprovado para a sessão às {hora} · {regra} |
| `console.permission.done.deny` | Negado às {hora} |
| `console.permission.expired` | Expirou sem resposta. O agente recebeu uma negação. |
| `console.permission.aborted` | O agente cancelou este pedido. |
| `console.permission.session-closed` | A sessão terminou antes da resposta. |
| `console.permission.already-answered` | Este pedido já tinha sido respondido. |
| `console.permission.changed` | O pedido mudou depois que apareceu na tela. Confira de novo antes de responder. |
| `console.permission.diff.removed` | Removido |
| `console.permission.diff.added` | Adicionado |
| `console.starting` | Iniciando o TechLead… |
| `console.empty` | O TechLead está lendo a descrição do projeto. |
| `console.interrupted` | Interrompido. Mande uma mensagem para o TechLead continuar. |
| `console.stopping` | Parando a sessão… |
| `console.ended` | A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta. |
| `console.host-down.title` | O serviço que roda a sessão não respondeu |
| `console.host-down.body` | A sessão pode ter parado. Tente de novo; se continuar, pare a sessão e comece outra. |
| `console.key-previous` | Esta sessão continua com a chave anterior até terminar. |
| `console.external.title` | Esta sessão é externa |
| `console.external.body` | Perguntas e permissões das sessões externas são respondidas na própria sessão do Claude (app ou terminal). Aqui você acompanha e manda mensagens pelo painel do agente. |

## 12. Acessibilidade

- Ordem de foco: indicador de modo (Mudar modo, Interromper, Parar sessão) → conversa (cada pedido é um `article` com
  título) → composer → coluna Pendências.
- A conversa é `role="log"` com `aria-live="polite"` e `aria-relevant="additions"`: falas novas do TechLead são
  anunciadas em resumo ("Nova fala do TechLead"; o conteúdo se lê navegando); pedidos novos são anunciados como
  "Nova permissão: o Bash quer rodar um comando".
- O formulário de pergunta usa `fieldset` + `legend` (o texto da pergunta) por pergunta; o "Outro" tem rótulo
  associado; erro de incompleto via `aria-describedby` no botão.
- No cartão de permissão, a ordem de leitura é: título → origem → comando → motivo → validade → botões; o comando é
  lido como texto mono com os escapes por extenso ("caractere de controle U+202E").
- Botões travados usam `aria-disabled="true"` (continuam focáveis) com a razão em `aria-describedby`.
- Ao aprovar/negar, o foco vai para o resumo do cartão (não pula para o fim da página).

## 13. Movimento

| Elemento | Normal | Reduzido |
|---|---|---|
| Fala/cartão novo | aparece com opacidade em `motion.duration.ui` | corte |
| Rolagem automática para o pedido novo | só se você já estava no fim da conversa; suave | instantânea |
| Cartão recolhendo após resposta | altura em `motion.duration.ui` | corte |
| Trava de 700 ms | texto "Confira antes de aprovar…" (sem barra animada) | igual |

## 14. Som

O pedido novo dispara o `precisa-de-voce` (camada global, `sons.md` §3.5), com coalescência de 2 s e sem tocar se a
notificação do Windows já tocou som. Nenhum som ao aprovar ou negar.

## 15. Tokens

`mode-indicator.*`, `chat.*`, `permission-card.*`, `command-block.*`, `untrusted.*`, `secret-chip.*`, `input.*`,
`control.*`, `button.primary.bg`, `button.secondary.bg`, `button.disabled.bg`, `button.height.md`, `toast.*`,
`banner.warning-bg`, `color.feedback.warning.soft.bg`, `color.status.needs-you.base`, `typography.title-3`,
`typography.body`, `typography.mono`, `typography.caption`, `space.stack.md`, `motion.duration.ui`, `color.focus.ring`.
