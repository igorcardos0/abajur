# Relatório O1-FE-01a: lead-frontend #1 (motor isométrico `packages/office-engine`)

STATUS: APROVADO_COM_RESSALVAS
Tarefa: O1-FE-01a | Lead: lead-frontend (instância #1) | Datas: 2026-10-27 a 2026-10-28

As ressalvas são três. O RNF-04 e o teste visual precisam rodar de novo na janela de testes visuais do techlead
(regra §4.1). Há dois itens visuais menores em aberto. A integração do app real (`--app`, M6) é de outras frentes.

## Delegações

| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| frontend-ui | opus | O1-FE-01a.1: simulação pura `src/sim/**` (lugares, A*, coreografia, máquina de animação, regras de balão, crachá, halo e foco, estados dos objetos) | CONCLUIDO → aprovado. Foi interrompido pelo limite da API e retomado pelo SendMessage (o mesmo agente) |
| frontend-performance-seo | opus | O1-FE-01a.2: renderer PixiJS `src/render/**`, `src/runtime/**`, `createOffice`, câmera, input, banco RNF-04, medidor, teste visual | CONCLUIDO_COM_RESSALVAS → aprovado com 2 correções minhas. A 1ª chamada caiu no limite da API sem gravar nada e sem devolver id; disparei de novo do zero (infraestrutura, não retrabalho) |
| frontend-cro-analytics | sonnet | O1-FE-01a.3: sons WebAudio `src/audio/**` e página de replay `demo/index.html`, `demo/main.ts`, `demo/replay/**` | CONCLUIDO_COM_RESSALVAS → aprovado. Interrompido pelo limite e retomado pelo SendMessage |

Os briefings ficam em `docs/techlead/tarefas/O1-FE-01a.{1,2,3}-*.md` e os relatórios dos subs em
`docs/techlead/relatorios/O1-FE-01a.{1,2,3}-*.md`. As três frentes rodaram em paralelo, com escopos de arquivo
disjuntos, contra um contrato interno que eu escrevi antes de delegar.

## Contratos publicados

| Caminho | Para quem | O quê |
|---|---|---|
| `packages/office-engine/API.md` + `src/api.ts` | apps/web (frontend #2), lead-qa | **1.0.0 publicado antes da implementação** (1ª hora), junto com um stub de `createOffice` que rejeitava com `init-failed`. Agora vai em **1.1.0**, só com acréscimos: `exposePerfHook`/`window.__escritorioPerf` (§9.1); a CSP sem `unsafe-eval` (§0); três esclarecimentos (`zoom` numérico conta como `userZoomed`, `hover()` pela API não emite evento, `ended` não escurece a luz ambiente) |
| `packages/office-engine/src/internal/contracts.ts` | os 3 subs (interno) | Interfaces `Simulation`/`SimFrame`/`SimEvent`/`AudioEngine`. Nenhuma mudança foi pedida |

**Desvio de papel, registrado:** eu mesmo escrevi a API pública, o contrato interno e o stub. A API tinha de sair na
1ª hora, e as três frentes paralelas precisavam de uma interface comum fixada antes de começar. Não implementei
funcionalidade de produto além disso. As correções e o gancho P-8 estão listados abaixo.

## Revisão

O ADR-006 prevalece sobre o checklist padrão da área. SEO, metadata, sitemap, Lighthouse, formulários, tracking,
LGPD de analytics, 404/500 e `rotas.md` não se aplicam a um motor de cena num app desktop.

Itens aplicáveis do checklist da área: **8/8 ok** depois das correções.
1. Lint, typecheck, test e build verdes.
2. Testes unitários existem para cada parte.
3. Nada roda no import e não há segredo nenhum.
4. Desempenho dentro das metas, medido.
5. Tokens aplicados: tempos e limites de balão, easing da câmera e cores dos anéis.
6. Acessibilidade: o canvas é `aria-hidden` e a API de foco e seleção está pronta para o contêiner do host.
7. Segurança: o texto não confiável só sai pela fonte pixel, a demo usa `textContent` e não há `innerHTML` nem `eval`.
   A CSP estrita só passou depois da correção 1.
8. Escopo dos subs respeitado. Conferi pelo `git status`: só `packages/office-engine/**` e os docs da tarefa.

Checklist universal do PROTOCOLO §7: ok.

Falhas encontradas na revisão:
1. **ALTA (RNF-08):** sob CSP sem `'unsafe-eval'`, o PixiJS 8 não inicia, porque gera código de shader e uniform com
   `new Function`. Ainda por cima, o erro saía como `webgl-unavailable`. Reproduzi numa janela Electron oculta, com a
   página de replay e uma CSP estrita injetada. Corrigido (correções 1 e 2).
2. **MEDIA:** a página de banco declarava `agentCount: 33` fixo, mas desenhava 35–36 agentes (33 + visitantes). O
   medidor do lead-qa aceitaria a execução sem conferir. Corrigido (correção 3).
3. **BAIXA:** 13 arquivos de `src/sim/**` fora do Prettier. Formatados.
4. **Escopo (meu):** a rodada do medidor do lead-qa gravou um JSON em `tests/perf/results/`. Movi o arquivo para o
   meu scratchpad.

## Correções feitas pelo lead

| Arquivo | O que e por quê |
|---|---|
| `src/office.ts` | `await import('pixi.js/unsafe-eval')` logo depois do `import('pixi.js')`: o motor passa a funcionar sob a CSP estrita do app (RNF-08) |
| `src/types/pixi-unsafe-eval.d.ts` | Declaração do módulo: o pixi.js 8.22 exporta `./unsafe-eval` sem tipos |
| `src/render/renderer.ts` | Falha no `app.init` com WebGL suportado vira `init-failed`, não `webgl-unavailable`. O host mostrava "sem WebGL" para um erro de CSP ou de shader |
| `src/perf-hook.ts` (+ teste, export em `src/index.ts`) | **Pedido P-8 do lead-qa (via techlead):** `exposePerfHook(office, { expectedAgents, clock, target })` instala `window.__escritorioPerf` com getters ao vivo. `ready` trava em `true` depois de um quadro com os agentes esperados; `agentCount` vem de `getStats().agents`. O campo `clock` é opcional (padrão `{ mode: 'free-running' }`). Expõe só os 3 campos, como propriedade não enumerável. O motor não o instala sozinho: quem decide é o host (dev, teste, `ESCRITORIO_PERF=1`) |
| `demo/bench.ts` | Usa o gancho com a contagem real. O padrão agora é **exatamente 33** agentes; `?visitors=1..3` é a variante de estresse |
| `demo/main.ts` | A página de replay também expõe o gancho (sem contagem esperada) |
| `test/electron/main.mjs`, `launch.ts`, `test/visual/run.ts` | Regra §4.1: opção `--hidden=1` (`show: false` + `paintWhenInitiallyHidden`). O teste visual roda oculto por padrão (`ESCRITORIO_TEST_SHOW=1` mostra a janela). O banco de fps continua com janela visível, porque uma janela oculta não recebe vsync real |
| `API.md`, `src/api.ts`, `src/errors.ts`, `src/index.test.ts` | Versão 1.1.0, com changelog, §9.1, nota de CSP e os esclarecimentos dos desvios do sub 2 |
| `src/sim/**` (13 arquivos) | Só Prettier |

## Evidências finais (rodadas por mim)

| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/office-engine lint` | exit 0 |
| `pnpm --filter @escritorio/office-engine typecheck` | exit 0 |
| `pnpm --filter @escritorio/office-engine exec vitest run --maxWorkers=4` | **21 arquivos, 251 testes** passando: 62 da simulação (A*, animação, coreografia, exibição, foco, determinismo, bench), 125 de áudio e mapeamento, o resto de render, câmera, runtime, comparação e gancho |
| `pnpm --filter @escritorio/office-engine build` | exit 0 (`vite build`: `demo/dist/{index,bench,visual}.html`) |
| `pnpm exec prettier --check packages/office-engine` | ok |
| `test:visual` (antes da regra §4.1) | **PASS.** Noite: 0 de diferença. Dia, 17:30 e 06:00: diferença máxima 1 por canal (arredondamento do tint na GPU). Tolerância documentada: d ≤ 2 em 100 % dos pixels fora da máscara. A máscara cobre 4196 px (0,22 %), onde um balão fica por cima do crachá de outro agente. Também passaram 5 checagens de determinismo: o mesmo quadro duas vezes, contexto perdido e recuperado, duas instâncias com a mesma semente e `destroy` seguido de recriação. Abri `scene-night-actual.png` e conferi: idêntica ao preview |
| `perf:fps` (antes da regra §4.1) | **RNF-04 PASS** com 33 agentes: fps p50 **144,9**, p5 **135,1**, intervalo p95 7,4 ms, CPU por quadro p50 0,9 ms e p95 **1,5 ms**, 7 andando, 6 draw calls, texturas 18 → 19. Máquina: i5-13420H, Intel UHD (ANGLE D3D11), tela de 144 Hz, 1920 × 1080 a 2× |
| Medidor do lead-qa, `measure:fps --page demo/dist/bench.html` (antes da regra §4.1) | PASS no trace: fps p50 143,4, p5 98,0, ms p95 10,21. Cross-check trace × rAF OK. "Does NOT count as M6 proof", porque é a página e não o app |
| Smoke funcional em janela **oculta**: replay de `landing-pequena` e `com-erro-e-correcao` a 16× | 0 erros de página. Os agentes entram e saem conforme a fixture, e `__escritorioPerf` fica `ready: true`, com `agentCount` acompanhando a cena |
| Smoke em janela oculta sob CSP estrita | Antes da correção: falha, reportada como "WebGL indisponível". Depois: renderiza, 6 draw calls, 0 erros |

Desempenho da simulação no Node (relatório do sub 1): `step` + `frame` levam 0,05–0,06 ms por quadro com 33 agentes.

## Critérios de aceite do briefing

| Critério | Situação |
|---|---|
| RNF-04 medido na demo com 33 agentes animados em 1080p | **Ok** (144,9 / 135,1 fps; CPU p95 1,5 ms). Medidor próprio documentado no `README` e no relatório do sub 2, com cross-check pelo medidor do lead-qa. **Pendente: janela de testes visuais**, para o techlead repetir sem o jogo disputando a GPU |
| Testes unitários do A*, da máquina de animação, da luz e da composição | **Ok** |
| Screenshot determinístico igual ao preview, com tolerância documentada | **Ok.** **Pendente: janela de testes visuais**, para repetir (agora roda oculto) |
| `lint typecheck test build` verdes | **Ok.** Obs.: o comando único `pnpm --filter … lint typecheck test build` passa os nomes como argumentos ao ESLint; rode um script de cada vez |

## Pendências, riscos e dependências

1. **Pendente: janela de testes visuais (techlead).** Repetir `pnpm --filter @escritorio/office-engine test:visual`,
   que agora abre oculto, e `perf:fps`, que precisa de janela visível. Não rodei mais nada com GPU depois da regra §4.1.
   Os números acima são de antes dela, com o usuário possivelmente jogando: em condição limpa devem ser iguais ou
   melhores.
2. **Para o frontend #2 (apps/web):**
   - integrar pela `API.md` 1.1.0;
   - expor `exposePerfHook(office, { expectedAgents: 33 })` só no modo de medição (`ESCRITORIO_PERF=1`, repassado pelo
     main) e avisar o lead-qa;
   - para o M6 (`measure:fps --app`), o app precisa de uma cena de medição com 33 agentes animados (gerador sintético
     ou fixture). A `demo/bench.ts` serve de modelo.
3. **Para o lead-seguranca e o lead-infra:** o motor exige `img-src data: blob:` e `worker-src 'self' blob:` na CSP
   testada. Não validei se a lista pode ser menor.
4. **Itens visuais menores em aberto (sub 2):**
   - o pulso de alfa do ícone `needs-you` dentro do balão: o halo no chão pulsa, o ícone não;
   - um balão preso na borda da tela pode descolar a ponta da cabeça;
   - um salto de câmera durante um arrasto no replay, visto uma vez e não reproduzido em 4 tentativas.
5. **Decisões da simulação para conhecer** (relatório do sub 1):
   - o visitante excedente (`+N`) não é promovido quando um lugar libera;
   - uma entrega a uma 2ª instância de lead vai para o ponto da mesa do lead;
   - dentro de um mesmo `step`, os eventos saem agrupados por agente.
6. **Sons não ouvidos por ninguém do time.** As receitas batem com a tabela de picos do `sons.md`
   (`OfflineAudioContext` no Chromium), mas a escuta é decisão do usuário, como já registrou o design.
7. **Ambiente:**
   - o `pnpm` avisa "node_modules out of sync with lockfile" por causa do manifesto de outro pacote. O `package.json`
     do office-engine bate com o lockfile;
   - a trava do `pnpm` foi usada uma vez, no início, sem espera;
   - o medidor do lead-qa grava em `tests/perf/results/` (pedido P-9 ao lead-infra).
8. Sem commit (é do techlead).
