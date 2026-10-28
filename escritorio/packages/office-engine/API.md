# `@escritorio/office-engine`: API pública

| Versão | Data       | Autor                        | Status                                                                                    |
| ------ | ---------- | ---------------------------- | ----------------------------------------------------------------------------------------- |
| 1.1.0  | 2026-10-28 | lead-frontend #1 (O1-FE-01a) | Implementado. Contrato com o `apps/web` (lead-frontend #2) e com o `tests/perf` (lead-qa) |

Tipos exatos: [`src/api.ts`](src/api.ts), reexportados por `@escritorio/office-engine`. Este documento explica o
comportamento; o `.ts` é a fonte da verdade das assinaturas. Mudança incompatível = nova versão aqui, com changelog.

## Changelog

- **1.1.0 (2026-10-28):** implementação completa. Só acréscimos e esclarecimentos, nada incompatível com a 1.0.0:
  - novo `exposePerfHook(office, options?)` e o gancho `window.__escritorioPerf` para o medidor de fps do lead-qa
    (pedido P-8 de `docs/techlead/pedidos/O1-QA-00.md`), §9.1;
  - esclarecido: `zoom: <número>` nas opções conta como zoom escolhido pelo usuário (`userZoomed: true`, o resize não
    recalcula), §1; `hover(id)` pela API **não** emite o evento `hover` (só o ponteiro emite), §5; `ended` não escurece
    a luz ambiente, só apaga os abajures das ilhas, §2.2;
  - `OFFICE_API_VERSION` = `'1.1.0'`.
- **1.0.0 (2026-10-27):** versão inicial: `createOffice`, `SceneState`, eventos, câmera, foco, sons, modo
  determinístico, `destroy`.

## 0. Em uma tela

```ts
import { createOffice, OfficeError, type SceneState } from '@escritorio/office-engine';

let office;
try {
  office = await createOffice(canvas, { insets: { top: 48 }, lighting: 'auto' });
} catch (e) {
  if (e instanceof OfficeError && e.code === 'webgl-unavailable')
    showTextFallback(); // escritorio.no-webgl.*
  else throw e;
}
const off = office.on('select', ({ agentId }) => openPanel(agentId));
office.update(toSceneState(coreState)); // a cada mudança do reducer (é barato)
office.update(toSceneState(coreState), { instant: true }); // abrir sessão em andamento / seek do replay
button.onclick = () => void office.sound.unlock(); // primeiro gesto do usuário
// ao sair da tela
off();
office.destroy();
```

- **Só browser** (renderer do Electron). Importar o pacote no servidor não quebra (nada roda no import), mas
  `createOffice` exige `window`, WebGL e um `<canvas>` no DOM. No Next, chame dentro de `useEffect` em componente
  `"use client"`.
- **CSP:** funciona sem `'unsafe-eval'` (o motor carrega o `pixi.js/unsafe-eval`). Verificado com
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:`.
  Nenhuma requisição de rede: as texturas são compostas em memória a partir do kit.
- O motor **não** importa `packages/core`. Quem traduz o estado do reducer para `SceneState` é o `apps/web` (§2.4).
- O canvas é `aria-hidden`; foco, `role="group"` e região viva são do contêiner HTML do `apps/web`
  (`docs/design/ux/escritorio.md` §13). O motor dá os ganchos (§5).

## 1. `createOffice(canvas, options?) → Promise<Office>`

Inicia o PixiJS (WebGL, `antialias: false`, `roundPixels`, texturas `nearest`), compõe as texturas a partir do kit
`@escritorio/brand-assets/pixel` (uma vez, em atlas) e começa o ticker. Rejeita com `OfficeError`:

| `code`              | Quando                                                                           | O que o host faz                                                 |
| ------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `webgl-unavailable` | WebGL não inicia                                                                 | Texto `escritorio.no-webgl.*` e lista acessível no lugar da cena |
| `init-failed`       | Qualquer outra falha na montagem                                                 | `InlineError` `escritorio.error.*` com "Tentar de novo"          |
| `destroyed`         | Método chamado depois de `destroy()` (só `update` e `destroy` ficam silenciosos) | —                                                                |

### `OfficeOptions` (todas opcionais)

| Opção                              | Padrão                                                       | Notas                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resizeTo`                         | pai do canvas                                                | O motor observa o tamanho (ResizeObserver) e ajusta o canvas em **px físicos** (`css × devicePixelRatio`), exibido no tamanho CSS: com escala de 125 % o pixel continua inteiro |
| `zoom`                             | `'auto'`                                                     | Inteiro 1–4 (conta como escolha do usuário: `userZoomed: true`). Auto = `clamp(round(alturaFísica / 540), 1, 4)`, limitado ao que cabe                                          |
| `lighting`                         | `'auto'`                                                     | `'auto'` (faixas do horário local), `'night'` (noite) ou `'day'` (tarde). Degraus, sem transição                                                                                |
| `reducedMotion`                    | `matchMedia('(prefers-reduced-motion: reduce)')`             | §6                                                                                                                                                                              |
| `insets`                           | `{}`                                                         | Faixas cobertas pelo HUD/painel, em px CSS. A câmera centraliza na área livre e os balões não entram nelas                                                                      |
| `interactive`                      | `true`                                                       | Mouse e roda no canvas (§4). `false` = só a API                                                                                                                                 |
| `sound`                            | ligado, volume 0,7, `ambiente` desligado, `autoAlerts: true` | `enabled: false` nunca cria `AudioContext`                                                                                                                                      |
| `clock`, `random`, `deterministic` | relógio e RNG reais                                          | §7                                                                                                                                                                              |
| `layout`                           | `office-default.json` do kit                                 | Outro layout no mesmo formato                                                                                                                                                   |

## 2. Entrada: `update(state: SceneState, opts?)`

### 2.1 `SceneState`

```ts
interface SceneState {
  agents: SceneAgent[]; // na ORDEM DA LISTA ACESSÍVEL (é também a ordem do Tab na cena)
  board?: { lines: string[] } | null; // quadro RF-11: até 3 linhas × 12 caracteres
  ended?: boolean; // sessão encerrada (C18)
  cues?: SceneCue[]; // comemorações (C25, C26)
}

interface SceneAgent {
  id: string; // instância: o agent_id do evento; a thread principal usa "main"
  name: string; // agent_type ("frontend-ui", "general-purpose"…): escolhe a arte
  role: 'techlead' | 'lead' | 'sub' | 'visitor';
  area: AreaId | null; // null para visitante
  instance?: number; // 1 = dono da mesa; ≥ 2 = 2ª instância: crachá "·N", senta nos visitantes
  parentId?: string | null; // quem chamou (entregas)
  presence: 'present' | 'gone';
  activity: SceneActivity; // animação no lugar (de baloes.json), exceto walk/carry/handover
  status: StatusId; // working, thinking, idle, paused, stopped, error, delivered, needs-you
  balloon?: {
    kind: 'speech' | 'thought' | 'status';
    text?: string;
    status?: StatusId;
    key?: string;
  } | null;
  delivery?: { id: string; toId: string } | null;
}

type SceneCue = { id: string; kind: 'celebrate'; cycles: 1 | 2 };
```

### 2.2 Quem decide o quê

| O `apps/web` (a partir do reducer) decide                                                                                                                               | O motor decide                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quem está presente, a atividade (`activity`), o estado (`status`), o texto e o tipo do balão, quando há entrega e para quem, o quadro, o fim da sessão, as comemorações | Onde cada um senta (assento do kit; visitantes e 2ª instância na área de visitantes, por ordem de chegada; excedente nos pontos de espera e na placa "+N"), o caminho (A*), a velocidade (3 tiles/s), a direção, a postura, os quadros da animação, a porta abrindo, CRT e abajures, a fila de entrega, os tempos de exibição dos balões, a visibilidade de crachás e balões, os sons de cena |

- **Ordem do `activity`:** o reducer já resolve os tempos de C7/C8/C14/C22 (ex.: `error` por ~1 s, depois `think`). O
  motor só toca a animação pedida. `walk`, `carry` e `handover` não são aceitos aqui: o movimento é do motor.
- **Postura:** as animações que existem nas duas posturas (`think`, `error`, `paused`, `wave`) ficam **sentadas** no
  assento e **de pé** num ponto de espera. `idle` é de pé, ao lado da mesa (C13: parado). `sit` é o ocioso sentado.
- **Chegada (C1–C4):** agente novo com `presence: 'present'` surge fora da porta, a porta abre, ele anda até o lugar e
  emite `arrived`. Enquanto anda, o balão já aparece (C5); a `activity` vale ao sentar.
- **Saída (C17, C18):** `presence: 'gone'` (ou o agente sumir do array) → anda até a porta, sai e emite `left`. Vários
  saindo no mesmo `update` saem em ordem (subs, leads, visitantes, TechLead por último), com 300 ms entre um e outro.
  Se há uma entrega em curso, ele entrega primeiro.
- **Entrega (C15):** um `delivery.id` novo dispara, uma vez: levanta, `carry` até o ponto de entrega de `toId`
  (`deliver[<nome do lead>]` do kit; leads → `deliver.techlead`), `handover` (som `entrega` no quadro 1, evento
  `delivered`), quem recebe lê (`read`) por 1,5 s, ele volta ao lugar. Dois para o mesmo destino: o segundo espera no
  tile livre mais perto. Mantenha o `delivery` no estado até o agente sair: o motor ignora ids já feitos.
- **Comemoração (C25, C26):** `cue` novo → todos os presentes que não estão andando fazem `celebrate` por `cycles`
  ciclos e voltam. Ids já tocados são ignorados.
- **Quadro:** o texto é desenhado com a fonte pixel do kit (truncado com "…"). É texto não confiável: só texto puro,
  sem marcação. Sem `board` = quadro em branco.
- **`ended`:** os abajures das ilhas apagam (a cena desce um degrau; a luz ambiente da faixa não muda); a sala do TechLead fica com o abajur de chão.
  Ilha sem ninguém presente também fica com os abajures e os CRTs apagados (estado "vazio" de `escritorio.md` §11).

### 2.3 `update(state, { instant: true })`

Pula para o estado sem animar: quem é novo aparece no lugar, quem saiu some, entregas pendentes são dadas como feitas
(sem som), cues são marcadas como tocadas. Use ao abrir uma sessão em andamento, no seek do replay e no
"Atualizando…" (`ingest: catching_up`).

### 2.4 Mapeamento sugerido reducer → `SceneState` (responsabilidade do `apps/web`)

| Do reducer / catálogo                                      | Para                                                |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `agent_id` (ou `"main"`)                                   | `id`                                                |
| `agent_type`, `resolveAgent()` (`packages/contracts`)      | `name`, `role` (`visitor` fora do catálogo), `area` |
| Instância simultânea do mesmo `agent_type`                 | `instance`                                          |
| `parent_agent_id` / pai na hierarquia                      | `parentId`                                          |
| Agente ativo / encerrado                                   | `presence`                                          |
| Regra de `baloes.json` (fase → `animation`, `kind`, texto) | `activity`, `balloon`                               |
| Estado do agente                                           | `status`                                            |
| `agent_end` com relatório                                  | `delivery = { id: <event_id>, toId: parentId }`     |
| Agente interno (`agent_type: ""`)                          | **não entra** no array (não aparece na cena)        |

## 3. Saída: eventos `office.on(tipo, fn) → unsubscribe`

| Evento      | Carga                                                                   | Quando                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `select`    | `{ agentId: string \| null, source: 'pointer' \| 'keyboard' \| 'api' }` | Clique num personagem (o da frente ganha; caixa do sprite + 4 px de arte), clique no chão vazio (`null`), `focusNext`/`focusToward` (`keyboard`), `select()` (`api`) |
| `activate`  | `{ agentId }`                                                           | Duplo clique num personagem (o host abre o painel; `camera.follow` se quiser o comportamento "F")                                                                    |
| `hover`     | `{ agentId \| null, box: ScreenBox \| null }`                           | Ponteiro entra/sai de um personagem. `box` em px CSS relativo ao canvas (para o tooltip HTML)                                                                        |
| `board`     | `{}`                                                                    | Clique no quadro da parede                                                                                                                                           |
| `camera`    | `CameraState`                                                           | Zoom, pan, follow mudaram                                                                                                                                            |
| `arrived`   | `{ agentId }`                                                           | Chegou ao lugar                                                                                                                                                      |
| `delivered` | `{ agentId, toId, deliveryId }`                                         | Entregou (som já tocado)                                                                                                                                             |
| `left`      | `{ agentId }`                                                           | Saiu pela porta                                                                                                                                                      |
| `context`   | `{ state: 'lost' \| 'restored' }`                                       | Contexto WebGL perdido/recuperado (o motor recompõe as texturas sozinho)                                                                                             |

## 4. Câmera: `office.camera`

| Método                | Comportamento (`escritorio.md` §4.2)                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `get()`               | `{ zoom, center: {x, y} (tiles), following, userZoomed }`                                                          |
| `setZoom(z, anchor?)` | Inteiro 1–4, ancorado num ponto CSS do canvas (padrão: centro da área livre)                                       |
| `zoomBy(±1, anchor?)` | Roda do mouse (o motor já faz isso com `interactive`)                                                              |
| `resetZoom()`         | Volta ao zoom automático ("0" no HUD)                                                                              |
| `panBy(dx, dy)`       | Desloca em px CSS (arrastar, `Shift+setas`). Desliga o `follow`                                                    |
| `centerOn(id)`        | Centraliza o agente (com easing `motion.easing.move` em `motion.duration.slow`; corte seco com movimento reduzido) |
| `follow(id \| null)`  | Mantém o agente no centro até o usuário mexer na câmera ("F" / duplo clique)                                       |
| `fitAll()`            | Maior zoom inteiro em que o escritório inteiro cabe ("Mostrar o escritório inteiro", `Home`)                       |
| `ensureVisible(id)`   | Desloca o mínimo para o agente ficar na área livre (painel abrindo)                                                |

Com `interactive: true` o motor trata no canvas: roda = ±1 nível ancorado no cursor (`Ctrl+roda` igual),
`Shift+roda` = horizontal, arrastar com o botão esquerdo no chão vazio ou com o do meio = mover. Limite: o centro não
sai do escritório + 64 px de arte. Redimensionar mantém o ponto central e só recalcula o zoom se `userZoomed` for
`false`. **Teclado não é do motor**: o contêiner HTML recebe as teclas e chama a API (§5).

## 5. Seleção, hover e foco por teclado

| Método                                             | Uso                                                                                                                                                               |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `select(id \| null)`                               | Seleção única, sincronizada com a lista e o painel. Anel de seleção no chão + balão e crachá sempre visíveis                                                      |
| `getSelection()`                                   | Id selecionado                                                                                                                                                    |
| `hover(id \| null)`                                | Hover vindo da lista: mesmo efeito visual do ponteiro (anel de hover, balão, crachá). Não emite o evento `hover`                                                  |
| `focusNext(1 \| -1)`                               | `Tab` / `Shift+Tab` na cena: próximo/anterior na ordem de `state.agents`, entre os desenhados. Seleciona e devolve o id (`null` no fim: o host deixa o foco sair) |
| `focusToward('up' \| 'down' \| 'left' \| 'right')` | Setas: o agente mais próximo naquela direção **na tela** a partir do selecionado                                                                                  |
| `getAgentScreenBox(id)`                            | Caixa do sprite em px CSS (tooltip, painel, região viva). `null` se não está desenhado ou está fora da tela                                                       |

Teclas sugeridas para o contêiner (`escritorio.md` §4.2, §4.3): `Tab`/`Shift+Tab` → `focusNext`; setas →
`focusToward`; `Shift+setas` → `camera.panBy(±64 · zoom, …)`; `+`/`-` → `camera.zoomBy`; `0` → `camera.resetZoom`;
`Home` → `camera.fitAll`; `F` → `camera.follow(getSelection())`; `Enter` → abrir o painel; `Esc` → `select(null)`;
`M` → `sound.setMuted(!sound.get().muted)`.

## 6. Aparência e tempo

| Método                                    | Efeito                                                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `setLighting('auto' \| 'night' \| 'day')` | Troca a faixa de luz (só `tint` e estados dos abajures; nada é recomposto)                                                                                         |
| `setReducedMotion(b)`                     | `walk`/`carry` em 2 quadros (caminho > 12 tiles = teletransporte), decorativas congeladas no quadro 0, CRT sem rolar, `needs-you` sem pulso, câmera com corte seco |
| `setAnimationsPaused(b)`                  | "Pausar as animações da cena" (WCAG 2.2.2): congela animação e movimento; balões de estado, ícones e crachás continuam                                             |
| `setWindowFocused(b)`                     | Fora de foco: sons de `cena` e `ambiente` calam e o motor limita a 30 fps                                                                                          |
| `setTimeScale(k)`                         | Velocidade do replay, 0,5–16. Acima de 2× só tocam os sons de `ui`                                                                                                 |
| `setInsets(insets)`                       | HUD/painel mudaram de tamanho                                                                                                                                      |
| `resize()`                                | Força a checagem de tamanho                                                                                                                                        |

Regras de exibição que o motor aplica sozinho (tokens de `@escritorio/design-tokens`): balão com duração mínima
`speech-balloon.min-ms` (1 s) e máxima `speech-balloon.max-ms` (6 s) sem ação nova (ficam: selecionado, hover,
`needs-you`, `error`); no máximo `speech-balloon.max-visible` (6) balões de texto, por prioridade (precisa de você >
erro > selecionado > hover > entrega > mais recentes); `thought` só no selecionado, no hover ou em ilha sem outro balão
de texto; colisão sobe uma altura ou esconde; balão de estado (`status`) não conta no limite. Crachás: com zoom ≥ 2×
sempre; com 1× só do selecionado, do hover e de quem precisa de você. Balões e crachás em `max(2, zoom)` px físicos por
px de arte. Halo de `needs-you` com pulso 100 → 60 % em 1,6 s.

## 7. Modo determinístico (testes visuais e de desempenho)

```ts
const office = await createOffice(canvas, {
  deterministic: { seed: 42, minuteOfDay: 21 * 60, manualTicker: true },
  clock: { now: () => 1_792_000_000_000 }, // opcional: relógio injetado
  sound: { enabled: false },
  zoom: 2,
});
office.update(scene, { instant: true });
office.advance(1500); // passos fixos de 1000/60 ms; nada anda sem advance()
office.renderNow();
const shot = await office.readPixels(); // { width, height, data: RGBA }
```

- Mesma semente + mesmos `update`/`advance` → mesmos pixels (sorteios de teclas, variantes de som, desempates).
- Com `manualTicker`, nenhum `requestAnimationFrame` roda; `getStats()` continua medindo os `renderNow()`.
- `minuteOfDay` fixa a faixa de luz de `'auto'`; sem ela, a faixa sai do `clock`.

## 8. Sons: `office.sound`

Síntese procedural em WebAudio a partir de `@escritorio/brand-assets/sounds/sounds.json` (`docs/design/sons.md`).

| Método                           | Efeito                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `unlock()`                       | Cria/retoma o `AudioContext`. Chame no primeiro gesto do usuário. Antes disso, nada toca (sem erro)                             |
| `get()`                          | `{ volume, muted, buses: { ui, cena, ambiente } }`                                                                              |
| `setMuted(b)` / `setVolume(0–1)` | Mudo geral / volume do master (padrão 0,7). Persistir é do host (`getSoundSettings`)                                            |
| `setBusEnabled(bus, b)`          | "Sons da cena" (`cena`), "Avisos" (`ui`), "Ambiente noturno" (`ambiente`, desligado por padrão)                                 |
| `play(id, { key? })`             | `erro`, `precisa-de-voce`, `onda-concluida`, `projeto-entregue` pelo host (com cooldown, coalescência e repetição do `sons.md`) |
| `silenceNeedsYou(key?)`          | Para as repetições de `precisa-de-voce` (respondido, sessão aberta, silenciado). Sem `key` = todas                              |

- **Automáticos** (o motor toca a partir da cena): `teclado` (quadros de tecla da animação `type`, em rajadas; só os
  4 mais perto do centro da câmera; só visíveis), `passos` (quadros de apoio do `walk`/`carry`), `entrega`
  (handover), `ambiente` (se ligado). Com `autoAlerts: true` (padrão), também `erro` (agente entrando em `error`,
  agrupado em 1,5 s) e `precisa-de-voce` (agente entrando em `needs-you`, repete a cada 30 s no máximo 2 vezes).
- A regra "não tocar se a notificação do Windows já tocou" é do host: use `autoAlerts: false` e chame `play`, ou
  `silenceNeedsYou(key)` logo depois.
- `onda-concluida` e `projeto-entregue` **não** saem dos `cues`: o host chama `play` (eles também valem fora do
  escritório).

## 9. Diagnóstico: `getStats()`

`{ fps, frameMs: { p50, p95, max }, agents, visibleSprites, drawCalls, textures }`. O RNF-04 é medido na página de
banco do pacote (`pnpm --filter @escritorio/office-engine dev` → `/bench.html`), ver o `README` do pacote.

### 9.1 Gancho do medidor de fps: `exposePerfHook(office, options?)` → `remove()`

O medidor do RNF-04 do lead-qa (`pnpm --filter @escritorio/perf measure:fps`, inclusive `--app`) lê, sem chamar nada,
o objeto `window.__escritorioPerf` (pedido P-8). O motor **nunca** o instala sozinho: o host chama
`exposePerfHook` só em dev e no modo de teste (no app: quando o main repassa `ESCRITORIO_PERF=1` ao renderer; avise o
lead-qa se depender dessa variável). O objeto expõe só estes três campos, como getters ao vivo:

| Campo        | Tipo      | Valor                                                                                                                                                             |
| ------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`      | `boolean` | `true` (e fica `true`) depois que um quadro foi desenhado com `expectedAgents` agentes em cena (sem `expectedAgents`: com algum agente). É o que o medidor espera |
| `agentCount` | `number`  | Agentes desenhados agora (`getStats().agents`). O medidor exige exatamente **33** para valer como prova do M6                                                     |
| `clock`      | `object`  | De onde vem o tempo da animação. Padrão `{ mode: 'free-running' }` (ticker rAF); no modo determinístico, passe por exemplo `{ mode: 'manual-ticker', seed }`      |

```ts
import { exposePerfHook } from '@escritorio/office-engine';

const removePerfHook = perfEnabled ? exposePerfHook(office, { expectedAgents: 33 }) : () => {};
// … ao sair da tela, antes de office.destroy():
removePerfHook();
```

- A propriedade é definida como não enumerável e configurável; `remove()` só a apaga se ainda for a mesma.
- Cena de medição: 33 agentes animando a partir do ticker (o motor anima sem depender de eventos chegando). A página
  `demo/bench.html` do pacote já faz isso com exatamente 33 agentes (`?visitors=1..3` soma visitantes para estressar)
  e serve de referência; a página de replay `demo/index.html` também expõe o gancho (sem `expectedAgents`).
- Opção `target` (padrão `globalThis`) para testes.

## 10. `destroy()`

Para o ticker, remove listeners e observers, fecha o `AudioContext` e libera as texturas da GPU. Idempotente. Depois
dele, `update` é ignorado e os outros métodos lançam `OfficeError('destroyed')`. No React: chame no cleanup do
`useEffect` (com `StrictMode`, o efeito roda duas vezes; `createOffice` é assíncrono, então guarde a promessa e destrua
quando ela resolver se o componente já desmontou).

## 11. Exports do pacote

| Export                            | O quê                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createOffice`                    | §1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `OfficeError`                     | `Error` com `code: OfficeErrorCode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `exposePerfHook`, `PERF_HOOK_KEY` | §9.1 (tipos `EscritorioPerfHook`, `PerfHookOptions`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `OFFICE_API_VERSION`              | `'1.1.0'`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Tipos                             | `Office`, `OfficeOptions`, `SceneState`, `SceneAgent`, `SceneActivity`, `SceneBalloon`, `SceneDelivery`, `SceneCue`, `SceneBoard`, `UpdateOptions`, `OfficeEvents`, `OfficeEventType`, `CameraState`, `OfficeCamera`, `OfficeSound`, `SoundSettings`, `SoundOptions`, `SoundBus`, `SoundId`, `UiSoundId`, `Insets`, `ScreenBox`, `SelectSource`, `OfficeStats`, `PixelSnapshot`, `Clock`, `DeterministicOptions`, `OfficeErrorCode` e os ids do kit (`AnimId`, `AreaId`, `Dir`, `Role`, `StatusId`, `LightingMode`, `LayoutFile`) |

Desde a 1.1.0 `createOffice` está implementado (a 1.0.0 publicou só o contrato, com um stub que rejeitava com
`init-failed`).
