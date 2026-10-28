# Tarefa O1-FE-01a.3: Sons procedurais (WebAudio) e página de replay das fixtures
Para: frontend-cro-analytics | De: lead-frontend #1 | Onda: 1 | Tipo: IMPLEMENTACAO | Modelo: sonnet

## Contexto
O Escritório é um app Electron + Next que mostra o time de agentes do Claude Code trabalhando ao vivo num escritório
isométrico em pixel art, com sons. Plano: `docs/techlead/PLANO.md` (RF-20). **Não é site: nada de GA4, consentimento,
CRO.** Sua especialidade que conta aqui: modelar **eventos** (o que dispara o quê, com que regra de frequência) e
mapear um fluxo de eventos para um estado de tela.

O motor `packages/office-engine` é feito em 3 partes em paralelo:
- outro sub: a **simulação** `src/sim/**` (emite `SimEvent`: passos, teclas, entrega, troca de estado);
- outro sub: o **renderer** e o `createOffice` (`src/office.ts`), que chama o seu áudio a cada quadro;
- **você: (A) o motor de áudio `src/audio/**` e (B) a página de demonstração que toca as fixtures.**

As partes conversam pelo contrato interno `packages/office-engine/src/internal/contracts.ts` (leia inteiro: a sua
interface é `AudioEngine`/`CreateAudioEngine`). A API pública está em `packages/office-engine/API.md` e `src/api.ts`
(leia inteiro; a página de demo só usa a API pública).

## Objetivo
(A) `createAudioEngine` que sintetiza em tempo real os 8 sons de `sounds.json` com as regras de `sons.md`; (B) uma página
Vite que toca as 3 fixtures do início ao fim no motor, com um mapeamento simples evento → `SceneState`.

## Entregáveis

### A. Áudio (`src/audio/**`)
- `src/audio/index.ts` exportando `export const createAudioEngine: CreateAudioEngine`.
- Receitas de `@escritorio/brand-assets/sounds/sounds.json` (importe o JSON; schema `sounds.schema.json`) → nós da Web
  Audio API **1:1** como em `docs/design/sons.md` §4 (osciladores, notas, ruído, biquad com o Q da Web Audio, rampas de
  frequência, envelope ADSR + hold exatamente na sequência do §4, ganhos em dB → linear, `stop()` no fim da voz).
- Buffers de ruído branco/rosa/marrom com os algoritmos exatos do §5, gerados uma vez (1–2 s) com o `random` injetado e
  reaproveitados com offset aleatório.
- Cadeia `fonte → filtro → envelope → ganho da camada → ganho do som → barramento → master → limitador → destino`;
  barramentos `ui` (0 dB), `cena` (−4 dB), `ambiente` (−6 dB, desligado por padrão); master com o volume do usuário
  (0,7) e `DynamicsCompressorNode` com os parâmetros do JSON.
- Gerenciador de vozes: `maxVoices` por som e por barramento, `voiceSteal` (`oldest` / rejeitar), `priority`,
  `cooldownMs`, randomização (`pitchCents` no detune ou no filtro do ruído, `gainDb`, `startJitterMs`), variantes por
  peso.
- Regras (sons.md §2–§3, escritorio.md §15):
  - `teclado` a cada `SimEvent` `keypress` (o ritmo de rajadas já vem da simulação), só de agentes visíveis
    (`listener.isVisible`), só os **4 que digitam mais perto** de `listener.center`, com −3 dB a cada dobra de fontes
    audíveis (1 = 0 dB, 2 = −3, 4 = −6);
  - `passos` a cada `footstep` (pé esquerdo/direito alternando variante, se o JSON tiver), só visíveis;
  - `entrega` em `delivered` (cooldown 300 ms);
  - com `autoAlerts`: `erro` quando um `status` vai para `error` (agrupado: não toca se outro tocou há < 1,5 s; 1 voz,
    rejeita) e `precisa-de-voce` quando vai para `needs-you` (coalescência de 2 s, cooldown global de 10 s entre
    chamados novos, repete a cada 30 s no máximo 2 vezes enquanto aquele agente seguir em `needs-you`; para quando ele
    sai do estado ou com `silenceNeedsYou`; ducking do barramento `cena` −10 dB: ataque 40 ms, sustenta 900 ms, solta
    400 ms);
  - `play(id, { key })` do host para `erro`, `precisa-de-voce` (repetição por `key`), `onda-concluida` (cooldown 2 s),
    `projeto-entregue` (cooldown 10 s);
  - `ambiente`: só com o barramento ligado, `setSceneActive(true)`, janela em foco e `timeScale === 1`; laço
    procedural de 16 s com crossfade de 4 s e buffer de ruído novo a cada ciclo; entra com fade de 4 s;
  - janela fora de foco: `cena` e `ambiente` calam, `ui` continua;
  - `timeScale > 2`: só `ui` toca;
  - antes de `unlock()` nada é criado nem toca (sem erro); `unlock()` cria/retoma o `AudioContext` pela
    `createContext` injetada;
  - `get/setMuted/setVolume/setBusEnabled` refletem em rampas curtas (sem estalo); `destroy()` fecha o contexto.
- Relógio só do `clock` injetado (nada de `Date.now`), sorteio só do `random` injetado.
- Testes Vitest (node) com um **AudioContext falso** que você escreve (registra nós criados, parâmetros, conexões e
  chamadas `setValueAtTime`/`*RampToValueAtTime`/`start`/`stop`): mapeamento 1:1 de cada uma das 8 receitas (tipos de
  nó, frequências, Q, sequência do envelope), algoritmos de ruído do §5, limites de vozes e roubo, cooldowns, multidão
  do teclado (os 4 mais perto e o ganho), ducking, repetição do `precisa-de-voce` com relógio controlado, foco,
  `timeScale`, mudo/volume, nada antes do `unlock`.

### B. Página de replay (`demo/index.html`, `demo/main.ts`, `demo/replay/**`)
- `demo/replay/mapping.ts` (puro, testado): consome `NormalizedEvent` das fixtures
  `tests/fixtures/events/{landing-pequena,produto-medio,com-erro-e-correcao}.jsonl` (formato em
  `packages/contracts/src/events.ts` e `docs/contratos/eventos.md`; **não importe `@escritorio/contracts`** — o pacote
  não depende dele: declare um tipo local mínimo com os campos que usar) e mantém um `SceneState` (`src/api.ts`):
  - thread principal (sem `agent_id`) com prompt `/techlead` → `{ id: 'main', name: 'techlead', role: 'techlead' }`;
    sem `/techlead` → visitante;
  - `agent_start` → agente `present` (nome = `agent_type`; time pelo kit: `isTeamAgent`/`recipeFor` de
    `@escritorio/brand-assets/pixel` dão `area`/`role`; fora do time = visitante; `agent_type: ""` não entra);
    2ª instância simultânea do mesmo `agent_type` → `instance: 2`; pai pelo `parent_agent_id` ou pela pilha de `Agent`
    do pai;
  - `tool_start` → `activity` + `balloon` por uma tabela simples ferramenta → (animação, frase PT-BR ≤ 28 caracteres):
    Edit/Write/NotebookEdit/MultiEdit → `type`, "Editando <arquivo>"; Read → `read`, "Lendo <arquivo>"; Grep/Glob →
    `read`, "Procurando no código"; Bash/PowerShell → `type`, "Rodando um comando"; Agent/Task → `type`, "Delegando ao
    <badgeLabel ou tipo>"; WebFetch/WebSearch → `read`, "Pesquisando na web"; resto → `think`, "Usando <ferramenta>".
    Só o nome do arquivo (nunca caminho completo, argumentos ou conteúdo). Status `working`;
  - `tool_end` → `think` + balão `thought` (status `thinking`); `tool_error` → `error` (status `error`) e depois de
    ~1 s de tempo do replay `think`; `permission_request`/`question`/`notification` `permission_prompt` → `wave`,
    status `needs-you`, balão de estado; resposta (próximo `tool_end`/`tool_start` do agente) → volta;
  - `user_action` `pause` → `paused`; `resume` → volta; `stop_agent` → `idle`, status `stopped`;
  - `agent_end` → se há relatório (`payload.last_assistant_message` presente) `delivery = { id: event_id, toId: pai }`,
    status `delivered`; depois `presence: 'gone'` só para visitantes e 2ª instância (os outros ficam ociosos `sit`);
  - `session_end` → todos `gone`, `ended: true`;
  - ondas do TechLead (heurística simples, ex.: todos os subs de um lead entregaram) → `cues` `celebrate` 1; fim →
    `celebrate` 2. Pode ser simplificado: documente.
  - O mapeamento real do app é do `apps/web` com o reducer do `packages/core`; este é **só da demo** (diga isso no
    cabeçalho do arquivo).
- `demo/main.ts` + `demo/index.html`: escolhe a fixture, carrega com `import … from '…jsonl?raw'` (Vite), cria o
  escritório com `createOffice` em tela cheia, e um player: tocar/pausar, velocidade 0,5–16× (`setTimeScale` +
  avanço do tempo do replay), reiniciar, barra de progresso com seek (`update(..., { instant: true })`), compressão de
  silêncios longos (ex.: lacunas > 5 s viram 1 s, documente), seletor dia/noite, mudo e volume (com `sound.unlock()` no
  1º clique), movimento reduzido, pausar animações, um painel com `getStats().fps` e a contagem de agentes, e a
  ligação de teclado do `API.md` §5 no contêiner focável da cena (`tabindex="0"`). Visual simples e escuro com as cores
  dos tokens (`@escritorio/design-tokens/css/tokens.css`), texto em PT-BR. Expõe `window.__demo = { office, load(name),
  play(), pause(), seek(ms), speed(k), state() }` para automação.
- Testes Vitest de `mapping.ts`: tocar cada fixture inteira sem exceção; todo agente do time que aparece nas fixtures
  fica `present` em algum momento; no fim (`session_end`) todos `gone` e `ended`; número de `delivery` = número de
  `agent_end` com relatório; nenhum balão > 28 caracteres nem com `\` ou `/` de caminho; visitante e 2ª instância
  corretos em `produto-medio` (tem `Explore` e `general-purpose`).

## Critérios de aceite (verificáveis)
- [ ] `createAudioEngine` implementa toda a interface `AudioEngine` sem alterar `contracts.ts`; testes com o contexto
      falso cobrem as 8 receitas e as regras listadas.
- [ ] `mapping.ts` toca as 3 fixtures inteiras; testes listados passam.
- [ ] A página `demo/index.html` funciona com `pnpm --filter @escritorio/office-engine dev` quando o `createOffice`
      real estiver pronto (o renderer é feito em paralelo; enquanto ele não existir, `createOffice` rejeita com
      `init-failed`: a página deve mostrar essa mensagem em vez de quebrar). Diga no relatório se conseguiu ver rodando.
- [ ] `pnpm --filter @escritorio/office-engine lint`, `typecheck` e `test` verdes (erros em arquivos de outros subs em
      andamento não são seus: diga quais no relatório).

## Escopo de arquivos
- Pode criar/alterar: `packages/office-engine/src/audio/**`, `demo/index.html`, `demo/main.ts`, `demo/replay/**`
  (inclusive `demo/replay/**/*.test.ts` e CSS da demo dentro de `demo/replay/`).
- Não pode alterar: todo o resto, em especial `src/internal/contracts.ts`, `src/api.ts`, `API.md`, `src/office.ts`,
  `src/sim/**`, `src/render/**`, `src/runtime/**`, `demo/vite.config.ts`, `demo/bench.*`, `demo/visual.*`,
  `package.json`, `tsconfig.json`, `eslint.config.mjs`, `tests/fixtures/**`, `packages/brand-assets/**`. Precisa de
  algo nesses arquivos (ex.: um alias no Vite)? Descreva no relatório; não contorne.
- Sem `pnpm install`/`add`.

## Entradas (contratos e referências)
- `packages/office-engine/src/internal/contracts.ts`, `API.md`, `src/api.ts`.
- `docs/design/sons.md` (inteiro) e `packages/brand-assets/sounds/sounds.json` + `sounds.schema.json`;
  `packages/brand-assets/scripts/lib/synth.ts` (render offline de referência: mesma matemática, mesmos algoritmos de
  ruído).
- `docs/design/ux/escritorio.md` §5 (coreografia C1–C27) e §15 (som).
- `tests/fixtures/README.md`, `tests/fixtures/events/*.jsonl` e `*.expected.json`; `packages/contracts/src/events.ts`.
- `docs/design/ux/baloes.md` (só como inspiração das frases; a regra real é do `packages/core`).

## Restrições
- TypeScript estrito do repo (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), imports relativos com `.ts`,
  `import type`, só sintaxe apagável. ESLint `strictTypeChecked` com `--max-warnings 0`.
- O áudio não pode criar `AudioContext` no import nem antes do `unlock()`; nada de `node:*` em `src/audio/**`.
- Texto das fixtures é não confiável: na página use `textContent`, nunca `innerHTML`.
- Código em inglês; textos da página e relatório em PT-BR.

## Fora de escopo
- Renderização, câmera, simulação, `createOffice`, banco de desempenho, teste visual.

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-FE-01a.3-frontend-cro-analytics.md` e retorne o resumo no formato do
PROTOCOLO §6 (`C:/Users/igord/.claude/time-dev/PROTOCOLO.md`).
