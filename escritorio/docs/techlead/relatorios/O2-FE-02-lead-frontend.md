STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-FE-02 | Lead: lead-frontend | Data: 2026-10-28 (fechamento depois da O2-IN-05)

Os fluxos 1 a 6 foram validados no Electron real, depois que a O2-IN-05 resolveu o P-5 (preload). As três ressalvas que sobraram são do backend: P-6 (instalar hooks sem o executável), P-7 (sessão hospedada parada continua `active` no banco) e P-8 (decisão de produto).

## Fechamento: validação no Electron real (rodada 2)
Ambiente:
- driver Playwright `_electron` com a janela visível, sobre `pnpm --filter @escritorio/web build` (preload) e `pnpm --filter @escritorio/desktop build`;
- pastas temporárias para `ESCRITORIO_USER_DATA_DIR`, `LOCALAPPDATA`, `APPDATA`, `CLAUDE_CONFIG_DIR` e `ESCRITORIO_CLAUDE_SETTINGS_PATH`;
- **o ~/.claude real não foi tocado**: `settings.json` com mtime de 26/10, nada novo em `projects/`, e a sessão do SDK escreveu só na pasta temporária;
- nenhum hook real instalado;
- os diálogos nativos (`dialog.showMessageBox` e `showOpenDialog`) são respondidos por um stub no main, porque o Playwright não clica em diálogo Win32. O texto de cada diálogo foi registrado;
- a sessão externa foi simulada com linhas de hook gravadas no spool temporário.

`window.escritorio` tem 46 chaves, e `escritorioShell` traz `perfHook: false`, o que mostra que o P-1 entrou.

| Fluxo | Resultado | Evidência (`docs/qa/evidencias/O2-FE-02/`) |
|---|---|---|
| 1. Evento externo → personagem e balão | OK. O spool passa pelo ingestor e por `onEvents`. O prédio mostra a sessão "Externa · Ativa" com o retrato vindo de `activeAgentTypes`. A cena WebGL roda sob a CSP de produção com 2 agentes e balões. Um evento novo ao vivo troca o balão ("Editando app/page.tsx") | `10-predio-ao-vivo`, `11-escritorio-ao-vivo`, `12-*` |
| 2. Mensagem a agente externo | OK até `queued` ("Na fila · chega na próxima ação do agente"; o controle está `up`). `delivered` exige o hook de controle rodando, que não foi instalado de propósito; esse caso está coberto nos testes. Ao parar o agente, a mensagem passa a "Não entregue: cancelada." | `13-*`, `14-mensagem-na-fila` |
| 3. Pausar, retomar e parar | OK. A pausa mostra o contador "libera sozinho em 8 min 42 s" a partir do `getControlState` do main (`maxPauseMs` 565.000). Retomar funciona. Parar abre o diálogo C7 do main ("Parar o Lead de Frontend (lead-frontend)?"): Cancelar não muda nada e Confirmar deixa "Parado. Ele não retoma sozinho." (`state: stopped`) | `15-pausa-com-contador`, `16-parada-confirmada` |
| 4. Novo projeto e console hospedado | OK até onde dá sem login. O seletor de pasta (stub) leva ao formulário, ao modo Planejar e a `createHostedSession`, que abre `/sessao/?aba=console`. O indicador mostra modo e acesso (`getHostedSessionInfo`). A fala do TechLead (L-09, pelo `stop.payload.result`) aparece: "Not logged in · Please run /login", porque o `CLAUDE_CONFIG_DIR` temporário não tem login. Interromper mostra "Interrompido…". Parar sessão abre o C8 e o host fica `ended`. Pergunta, plano e permissão com a trava de 700 ms precisam de um modelo de verdade: fazer isso com o login real tocaria o ~/.claude, o que foi proibido. Esses casos estão cobertos nos testes de integração com fixtures | `17-*`, `18-console-hospedado`, `19-console-sessao-parada` |
| 5. Replay com seek | OK. `Home` leva a 00:00:00 e `End` a 00:06:31 / 00:06:31 | `22-replay`, `23-replay-seek-fim` |
| 6. Métricas | OK. `getMetricsV1` do main (escopo sessão) é desenhado na aba Métricas. Duração por agente aberto vem `null` → "indisponível" (P-8) | `24-metricas-sessao` |
| Notificações | OK. Uma `PermissionRequest` externa gera `onNotification` (`needs_you`, `subkind: permission`). Com a janela em foco aparece o toast; "Abrir" leva à sessão | `20-notificacao-toast`, `21-notificacao-abriu-sessao` |
| Configurações | Hooks: status e problemas OK. Instalar abre o C5 do main com o diff (num `settings.json` temporário), mas o main responde `CONFLICT` porque o executável não está no lugar (**P-6**). Acesso: a chave de teste é salva (C10) e removida (C11), e nunca aparece no DOM. Sons: um barramento salvo pelo main (`buses`) | `25-*` a `28-*` |
| Estado indisponível | OK, sem preload (rodada 1): faixa G8, "Sem contato com o Abajur" e só leitura | `01-predio-sem-preload`, `02-*` |
| CSP | Antes: 1 violação `script-src eval` por carga (sonda do zod). Depois do jitless: **0 em 6 rotas** | `csp-violacoes.json`, `29-*` |

## Correções do fechamento (lead)
- **P-3 da O2-IN-05 (zod jitless).**
  - `src/lib/zod-jitless.ts` chama `z.config({ jitless: true })` e é carregado por `src/instrumentation-client.ts`, que o Next roda antes do código do app, e também por `src/lib/ipc/api.ts`.
  - Só pôr o import no `api.ts` não bastava: medi no app real e a sonda ainda disparava, porque um schema era lido antes.
  - Teste `zod-jitless.test.ts`: o jitless está ligado e não há `new Function("")` ao validar.
  - A allowlist `splitEvalProbes` do smoke já pode sair (lead-infra).
- **P2 da O1-BE-02a (SEC-009 e SEC-006).**
  - Em `src/lib/scene/store.ts`, a redução evento a evento com `assumeRedacted` virou `reduceMany` em lotes de até 64 eventos, sem cruzar checkpoint (o orçamento de tempo continua o mesmo), e `stateAt` usa um `reduceMany` só.
  - A marca vem de `trustRedacted(evento, 'ipc')`, importado de `@escritorio/core/trusted`.
  - Mesma troca em `fixtures/metrics.ts`, `fixtures/snapshots.ts` (lote por intervalo de snapshot), `scene/store.test.ts` e `scene/units.test.tsx`, com `'fixture'`.
  - Nenhum `assumeRedacted` sobrou em `apps/web`.
  - Lint novo em `apps/web/eslint.config.mjs`: `no-restricted-imports` de `@escritorio/core/trusted` fora de `scene/store.ts`, `lib/fixtures/**` e dos testes.
- **Console depois de parar** (`console/session-console.tsx`).
  - No app real, depois de `stopSession` → `stopped`, o host dizia `ended`, mas o console não mostrava o fim: ele só relia `getHostedSessionInfo` quando chegava `onSessionsChanged`, e esse aviso não veio (P-7).
  - Agora o console relê o host depois de `stopping`/`stopped`.
  - Teste novo em `session-console.v12.test.tsx`: falha sem a correção e passa com ela.

## Delegações
| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| frontend-performance-seo | O2-FE-02.1: seleção do adaptador e build sem fixtures, `useIpcLink`, preload simulado com integração dos 37 invokes, fixtures v1.2, Métricas em `getMetricsV1`, gancho de fps pelo preload, CSP/eval, regra "sem Node" | opus | CONCLUIDO, aprovado |
| frontend-ui | O2-FE-02.2: microcopy da casca, indicador de conexão (5 estados), faixas G6/G7/G8/"reconectando", só leitura, notificações com roteamento, `activeAgentTypes`/`eventCount`/`wave`, `getSession`, `openExternal`, host simulado só com fixtures | sonnet | CONCLUIDO, aprovado com 3 correções minhas |
| frontend-cro-analytics | O2-FE-02.3: microcopy do controle, mensagem `queued→sent→delivered/failed/cancelled`, pausa do main (L-06), parada, Interromper (L-10), falas do TechLead (L-09, aproximação), `getHostedSessionInfo` (L-08), Novo projeto, Configurações (hooks com `backupFileName`, chave, barramentos), só leitura, métricas do painel v1, C13 no diálogo simulado | sonnet | CONCLUIDO, aprovado |

Briefings: `docs/techlead/tarefas/O2-FE-02._comum.md` e `O2-FE-02.{1,2,3}-*.md`. Relatórios dos subs: `docs/techlead/relatorios/O2-FE-02.{1,2,3}-*.md`.

## Trabalho do lead antes de delegar
- **Correção do build** (entregável 1): `agent-panel/message-status.tsx` agora trata `sent` e `cancelled`.
  - O switch é exaustivo, com tom e ícone próprios.
  - `canResend` aceita `cancelled`.
  - Ao reabrir o painel, a releitura cobre `queued` e `sent`.
  - Teste em `model.test.ts` cobre todos os valores de `MessageStatusSchema`.
  - Typecheck, lint, testes e build ficaram verdes antes da delegação.
- **Costuras:**
  - `src/lib/i18n/app-messages.ts`, que junta `texts.shell.ts` (A), `texts.control.ts` (C) e `texts.data.ts` (B), lidos pelo `t()`;
  - os 140 textos pendentes movidos para esses arquivos;
  - o teste `app-messages.test.ts`, que reprova chave duplicada entre os arquivos ou já presente no microcopy;
  - os stubs de `useIpcLink` e `isFixtureAdapter`.

## Revisão
- Checklist universal e da área: 12/14 itens ok. Os itens de SEO, sitemap, OG e Lighthouse não se aplicam: é app desktop.
- Validação no Electron real: feita na rodada 2 (tabela acima).
- Escopo: `git status` só mostra arquivos de `apps/web/**`, `docs/techlead/**` e `docs/qa/evidencias/O2-FE-02/`. Nada em `apps/desktop` nem em `packages`.

## Correções feitas pelo lead (depois das entregas)
- `scripts/flatten-segments.mjs` (novo) + `postbuild` + `src/test/flatten-segments.test.ts`.
  - Problema, visto no Electron real: o Next 16 grava os payloads de segmento aninhados (`historico/__next.historico/__PAGE__.txt`), mas o roteador do export os pede achatados (`__next.historico.__PAGE__.txt`). O resultado era 404 em todo prefetch e em toda navegação, com recarga completa da página, o que perde rascunhos e mensagens que só vivem em memória.
  - Depois da correção: 0 respostas 4xx navegando por Prédio → Configurações → Histórico.
- `building/building-screen.tsx`: com a primeira leitura falhando e nada na tela, aparecia o vazio "Nenhuma sessão com esses filtros / Limpar filtros", também visto no app real. Agora só aparece o erro inline. Teste novo em `building.test.tsx`.
- `shell/read-only.tsx` e `building/session-card.tsx`: a casca usava um texto de só leitura diferente do painel e do console. Unifiquei em `ipc.readonly.reconnecting|unavailable` e removi `shell.read-only.reason`. Ajustei os testes e a regra de fonte da casca (aceita qualquer chave da microcopy do app).
- `office/sound-control.tsx`: o tipo local `SoundSettings` escondia os `buses` da v1.2. Agora usa o tipo do contrato. Um teste prova que mutar pelo HUD preserva os barramentos (pedido C-6).
- `README.md` e `SEAMS.md` de `apps/web`: builds, enlace, microcopy por frente, costuras novas, fluxos sobre o runtime.

## Evidências finais
Os resultados de `final.log` estão abaixo, todos rodados por mim depois das correções:
- `pnpm --filter @escritorio/web typecheck` → 0 erros.
- `pnpm --filter @escritorio/web lint` → 0 problemas.
- `pnpm --filter @escritorio/web exec vitest run --maxWorkers=4` → 63 arquivos, 899 testes verdes e 1 pulado (fechamento).
- `pnpm --filter @escritorio/web build` (preload) → verde, com 7 payloads achatados.
  - `out/fixtures` não existe.
  - 0 chunks com código do adaptador de fixtures.
  - 0 ocorrências de `eval(` e `new Function(`.
- Build de fixtures (frente B): verde, com `out/fixtures`.
- Motor em `pixi.js/unsafe-eval` (`office.ts:136`); CSP de produção (`apps/desktop/src/main/csp.ts`) sem `unsafe-eval`.
- Nenhum Node no renderer: `src/test/no-node-in-renderer.test.ts`, sobre 241 arquivos.
- Integração do adaptador real: `src/test/preload-sim.ts` espelha `apps/desktop/src/preload/api.ts` e roda 100% de `IPC_METHOD_NAMES` contra as fixtures. Cobre validação de entrada e saída, pushes e a sequência `connected → reconnecting → unavailable → connected`.
- Electron real (driver Playwright `_electron`, janela visível, `LOCALAPPDATA`/`APPDATA` e `settings.json` de hooks temporários):
  - `docs/qa/evidencias/O2-FE-02/01-predio-sem-preload.png`: G8 e indicador "Sem contato com o Abajur", com "Novo projeto" só leitura;
  - `02-configuracoes-sem-preload.png`;
  - navegação sem 404.

## Contratos publicados/alterados
- Nenhum contrato de outra área alterado.
- Saídas de `apps/web`:
  - adaptador por `NEXT_PUBLIC_ESCRITORIO_ADAPTER` (padrão `preload` no build);
  - `useIpcLink`/`isFixtureAdapter`;
  - microcopy própria em `src/lib/i18n/texts.*.ts`.

## Pendências, riscos e dependências de outras áreas
1. **P-5:** resolvido na O2-IN-05. **P-1:** resolvido (`perfHook` no `escritorioShell`).
2. **P-6, P-7 e P-8** (backend): achados da validação real; detalhes nos pedidos.
3. **P-2/P-3:** `assistant_text` no contrato. Até lá, o chat mostra só o texto de fim de turno, o que depende de o `stop` mascarado manter `result`/`last_assistant_message`.
4. **P-4, B-5, C-1:** cerca de 190 textos para o design levar ao `microcopy.md`.
5. **C-3, C-4, B-2, B-3, A-1 e C-2:** detalhes nos pedidos.
6. **Riscos:**
   - o JS inicial de `/` tem 372 KB gzip, sem orçamento definido (app local, só linha de base);
   - o batimento de enlace faz 1 `getConnectionState` a cada 5 s;
   - a espera da sessão hospedada nova é de 20 s, valor de engenharia.
