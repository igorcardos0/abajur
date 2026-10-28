STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O1-FE-01a.3 | Agente: frontend-cro-analytics

Ressalva única: a página de replay não pôde ser vista rodando com o renderer real, porque `createOffice` ainda é o stub
(rejeita com `init-failed`). Ela foi verificada de duas formas: com o stub real (mostra a mensagem em vez de quebrar) e com
um `Office` simulado, só no scratchpad, para exercitar toda a ligação. Detalhes em "Verificação".

## O que foi feito

### A. Motor de áudio (`src/audio/**`)
- `createAudioEngine: CreateAudioEngine` implementa toda a `AudioEngine` sem tocar em `contracts.ts`.
- Receitas do `sounds.json` viram nós da Web Audio 1:1 (`sons.md` §4): `OscillatorNode` por nota (cada um com filtro e
  envelope próprios), ruído em `AudioBufferSourceNode`, `BiquadFilterNode` com o Q da Web Audio (dB em lowpass/highpass),
  rampas de frequência (do oscilador e do filtro), envelope ADSR+hold na sequência exata do §4 (alvos 0 viram 0,0001 em curva
  exponencial), ganhos dB → linear em camada e em som, `stop()` no fim do envelope. Pitch aleatório soma ao `detune` dos
  osciladores e multiplica a frequência do filtro do ruído.
- Ruído branco/rosa/marrom com os algoritmos exatos do §5, 3 buffers de 2 s gerados uma vez no `unlock()` com o `random`
  injetado e reaproveitados com offset aleatório.
- Cadeia: fonte → filtro → envelope → ganho da camada → ganho do som → nível do barramento → comporta do barramento → master →
  `DynamicsCompressorNode` (parâmetros do JSON) → destino. Barramentos `ui` 0 dB, `cena` −4 dB, `ambiente` −6 dB (desligado por
  padrão); master = volume do usuário (0,7) ou 0 se mudo.
- Gerenciador de vozes (`voices.ts`): `maxVoices` por som e por barramento, `voiceSteal` (`oldest`/`quietest`/`reject`),
  prioridade no barramento cheio, `cooldownMs`. Variantes por peso e randomização de pitch/ganho/atraso.
- Regras (`engine.ts`, `crowd.ts`, `alerts.ts`):
  - `teclado`: um clique por `keypress`, só visíveis, só os 4 digitadores mais perto de `listener.center`; −3 dB por dobra
    (1 = 0, 2 = −3, 4 = −6). "Digitando" = teve tecla nos últimos 1,5 s.
  - `passos`: variante `esquerdo`/`direito` pelo pé, só visíveis. `entrega`: cooldown 300 ms.
  - `autoAlerts`: `erro` (1 voz, rejeita, agrupado em 1,5 s) e `precisa-de-voce` (toca na hora; cooldown de 10 s entre chamados
    novos; repete a cada 30 s no máximo 2 vezes por agente; repetições que caem na janela de 2 s dividem um só toque; para ao
    sair de `needs-you`, ao sair da sala ou com `silenceNeedsYou`). Ducking de `cena` −10 dB: ataque 40 ms, sustenta 900 ms,
    solta 400 ms (rampas lineares no nível do barramento).
  - `play(id, {key})` do host: `erro`, `precisa-de-voce` (repetição por `key`), `onda-concluida` (2 s), `projeto-entregue` (10 s).
  - `ambiente`: só com o barramento ligado, cena ativa, janela em foco, `timeScale === 1` e sem mudo; ciclos de 16 s a cada 12 s
    (crossfade de 4 s), ruído marrom novo a cada ciclo, entra com fade de 4 s; ao sair das condições faz fade de 250 ms.
  - Fora de foco: `cena` e `ambiente` calam, `ui` continua. `timeScale > 2`: só `ui`.
  - Nada é criado antes de `unlock()` (sem erro); `unlock()` usa a `createContext` injetada, retoma o contexto e é idempotente;
    mudo/volume/barramentos/foco/velocidade mudam por rampa curta (cancel → segura o valor → rampa de 30 ms); `destroy()` fecha o
    contexto e deixa tudo inerte. Só o `clock` e o `random` injetados são usados (testado com spies em `Date.now` e `Math.random`).

### B. Página de replay
- `demo/replay/mapping.ts` (puro, só da demo, com o aviso no cabeçalho): `parseJsonl`, `describeTool`, `Reducer`, `buildSteps`,
  `ReplayModel` (avançar, `seek`, reiniciar). Tipo local `ReplayEvent`, sem importar `@escritorio/contracts`.
  - Thread principal com `/techlead` → `{id:'main', name:'techlead', role:'techlead', area:'techlead'}`; sem isso, visitante.
  - `agent_start` → presente; time pelo kit (`isTeamAgent`/`recipeFor`), fora do time = visitante; `agent_type: ""` não entra;
    2ª instância simultânea → `instance: 2`; pai pelo `parent_agent_id` ou pela chamada `Agent` pendente do tipo.
    Uma execução já terminada do mesmo agente sai da sala quando outra do mesmo tipo começa (libera a mesa).
  - Tabela ferramenta → (animação, frase ≤ 28 caracteres) do briefing; só o nome do arquivo, `\` e `/` removidos, corte com "…".
  - `tool_end` → `think` + balão `thought`; `tool_error` → `error` e, 1 s de tempo do replay depois, `think` (só se nada mais
    mudou no agente); `permission_request`/`question`/`notification permission_prompt` → `wave` + `needs-you`, voltando no
    próximo evento de ferramenta; `pause`/`resume`/`stop_agent` (só `applied`) → `paused`/volta/`idle`+`stopped`.
  - `agent_end` com relatório → `delivery = {id: event_id, toId: pai}`, status `delivered`; visitantes e 2ª instância viram
    `gone` (o motor entrega antes de sair, API.md §2.2), os demais ficam `sit`. `session_end` → todos `gone`, `ended: true`.
  - Ondas (simplificação): quando todos os leads que rodavam ao mesmo tempo entregaram → `celebrate` 1 (`wave-N`); o fim é o
    último `stop` da thread principal antes do `session_end` → `celebrate` 2 (`project`). Quadro: "Onda N / n ativos / n entregas".
  - Silêncios entre eventos > 5 s viram 1 s (limiar e valor configuráveis). Duração: landing 12:21, produto 43:12.
- `demo/index.html`, `demo/main.ts`, `demo/replay/demo.css`: escolha da fixture (`?raw` carregado sob demanda), tocar/pausar,
  reiniciar, velocidade 0,5–16× (`setTimeScale` + avanço do tempo do replay), barra com seek (`update(..., {instant:true})`),
  luz auto/dia/noite, mudo e volume, "sons da cena", ambiente, movimento reduzido, pausar animações, painel com
  `getStats().fps` e contagem de agentes, teclado do API.md §5 no contêiner `tabindex="0"`, `unlock()` no 1º gesto, foco da janela.
  Textos só por `textContent`. `window.__demo = { office, load(name), play(), pause(), seek(ms), speed(k), state() }`.
  Se `createOffice` rejeita (hoje `init-failed`), a página mostra a mensagem (`role="alert"`) e o replay segue calculando a cena.

## Arquivos
- criado: `packages/office-engine/src/audio/{index,engine,recipes,synth,noise,voices,crowd,alerts}.ts` — motor de áudio
- criado: `packages/office-engine/src/audio/test-support/{fake-audio,rng,must}.ts` — AudioContext falso e utilitários de teste
- criado: `packages/office-engine/src/audio/{noise,synth,parts,engine}.test.ts` — 84 testes
- criado: `packages/office-engine/demo/index.html`, `demo/main.ts`, `demo/replay/{mapping.ts,mapping.test.ts,demo.css}`

## Verificação (evidência)
- `pnpm --filter @escritorio/office-engine typecheck` → passou, sem erros.
- `pnpm --filter @escritorio/office-engine test` → 12 arquivos, 188 testes passaram (125 meus: 84 de áudio, 41 do replay).
- `pnpm --filter @escritorio/office-engine lint` → 3 erros, **todos em arquivos de outras frentes**: `src/render/lights.ts:98` e
  `src/runtime/emitter.ts:12,14` (`no-unnecessary-type-assertion`). `eslint demo src/audio --max-warnings 0` → limpo; `prettier` aplicado.
- Testes do áudio (AudioContext falso que registra nós, parâmetros, conexões, automação, `start`/`stop`):
  - as 8 receitas × todas as variantes (20 casos): tipos de nó, frequências, Q, ganho do filtro, rampas, sequência do envelope,
    início/fim, ganhos de camada/som e cadeia até o barramento, conferidos contra um oráculo escrito a partir da tabela do §4;
  - ruído branco/rosa/marrom contra transcrições independentes do §5; limites de voz e roubo; cooldowns; multidão do teclado
    (4 mais perto, −3/−6 dB, janela de 1,5 s); ducking; repetição do `precisa-de-voce` com relógio controlado (30 s ×2, coalescência,
    parar ao sair do estado/da sala/silenciar); foco; `timeScale`; mudo/volume/barramentos por rampa; ambiente (condições, ciclos,
    buffer novo por ciclo, fade); nada antes do `unlock`; `destroy`; determinismo com a mesma semente.
- Verificação extra no Chromium (Web Audio real, via servidor Vite temporário no scratchpad): renderizei cada receita com
  `OfflineAudioContext` usando o `startVoice` real. Picos: erro −13,9 dBFS, precisa-de-voce −5,8, onda-concluida −10,1,
  projeto-entregue −11,1 (iguais à tabela do `sons.md` §6), ambiente −22,2 (−22,0), teclado −23,4 (−23,5); entrega e passos
  dentro da variação do ruído. O motor completo com `AudioContext` real: 40 quadros de teclado/passos, entrega, erro, needs-you,
  alertas do host, mudo, foco, `timeScale`, `destroy`: sem exceção e sem erro de página.
- Testes do replay: as 3 fixtures tocadas inteiras sem exceção; todo agente do time que aparece fica `present` em algum
  momento; no fim todos `gone` e `ended`; nº de `delivery` = nº de `agent_end` com relatório (internos excluídos); pais iguais ao
  `*.expected.json`; nº de ondas = `waves` do `expected.json`; nenhum balão > 28 caracteres nem com `\` ou `/`; `produto-medio`
  com `Explore` visitante sem área; 2ª instância e pai por pilha de `Agent` em fluxos sintéticos; `seek` direto = avanço em passos.
- Página: servidor Vite temporário com root em `demo/` (config só no scratchpad). Com o stub real: mensagem de `init-failed`
  exibida, replay calculando (velocidade 16×, seek, troca de fixture e fim da sessão confirmados por `window.__demo.state()`).
  Com um `Office` simulado: `update` animado e `{instant:true}` no seek/carga, `setTimeScale`, `unlock` no primeiro gesto,
  teclado (Tab/Shift+Tab, setas, Shift+setas, +/−, 0, Home, F, Esc, M), luz, ambiente, movimento reduzido, pausar animações,
  volume e foco da janela chegando à API como esperado. **Não vi a cena desenhada**: depende do renderer da O1-FE-01a.2.

## Desvios do briefing
- Uso `ctx.createOscillator()`, `createGain()`, etc. em vez de `new OscillatorNode(ctx, …)`: equivalentes, e permite o contexto
  falso em Node (o construtor global não existe lá).
- Cada barramento tem dois `GainNode` em série (nível + comporta 0/1) em vez de um: o nível leva a rampa do ducking e a comporta
  leva mudo/foco/velocidade, sem duas automações brigando no mesmo parâmetro.
- O buffer de ruído marrom do ambiente (2 s, em laço) tem 50 ms de emenda mesclada (equal-power) para não estalar no ponto do
  laço; os buffers dos outros sons seguem exatamente o §5.
- `entrega` toca em todo `delivered`, sem checar visibilidade: o briefing só pede isso para teclado e passos e o JSON da entrega
  não tem `notWhen` de culling (teclado e passos têm). Se o lead quiser culling, é uma linha em `handle`.
- Antes do `unlock()` os eventos são ignorados por completo (inclusive `needs-you`): quem entrou em `needs-you` antes do primeiro
  gesto não toca depois. O motor também só toca com o contexto em `running`.
- `precisa-de-voce` toca na hora no primeiro pedido (não espera os 2 s da coalescência); a coalescência vale pelo cooldown de 10 s
  entre chamados novos e pelo agrupamento das repetições.

## Pendências e riscos
- `demo/vite.config.ts` não existia durante o trabalho (é de outra frente). A página espera `index.html` em `demo/` como entrada;
  as fixtures entram por `import('../../../tests/fixtures/events/*.jsonl?raw')`, que fica dentro da raiz do workspace pnpm
  (funciona sem `server.fs.allow` extra se a raiz do workspace for detectada; se a config fixar outro `root`, liberar essa pasta).
  Nenhum alias novo é necessário. Sem `pnpm install`, sem commit.
- Ver a página com o renderer real fica para quando o `createOffice` da O1-FE-01a.2 chegar: `pnpm --filter @escritorio/office-engine dev`.
- Produto-médio dura 43 min de replay após a compressão (a 16× são ~2,7 min); o limiar de silêncio é um parâmetro de `ReplayOptions`.
- Os 3 erros de lint de `render/lights.ts` e `runtime/emitter.ts` são das outras frentes; o `lint` do pacote só fica verde quando
  eles corrigirem.
- A integração `createOffice` → `createAudioEngine` (opções, `handle` por quadro com o `listener`, `tick`, `setWindowFocused`,
  `setTimeScale`, `setSceneActive`) é da frente do `office.ts`; a interface não mudou.
