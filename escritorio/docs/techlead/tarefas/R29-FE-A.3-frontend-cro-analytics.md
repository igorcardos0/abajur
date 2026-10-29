# Tarefa R29-FE-A.3 — Cena do web: os 37 sempre nas mesas, acordados ou dormindo, tooltip e texto acessível
Para: frontend-cro-analytics | De: lead-frontend #1 | Onda: R29 | Tipo: IMPLEMENTACAO

Leia antes, inteiro: `docs/techlead/tarefas/R29-FE-A._regras-subs.md` (regras, proibições, verificação, entrega).
Esta frente é de integração de UI e lógica de cena (React 19, Next.js, TypeScript estrito, Vitest + jsdom + Testing
Library). Não tem nada de conversão nem analytics: siga só este briefing.

## Contexto
`apps/web` é o renderer do Abajur (Next.js exportado, rodando no Electron). A tela de uma sessão desenha o escritório
pelo motor `@escritorio/office-engine`. O caminho dos dados:

- `lib/scene/store.ts` reduz os eventos (core `@escritorio/core`) e deriva o `SessionView` (agentes da sessão, em ordem de
  hierarquia, com `identity`, `badge.instance`, `inScene`, `status`, `phase`, `movement`, `parent`, `report`...;
  tipos em `packages/core/src/office-state/types.ts`, `AgentView`/`SessionView`).
- `lib/scene/scene-state.ts` mapeia o `SessionView` para o `SceneState` do motor (`toSceneState`).
- `lib/engine/office-canvas.tsx` hospeda o motor, sincroniza a seleção e trata o teclado do contêiner.
- `components/office/scene-workspace.tsx` monta HUD, lista acessível (`scene-list.tsx`), painel e o `OfficeCanvas`.

Hoje só aparecem na cena os agentes que têm uma execução na sessão. No R29 o usuário quer **os 37 agentes do catálogo
(`AGENT_CATALOG` de `packages/contracts/src/agents.ts`) sempre na mesa**, com o nome em cima: quem trabalha fica
acordado e clicável; quem não trabalha dorme na mesa, sem interação, só com um tooltip "nome · dormindo". O motor ganhou
a API **1.2.0** para isso (tipos já publicados em `packages/office-engine/src/api.ts`: `SceneAgent.asleep`,
`OfficeOptions.showNames`, `Office.setShowNames`, `hover.asleep`; leia os comentários). O comportamento do motor está
sendo implementado em paralelo por outra frente: programe contra os tipos e os comentários; nos testes, use o motor falso
que já existe em `lib/engine/office-canvas.test.tsx`.

O kit (`packages/brand-assets`) está ganhando a área `video` em paralelo. Até ele chegar, o typecheck do web acusa
`'video'` não atribuível a `AreaId` em `lib/scene/scene-state.ts` (e erros do R29-FE-B noutros arquivos, que não são seus).
Não contorne com cast: o erro some quando o kit publicar o `AreaId` novo.

## Objetivo
A cena mostra sempre os 37 donos de mesa com ids estáveis, acordados ou dormindo pela regra abaixo, com tradução de ids
entre a cena e o resto da tela, tooltip HTML, texto acessível com quem está acordado e `showNames` ligado ao "Esconder os
nomes", sem quebrar a lista, o painel e o HUD.

## Entregáveis

### 1. `lib/scene/scene-state.ts`: o `SceneState` do R29
Nova função pura `toScene(view: SessionView, extras?: SceneExtras): SceneBuild` com
`SceneBuild = { state: SceneState; ids: SceneIds; roster: SceneRoster }`; `toSceneState` continua existindo e devolve
`toScene(...).state`. Regras exatas:

- **Donos de mesa**: para cada entrada de `AGENT_CATALOG` (37, na ordem do catálogo), exatamente um `SceneAgent` com
  `id: 'desk:<name>'`.
  - `live` = o `AgentView` de `view.agents` com `inScene`, `identity.kind === 'team'`, `identity.name === name` e
    `badge.instance === 1` (o core garante no máximo um por nome; se houver mais, o último na ordem da view). No
    `/techlead`, o dono de `techlead` é a thread principal (chave `main`).
  - Com `live`: os campos de hoje (`name`, `role`, `area`, `activity`, `status`, `balloon`, `delivery`), mas com o id
    `desk:<name>`, **`presence: 'present'` sempre** (dono de mesa não sai pela porta: ignore `movement.kind ===
    'leaving'`), sem `instance`, `parentId` e `delivery.toId` traduzidos (abaixo) e `asleep = !acordado(live)`. Dormindo:
    `activity: 'sleep'` e `balloon: null` (o `status` continua o do core).
  - Sem `live`: dorminhoco sintético `{ id: 'desk:<name>', name, role, area, presence: 'present', activity: 'sleep',
    status: 'idle', balloon: null, asleep: true }` (role e area do catálogo).
- **`acordado(v)`** = `v.status` em `working | thinking | needs-you | paused | error`, **ou** `v.phase === 'carrying'`
  (quem anda para entregar continua acordado). `idle`, `delivered`, `stopped` = dormindo.
- **Os outros** (visitantes, inclusive o "Claude Códigos" da thread principal sem `/techlead`, e instâncias ≥ 2 do time):
  como hoje (id = chave do core, `presence` 'gone' quando `leaving`, `instance`), mais `asleep = !acordado(v)` (dormindo:
  `activity: 'sleep'`, `balloon: null`). Eles continuam entrando e saindo pela porta.
- **Ordem de `state.agents`** (é a ordem de foco do `Tab` na cena): para cada nome do catálogo, o dono de mesa e depois as
  instâncias ≥ 2 desse nome (na ordem da view); por fim os visitantes (na ordem da view).
- **Tradução de ids** (`SceneIds`): `toScene: ReadonlyMap<chaveDoCore, idDaCena>` (o `live` de cada nome →
  `desk:<name>`; os outros → a própria chave) e `toAgent: ReadonlyMap<idDaCena, chaveDoCore>` (só ids com agente do core;
  dorminhoco sintético não tem). `parentId` = `toScene.get(parent.key)` ou, se a chave do pai não estiver na cena e
  `parent.name` for um nome do catálogo, `desk:<parent.name>`; senão `null`. Mesma regra para `delivery.toId`.
- **`SceneRoster`** = `{ awake: readonly { key: string; label: string }[]; asleepCount: number }`: acordados na ordem de
  `state.agents` (`key` = id da cena; `label` = o `AgentEntry.label` do catálogo para o time, ex. "Editor e Roteirista",
  e o `label` do core para visitante, que vem "Claude Códigos" para o `main`), e quantos estão dormindo entre os presentes.
- `sceneFromAgents` (último recurso para controladores sem `engineState`): mantenha simples; só marque `asleep` pela
  mesma regra de status.

### 2. `lib/scene/types.ts` e `lib/scene/store.ts`
- `SceneController` ganha os opcionais `sceneIds?: SceneIds` e `sceneRoster?: SceneRoster` (comentário "Added by FE-A
  R29"); exporte os tipos.
- `store.build()` usa `toScene`; `ids` e `roster` mantêm a identidade enquanto a assinatura do `state` não muda (como o
  `engineState` hoje), para não re-renderizar a 4–30 Hz.
- O HUD e a lista continuam contando os `AgentView` da sessão (um por agente, como hoje): **não** conte os dorminhocos
  sintéticos no HUD (pedido FA-6 do R29-FE-B).

### 3. `lib/engine/office-canvas.tsx`
- **Tradução de ids** em tudo que fala com o motor: `office.select(ids.toScene(selectedKey) ?? null)`; nos eventos
  `select` e `activate`, `ids.toAgent(agentId)` → `onSelectAgent(chave)` (ignore id sem chave); `Enter` usa
  `office.getSelection()` traduzido. Sem `sceneIds` (mocks), identidade.
- **Tooltip HTML** (não pixel; `docs/design/ux/escritorio.md` §4.3), a partir de `office.on('hover', { agentId, box,
  asleep })`:
  - dormindo: "{rótulo} · dormindo" (rótulo do catálogo; o nome sai de `desk:<name>`);
  - acordado: a chave `escritorio.scene.tooltip` que já existe ("{rotulo} · {nome} · {estado} · {acao}"), com o
    `AgentView` achado por `toAgent`; rótulos de visitante passam por `toSafeLabel` (`components/untrusted/sanitize`);
  - posição: acima da `box` (px CSS relativos ao canvas), presa dentro do contêiner; `pointer-events: none`;
    `aria-hidden="true"` (o texto acessível é o resumo do item abaixo e a lista); some com `hover` nulo, com o evento
    `camera` (pan/zoom) e ao desmontar; estilo pelos tokens (copie as classes visuais do `components/ui/tooltip.tsx`, sem
    usar o Radix).
- **`showNames?: boolean`** (padrão `true`): vai nas `OfficeOptions` da criação e em `office.setShowNames` quando muda.
- **Texto acessível**: o contêiner (`role="group"`) ganha `aria-describedby` para um elemento `sr-only` com o resumo do
  `sceneRoster`: quantos acordados e quem são, e quantos dormem (ex.: "3 acordados: TechLead, Lead de Frontend, UI. 34
  dormindo."; singular "1 acordado"; "Ninguém acordado. 37 dormindo."; com mais de 10 acordados, os 10 primeiros e "e
  mais N"). Quem dorme nunca vira alvo de foco (o motor pula; nada a fazer aqui além de não criar itens por agente).
- O placeholder 2D (sem WebGL) fica como está.

### 4. `components/office/*` (pedidos do R29-FE-B em `docs/techlead/pedidos/R29-FE-B.md`, seção "Para o R29-FE-A")
- **FA-1 `showNames`**: em `scene-workspace.tsx`, `showNames={useShowAgentNames()}` (hook que o R29-FE-B está criando em
  `apps/web/src/lib/prefs/index.ts`). Se o hook ainda não existir quando você chegar aqui, use
  `useExplicitPrefs().navExpanded !== false` (de `@/lib/prefs`, só leitura) com `// TODO(R29-FE-B FA-1)`, e diga no
  relatório. Não mexa em `lib/prefs` nem em `components/shell`.
- **FA-3 nome duplicado** no texto acessível do TechLead ("TechLead, TechLead"): em `scene-workspace.tsx`
  (`escritorio.scene.selected`), `scene-list.tsx` (`escritorio.list.live.one`) e no tooltip, omita a área quando
  `area === 'techlead'` ou quando o nome da área for igual ao rótulo. Teste com o texto anunciado.
- **FA-4 "Claude Códigos"**: `lib/scene/markers.ts` ainda escreve 'Agente principal' para o `main` não-TechLead: use
  `resolveAgent(undefined).label` (`@escritorio/contracts`). Em `scene-list.tsx` e `scene-workspace.tsx`, o visitante
  `main` mostra o `agent.label` do core ("Claude Códigos") em vez de "Visitante".
- **FA-2 Parar/Retomar no cabeçalho**: depende de `apps/web/src/components/session-control/` do R29-FE-B, que ainda não
  existe. Se existir quando você terminar o resto, ligue em `session-header.tsx`/`session-screen.tsx` como o pedido
  descreve; se não, não faça nada e registre como pendência.

### 5. Textos novos (local, sem mexer no `lib/i18n`, que é do R29-FE-B nesta rodada)
- `apps/web/src/lib/scene/texts.scene.ts`: um objeto `SCENE_TEXTS` com chaves no padrão do app (ex.
  `escritorio.scene.tooltip.asleep`, `escritorio.scene.roster.*`) e textos PT-BR, formatados com o `format` exportado
  por `@/lib/i18n` (só importe). Assim o R29-FE-B pode espalhar o objeto no `app-messages.ts` depois.

### 6. Testes (Vitest + jsdom, `--maxWorkers=4`)
- `scene-state`: 37 sempre, com ids `desk:<name>` estáveis quando o agente acorda, dorme, entrega e quando uma execução
  nova do mesmo nome toma a mesa; dorminhoco sintético; regra de acordado (working/thinking/needs-you/paused/error e
  `carrying` acordados; idle/delivered/stopped dormindo); visitante e instância ≥ 2 inalterados + `asleep`; "Claude
  Códigos" como visitante e TechLead (`main`) como dono de mesa; tradução de `parentId`/`delivery.toId`; ordem; roster.
- `store`: `sceneIds`/`sceneRoster` estáveis entre ticks sem mudança.
- `office-canvas`: tradução nos dois sentidos (evento `select` do motor com `desk:frontend-ui` → `onSelectAgent('<chave>')`;
  `selectedKey` → `office.select('desk:...')`); tooltip dormindo e acordado (texto e posição); `showNames` na criação e
  `setShowNames` na mudança; texto do `aria-describedby`.
- `components/office`: FA-3 e FA-4 com o texto anunciado; `office.test.tsx` e `sound-control.test.tsx` verdes.
- `lib/scene/perf.test.ts` continua dentro do orçamento com os 37.
- Testes que fixavam o comportamento antigo (só agentes presentes na cena): atualize o esperado e diga o motivo.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/web exec vitest run src/lib/scene src/lib/engine src/components/office --maxWorkers=4` passa.
- [ ] `pnpm --filter @escritorio/web lint` sem erro nos seus caminhos.
- [ ] `pnpm --filter @escritorio/web exec tsc --noEmit` sem erro nos seus caminhos (os erros de outros caminhos e o de
      `AreaId`/`video` enquanto o kit não chega ficam listados no relatório, com o arquivo).
- [ ] Nenhum arquivo fora de `apps/web/src/lib/scene/**`, `apps/web/src/lib/engine/**` e
      `apps/web/src/components/office/**` alterado.

## Escopo de arquivos
- Pode criar/alterar: `apps/web/src/lib/scene/**`, `apps/web/src/lib/engine/**`, `apps/web/src/components/office/**`.
- Não pode alterar: o resto de `apps/web` (é do R29-FE-B: `components/shell`, `components/agent-panel`, `lib/i18n`,
  `lib/prefs`, `components/ui` etc.), `apps/desktop`, `packages/**`, `tests/**`.

## Entradas
- `packages/office-engine/src/api.ts` (1.2.0) e `packages/office-engine/API.md` (§2.4 mapeamento, §3 eventos, §5 foco).
- `packages/core/src/office-state/types.ts` (`AgentView`, `SessionView`, `Movement`) e `derive.ts` (fases, `carrying`).
- `packages/contracts/src/agents.ts` (`AGENT_CATALOG`, `resolveAgent`).
- `docs/design/ux/escritorio.md` §4.3 (hover, tooltip), §12–§13 (acessibilidade); `docs/design/ux/acessibilidade.md`.
- `docs/techlead/pedidos/R29-FE-B.md` (pedidos FA-1 a FA-6 do R29-FE-B).

## Restrições
- `'use client'` só onde já existe; nada de `fetch` em efeito para conteúdo; sem dependência nova.
- Texto não confiável (rótulo de visitante, nome técnico de agente fora do catálogo) sempre por `toSafeLabel`.
- Cores e medidas só por tokens/classes do tema; nada de cor fixa.

## Fora de escopo
- Comportamento do motor (frente R29-FE-A.2) e arte/layout (frente R29-FE-A.1).
- O personagem "Eu sou…" no painel, contadores e telas fora da cena (R29-FE-B).

## Entrega
Relatório em `docs/techlead/relatorios/R29-FE-A.3-frontend-cro-analytics.md` e resumo de até 40 linhas (PROTOCOLO §6),
com: a regra implementada, a tabela "requisito → teste", o ponto exato do `showNames` (arquivo:linha), o estado de FA-1 a
FA-4 e os erros de typecheck de fora (arquivo e motivo).
