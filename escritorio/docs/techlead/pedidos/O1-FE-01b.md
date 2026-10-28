# Pedidos da O1-FE-01b (apps/web)

Pedidos de contrato, microcopy e integração. Uma seção por frente. Quem decide é o lead-frontend com o techlead e o design.

## frontend-ui (frente A)

### Contrato (tipos locais marcados `TODO(contrato)`)

| Lacuna | O que a tela faz hoje | Proposta |
|---|---|---|
| **L-21 (nova): abrir link no navegador** | `MarkdownView` recebe `onOpenExternal`; o app usa `window.open(url, '_blank', 'noopener,noreferrer')` com URL `https:` validada (`src/components/untrusted/open-external.ts`). Depende de o main negar a janela e chamar `shell.openExternal` | Método `openExternal({ url })` no preload: valida `https:`, sem credenciais, e abre o navegador do sistema. Sem payload de retorno além de `{ ok }` |
| **L-02 (quadro/onda)** | `getSessionBoard` já existe; a onda sai de um padrão estrito "Onda N de M" no começo do Markdown (só dois números). Sem o padrão, o item "Onda" some do HUD | `wave: { current, total } \| null` na saída de `getSessionBoard` |
| **L-17 (eventos por sessão)** | Coluna "Eventos" do histórico mostra "indisponível" | `eventCount` em `SessionSummary` |
| **L-01 (agentes ativos)** | Cartão do prédio mostra o retrato do TechLead e o número | `activeAgentTypes: string[]` em `SessionSummary` |
| **L-03 (progresso do spool)** | Faixa G6 sem número | `pendingEvents?: number` em `ConnectionState` |
| **L-04 (sons por barramento)** | O HUD só edita mudo e volume geral | `buses` em `get/setSoundSettings` |
| **L-12 (notificação)** | Toast usa `title`/`body` prontos e um botão "Abrir" que leva à sessão | `subkind` e `systemSound` em `onNotification`; para sessão hospedada com pedido, abrir o Console direto |
| **L-14 (Electron sem suporte)** | Faixa G7 não é mostrada | Campo em `getConnectionState` ou `getAppHealth` |
| **Buscar uma sessão por id (novo)** | A tela da sessão e o replay percorrem as páginas de `listSessions` até achar o id (`useSessionSummary`) | `listSessions({ sessionId })` ou `getSession(sessionId)` → `SessionSummary \| not_found` |
| **"Pular tempos parados" (replay)** | Não implementado: o relógio não expõe os trechos sem eventos | `SceneClock.idleGaps?: { fromMs, toMs }[]` (B) para o botão comprimir esses trechos |

### Microcopy (texto novo)

Os textos abaixo estão em `src/lib/format/pending-texts.ts`; pedimos ao design que os acrescente ao `microcopy.md` para voltarem ao `t()`:
nome das regiões (`shell.banners.label` "Avisos", `shell.toasts.label` "Notificações do app"), link de pular ao conteúdo, descrições dos atalhos
(`shortcuts.action.*`), título do popover de conexão e os estados "ao vivo/atualizando/parada", rótulos da fachada ("Andar anterior", "Próximo andar", "Andar N de M"),
o nome acessível do cartão (`predio.card.link-label`), rótulos do histórico (legenda da tabela "Execuções", "Rever {projeto}, {sessão}", "Filtros", "Limpar filtros", "Não deu para carregar mais execuções."),
da lista (filtrar agentes, nome da grade, "{rótulo} chegou/saiu do escritório.") e da linha do tempo ("Linha do tempo da execução", "Legenda dos marcadores", "Ir para…",
zoom da linha do tempo, "Controles do replay", grupo de marcadores).

### Integração

- `FixtureNativeConfirmHost` (C) ainda lança erro: `Providers` precisa dele montado. Sem o corpo, nenhuma tela abre no app.
- `OfficeCanvas` (B): ver a seção "frontend-ui" em `apps/web/SEAMS.md`.
- `public/brand/` é gerado por `scripts/sync-brand-assets.mjs` (já ligado a `predev`/`prebuild`); a CSP (`img-src 'self' data: blob:`) cobre tudo, nenhum pedido de CSP.

## frontend-performance-seo (frente B, O1-FE-01b.2)

Detalhes de como a camada de dados trata cada item: `apps/web/docs/dados.md`. Medidas de RNF-05 no relatório da tarefa.

### Contrato (o adaptador e as telas contornam, sem alterar `packages/contracts`)

| Lacuna | O que fazemos hoje | Proposta |
|---|---|---|
| **L-13 (métricas por tarefa, categoria e gargalo)** | Escopo de sessão: a tela pagina `getSessionTimeline` com `kinds` filtrados e calcula Gantt e categorias (até ~100 chamadas em 20 mil eventos). Escopo de projeto: esses blocos mostram `metricas.bottlenecks.unavailable`. "Mais correções" e "Onde travou" ficam como indisponíveis | `MetricsV1` com `tasks[]` (início, fim, executor, onda), `byCategory`, `corrections`, `waits` (permissão, pausa, lacunas). O core já calcula tudo isso (`computeSessionMetrics`): falta a conversão para camelCase e o escopo de projeto no `packages/db` |
| **Página de 200 eventos** | Abrir 20 mil eventos = 109 chamadas de `getSessionTimeline`; no adaptador isso custa ~0,3 a 0,9 s de CPU, mas no IPC real cada ida e volta soma | `limit` até 1.000 em `getSessionTimeline` (o `MAX_PAGE_LIMIT` de 200 vale para listas), ou um método de fluxo que entregue lotes por `onEvents` a partir de um cursor |
| **`MetricsV0.agents` no escopo de projeto** | Agrupa por `agentType` e devolve `agentId: null` para todos (e `null` já significa "thread principal" no escopo de sessão) | Campo `agentKey: string`, ou uma forma própria para o escopo de projeto |
| **`needsYou.requestId` / `kind` na cena** | `office-state` só diz que o agente precisa de você; `plan`/`question`/`permission` saem da ferramenta do balão | `AgentView.needsYou: { kind, requestId } \| null` no reducer, preenchido pelo `question`/`permission_request` aberto |
| **`ReplaySnapshot.state`** | A tela só olha `stateVersion` (aviso de versão antiga) e reconstrói pelos checkpoints em memória (seek ≤ 20 ms em 20 mil eventos). O estado inclui os conjuntos de deduplicação inteiros: um snapshot de uma sessão de 4 mil eventos passa de 500 KB em JSON | Snapshot sem o `seen` (reconstruível) ou comprimido; só vale trazer snapshots do banco se o tamanho cair |
| **L-08, L-09, L-10, L-11 (console hospedado)** | O adaptador simula o `ExitPlanMode` como permissão (`input.plan`); `createHostedSession` devolve `sessionId` já conhecido (ou `null` e a sessão aparece depois, por cenário) | Confirmar L-11 com o main; `getHostedSessionInfo`, `kind: 'assistant_text'` e `interruptSession` como propostos nas specs |

### Núcleo (`packages/core`) e motor (`packages/office-engine`)

- **core** — tudo o que a tela precisa já está exportado (`createOfficeState`, `reduceOffice`, `deriveSessionView`, `balloonFor`, `computeSessionMetrics`). Duas coisas viraram código em `apps/web` por falta de export e podem voltar ao core:
  (1) acompanhar **ondas** evento a evento (o `computeSessionMetrics` leva 100 a 350 ms para 21 mil eventos e bloquearia a thread; `src/lib/scene/markers.ts` faz o mesmo em O(1) por evento e bate com `expected.waves` nas 3 fixtures);
  (2) as **cues** de comemoração (`celebrate`) do motor, derivadas das ondas e do `session_end`. Para trocar, o core precisa exportar um acompanhador de ondas incremental e a lista de cues no `SessionView`. Nenhuma outra troca é necessária.
- **office-engine** — o hospedeiro usa só a API 1.0.0 (`createOffice`, `update` com `instant`, `on('select'|'activate')`, `select`, `focusNext/Toward`, `camera.*`, `setInsets/Lighting/ReducedMotion/TimeScale`, `destroy`). Se `createOffice` rejeitar (stub, ou sem WebGL), o *placeholder* assume.
  O `tsc` de `apps/web` segue o `import()` do motor e para em `packages/office-engine/src/office.ts` (`Could not find a declaration file for module 'pixi.js/unsafe-eval'`): o pacote precisa de um `.d.ts` para esse caminho.
  Falta verificar no Electron (O2): o chunk do motor carrega por `app://` sem `unsafe-eval` e o `office.sound.unlock()` roda num gesto do usuário.

### Microcopy pedida ao design (hoje montada com peças existentes)

- Rótulos das categorias do gráfico de ações (`metricas.category.read`... a partir de `categories` em `baloes.json`), hoje em `CATEGORY_LABELS` (`src/components/metrics/model.ts`).
- Resumo em texto de cada gráfico ("Maior duração: TechLead, 2 h 10 min; menor: QA, 4 min"), hoje "TechLead 2 h 10 min · UI 58 min".
- Cabeçalho de coluna "Início" (tabela das tarefas) e "Categoria".

### O2

- Build do instalador: `NEXT_PUBLIC_ESCRITORIO_ADAPTER=preload` e **sem** `public/fixtures/` (10,2 MB). `scripts/sync-fixtures.mjs` roda hoje em todo `predev`/`prebuild`.
- Conferir no `out/` que o chunk do adaptador de fixtures (`src/lib/fixtures`) não existe no build `preload`.

## frontend-cro-analytics (frente C, O1-FE-01b.3)

Painel do agente, console da sessão hospedada, Novo projeto, Configurações e diálogo nativo simulado. Detalhe de uso: `apps/web/README.md` ("Painel, console, novo projeto e configurações") e `apps/web/SEAMS.md` (seção da frente C).

### Contrato (o que a tela faz hoje e o que falta)

O contrato v1.2 já tem `getHostedSessionInfo` (L-08), `inspectProjectFolder` (L-19), `interruptSession` (L-10), `getControlState` e `onControlState` (L-06), `openExternal` (L-21) e `getSession`, mas o adaptador de fixtures ainda não os implementa (`tsc` falha em `src/lib/fixtures/create-api.ts` com 7 métodos faltando; a chamada responde `INTERNAL_ERROR`). A frente C seguiu o briefing e usa tipos locais; o único ponto que já chama o método novo é o pré-voo.

| Lacuna | O que a tela faz hoje | O que trocar quando o adaptador responder |
|---|---|---|
| **L-08 (modo, acesso e settings da sessão hospedada)** | `console/hosted-info.ts` guarda em memória o que a janela mandou em `createHostedSession` e `setSessionPermissionMode`. Depois de recarregar, o indicador diz "Modo de permissão não informado pelo serviço" (nunca um palpite) | `useHostedSessionInfo` passa a ler `getHostedSessionInfo` (`TODO(contrato): L-08` em `hosted-info.ts`) |
| **L-10 (interromper)** | O botão **Interromper** do console não é desenhado; **Parar sessão** (`stopSession`, diálogo nativo C8) existe | Botão que chama `interruptSession` e mostra `console.interrupted` |
| **L-19 (pré-voo)** | `new-project/model.ts` (`inspectorOf`) chama `inspectProjectFolder` se a API tiver o método e mostra hooks (com `CommandBlock`), MCP, regras, nomes de `env`, modo padrão, agentes, comandos e skills; se a resposta for erro, cai em `novo.preflight.generic`. O teste usa um método de mentira | Nada: já usa o método quando ele responder |
| **L-06 (pausa ativa)** | O contador vem de `pauseAgent` e fica em memória (`agent-panel/control-store.ts`); ao reabrir o app não há pausa | `getControlState` ao abrir o painel e `onControlState` para liberar sozinho |
| **L-07 (texto das mensagens)** | Texto só em memória; mensagens antigas aparecem como `painel.message.text-unavailable` (só o tamanho, da trilha) | Nada (a decisão do design é não guardar o texto) |
| **L-09 (falas do TechLead)** | O chat mostra o pedido inicial (evento `prompt`), as suas mensagens e os pedidos (perguntas, plano, permissões). As falas do TechLead não chegam | `kind: "assistant_text"` mascarado, ou `getChat` |
| **L-04 (barramentos de som)** | Configurações > Sons só tem mudo e volume geral (`get/setSoundSettings`). Os três barramentos e "Ouvir" não foram desenhados para não haver controle que não faz nada | `buses` no contrato; "Ouvir" precisa do `Office` (motor), que vive na tela da cena |
| **L-05 (reparar hooks, caminho do backup)** | Reparar = `installHooks` sobre o estado quebrado; só `backupCreated` | `repairHooks` e o caminho do backup (toast com "Mostrar na pasta") |
| **L-17 (eventos e tamanho do projeto, C9)** | O diálogo simulado de apagar histórico diz quantas sessões vão embora (`sessionCount`) e não inventa eventos nem tamanho | Contagens reais no `ProjectSummary` |
| **Decisão anterior sobre as settings do projeto** | `novo.preflight.previous` e `novo.preflight.changed` não aparecem: o main guardaria a decisão por pasta e hash, e o contrato não a expõe | Campo no `inspectProjectFolder` |
| **Chave trocada com sessão em andamento** | `console/api-key-change.ts` lembra quando a janela trocou ou removeu a chave e o console mostra `console.key-previous` para sessões que usam a chave e começaram antes | `sessionsUsingPreviousKey` por sessão |
| **Dados que só o main tem (diálogo simulado)** | O caminho do `settings.json` e as entradas dos hooks (C5, C6) são de mentira (11 eventos, um executável); a pasta de `createHostedSession` vem de `confirm/folder-hint.ts` | Nada: no app real o main monta o diálogo |

### Integração

- **Fonte do painel**: `controller.events` (a sessão até a posição do relógio), não `getSessionTimeline` direto, para o replay mostrar só o que já aconteceu e o ao vivo andar com os eventos que já chegam. Métricas e Relatório vêm de `getMetrics` e `getAgentReport`, lidos só com a seção aberta.
- **Origens do `UntrustedContent` que faltam** (frente A): descrição da tarefa ("Descrição do {pai}"), plano do TechLead e conteúdo de arquivo do projeto (pré-voo). Hoje: `agent-text` com o rótulo do pai e o título em texto do app ao lado.
- **Preview das opções de uma pergunta**: aparece abaixo da pergunta em qualquer largura (a spec pede ao lado na padrão e na ampla).
- **Aviso de sessão parando e encerrada** no console usa o estado de `listSessions`; o "(N)" no título da janela é da casca (A).

### Microcopy pedida ao design

Textos que não existem em `microcopy.md` e que a frente C usa. Ficam em `apps/web/src/components/confirm/pending-texts.ts` (`tpc()`); quando a chave entrar no microcopy, a chamada volta para `t()` e a entrada sai (o teste `source-rules.test.ts` reprova entrada sem uso ou já presente no microcopy).

**Diálogo nativo simulado (`confirmacoes.md`)**

| Chave | Texto |
|---|---|
| `confirm.sim.badge` | Simulação do diálogo do Windows |
| `confirm.sim.note` | Este diálogo é uma simulação. No {app} instalado, é o Windows que o abre. |
| `confirm.sim.queue` | Mais {n, plural, one {# confirmação espera} other {# confirmações esperam}} depois desta. |
| `confirm.generic.agent` | agente |
| `confirm.generic.project` | o projeto |
| `confirm.generic.session` | a sessão |
| `confirm.generic.folder` | a pasta escolhida |
| `confirm.generic.tool` | ferramenta |
| `confirm.generic.rule` | regra da sessão |
| `confirm.c4.item.settings` | configurações do projeto (settings, hooks e regras) |
| `confirm.c4.item.mcp` | servidores MCP |
| `confirm.c9.detail.no-count` | {sessoes, plural, one {# sessão será apagada} other {# sessões serão apagadas}} deste computador. Não dá para desfazer. Os transcripts do próprio Claude Code, na pasta de configuração dele, não são apagados e continuam com o conteúdo bruto. |
| `confirm.hooks.entry` | {sinal} {evento} → {executavel} ({papel}) |
| `confirm.hooks.role.observe` | observar |
| `confirm.hooks.role.control` | controlar |

**Painel do agente**

| Chave | Texto |
|---|---|
| `painel.action.message.label` | Mandar mensagem para {rotulo} |
| `painel.action.pause.label` | Pausar {rotulo} |
| `painel.action.resume.label` | Retomar {rotulo} |
| `painel.action.stop.label` | Parar {rotulo} |
| `painel.control.unavailable.session-ended` | A sessão terminou: não dá para agir sobre os agentes. |
| `painel.section.timeline.category` | Categoria |
| `painel.section.timeline.all` | Todas |
| `painel.timeline.no-detail` | Esta ferramenta não guardou entrada nem saída. |

**Console**

| Chave | Texto |
|---|---|
| `console.region` | Console da sessão |
| `console.chat.label` | Conversa com o TechLead |
| `console.pending.region` | Pendências e sessão |
| `console.pending.kind.permission` | {ferramenta} · {agente} |
| `console.mode.menu-label` | Escolha o modo de permissão |
| `console.mode.unknown` | Modo de permissão não informado pelo serviço. |
| `console.mode.unchanged` | O modo não mudou. |
| `console.mode.current` | em uso |
| `console.stop.stopped` | Sessão parada. |
| `console.session.agents` | {n, plural, one {# agente ativo} other {# agentes ativos}} |
| `console.question.other.label` | Outro: sua resposta |
| `console.question.too-long` | A resposta passou do tamanho aceito. Encurte para enviar. |
| `console.plan.changes.required` | Escreva o que mudar para pedir mudanças. |
| `console.permission.path` | Arquivo |
| `console.permission.domain` | Domínio |
| `console.permission.diff-heading` | Mudança |
| `console.permission.content` | Conteúdo |
| `console.announce.question` | Nova pergunta do TechLead. |
| `console.announce.plan` | O TechLead propôs um plano. |
| `console.announce.permission` | Nova permissão: {titulo} |
| `console.step.unknown` | sem informação |

**Novo projeto**

| Chave | Texto |
|---|---|
| `novo.region` | Formulário de novo projeto |
| `novo.folder.picked.warnings` | {n, plural, one {# aviso} other {# avisos}} |
| `novo.folder.announce` | Pasta escolhida: {caminho}. {avisos} |
| `novo.folder.cancelled` | Nenhuma pasta foi escolhida. |
| `novo.access.key.sheet.body` | Salve a chave para usar o acesso por chave da API neste projeto. |
| `novo.mode.table.title` | O que cada modo faz |
| `novo.mode.table.mode` | Modo |
| `novo.mode.table.effect` | O que faz |
| `novo.preflight.choice` | O que fazer com elas |
| `novo.preflight.list-unavailable` | A lista detalhada do que há na pasta ainda não está disponível. |
| `novo.start.starting` | Começando… |
| `novo.footer.region` | Ações do formulário |

**Configurações**

| Chave | Texto |
|---|---|
| `config.nav.label` | Seções das configurações |
| `config.hooks.status.label` | Status dos hooks |
| `config.hooks.issues.title` | Problemas encontrados |
| `config.hooks.dry-run.body` | A confirmação no Windows mostra as entradas que serão acrescentadas ou trocadas antes de qualquer mudança. |
| `config.access.field.hide` | Esconder o que estou digitando |
| `config.access.new-key.hint` | Cole a chave. Ela não aparece de novo depois de salva. |
| `config.access.cancel-edit` | Cancelar |
| `config.sound.volume.value` | {n} % |
| `config.appearance.zoom.help` | O zoom em que a cena abre. |
| `config.appearance.size.help` | Muda o tamanho do texto e dos controles. A cena não muda. |

## lead-frontend #2 (integração final da O1-FE-01b)

- **Contrato v1.2 no adaptador de fixtures.** O contrato ganhou 7 métodos e 2 canais depois da frente B. Implementados em `src/lib/fixtures/handlers-v12.ts` (testes em `v12.test.ts`): `getSession`, `getControlState` (+ push `onControlState` em pausar, retomar e parar), `inspectProjectFolder` (pasta "blog" com hooks e MCP; as outras vazias), `getHostedSessionInfo`, `interruptSession`, `openExternal` (só a confirmação), e `getMetricsV1`, que **responde `HOST_UNAVAILABLE`**: os agregados v1 saem de `packages/db` no main e o core puro não tem o mesmo formato. A tela de Métricas continua lendo `getMetrics` (v0). Trocar para `getMetricsV1` é trabalho da O2-FE-02. `onControlNotice` existe como canal, sem emissor nas fixtures.
- **`openExternal` (L-21, SR-081).** Os links do Markdown seguem por `window.open` com `noopener,noreferrer` (`src/components/untrusted/open-external.ts`). Para usar o método do contrato, o host de confirmação precisa de um texto "Abrir link no navegador" que não existe no `microcopy.md` (hoje o host cancela o que não conhece). Pedido ao design: texto C13; depois, trocar na O2-FE-02.
- **Gancho de fps (`exposePerfHook`).** `src/lib/engine/engine-loader.ts` o instala só com `NEXT_PUBLIC_ESCRITORIO_PERF=1` (valor embutido no build). O `ESCRITORIO_PERF=1` do main não chega ao renderer sozinho: o lead-qa precisa gerar o build de medição com essa variável (`NEXT_PUBLIC_ESCRITORIO_PERF=1 pnpm --filter @escritorio/web build`) ou o O2 passar o flag pelo preload. A função existe no chunk do motor em qualquer build, mas nunca é chamada sem a variável (teste em `engine-loader.test.ts`).
- **Tipos do PixiJS.** `src/types/pixi-unsafe-eval.d.ts` declara `pixi.js/unsafe-eval` no programa do `apps/web`: o tsc seguia o `import()` do motor e parava no `office.ts`.
- **`SessionSummary` v1.2.** `eventCount` e `activeAgentTypes` (L-17, L-01) ainda não saem do adaptador, e as telas de A seguem mostrando "indisponível" e o retrato do TechLead.
