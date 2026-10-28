STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR-2 (ciclo 2 do gate O3) | Lead: lead-frontend | Modelo do lead: Opus 5.5

## Delegações
| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| frontend-ui (O3-CORR-2.1) | sonnet | QA-220: modo determinístico da cena no web (funcionalidade nova, por isso delegada) | CONCLUIDO; revisado e aprovado sem correção. `engine-loader.ts` + 12 testes, `SEAMS.md`. Rodou em primeiro plano e terminou antes da entrega |

Todo o resto é CORRECAO e foi feito pelo lead.

## QA-221 (ALTA): a navegação por clique não navegava
**Causa (provada no app real, janela oculta):** a política `default` do Trusted Types (SR-120, `apps/web/src/lib/trusted-types/default-policy-source.ts`) devolvia em `createScriptURL` a URL reescrita como absoluta (`url.href` = `app://escritorio/_next/static/chunks/x.js`). O runtime do Turbopack (`out/_next/static/chunks/turbopack-*.js`) registra o chunk que acabou de rodar por `decodeURIComponent(currentScript.getAttribute('src'))` menos o prefixo `/_next/` (`TURBOPACK_CHUNK_BASE_PATH`). Com o `src` absoluto a chave não batia: o chunk carregava (200), mas a promessa do carregador nunca resolvia. O Link fazia `preventDefault`, a transição do roteador ficava pendente para sempre, e a URL e o `<main>` não mudavam. Não havia erro nem violação de CSP. Com `router.push`, a URL mudava e a tela ficava vazia (`<!--$--><!--/$-->`). O `goto` funcionava porque a primeira carga usa os `<script>` do HTML. Isso explica por que a medição por tela da O3-CORR-1, feita com `goto`, não pegou o problema.

Como foi provado:
1. Spec temporário no app real. No clique, `pushState` não acontecia e o Link marcava `defaultPrevented=true`.
2. Havia 6 `<script>` com `src` `app:` absoluto.
3. Com uma política pré-registrada por `addInitScript` que devolve a entrada sem mudança, o clique e o `router.push` navegaram.

O CSP, o `flatten-segments` e o roteador do Next foram descartados como causa.

**Correção:** a URL aceita volta exatamente como veio. A validação resolve o relativo contra `document.baseURI`, como o navegador faz no `script.src`, e o resto da allowlist ficou igual.

**Testes:**
- `default-policy.test.tsx`: identidade, chave do Turbopack e `baseURI`; 9/9.
- E2E novo `tests/e2e/specs/flows/nav-links.spec.ts`. Clica os 5 links do trilho, voltar/avançar, o cartão da sessão e "Você está em". Confere URL, `<h1>`, ausência de reload (marcador em `window`) e ausência de `<script>` com `src` absoluto.
  - Build antigo: 2 falhas (reproduz o problema).
  - Build de 13:29: 2/2 verdes, 2 vezes.

## Demais correções
| ID | Arquivo(s) | Correção | Teste (reproduz) | App real |
|---|---|---|---|---|
| QA-213 ALTA | `metrics/metrics-cards.tsx`, `building/building-screen.tsx` | links em bloco de texto sempre sublinhados | `metrics.test.tsx` | axe dos 3 estados: test.fail passou a "passed" |
| QA-201 | `replay/replay-screen.tsx` | aviso só com `progress.total === null` | `replay.test.tsx` | F5: "passed" |
| QA-202 | idem | `?t=` além do carregado espera o resto | `replay.test.tsx` (2) | F5: "passed" |
| QA-204 | `metrics/metrics-view.tsx`, `model.ts`, `use-metrics-data.ts`, `texts.data.ts` | `stale` relido a cada 2 s com o texto "Calculando…"; sessão não ao vivo relida no `onSessionsChanged` | `metrics.test.tsx` (2) | 1 de 2 verde antes da 2ª parte; 2ª parte não medida (dist) |
| QA-216 | `office/scene-workspace.tsx` | fechar o painel devolve o foco à linha do agente ou à cena | `office.test.tsx` | teclado: "passed" |
| QA-219 | `shell/app-shell.tsx`, `ui/radio-group.tsx`, `new-project/radio-card.tsx`, `metrics/data-table.tsx` | `<main relative>`: os absolutos (input do radio, `sr-only`) escapavam do rolador. Radio de 24 px (círculo de 16 px) e ordenação `min-h-6` | `shell.test.tsx`, `ui.test.tsx`, `metrics.test.tsx` | rolagem horizontal resolvida; alvos não medidos (dist) |
| QA-107/108/110 | `packages/office-engine` (dono: lead-frontend, PLANO §ownership) | import estático; uma asserção por imagem; custo movido para `bench` (`test/perf/sim-cost.ts`) | engine 256/256 | – |
| QA-111 | testes do web | relógio adiantado, timers falsos, espera por estado | `approve-guard.test.tsx` novo (699/700 ms, QA-112 do web) | – |
| lastErrorCode | `shell/global-banners.tsx`, `lib/format/ingest-code.ts`, `texts.shell.ts` | contrato v1.3 publicado pelo backend: o G1 diz o motivo; o G9 novo mostra os avisos com a ingestão rodando; 8 códigos com frase | `shell.test.tsx` (5), `ingest-code.test.ts` | – |
| SEC-051 MEDIA | `untrusted/markdown-parse.ts` | `LIST_ITEM` virou scanner (mesma semântica da regex) | perf: 7 casos (CR, U+2028/2029, `1.`, após parágrafo) + crescimento 4×; diferencial: tokens U+2028/2029 + 20 000 linhas. A regex antiga leva 2 039 ms em 64 KiB | – |
| SEC-056 BAIXA | `eslint.trust-boundary.mjs` | `patterns` para o fonte do core e `no-restricted-syntax` para `import()`/`require` de `/trusted` e do fonte | `trust-boundary-lint.test.ts` (+3 casos; falham na config antiga) | – |
| SEC-057 BAIXA | `office-engine/src/render/character-looks.ts` (novo), `renderer.ts` | no máximo 24 visuais de visitante compostos; acima disso, reuso por hash; selo por personagem desenhado; `try/catch` no `ensureAgent` | `character-looks.test.ts`: 1 000 nomes ≤ teto, ≤ 2 páginas | – |

## Revisão
- Checklist da área: aplicável ao app desktop 10/12. Sem SEO/CDN neste produto.
- Pendentes: a medição no app real de QA-204 (2ª parte) e dos alvos de QA-219, bloqueada pelo `dist` (ver Pendências).
- Escopo: alterei `apps/web/**`, `packages/office-engine/**` (do frontend pelo PLANO e pedido pelo briefing: QA-107/108/110 e SEC-057), `docs/frontend/trusted-types.md` e o E2E novo `tests/e2e/specs/flows/nav-links.spec.ts`, que o briefing pede.
- Linhas acrescentadas em `docs/qa/relatorio-2026-10-28.md` (seção frontend) e o pedido `docs/techlead/pedidos/O3-CORR-2-lead-frontend.md`.
- Nenhum spec do QA foi alterado.

## Evidências finais
- `pnpm --filter @escritorio/web lint` e `typecheck`: limpos.
- `vitest run` web (`--maxWorkers=3`): 70 arquivos, 1027 passaram, 1 pulado.
- `office-engine`: tsc, eslint e vitest 256/256.
- Prettier: todos os arquivos alterados passam.
- E2E no build de 13:29, 4,2 min:
  - 53 passaram;
  - os 7 "Expected to fail, but passed" são QA-213 (3), QA-216, QA-201, QA-202 e QA-212 (este do backend).
- `nav-links.spec.ts`: 2/2 duas vezes.
- `session-console.test.tsx`: 3/3 execuções. Na primeira versão, sem o sleep de 10 s, o `CARD_TOO_RECENT` recusava a negativa; corrigido avançando o relógio após o cartão aparecer.

## Builds (aviso pedido)
Não havia outro build nem E2E rodando em nenhum dos 3 builds (conferido por processos).
1. **13:29–13:30:** web (`NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1`, P-3 do QA) + desktop. Base dos E2E acima.
2. **13:38:** web + desktop, depois das correções de alvo do QA-219. **O `dist` do desktop gerado da árvore em andamento do backend não abre:** `[main] Failed to start. Error: unsafe webPreferences: enableWebSQL, preload` (guarda do SEC-055). Os E2E a partir daí falham no `launch`.
3. **13:48:** só o web, para o `out/` corresponder à fonte final. O `dist` fica para o backend reconstruir depois de corrigir a guarda (pedido P-2).

## Contratos publicados/alterados
- Novo no web: `window.__escritorioTest` (só no modo determinístico) e `escritorioShell.deterministic` lido (formato no pedido P-1).
- `docs/frontend/trusted-types.md`: regra "a URL volta como veio" (QA-221).

## Pendências, riscos e dependências
- **Urgente (backend, P-2):** corrigir a guarda de webPreferences e rodar `pnpm --filter @escritorio/desktop build`. Sem isso nenhum E2E abre o app.
- **Backend (P-1):** o main e o preload expõem `deterministic` (QA-220, P-312). Até lá, só o build com `NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC=1` liga o modo.
- **QA:** com o `dist` corrigido, reverificar:
  - QA-204, a parte do `onSessionsChanged`;
  - QA-219, os alvos de 24 px;
  - tirar os `test.fail` que agora passam.
- **Techlead:** o `tests/e2e/specs/zz-diag-nav.spec.ts` era um diagnóstico temporário meu e entrou no commit 68c5999. Eu o apaguei: o próximo commit deve levar a remoção.
- QA-110: o custo do sim saiu do teste unitário. O número oficial continua sendo o RNF-04 (`perf:fps`).
