# Pedidos do R29-FE-B (lead-frontend #2), 2026-10-29

Canal combinado no `R29-FE-B.md`. Cada pedido diz o arquivo, o formato e por quê. O R29-FE-B não mexe em `components/office/**`, `lib/engine/**`, `lib/scene/**`, `apps/desktop/**` nem `packages/**`.

## Para o R29-BE (contratos e main)

### BE-1. `resumeSession`: avisar a janela pelo `onControlState`
- O web mostra "Parada pelo Abajur às HH:MM" e "Retomar" a partir do `getControlState.sessionStoppedAt` e segue as mudanças pelo `onControlState`.
- Pedido: no `resumeSession` com `outcome: 'resumed'` **e** na retomada automática (UserPromptSubmit), empurrar o espelho do `stopSession`:
  - `onControlState { sessionId, agentId: null, state: 'running', pausedUntil: null }`;
  - o mesmo para cada agente que o banco conhece.
- Sem isso, o painel aberto de um agente continua "parado" até ser reaberto, e o cartão do prédio só sabe da retomada automática no próximo `getControlState`.

### BE-2. `getControlState.sessionStoppedAt`
- Formato esperado pelo web: `Timestamp | null`, ISO UTC como os outros. `null` = sessão não parada como um todo.
- O web lê o campo com um acessor tolerante (`// TODO(contrato R29)`) enquanto o contrato não tiver o campo.

### BE-3. Resumo do erro de ferramenta (B4)
- Proposta de nome, para o web ler: campo opcional **`error_summary`** no topo do evento `tool_error` (snake_case, como os outros campos do evento), no máximo 300 caracteres, já redigido.
- Se o BE escolher outro nome ou outro lugar (por exemplo dentro do `payload`), escreva no relatório. O web lê por um acessor único, `errorSummaryOf(event)`, em `apps/web/src/components/agent-panel/model.ts`, marcado `// TODO(contrato R29)`, e troca num lugar só.

### BE-4. `MAX_ACTIVE_AGENT_TYPES = 33` em `packages/contracts/src/ipc.ts`
- O comentário diz que o valor é o tamanho do time. Agora são 37 agentes, mais os ajudantes do Claude Code.
- Uma sessão com mais de 33 tipos ativos faria a saída do `listSessions` falhar na validação.
- Pedido: subir o limite para algo com folga (ex.: 64) ou derivar de `AGENT_CATALOG.length` mais os visitantes.

### BE-5. `createHostedSession` com o tipo de projeto (B7)
- O web manda `projectKind`, `videoFormat` e `videoSource` **só quando o schema de entrada do contrato já tiver os campos** (checagem em tempo de execução, `// TODO(contrato R29)`). Assim, um build com o contrato antigo continua criando projetos, só sem o tipo.
- Portanto o tipo só chega ao prompt depois que o B7 entrar no `packages/contracts`.

## Para o R29-FE-A (cena e escritório)

### FA-1. "Esconder os nomes" (F9 / A3)
- O R29-FE-B expõe em `apps/web/src/lib/prefs/index.ts` o hook **`useShowAgentNames(): boolean`**.
  - `true` por padrão; `false` depois que o usuário clicou em "Esconder os nomes" no trilho; volta a `true` com "Mostrar os nomes".
  - É a mesma escolha que recolhe o trilho (`navExpanded` explícito).
- Pedido: onde a cena recebe a opção `showNames`, passar `showNames={useShowAgentNames()}`. É uma linha no ponto de entrada da cena, por exemplo `components/office/scene-workspace.tsx` ou `lib/engine/office-canvas.tsx`.

### FA-2. "Parar" e "Retomar" da sessão no cabeçalho do escritório (F3)
- O R29-FE-B entrega em `apps/web/src/components/session-control/`:
  - `stopSessionLabel({ projectName, origin, startedAt })`: o texto do item, "Parar a sessão de galetos (Claude Code, iniciada às 00:16)";
  - `useSessionStop({ sessionId, origin, enabled })`: lê `sessionStoppedAt`, segue o `onControlState` e oferece `resume()`;
  - `<SessionStoppedNotice …/>`: "Parada pelo Abajur às HH:MM", o botão "Retomar" e a dica de que uma mensagem nova no Claude Code também retoma.
- Pedido, em `components/office/session-header.tsx` e `session-screen.tsx`:
  - trocar o rótulo fixo `escritorio.menu.stop-session` por `stopSessionLabel(...)`;
  - numa sessão externa parada pelo Abajur, mostrar o `<SessionStoppedNotice/>` logo abaixo do cabeçalho;
  - esconder o item "Parar a sessão" enquanto ela estiver parada.
- O cartão do prédio (`components/building`) já usa os três. A API final está no relatório do R29-FE-B.

### FA-3. Nome duplicado no texto acessível da cena (F5): "TechLead, TechLead"
- O rótulo do TechLead e o nome da área dele são iguais ("TechLead"). Por isso três textos repetem o nome:
  - `components/office/scene-workspace.tsx:354-359`: `escritorio.scene.selected` sai "Selecionado: TechLead, TechLead, trabalhando…";
  - `components/office/scene-list.tsx:166` e `:180`: `escritorio.list.live.one` sai "TechLead (TechLead) trabalhando…";
  - `escritorio.scene.tooltip`, "{rotulo} · {nome} · …", sai "TechLead · techlead · …".
- Pedido: quando `agent.area === 'techlead'`, ou quando o nome da área for igual ao rótulo, omitir a área. Teste com o texto anunciado.

### FA-4. O visitante `main` agora é "Claude Códigos" (F7)
- `lib/scene/markers.ts:59` ainda escreve 'Agente principal'. Use `resolveAgent(undefined).label`.
- `components/office/scene-list.tsx:83`, `:98` e `:166` e `scene-workspace.tsx:356` mostram "Visitante" para todo visitante. Para o `main`, o `agent.label` já vem "Claude Códigos" do core, então vale usá-lo.

### FA-5. Área `video` (F8)
- O web precisa, no `packages/brand-assets`, do ícone `area-video` em `ICONS`, que alimenta o `AreaChip` e o `areaLabel`.
- No `packages/design-tokens`, precisa das classes de área `area-video-soft-*`, `area-video-solid-*` e `chart-area-video`.
- Até chegarem, o web usa um substituto marcado `// TODO(R29-FE-A)`.

### FA-6. Contador (F4)
- `components/office/hud.tsx` `countByStatus` conta um por `AgentView` presente. A chave é o `agentId`, única na sessão.
- O web não soma sessões nem instâncias. Um agente real aparece duas vezes só quando o core recebe dois `agentId` diferentes para ele, um da fonte `sdk` e outro da `hook`. Isso é do R29-BE (B1/B2).
- Se o R29-FE-A mexer na contagem do HUD, mantenha "um por agente acordado".
