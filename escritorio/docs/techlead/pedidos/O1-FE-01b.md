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
