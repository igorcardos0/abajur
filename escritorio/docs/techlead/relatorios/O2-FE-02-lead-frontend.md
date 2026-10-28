STATUS: APROVADO_COM_RESSALVAS
Tarefa: O2-FE-02 | Lead: lead-frontend | Data: 2026-10-28

Ressalva principal: a validação dos fluxos 1 a 6 no app real está **bloqueada fora do frontend**.
- O `apps/desktop/dist/preload/index.cjs` gerado pelo `tsdown.config.ts` mantém `require("@escritorio/contracts")`, o que o preload sandboxed não consegue carregar. Sem isso, `window.escritorio` não existe.
- O renderer reage como a spec pede (G8, "Sem contato com o Abajur", só leitura), e essa é a evidência registrada.
- Pedido P-5 em `docs/techlead/pedidos/O2-FE-02.md`. A correção é de uma linha (`alwaysBundle` no preload), num arquivo de `apps/desktop` que está fora do meu escopo.
- Tentei gerar um preload corrigido só no `dist/` para validar; o classificador negou a escrita em `apps/desktop`, e respeitei.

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
- Pendentes: validação no Electron real, bloqueada pelo P-5.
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
- `pnpm --filter @escritorio/web exec vitest run --maxWorkers=4` → 62 arquivos, 896 testes verdes e 1 pulado.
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
1. **P-5 (bloqueio):** preload sem `@escritorio/contracts` no bundle (infra/backend). Depois da correção, rodar de novo os fluxos 1 a 6 no Electron real e registrar as telas. O driver está pronto e a rodada leva cerca de 15 min.
   - Entram a mensagem, a pausa, a parada com o diálogo nativo stubado no main, o Novo projeto com `showOpenDialog` stubado, as notificações e as configurações com hooks num `settings.json` temporário.
2. **P-1:** `escritorioShell.perfHook` no preload. O renderer já lê o campo.
3. **P-2/P-3:** `assistant_text` no contrato. Até lá, o chat mostra só o texto de fim de turno, o que depende de o `stop` mascarado manter `result`/`last_assistant_message`.
4. **P-4, B-5, C-1:** cerca de 190 textos para o design levar ao `microcopy.md`.
5. **C-3, C-4, B-2, B-3, A-1 e C-2:** detalhes nos pedidos.
6. **Riscos:**
   - o JS inicial de `/` tem 372 KB gzip, sem orçamento definido (app local, só linha de base);
   - o batimento de enlace faz 1 `getConnectionState` a cada 5 s;
   - a espera da sessão hospedada nova é de 20 s, valor de engenharia.
