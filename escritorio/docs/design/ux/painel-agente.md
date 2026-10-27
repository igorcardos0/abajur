# Painel do agente (RF-12, RF-15, RF-16, RF-21)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Propósito e jornadas

Tudo sobre **um** agente e as três ações de controle: **Mandar mensagem**, **Pausar/Retomar** e **Parar**.

- Jornada 1, passo 5: ler o que ele está fazendo (tarefa, briefing, linha do tempo, relatório).
- Jornada 2: intervir no próximo passo dele.

**Entradas:** selecionar o agente na cena ou na lista; `Enter` na cena; notificação de "precisa de você" (externa).
**Saídas:** ✕ ou `Esc` (volta o foco ao agente na cena); "Abrir o console" (hospedada); "Ver no replay" (linha do tempo).

## 2. Wireframes

### 2.1 Padrão e ampla (coluna à direita; `panel.width.standard` / `panel.width.wide`)

```text
┌──────────────────────────────────────────────┐
│ ▣  UI                                    ✕   │  cabeçalho (panel.header-height)
│    frontend-ui · subagente do Lead de Frontend│
│    [▢ Frontend] [● trabalhando · 3 min]      │
│    Editando apps/web/src/app/page.tsx        │
├──────────────────────────────────────────────┤
│ [✉ Mandar mensagem] [⏸ Pausar]  [■ Parar]    │  barra de controle
├──────────────────────────────────────────────┤
│ ┌ campo (aberto ao clicar em Mandar) ──────┐ │
│ │ Escreva para o UI…                        │ │
│ │                                           │ │
│ └───────────────────────────────────────────┘ │
│ Chega na próxima ação do agente.   0 / 8.000  │
│                      [Cancelar] [Mandar]      │
├──────────────────────────────────────────────┤
│ Mensagens                                     │
│  21:43 "Use o componente Card do shadcn…"     │
│        [✓✓ Entregue às 21:43]                 │
│  21:41 "Pare de mexer no tsconfig"            │
│        [? Entrega não confirmada] Mandar de novo│
├──────────────────────────────────────────────┤
│ ▾ Tarefa                                      │
│   Descrição: Implementar o prédio             │
│   ┌ Briefing do lead-frontend ┄┄┄┄┄┄┄┄┄┄┄┄┄┐  │
│   ┆ # Tarefa O1-FE-01.2 …                   ┆  │
│   └┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄ Mostrar mais ┄┘  │
│ ▸ Linha do tempo (42)                         │
│ ▸ Arquivos (7 editados · 12 lidos)            │
│ ▸ Relatório                                   │
│ ▸ Métricas                                    │
│ ▸ Suas ações (3)                              │
└──────────────────────────────────────────────┘
```

### 2.2 Compacta (gaveta sobreposta, `panel.width.compact`)

Mesma ordem; a barra de controle fica fixa no topo da gaveta (rolagem só no conteúdo); as seções começam todas
recolhidas, menos "Tarefa".

### 2.3 Pausado (qualquer faixa)

```text
├──────────────────────────────────────────────┤
│ ⏸ Pausado · libera sozinho em 9 min 12 s      │  PauseCounter
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░                          │
│ [▶ Retomar]  [■ Parar]                        │
├──────────────────────────────────────────────┤
  … com 1 min ou menos:
│ ⚠ A pausa libera sozinha em 58 s.             │
│   Depois disso o agente segue. Parar agora?   │
│ [▶ Retomar]  [■ Parar agente]                 │
```

## 3. Componentes

`Portrait`, `AreaChip`, `StatusChip`, `Button` (secundária, primária, perigo), `MessageComposer` (`Textarea` +
`CharCounter`), `MessageStatus`, `PauseCounter`, `Accordion`, `UntrustedContent`, `MarkdownView`, `CommandBlock`,
`SecretChip`, `Timeline` (variante lista), `FileList`, `MetricTile`, `AuditTrail`, `Toast`, `Tooltip`, `InlineError`,
`Skeleton`, `EmptyState`.

## 4. Dados

| Elemento | Fonte | Regra |
|---|---|---|
| Identidade | `agent_type` + `resolveAgent` (catálogo `AgentEntry.label`, `area`, `role`, `lead`) | Time: rótulo + nome técnico em mono + papel ("subagente do Lead de Frontend", "lead · reporta ao TechLead", "TechLead"). Visitante: "Visitante · `<tipo>`" + motivo |
| Estado e tempo no estado | reducer `office-state` | Chip de estado + "há 3 min" |
| Ação atual | dicionário `baloes.json` com orçamento de 60 caracteres | Texto do app (não é conteúdo do agente) |
| Tarefa: descrição | `tool_input.description` do `Agent` que lançou o agente (evento `tool_start` do pai com `spawned_agent_id`) | `UntrustedContent` curto (origem "Descrição do {pai}") |
| Tarefa: briefing | `tool_input.prompt` do mesmo `Agent` | `UntrustedContent` + `MarkdownView` (origem "Briefing do {pai}"); 64 KB + "Mostrar mais" |
| Linha do tempo | `getSessionTimeline({ sessionId, agentId, kinds: [tool_start, tool_end, tool_error, question, permission_request, notification, compact, user_action] })` paginado | Uma linha por ferramenta: hora, ícone da categoria, ação (60 caracteres), duração (`duration_ms`), resultado |
| Arquivos tocados | `target` dos eventos de `Read`/`Edit`/`Write`/`NotebookEdit`/`MultiEdit` do agente | Caminho relativo ao projeto, em mono; agrupado em Editados e Lidos, com contagem |
| Relatório | `agent_end` → `payload.last_assistant_message`; ou o arquivo em `docs/techlead/relatorios/` (lacuna **L-16**) | `UntrustedContent` + `MarkdownView` (origem "Relatório de {agente}") |
| Métricas | `getMetrics({ scope: "agent", sessionId, agentId })` (`MetricsV0`) | Duração, ferramentas, erros, tokens (input, output, cache); `null` = "indisponível" |
| Mensagens | estado local da sessão do renderer + `onMessageStatus`; trilha `user_action` `message` | Texto das mensagens anteriores ao recarregar: lacuna **L-07** (a trilha guarda só `content_sha256`) |
| Pausa | `pauseAgent` → `{ maxPauseMs, expiresAt }` | O contador conta até `expiresAt` (relógio local); após recarregar, o contrato não devolve a pausa ativa (lacuna **L-06**) |
| Suas ações | `getSessionTimeline({ kinds: ["user_action"], agentId })` | `action`, `outcome`, `confirmation`, `ts` |

## 5. Ações de controle

Todas valem para sessões **externas** e **hospedadas**, com as diferenças abaixo. Nas externas dependem do servidor de
controle e dos hooks (estados globais G2/G3); desabilitadas, mostram o motivo no tooltip e numa linha abaixo da barra.

### 5.1 Mandar mensagem (RF-15, SR-111)

- **Mandar mensagem** abre o `MessageComposer` dentro do painel, com o foco no campo **vazio**. O campo só recebe o que
  você digita ou cola: nenhuma ação do app escreve nele, cita o agente ou preenche texto (SR-111). A única exceção é
  **Mandar de novo**, que devolve ao campo **o seu próprio texto** de uma mensagem que não chegou.
- **Contador** "214 / 8.000" (pontos de código, como o contrato). Acima de 7.200 o contador muda para
  `input.counter-limit`; acima de 8.000 o botão **Mandar** desabilita e aparece `painel.message.too-long`.
- **Aviso fixo** abaixo do campo: "Chega na próxima ação do agente." Para externas, o tooltip do aviso explica: "O {app}
  entrega a mensagem quando ele for usar a próxima ferramenta. Se ele estiver só pensando, a mensagem espera."
- **Limite:** 10 por minuto por agente (`rateLimit`). O painel conta localmente; na 10ª, o botão desabilita com
  `painel.message.rate-limited` e um contador regressivo; `RATE_LIMITED` do main mostra o mesmo texto.
- `Ctrl+Enter` manda; `Esc` com o campo vazio fecha o composer; com texto, pergunta "Descartar o rascunho?" em linha
  ([Descartar] [Continuar escrevendo]). O rascunho vive só em memória (some ao fechar o painel; nunca vai para storage).
- **Estados da mensagem** (`MessageStatus`):

| Estado | Fonte | Visual | Texto |
|---|---|---|---|
| Rascunho | no campo | — | contador |
| Mandando | chamada em curso | spinner no botão | `painel.message.sending` |
| Na fila | `queued` | ícone `clock`, `message-status.queued` | `painel.message.queued` |
| Entregue | `delivered` | ícone `check-check`, `message-status.delivered` | `painel.message.delivered` |
| Entrega não confirmada | `unconfirmed` | ícone `circle-help`, `message-status.unconfirmed` | `painel.message.unconfirmed` + **Mandar de novo** |
| Falhou | `failed` + `reason` | ícone `circle-x`, `message-status.failed` | `painel.message.failed.<reason>` + **Mandar de novo** quando o agente ainda existe |

- Hospedada: a entrega é direta (`streamInput`): normalmente vai de "Mandando" a "Entregue".
- A lista "Mensagens" mostra as desta sessão do painel, a mais nova em cima, com o seu texto (é seu, não é conteúdo
  não confiável) em até 3 linhas + "Mostrar tudo".

### 5.2 Pausar e retomar (RF-16, SR-037)

- **Pausar** → `pauseAgent`. Resposta: `maxPauseMs` e `expiresAt`. Aparece o `PauseCounter`: "Pausado · libera sozinho
  em 9 min 12 s" (formato "N min S s"; abaixo de 1 min, "58 s"), com barra de progresso do tempo restante.
- **Limite visível:** nas sessões externas o máximo é o timeout do hook menos 30 s (≈ 9 min 30 s com o timeout de 600 s);
  o painel usa sempre o `maxPauseMs` devolvido, nunca um número fixo. O tooltip do botão Pausar, antes de pausar,
  diz: "Segura o próximo passo dele por até {max}. Depois disso ele segue sozinho."
- **Aviso antes de expirar:** com `pause-counter.warn-before` restante (1 min), o contador muda para `pause-counter.warn-*`,
  o texto vira `painel.pause.warn` e aparece a oferta **Parar agente** (abre o diálogo nativo C7). Anúncio único na
  região viva assertiva.
- **Liberado automaticamente:** em `expiresAt` (ou quando o backend avisar, lacuna **L-06**) o contador some, o estado
  volta ao anterior e aparece o toast `painel.pause.released` + linha na trilha ("Pausa liberada automaticamente").
- **Retomar** → `resumeAgent`; toast curto `painel.pause.resumed`.
- Enquanto pausado: **Mandar mensagem** continua (a mensagem entra na fila e chega quando ele seguir).
- Explicação da semântica (ajuda do botão): "A pausa segura o próximo passo dele. O passo atual termina antes."

### 5.3 Parar (RF-16, REC-11, SR-038)

- **Parar** → `stopAgent`. O main abre o **diálogo nativo C7** (`confirmacoes.md`): o painel não mostra modal próprio.
  Enquanto o diálogo está aberto, o botão fica em "Confirmando no Windows…" (desabilitado).
- `cancelled` → nada muda; o foco volta ao botão **Parar**.
- `stopping` → chip "Parando…" (externa: até o próximo `PreToolUse` dele ser negado; hospedada: até o fim confirmado).
- `stopped` → estado parado; a barra de controle mostra `painel.stop.done` e só **Mandar mensagem** some (agente parado
  não recebe mais nada). Não há "desfazer": o estado parado persiste até ele encerrar (SR-038), inclusive após reiniciar
  o app.
- Parar a **sessão** inteira fica no menu ⋯ do cabeçalho da sessão (diálogo nativo C8).

## 6. Estados do painel

| Estado | Quando | O que aparece |
|---|---|---|
| Carregando | seções ainda chegando (≥ 300 ms) | Cabeçalho completo (vem do reducer) + `Skeleton` nas seções |
| Ativo | agente presente | Tudo |
| Vazio de seção | sem dado | Tarefa: `painel.task.empty`; linha do tempo: `painel.timeline.empty`; arquivos: `painel.files.empty`; relatório: `painel.report.empty`; suas ações: `painel.trail.empty` |
| Agente principal | sem `Agent` que o lançou | "Tarefa" mostra `painel.task.main` (o seu pedido não é repetido aqui; ele está no console ou no terminal) |
| Erro de seção | consulta falha | `InlineError` dentro da seção com **Tentar de novo**; as outras seções seguem |
| Agente encerrado | `agent_end` | Controles somem; linha `painel.ended` com a hora; mensagens na fila viram "Não entregue: o agente já terminou." |
| Sessão encerrada | `ended`/`stopped` | Igual a encerrado; botão **Ver no replay** |
| Controle indisponível | G2/G3 (externa) | Botões desabilitados + `painel.control.unavailable.*` |
| Sessão parando | `stopping` | Botões desabilitados + "Parando…" |
| Visitante | fora do catálogo | Identidade de visitante; controles iguais (o endereçamento é por `agentId`) |
| 2ª instância | `·2` | Cabeçalho "UI (2ª instância)"; as ações valem só para esta instância |
| Pausado | depois de `pauseAgent` | `PauseCounter` (§5.2) |
| Parado | depois de `stopped` | Chip parado + `painel.stop.done` |
| Precisa de você (externa) | permissão/pergunta pendente | Faixa no topo do painel: `painel.needs-you.external` (responder é na própria sessão do Claude, premissa P5) |
| Precisa de você (hospedada) | `PendingInteraction` do agente | Faixa com **Abrir no console** |
| Limite atingido | `RATE_LIMITED` | Botão desabilitado com contagem regressiva |
| Erro de ação | `Problem` | Toast com o título do erro e o próximo passo (`microcopy.md` §erros) |

### 6.1 Linha do tempo (seção)

- Item: `21:43:05 · [ícone] Editando apps/…/page.tsx · 1,2 s · ok` (ok = `tool_end`; erro = `tool_error` com ícone de
  erro e o texto "Erro").
- Expandir um item mostra a **entrada** e a **saída** em `CommandBlock` (comandos) ou `UntrustedContent` (o resto), com
  a origem "Entrada do `Edit`" / "Saída do `Bash`", teto de 64 KB e "Mostrar mais". Segredos como `SecretChip`. Arquivos
  HTML/SVG/PDF só como texto.
- Filtro por categoria (as de `baloes.json`) e "Só erros".
- "Ver no replay neste instante" abre `/replay/?id=…&t=<ts>`.
- Paginação: os 50 mais recentes; "Carregar anteriores" (cursor).

### 6.2 Suas ações (RF-21)

Item: `21:45 · Pausa · liberada automaticamente`, `21:50 · Parada · confirmada no diálogo do Windows`,
`21:43 · Mensagem · entregue`. O tipo de confirmação vem de `confirmation` (`none`, `card`, `native_dialog`).

## 7. Microcopy

| Chave | Texto |
|---|---|
| `painel.close` | Fechar o painel |
| `painel.role.sub` | subagente do {lead} |
| `painel.role.lead` | lead · reporta ao TechLead |
| `painel.role.techlead` | TechLead |
| `painel.role.visitor` | Visitante · {motivo} |
| `painel.instance` | {rotulo} ({n}ª instância) |
| `painel.state-since` | {estado} · há {tempo} |
| `painel.action.message` | Mandar mensagem |
| `painel.action.pause` | Pausar |
| `painel.action.pause.tooltip` | Segura o próximo passo dele por até {max}. Depois disso ele segue sozinho. |
| `painel.action.resume` | Retomar |
| `painel.action.stop` | Parar |
| `painel.action.stop.confirming` | Confirmando no Windows… |
| `painel.action.open-console` | Abrir no console |
| `painel.message.placeholder` | Escreva para {rotulo}… |
| `painel.message.label` | Mensagem para {rotulo} |
| `painel.message.hint` | Chega na próxima ação do agente. |
| `painel.message.hint.external` | O {app} entrega a mensagem quando ele for usar a próxima ferramenta. Se ele estiver só pensando, a mensagem espera. |
| `painel.message.counter` | {n} / 8.000 |
| `painel.message.too-long` | Passou de 8.000 caracteres. Encurte para mandar. |
| `painel.message.send` | Mandar |
| `painel.message.cancel` | Cancelar |
| `painel.message.discard.question` | Descartar o rascunho? |
| `painel.message.discard` | Descartar |
| `painel.message.keep` | Continuar escrevendo |
| `painel.message.sending` | Mandando… |
| `painel.message.queued` | Na fila · chega na próxima ação do agente |
| `painel.message.delivered` | Entregue às {hora} |
| `painel.message.unconfirmed` | Entrega não confirmada · o agente pode não ter recebido |
| `painel.message.failed.agent_ended` | Não entregue: o agente já terminou. |
| `painel.message.failed.session_ended` | Não entregue: a sessão terminou. |
| `painel.message.failed.block_too_large` | Não entregue: a mensagem ficou grande demais para o agente. Encurte e mande de novo. |
| `painel.message.failed.cancelled` | Não entregue: cancelada. |
| `painel.message.resend` | Mandar de novo |
| `painel.message.rate-limited` | Você mandou 10 mensagens para este agente no último minuto. Dá para mandar de novo em {s} s. |
| `painel.message.list` | Mensagens |
| `painel.message.text-unavailable` | Mensagem de {n} caracteres (o texto não fica guardado depois que você fecha o {app}) |
| `painel.message.show-all` | Mostrar tudo |
| `painel.pause.counter` | Pausado · libera sozinho em {tempo} |
| `painel.pause.warn` | A pausa libera sozinha em {tempo}. Depois disso o agente segue. Parar agora? |
| `painel.pause.stop` | Parar agente |
| `painel.pause.released` | Pausa liberada automaticamente. O agente seguiu. |
| `painel.pause.resumed` | Retomado. |
| `painel.pause.semantics` | A pausa segura o próximo passo dele. O passo atual termina antes. |
| `painel.stop.stopping` | Parando… |
| `painel.stop.done` | Parado. Ele não retoma sozinho. |
| `painel.control.unavailable.control-down` | O controle das sessões externas está fora do ar. Mensagem, pausa e parada voltam quando ele voltar. |
| `painel.control.unavailable.hooks-broken` | O controle fica desligado até você reparar os hooks. |
| `painel.control.unavailable.stopping` | A sessão está parando. |
| `painel.needs-you.external` | Este agente precisa de você. Responda na própria sessão do Claude (app ou terminal). |
| `painel.needs-you.hosted` | Este agente precisa de você no console. |
| `painel.ended` | Este agente terminou às {hora}. |
| `painel.ended.replay` | Ver no replay |
| `painel.section.task` | Tarefa |
| `painel.section.timeline` | Linha do tempo ({n}) |
| `painel.section.files` | Arquivos ({editados} editados · {lidos} lidos) |
| `painel.section.report` | Relatório |
| `painel.section.metrics` | Métricas |
| `painel.section.trail` | Suas ações ({n}) |
| `painel.task.description` | Descrição |
| `painel.task.description.source` | Descrição do {pai} |
| `painel.task.briefing.source` | Briefing do {pai} |
| `painel.task.empty` | Sem tarefa registrada para este agente. |
| `painel.task.main` | É o agente principal da sessão: ele recebe os seus pedidos direto. |
| `painel.timeline.empty` | Nenhuma ferramenta usada ainda. |
| `painel.timeline.ok` | ok |
| `painel.timeline.error` | Erro |
| `painel.timeline.input.source` | Entrada do {ferramenta} |
| `painel.timeline.output.source` | Saída do {ferramenta} |
| `painel.timeline.filter.errors` | Só erros |
| `painel.timeline.replay` | Ver no replay neste instante |
| `painel.timeline.load-older` | Carregar anteriores |
| `painel.files.edited` | Editados |
| `painel.files.read` | Lidos |
| `painel.files.count` | {n}× |
| `painel.files.copy` | Copiar caminho |
| `painel.files.copied` | Caminho copiado. |
| `painel.files.empty` | Nenhum arquivo tocado ainda. |
| `painel.report.source` | Relatório de {agente} |
| `painel.report.empty` | O relatório aparece quando o agente terminar. |
| `painel.report.none` | O agente terminou sem relatório. |
| `painel.metrics.duration` | Duração |
| `painel.metrics.tools` | Ferramentas |
| `painel.metrics.errors` | Erros |
| `painel.metrics.tokens-in` | Tokens de entrada |
| `painel.metrics.tokens-out` | Tokens de saída |
| `painel.metrics.tokens-cache` | Tokens de cache |
| `painel.metrics.unavailable` | indisponível |
| `painel.trail.empty` | Você ainda não fez nada com este agente. |
| `painel.trail.message` | Mensagem |
| `painel.trail.pause` | Pausa |
| `painel.trail.resume` | Retomada |
| `painel.trail.stop` | Parada |
| `painel.trail.auto-release` | Pausa liberada automaticamente |
| `painel.trail.confirmation.native_dialog` | confirmada no diálogo do Windows |
| `painel.trail.confirmation.card` | confirmada no cartão |
| `painel.trail.confirmation.none` | sem confirmação |
| `painel.trail.outcome.queued` | na fila |
| `painel.trail.outcome.delivered` | entregue |
| `painel.trail.outcome.unconfirmed` | não confirmada |
| `painel.trail.outcome.failed` | falhou |
| `painel.trail.outcome.applied` | aplicada |
| `painel.trail.outcome.cancelled` | cancelada |
| `painel.trail.outcome.rejected` | recusada |
| `painel.error.section` | Não deu para carregar esta parte. As outras seguem. |
| `painel.error.retry` | Tentar de novo |

## 8. Acessibilidade

- O painel é uma região `complementary` com `aria-labelledby` no nome do agente; ao abrir, o foco vai para o **título**
  (não para um botão de ação, para evitar acionar sem querer); `Esc` fecha e devolve o foco ao agente na cena/lista.
- Ordem de foco: ✕ → nome → barra de controle (Mandar mensagem, Pausar/Retomar, Parar) → composer (se aberto) →
  mensagens → seções (cabeçalhos do `Accordion` são botões com `aria-expanded`).
- O campo de mensagem tem `<label>` visível (oculto visualmente: `painel.message.label`), o contador ligado por
  `aria-describedby` junto com o aviso "Chega na próxima ação…". Erro de tamanho via `aria-invalid` + mensagem associada.
- Status da mensagem: cada item tem texto (não só ícone); mudanças de status anunciadas na região viva polida
  ("Mensagem entregue às 21:43").
- `PauseCounter`: `role="timer"` com `aria-live="off"` (não anuncia cada segundo); anúncios únicos na região viva: ao
  pausar ("Pausado, libera sozinho em 9 minutos e 30 segundos"), no aviso de 1 min (assertivo) e na liberação.
- Botão **Parar**: nome acessível "Parar {rotulo}"; a confirmação é nativa (o leitor de tela lê o diálogo do Windows).
- Conteúdo não confiável: a etiqueta de origem é lida antes do conteúdo ("Briefing do lead-frontend, conteúdo de fora
  do app").
- Alvos ≥ `size.target.min`; botões da barra com `button.height.md`.

## 9. Movimento

| Elemento | Normal | Reduzido |
|---|---|---|
| Painel/gaveta abrindo | desliza da direita em `motion.duration.slow` (`motion.easing.enter`) | corte ou fade em `motion-reduced.duration.slow` |
| Seções do acordeão | altura em `motion.duration.ui` | corte |
| Barra do `PauseCounter` | diminui a cada segundo (sem animação contínua) | igual |
| Status da mensagem | troca de ícone sem animação | igual |

## 10. Som

Nenhum som próprio. O erro de uma ação **sua** (toast) não toca o som `erro` (esse som é do agente). A liberação
automática da pausa não toca som (é só informativa).

## 11. Tokens

`panel.*`, `button.primary.bg`, `button.secondary.bg`, `button.secondary.border`, `button.danger.bg`,
`button.danger.text`, `button.height.md`, `button.height.sm`, `input.*`, `message-status.*`, `pause-counter.*`,
`untrusted.*`, `command-block.*`, `secret-chip.*`, `timeline.marker-error`, `chip.height.md`, `color.area.frontend.soft.bg`,
`color.status.working.soft.bg`, `color.feedback.warning.soft.bg`, `color.feedback.info.soft.bg`, `metric-tile.*`,
`size.portrait.md`, `typography.title-2`, `typography.title-3`, `typography.body`, `typography.small`,
`typography.caption`, `typography.mono`, `motion.duration.slow`, `motion.duration.ui`, `motion.easing.enter`,
`motion-reduced.duration.slow`, `color.focus.ring`.
