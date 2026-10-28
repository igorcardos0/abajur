# Relatório de segurança — gate formal O3 (O3-SE-02) — 2026-10-28

| Campo | Valor |
|---|---|
| Tarefa | O3-SE-02 (REVISAO, gate formal), briefing `docs/techlead/tarefas/O3-gates.md` |
| Lead | lead-seguranca (Opus 5.5) |
| Commit revisado | `c515aec` (código de produção); frentes .2 e .3 em `f94f955`, sem mudança de código nos caminhos delas até `c515aec` (`git log 1a0bbb1..HEAD -- apps packages scripts` = `f94f955`, `338eb0c`, `c515aec`, todos do redact/hooks/desktop já cobertos pela frente .1) |
| Redact revisado (por último) | **`REDACT_VERSION 1.1.4+59cfe1372587`**, TS = Rust; `catalog_version 1.1.4`; `rules.json` SHA-256 `a7c49f106e417834cf6fb9aa60a8b6e4e8cc5b8c4f3e25e40e12307d56b6482b`; `engine.ts a185059e…`, `engine.rs 4a2ca1ef…`, `lib.rs c3604e2c…`, `build.rs ab71b649…`; `git diff HEAD` do crate vazio (leitura 3, `seguranca-codigo/raw/crate-hash-leitura3.txt`). O SEC-004b também foi conferido na 1.1.3 (`1.1.3+3a6a25388daa`, `rules.json 1425669a…735df`) |
| Evidências | `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02/{seguranca-codigo,seguranca-auth-dados,seguranca-infra-supplychain,lead-seguranca}/` |
| Segredos reais | **Nenhum** (árvore, histórico `de41625..c515aec`, artefatos `dist`/`out`/`release` e evidências) |

## 1. Veredito

> **Reverificação 2, fase B (O3-SE-02-R2, 2026-10-28): GATE APROVADO_COM_RESSALVAS** pelo §7.1, condicionado a `pnpm verify` verde; 0 CRITICA/ALTA; SEC-054/055 VERIFICADOS; 2 MEDIA abertos (SEC-061 redact, SEC-062 build de teste/O4) bloqueiam a v1 pela regra do techlead. Ver a §11.
>
> Reverificação 2, fase A: GATE REPROVADO (parcial), só pelo §7.1 item 2 (SEC-054/SEC-055, fase B) e pelas MEDIA SEC-052/SEC-053; SEC-051/056/057/033 VERIFICADOS. Ver a §10.
>
> **Reverificação do ciclo 1 (O3-SE-02-R1, 2026-10-28): o GATE continua REPROVADO**, de novo só pelo §7.1 item 2 (SR-051, SR-129 e SR-079), com 0 CRITICA/ALTA. Ver a §9. O texto abaixo é o veredito original do gate.

**GATE: REPROVADO** — pelo threat model §7.1 item 2, não por achado.

- **0 CRITICA e 0 ALTA abertos.** As duas ALTA da O3-SE-00 (SEC-001, SEC-002) estão VERIFICADAS, e o SEC-004b também, na 1.1.3 e na 1.1.4.
- **O que bloqueia:** requisitos ligados a ameaças CRITICA/ALTA que ainda não estão ATENDIDO, numa O3 em que o teste poderia rodar (não são "só na O4"):
  - SR-124, SR-129, SR-051, SR-116, SR-048, SR-079, SR-080, SR-086 e SR-144/SR-148 têm dono e correção pequena (§4).
  - SR-105, SR-107, SR-108, SR-119, SR-120, SR-154 e a parte DOM do SR-162/163 dependem de E2E com janela, do lead-qa ou de reexecução autorizada.
- **Achados novos:** 17, sendo 5 MEDIA e 12 BAIXA. Mais 7 SEC antigos ABERTO (BAIXA) e 5 CORRIGIDO_PARCIAL, cujo resto virou achado novo.

### 1.1 Achados por severidade × área (novos, SEC-034..SEC-050)

| Área | MEDIA | BAIXA | IDs |
|---|---|---|---|
| lead-backend | 2 | 5 | SEC-035, SEC-036 · SEC-039, SEC-043, SEC-044 (com frontend), SEC-049, SEC-050 |
| lead-frontend | 1 | 1 | SEC-034 · SEC-042 |
| lead-dados | 0 | 4 | SEC-040, SEC-041 (com backend), SEC-045, SEC-046 |
| lead-infra | 2 | 2 | SEC-037 (com backend), SEC-038 · SEC-047, SEC-048 |
| **Total** | **5** | **12** | |

SEC antigos ainda ABERTO: SEC-025, SEC-026, SEC-027, SEC-028, SEC-030, SEC-031 (BAIXA, infra/backend/frontend) e SEC-033 (BAIXA, lead-design).

## 2. Reverificação (SEC-001..SEC-033, SEC-004b, revisões automáticas)

| SEC | Status | Frente / evidência |
|---|---|---|
| SEC-001, 002, 012, 013, 014 (supply chain) | VERIFICADO | .3 harness v2: 74 casos; os 13 contornos reais agora bloqueiam; 0 contornos do `pnpm verify` (`--effective`) |
| MEDIAs do `e4368d6` (`configDependencies`, `pnpm.*`) | VERIFICADO | .3 B37, N07, N08 |
| SEC-003 senhas em formatos | CORRIGIDO_PARCIAL → SEC-035 | .1 `sec003-variants` (7 de 30 vazam, TS = Rust); **reproduzido pelo lead** (`lead-seguranca/cod-g05-repro.out.txt`, 7/7 vazam no TS 1.1.4) |
| SEC-004 / SEC-004b | VERIFICADO (1.1.3 e 1.1.4) | `cod-spot` 7/7 sem vazamento, **reexecutado pelo lead na 1.1.4** (`lead-seguranca/cod-spot-1.1.4.out.txt`); resíduo = RR-23 (vaza igual com espaço no lugar do marcador) |
| SEC-005, 017, 018 | VERIFICADO | .1: base64 10/64/200 blobs; recheck 207/207 safe, adversarial ≤ 50 ms por regra, motor 172 ms isolado (219 ms sob carga); JWT > 8 KiB |
| SEC-006 reducer | VERIFICADO | 4 000 agentes 49 ms (era 39 s) |
| SEC-007, 008, 019, 020, 021, 023, 024 (controle) | VERIFICADO | .2 PoCs contra o binário real: impostor sem chave `server-hmac-mismatch`, imagem fora da allowlist recusada, hold 204 ms, Low/AppContainer recusados, stdin 1,1 MiB sem promoção de id forjado; cargo 56/56; vitest de escopo 1 210 verdes |
| SEC-009 `RedactedEvent` | CORRIGIDO_PARCIAL → SEC-044 | .1 |
| SEC-010 origem de dev | CORRIGIDO_PARCIAL → SEC-037 | .3 |
| SEC-011 switches | CORRIGIDO_PARCIAL → SEC-036 | .3; **reproduzido pelo lead** (`lead-seguranca/inf-g01-repro.out.txt`) |
| SEC-015, 016, 029 | VERIFICADO | .1 PoCs instalador, junction, `build.rs` |
| SEC-022 `z.json()` | CORRIGIDO_PARCIAL → SEC-039 | .2 `poc-sec022` (`RangeError` em profundidade 20 000) |
| SEC-025, 026, 027, 028, 030, 031 | ABERTO (BAIXA) | .3: sem correção enviada ou previstos para a O4. **Correção ciclo 1 (lead-infra, commit pendente):** SEC-025 → `security.ts` (toda sessão via `session-created`, Bluetooth, seletores HID/serial/USB, corretor ortográfico, filtro `<all_urls>` com `isAllowedRequest`), teste `security.test.ts` e `request-policy.test.ts`; SEC-026 → allowlist de extensões, sem dotfile e sem `%` residual em `resolve-app-path.ts`/`mime.ts`, `Sec-Fetch-Site`/`Origin` no handler, testes `protocol-handler.test.ts` e `resolve-app-path.test.ts`; SEC-030 → build de release sem `.map`, sem `sourceMappingURL`, sem CSP de dev nem origem `127.0.0.1:3417` (`check-bundles` falha o build), teste `bundle-checks.test.ts` (o renderer dentro do ASAR segue para a O4); SEC-031 → `pnpm verify:security` (`scripts/verify-security.mjs`, 19 testes) com audit completo e OSV; o Electron 45.1.0 só passa das 72 h em 2026-10-30 e **não foi forçado** (runbook §9). SEC-028 **(ciclo 1, lead-backend, commit pendente):** guarda global no `web-contents-created` (`apps/desktop/src/main/webcontents-guard.ts`): todo WebContents que não vem da fábrica de janelas (`factoryWindows` em `window.ts`, que agora recusa preferências fora da tabela do §4.12) é destruído na tarefa seguinte; o único `remote` aceito é o DevTools do app não empacotado em dev. Teste `webcontents-guard.test.ts` (janela fora da fábrica, `webview`/`browserView`/`offscreen`/`backgroundPage`, `remote`, tabela de preferências). Falta o E2E com janela (SR-079, `sandbox:false` destruída). **SEC-027 (ciclo 1, lead-frontend, commit pendente):** provado que o renderer não precisa de nenhuma das 5 diretivas largas (`font-src data:`, `media-src`, `worker-src blob:`, `manifest-src`, `default-src 'self'`): app real em janela oculta, 8 telas, com a CSP estreitada ao §4.12 e Trusted Types imposto, 0 violações dessas diretivas (`docs/frontend/trusted-types.md` §3.2 e §5, evidências em `docs/frontend/evidencias/O3-CORR-1/`). A edição do `csp.ts` é do lead-backend (pedido P-1). **Feito (ciclo 1, lead-backend, commit pendente):** CSP de produção com `default-src 'none'`, `font-src 'self'`, `media-src`/`worker-src`/`manifest-src 'none'` e Trusted Types **imposto** (`require-trusted-types-for 'script'; trusted-types default`); dev inalterado; o cabeçalho report-only continua igual. Teste `csp.test.ts`. Com o build novo o app carrega com 0 violações; o smoke da infra e o `csp.spec.ts` do QA precisam aceitar o bloqueio mais cedo pelo Trusted Types (a injeção de `<script>` por `textContent` agora lança `TypeError`, e o `eval` dá `EvalError` sem o evento `blocked: eval`): pedido em `docs/techlead/pedidos/O3-CORR-1-backend.md`. **SR-120 (idem):** política `default` de Trusted Types no `<head>` (`apps/web/src/lib/trusted-types/`, teste `default-policy.test.tsx`): relatórios por tela 120 → 0 nas 8 telas; o nome da diretiva é `trusted-types default` (não `escritorio-default`), e a decisão de impor está no §4 do mesmo documento. |
| SEC-032 telemetria | VERIFICADO | .3 |
| SEC-033 `__proto__` como nome | ABERTO (BAIXA) | .1 `engine-proto-names`. **Correção (ciclo 1, lead-design, `3c3f300`; linha escrita pelo lead-seguranca a pedido do dono):** `recipeFor` com `Object.hasOwn` e `TEAM_AGENTS`; teste `packages/brand-assets/src/pixel/recipes.test.ts` (caso SEC-033). A parte do lead-frontend (atlas sem teto, `office-engine`) não estava no ciclo 1 |
| CORR04-a/b/c (3 MEDIAS do `f94f955`) | VERIFICADO | .1, com vetores próprios nos dois motores, leitura 3 = `c515aec` |
| Pré-voo e controle (O2-BE-03d, adendo `fc4291f`) | ATENDIDO | .2 `poc-preflight` pelo handler real |
| Paridade TS × Rust | 322/323 | O único caso que diverge, `borda:surrogate_solto`, sai mais restritivo no Rust (só metadados) |

## 3. Decisões do CORR-04 levadas ao lead-seguranca

Sondagem do lead: `lead-seguranca/corr04-decisoes.mjs` e `.out.txt`, na 1.1.4.

1. **Descarte de casamento de regra sobre escalar na passada final: CONFIRMADA.**
   - Com o número no meio (`["password =",1,<v>]`) e sem ele (`["password =",<v>]`), o resultado é o mesmo. O descarte não abre nada que o controle feche.
   - O par chave/valor partido em elementos de array não é mascarado em nenhum dos dois casos. É limite de contexto do walker (informativo, sem cenário de atacante plausível: exige que o próprio conteúdo divida o segredo).
   - Falhar fechado nesse ponto só derrubaria eventos legítimos (`["$senha =",1,null]`).
2. **Segredo em número JSON nunca mascarado: NÃO aceito como lacuna silenciosa.**
   - Vira o **SEC-049 (BAIXA)**: `{"password": 12345678901234}` sai em claro, e `"12345678901234"` em string é mascarado.
   - A correção cabe no walker, que já trabalha sobre o objeto: número sob chave da lista do SR-058 → `"[REDACTED:segredo]"`, aceitando a troca de tipo, como já se faz com a falha fechada.
   - Aceitar o risco sem corrigir é decisão do **usuário**.

## 4. Achados novos

Detalhe completo (cenário, reprodução, correção e teste) nos `achados.md` das frentes. O ID provisório está entre parênteses.

### SEC-034 — Parser de Markdown do renderer é quadrático (COD-G01)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:N/I:N/A:H (5,5) | CWE-407
- Área responsável: lead-frontend
- Local: `apps/web/src/components/untrusted/markdown-parse.ts:89-103` (e `:181`, `:197`, `:212`, `:269`, `:271`)
- Cenário de exploração: um repositório malicioso, ou um conteúdo induzido no agente, entrega um `.md` ou um plano com `[`/`![` repetidos. O renderer trava por segundos a cada página de 64 KiB, e pausa, parada e cartões de permissão ficam sem resposta.
- Evidência: o lead reproduziu (`lead-seguranca/markdown-quadratic-repro.out.txt`): `[`×N com 64 KiB leva 6 968 ms e com 128 KiB passa do timeout de 20 s; o texto de controle de 128 KiB leva 9 ms.
- Correção recomendada:
  - pré-calcular os pares de colchetes com uma pilha;
  - trocar `slice(i)` + regex ancorada por regex sticky;
  - limitar as tentativas de link por bloco.
- Teste de regressão sugerido: `'['.repeat(65536)`, `'!['.repeat(32768)` e `'[a]('.repeat(16384)`, cada um em ≤ 100 ms.
- Status: ABERTO (viola o SR-109)
- Correção (ciclo 1, lead-frontend, commit pendente): `markdown-parse.ts` linear. Pares `[]`/`()` casados uma vez por texto com pilha (`scanPairs`); fechamentos de `*`/`**`/`_`/`__` listados uma vez e consumidos por cursor; busca de cerca de crases com memória da falha; autolink por regex sticky; corrida de espaços lida uma vez; cerca, título e delimitador de tabela viraram scanners escritos à mão (as regex voltavam em O(n²): `# a` + 64 KiB de espaços levava 5,9 s, cerca + texto + crase 1,8 s, linha de espaços na tabela 1,9 s); linhas em branco de um item de lista tomadas de uma vez; tabela limitada a 32 colunas e 5 000 células (uma tabela larga com linhas curtas estourava a memória). Pior caso medido nos 38 formatos hostis de 64 KiB: 28 ms (antes 0,9 a 8 s). Testes: `markdown-parse.performance.test.ts` (38 formatos, cada um ≤ 100 ms, e crescimento 4x ≤ 10x; falham no parser antigo, que também estoura a memória na tabela larga) e `markdown-parse.differential.test.ts` (125 000 comparações com documentos, trechos e linhas aleatórios: saída idêntica à do parser antigo, mantido em `src/test/legacy/` como oráculo).

### SEC-035 — Sete formas comuns de senha passam em claro, TS e Rust (COD-G05, resto do SEC-003)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N (5,5) | CWE-312
- Área responsável: lead-backend
- Local: `packages/core/redact/rules.json` 1.1.4
- Cenário de exploração: falha acidental. Comandos e arquivos comuns com senha (`sshpass -p`, `redis-cli -a`, `net use \\srv\share <senha>`, `.pgpass`, `<password type=…>`, `<entry key="db.password">`, YAML com âncora `&pw`) chegam ao spool, ao banco e à tela.
- Evidência: o lead reproduziu (`lead-seguranca/cod-g05-repro.out.txt`): 7/7 vazam e o controle `password=` não vaza. A paridade com o Rust está em `seguranca-codigo/raw/leitura2/sec003-variants.txt`.
- Correção recomendada: regras de catálogo com prefixo literal e quantificadores limitados (texto em COD-G05). Exige revisão do lead-seguranca e regressão no SR-072.
- Teste de regressão sugerido: as 7 formas em `regressao.jsonl` e nos vetores de conformidade.
- Status: ABERTO (SR-072 e REC-06 PARCIAL; o SR-058 continua ATENDIDO pelo critério literal)
- Correção (O3-CORR-1, lead-backend, commit pendente): catálogo **1.1.5** (`REDACT_VERSION 1.1.5+bdee269181d2`, `rules.json` SHA-256 `dfe35db406719068eb30cf69848696c11be87dea9867d874ae531a8d41f8353b`, 48 regras): `xml_element` aceita atributos; regras novas `xml_entry_key`, `yaml_anchor_value`, `cli_net_use`, `cli_redis_password` (literal `redis-cli` como contexto: a janela de argumentos deu polinomial no recheck), `cli_sshpass`, `pgpass_line` (contrato `docs/contratos/redact-regras.md` §6.8). Recheck 3 sementes `safe` nas 7; `redos.test.ts` e `fuzz.test.ts` verdes (core 838/838). Testes: `packages/core/src/redact/o3-corr1.test.ts` e `o3corr1_sec035_*` em `escritorio-redact/src/tests.rs` (falham na 1.1.4: TS com o `rules.json`/motor do HEAD, Rust no crate do HEAD em worktree), regressão `P-R038`–`P-R044`, `N-R007`–`N-R008` (SR-072), 31 vetores novos na conformidade (356; nenhuma saída antiga mudou). `cod-g05-repro.mjs` do lead: 7/7 sem vazamento. Comparador `redact-compare.mjs --build`: texto 544/544, evento 30/30 (o `surrogate_solto` segue fora, irrepresentável).

### SEC-036 — Filtro de switches de depuração ignora o prefixo `-`; falta `devtools-opened` (INF-G01, resto do SEC-011)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:H/I:H/A:N (5,6) | CWE-489, CWE-184
- Área responsável: lead-backend (autor: lead-infra)
- Local: `apps/desktop/src/main/debug-switches.ts:35`, `index.ts:109`, `security.ts:66`
- Cenário de exploração: um atalho alterado ou uma falsa instrução de suporte inicia o app com `-remote-debugging-port=9229`. O CDP fica disponível para outras contas da máquina.
- Evidência: o lead reproduziu (`lead-seguranca/inf-g01-repro.out.txt`): `-remote-debugging-port`, `-no-sandbox` e `-js-flags` dão `recusados []`. Falta a prova no binário empacotado (O4-QA-02).
- Correção recomendada:
  - aceitar os prefixos `--`, `-` e `/`;
  - conferir `app.commandLine.hasSwitch()`;
  - fechar o DevTools no `devtools-opened` quando o app estiver empacotado.
- Teste de regressão sugerido: em `debug-switches.test.ts`, o caso com hífen único; E2E empacotado na O4-QA-02.
- Status: ABERTO (SR-086 PARCIAL, EL-13 ALTA: **bloqueia**)
- Correção (O3-CORR-1, lead-backend, commit pendente): `debug-switches.ts` aceita `--`, `-` e `/`; `refusedSwitches` também consulta `app.commandLine.hasSwitch` (sem duplicar); `guardDevTools` fecha o DevTools no `devtools-opened` do app empacotado, chamado no `web-contents-created` do `index.ts` (o `security.ts` da infra, `227c23b`, não foi mexido). Testes: `debug-switches.test.ts` (`-remote-debugging-port`, `-no-sandbox`, `-js-flags`, `-Inspect`, `/no-sandbox`; `hasSwitch`; `guardDevTools` empacotado e não empacotado). Falta só a prova no empacotado (O4-QA-02).

### SEC-037 — `pnpm dev` aceita qualquer servidor na 3417 e liga o runtime real (INF-G02, resto do SEC-010)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:H/I:H/A:N (6,0) | CWE-346
- Área responsável: lead-infra (`apps/desktop/scripts/dev.ts:41-50`) e lead-backend (`apps/desktop/src/main/index.ts:171,181`)
- Cenário de exploração: só no app não empacotado. Outra conta, o WSL ou um contêiner ocupa `127.0.0.1:3417` antes do `next dev`. O Electron carrega a página do atacante com o preload e com o controle, os hooks e o SDK ligados.
- Evidência: inspeção (`dev.ts:46` não confere status, cabeçalho nem PID) e funções puras (`seguranca-infra-supplychain/casca/switches-puros.txt`). Não houve PoC com janela, por regra.
- Correção recomendada:
  - conferir que o PID dono da porta descende do `next dev` iniciado pela árvore do `pnpm dev`;
  - ligar o runtime em dev só com uma flag explícita.
- Teste de regressão sugerido: servidor falso na 3417 → saída ≠ 0 e o Electron não sobe.
- Status: ABERTO (SR-080 PARCIAL, SC-13 CRITICA: **bloqueia**)
- Correção (O3-CORR-1, lead-backend, commit pendente): a parte do backend: com o renderer de dev, o runtime real (controle, hooks, SDK, ingestão, IPC) só sobe com `ESCRITORIO_DEV_RUNTIME=1` (`apps/desktop/src/main/dev-runtime.ts`, chamado no `whenReady` do `index.ts`; modo de produção não muda). Teste `dev-runtime.test.ts`. Variável no `.env.example`; catálogo em `docs/infra/env.md` pedido à infra (`docs/techlead/pedidos/O3-CORR-1-backend.md`).
- Correção (ciclo 1, lead-infra, commit pendente): o `dev.ts` confere pelo PID, antes de abrir e de reabrir o Electron, que todo processo que escuta na 3417 é um `node` rodando o servidor do Next e descendente da mesma árvore `pnpm dev` (ancestral comum `turbo`/`pnpm`/`node`, nunca o terminal); senão aborta com `servidor de dev não reconhecido` (saída 1, Electron não sobe). Código `apps/desktop/scripts/lib/port-owner.ts`; teste `apps/desktop/src/main/port-owner.test.ts` (16 casos: tabelas de processo, servidor falso, e 3 com o sistema real). Validado com um `next dev` real: aceito. **Falta o lead-backend:** flag explícita para o runtime real em dev (`index.ts:171,181`).

### SEC-038 — `stage:hooks` não confere o `REDACT_VERSION`; o hook preparado é 1.1.0 (INF-G03)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:H/I:N/A:N (4,7) | CWE-1329
- Área responsável: lead-infra
- Local: `apps/desktop/scripts/lib/stage-hooks.ts`; artefato `apps/desktop/release/resources/hooks/escritorio-hook.exe`
- Cenário de exploração: um build acidental empacota um hook com catálogo anterior às correções do SEC-004b e do CORR-04. O manifesto confere com os hashes mesmo assim, então nada acusa.
- Evidência: o lead reproduziu (`lead-seguranca/inf-g03-repro.out.txt`): o exe preparado declara `1.1.0+5b6167a21da1`, e o catálogo vigente é o `1.1.4+59cfe1372587`.
- Correção recomendada: o `stage:hooks` e o `dist` da O4 rodam `escritorio-hook.exe version`, comparam com o `REDACT_VERSION` do `rules.json` e exigem `rules_source: core`. Antes da O4, refazer o stage com o hook 1.1.4.
- Teste de regressão sugerido: um exe falso com 1.1.0 diante do catálogo 1.1.4 → `StageHooksError`.
- Status: ABERTO (SR-138 NAO_ATENDIDO, G-RX-13)
- Correção (O3-CORR-1, lead-backend, commit pendente): catálogo 1.1.5 fechado; `build:native` (sem `test-args`), `make-manifest` (0.1.0) e `stage:hooks` refeitos: `release/resources/hooks/escritorio-hook.exe` declara `1.1.5+bdee269181d2`, `rules_source: core`, manifesto conferido (hook `be4cdadfc228372978bde7737a5be1920b3be88c57a492e95c6b2f671047daa2`, ctl `96666e6e3a2bfcc6287f480d1d1a6256529ae47deaaf6518fc03bfe0f368982c`).
- Correção (ciclo 1, lead-infra, commit pendente): `stage:hooks` roda `escritorio-hook.exe version` e exige o `REDACT_VERSION` do `@escritorio/core/redact` e `rules_source: core`, no `target/release` e na cópia preparada (`REDACT_VERSION_MISMATCH` / `HOOK_VERSION_UNREADABLE`, com o comando de rebuild). Teste `apps/desktop/src/main/stage-hooks.test.ts` (exe 1.1.0 diante de 1.1.4 → erro, nada preparado). Contra os artefatos reais: o hook de `release/resources/hooks` é 1.1.0 e seria recusado. **Pendente:** refazer build:native, make-manifest e stage:hooks quando o catálogo 1.1.5 do lead-backend fechar (o `rules.json` está em mudança).

### SEC-039 — `JsonObjectSchema` sem limite de profundidade e tamanho; `ReplaySnapshot.state` sem schema (AUT-G01, resto do SEC-022)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:N/I:N/A:L (2,5) | CWE-674, CWE-770
- Área responsável: lead-backend
- Local: `packages/contracts/src/json.ts:83`, `packages/contracts/src/ipc.ts:241`
- Cenário de exploração: um consumidor novo valida sem passar antes pelo `toSafeJson` e recebe `RangeError` em vez de erro de validação.
- Evidência: `seguranca-auth-dados/poc-sec022.out.txt`
- Correção recomendada: `BoundedJsonSchema` construído sobre o `toSafeJson`.
- Teste de regressão sugerido: profundidade 1 000 → `success:false` sem exceção.
- Status: ABERTO (SR-075 PARCIAL)
- Correção (O3-CORR-1, lead-backend, commit pendente): `packages/contracts/src/json.ts`: `jsonBoundsViolation` (iterativo: profundidade ≤ 64, ≤ 1 000 000 nós, ≤ 16 Mi unidades de string) roda antes do `z.json()`; `JsonObjectSchema` e o novo `JsonValueSchema` são limitados; `ReplaySnapshot.state` deixa de ser `z.unknown()` e passa a `JsonValueSchema`. Teste `packages/contracts/src/json-bounds.test.ts` (profundidade 1 000 e 20 000 → `success:false` sem exceção; nós; tamanho; não-JSON; snapshot). Contratos 557/557.

### SEC-040 — `PRAGMA trusted_schema` ligado em toda conexão (COD-G02)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:L/A:L (3,6) | CWE-1188
- Área responsável: lead-dados
- Local: `packages/db/src/client.ts:66-85` (o lead confirmou: 0 ocorrências de `trusted_schema`)
- Cenário de exploração: um banco preparado traz trigger ou view com `fts3_tokenizer`/`fts5`. O `load_extension` está bloqueado, então não há RCE hoje.
- Evidência: `seguranca-codigo/raw/sr124-pragma.txt`
- Correção recomendada: `sqlite.pragma('trusted_schema = OFF')` na abertura.
- Teste de regressão sugerido: `pragma('trusted_schema') === 0`.
- Status: ABERTO (SR-124 NAO_ATENDIDO, DB-03/DB-09 ALTA: **bloqueia**)
- Correção (O3-CORR-1, commit pendente): `packages/db/src/client.ts` roda `PRAGMA trusted_schema = OFF` em toda conexão (escrita, leitura e `:memory:`). Testes em `packages/db/src/hardening.test.ts`: `every connection (memory, file, read-only) runs with trusted_schema = 0` (falha com o pragma em `ON`), varredura de `sql.raw`/`loadExtension` nos fontes e corpus de injeção em `tool`/`target`/`payload`.

### SEC-041 — `ingestBatch` aceita `NormalizedEvent` cru (COD-G03)
- Severidade: BAIXA — CVSS 2,5 | CWE-693
- Área responsável: lead-dados, com o lead-backend
- Local: `packages/db/src/ingest/ingest-batch.ts:493-495`
- Cenário de exploração: falha acidental. Um chamador novo que esqueça o redact grava texto cru, e o tipo exigido pelo SR-129 não pega.
- Evidência: inspeção. A varredura de canários deu 0 hoje.
- Correção recomendada: `readonly RedactedEvent[]` e `isRedacted` com falha fechada.
- Teste de regressão sugerido: `@ts-expect-error` com o evento cru.
- Status: ABERTO (SR-129 e SR-051, RX-24 ALTA: **bloqueia**)
- Correção (O3-CORR-1, lead-backend, commit pendente): a parte do backend: `maskEvent`, `LineOutcome`, `SubmitOutcome`, `Item` e o lote do engine tipados `RedactedEvent`; `NOT_REDACTED` separa o evento do lote sem repetir (contador `event_not_redacted`); teste do REC-23 com `trustRedacted(old, 'fixture')`. `IngestedBatch.events` e `pushEvents` (IPC) passam a `RedactedEvent` (SR-051), com `trustRedacted(e, 'store')` na volta do worker; `@ts-expect-error` com evento cru em `ipc/push.test.ts`. Typecheck do desktop verde; desktop 1 693/1 693.
- Correção (O3-CORR-1, commit pendente): `ingestBatch` recebe `readonly RedactedEvent[]` (`@escritorio/core`) e recusa em tempo de execução, antes de escrever, qualquer evento que `isRedacted` não reconheça (`IngestError` `NOT_REDACTED`, mensagem só com o índice). Testes em `hardening.test.ts` (`SR-129`): `@ts-expect-error` com o evento cru, evento forçado por cast, cópia por spread e mensagem sem conteúdo. Depende do lead-backend ajustar os tipos do engine (pedido `docs/techlead/pedidos/O3-CORR-1-dados.md`).

### SEC-042 — Tripwire de segredos nos adaptadores do renderer ausente (COD-G04)
- Severidade: BAIXA — CVSS 2,5 | CWE-693
- Área responsável: lead-frontend
- Local: `apps/web/src/lib/ipc/*.ts`, `apps/web/src/lib/fixtures/*.ts`
- Cenário de exploração: uma regressão do mascaramento no main chega ao renderer sem nenhum alarme em dev e teste.
- Evidência: `rg detectSecrets|tripwire` = 0.
- Correção recomendada: `detectSecrets` só em dev e teste, com erro que leva a regra e o caminho, sem o valor.
- Teste de regressão sugerido: o do SR-116.
- Status: ABERTO (SR-116, RX-16 ALTA: **bloqueia**)
- Correção (O3-CORR-1, lead-backend, commit pendente): `detectSecrets(text)` exportado por `@escritorio/core/redact` (pedido P-2 do lead-frontend): só ids de regra, ordenados, nunca o texto; redactor próprio criado na primeira chamada, sem mexer nos contadores do padrão. Teste em `packages/core/src/redact/o3-corr1.test.ts`.
- Correção (ciclo 1, lead-frontend, commit pendente): tripwire em `apps/web/src/lib/ipc/secret-tripwire.ts` (+ `secret-detector.ts`), ligado na API do preload (`createDefaultApi`) e no adaptador de fixtures (`createFixtureApi`) em `NODE_ENV !== 'production'`, desligado em todo build (`NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1` liga no build do E2E, pedido P-3). Toda string e toda chave de resposta e de push passa pela detecção do motor de redact; o achado lança `SecretTripwireError` com a regra e o caminho do campo, nunca o valor, e o push com segredo não é entregue. Fora do bundle de produção (conferido: nenhum chunk do `out/` traz as regras nem a mensagem). Rodando sobre as fixtures ele achou um marcador inválido (`[REDACTED:generic-api-key]`, com hífen) em `hosted-script.ts`, já corrigido. Testes: `secret-tripwire.test.ts` (11; positivo cru dispara, mensagem/stack sem o valor, chave-segredo, profundidade, push, produção = identidade) e as fixtures inteiras passando por ele em toda a suíte (940+ testes). Limite: o `detectSecrets` de `@escritorio/core` não existe (pedido P-2); a detecção é "o motor mudaria o texto".

### SEC-043 — Salvamento de metadados do ingestor promove uma chave aninhada forjada a `agent_id` (COD-G06, variante do SEC-007)
- Severidade: BAIXA — CVSS 2,5 | CWE-20
- Área responsável: lead-backend
- Local: `apps/desktop/src/main/ingest/pipeline.ts:74-86,116-120`
- Cenário de exploração: uma linha com mais de 8 MiB e a chave `x"agent_id` aninhada atribui o evento a um subagente inexistente. O controle não é afetado.
- Evidência: `seguranca-codigo/poc/ingest-salvage-forge.out.txt`
- Correção recomendada: tokenizar só o nível 1, como o Rust (`spool.rs:44`).
- Teste de regressão sugerido: `metadataOnlyLine` com a chave aninhada → sem `agent_id`.
- Status: ABERTO (SR-064)
- Correção (O3-CORR-1, lead-backend, commit pendente): `metadataOnlyLine` lê os ids só dos pares `"chave":"valor"` de nível 1 do `payload` na cabeça (gêmeo do `meta_from_prefix` do Rust) e nunca da cauda; valor aninhado é pulado inteiro. Teste `units.test.ts` (`SEC-043: a nested key that ends in "agent_id" never becomes the agent_id…`). Reprodução do PoC: HEAD `agent_id: a0123456789abcdef` promovido; agora ausente. Efeito aceito: `tool_use_id`/`tool_name` depois de um valor enorme ficam ausentes, como no hook Rust.

### SEC-044 — `assumeRedacted` exportado pela entrada principal do core e não proibido no lint do web (COD-G07, resto do SEC-009)
- Severidade: BAIXA — CVSS 2,5 | CWE-693
- Área responsável: lead-backend (`packages/core/src/ports.ts:29`) e lead-frontend (`apps/web/eslint.config.mjs`)
- Cenário de exploração: falha acidental. Um componente importa `assumeRedacted`, e o lint passa.
- Evidência: `rg`, que mostra só usos em teste e bench.
- Correção recomendada: mover para `/trusted` ou para os utilitários de teste; restringir no lint.
- Teste de regressão sugerido: a entrada principal não exporta `assumeRedacted`.
- Status: ABERTO (SR-051, SR-066)
- Correção (O3-CORR-1, lead-backend, commit pendente): a parte do core: `assumeRedacted` saiu de `ports.ts` e da entrada principal; vive só em `@escritorio/core/trusted`. Teste `redacted.test.ts` (a entrada principal não exporta `assumeRedacted`). O lint do web (lead-frontend) já proíbe o import. Pedido ao lead-qa: `tests/perf/scripts/reduce-scene.mjs` importa de `ports.ts`.
- Correção (ciclo 1, lead-frontend, lado do web, commit pendente): `apps/web/eslint.trust-boundary.mjs` proíbe importar `assumeRedacted` de `@escritorio/core` em qualquer arquivo de `apps/web/src`, testes incluídos (hoje 0 usos), e mantém `trustRedacted` restrito à store da cena, às fixtures e aos testes. Teste `apps/web/src/test/trust-boundary-lint.test.ts` (3). Falta o lado do lead-backend (mover o export, `ports.ts:29`).

### SEC-045 — `packages/db`: falta teto de payload, aviso de disco, `quick_check`/backup na abertura e trilha só de inserção (COD-G08)
- Severidade: BAIXA — CVSS 3,1 | CWE-400, CWE-754
- Área responsável: lead-dados, com o lead-backend na chamada de abertura
- Local: `payload-codec.ts:29`, `quality/integrity.ts:217` (sem chamador), `migrate.ts`, `0001_init/up.sql`
- Cenário de exploração: falha acidental, como disco cheio ou banco corrompido aberto sem verificação.
- Evidência: inspeção.
- Correção recomendada: a dos SR-126, SR-127 e SR-128.
- Teste de regressão sugerido: os testes da coluna "Verificação" desses SR.
- Status: ABERTO (ameaças MEDIA e BAIXA: não bloqueia)
- Correção (O3-CORR-1, lead-backend, commit pendente): a chamada no main: o engine lê `diskSpaceLevel` (a cada 30 s) e grava com `metadataOnly` quando `critical`, mostrando `disk_low`/`disk_critical` em `lastErrorCode` sem parar a ingestão; `INTEGRITY_CHECK_FAILED` vira `db_integrity_failed` (modo de recuperação: não reabre, arquivo intacto); backup verificado antes das migrations do app (`migrationsDir`), `BACKUP_FAILED` → `db_backup_failed` com backoff. Testes em `engine.test.ts`: `SR-126`, `SR-127` (banco danificado; backup antes de migration pendente).
- Correção (O3-CORR-1, commit pendente): SR-126: teto de 1 MiB no payload gravado (marcador `_truncated` + `original_bytes`), `diskSpaceLevel` (`ok`/`low` < 2 GiB/`critical` < 500 MiB) e `ingestBatch({ metadataOnly })`. SR-127: `quick_check` na abertura (`INTEGRITY_CHECK_FAILED`, arquivo intacto) e backup verificado antes de migration (máx. 3; `BACKUP_FAILED`), removido por `deleteProject`. SR-128: migration `0002_audit_append_only` (triggers; `UPDATE` e `DELETE` direto de `user_actions` falham). Testes: blocos `SR-126`, `SR-127` e `SR-128` de `hardening.test.ts`. Falta o main chamar `diskSpaceLevel` e tratar os erros novos (pedido ao lead-backend). Revisão do a249877: `reprocessRedaction` passou a remover os `.bak-v*` depois de mudar algo (teste `reprocessRedaction removes the backups that keep the old text`); `backup.ts` documenta que todo caminho de expurgo deve tratar os backups.

### SEC-046 — Estado de sessão hospedada aceita evento de spool (COD-G09)
- Severidade: BAIXA — CVSS 2,5 | CWE-345
- Área responsável: lead-dados
- Local: `packages/db/src/ingest/ingest-batch.ts:343-347`
- Cenário de exploração: uma linha de spool que cita o `session_id` de uma sessão hospedada muda o status exibido. O impacto fica só na exibição.
- Evidência: inspeção.
- Correção recomendada: em sessão hospedada, só `source ∈ {sdk, app}` muda estado; o restante fica marcado `unconfirmed`.
- Teste de regressão sugerido: o do SR-049.
- Status: ABERTO (SR-049)
- Correção (O3-CORR-1, commit pendente): `ingestBatch` só deixa `sdk`/`app` mudarem o `status` de uma sessão hospedada (já era ou virou no lote), em qualquer ordem; o evento de spool é gravado com sua `source`, que é a marca de não confirmado. Testes: bloco `SR-049` de `hardening.test.ts`. Revisão do a249877: o status confiável era comparado com `last_event_ms`, que uma fonte não confiável empurra para o futuro. Agora a comparação usa `sessions.status_ms` (migration reversível `0003_session_status_ms`, só status de sdk/app a move); teste `an untrusted source with a ts in the future cannot freeze the status of a hosted session`.

### SEC-047 — `verifyDepsBeforeRun` não validado no gate de supply chain (INF-G04)
- Severidade: BAIXA — CVSS 3,4 | CWE-1188
- Área responsável: lead-infra
- Local: `scripts/verify-supply-chain.mjs:98`, `:1385`
- Cenário de exploração: um PR troca `warn` por `install`, e a partir daí um install implícito roda fora da trava.
- Evidência: `gate-bypass/resultados-v2.json` N01 e N18.
- Correção recomendada: aceitar só os valores `warn`, `error` e `false`, no modo estático, no `--effective` e no `checkEnv`.
- Teste de regressão sugerido: `install` → FAIL.
- Status: ABERTO
- Correção (ciclo 1, lead-infra, commit pendente): `verifyDepsBeforeRun` ∈ {`warn`, `error`, `false`} no estático (ausente também falha), no `--effective`, em `pnpm_config_verify_deps_before_run` e no campo `pnpm` do `package.json`. Testes em `scripts/verify-supply-chain.test.mjs` (`SEC-047: …`, 4 casos); o gate antigo aceitava `install`. Os dois `pnpm-workspace.yaml` de `tests/fixtures/spike` ganharam `verifyDepsBeforeRun: warn`.

### SEC-048 — A varredura de configuração aninhada pula pastas com nome normalizado `node_modules` (INF-G05)
- Severidade: BAIXA — CVSS 3,6 | CWE-436
- Área responsável: lead-infra
- Local: `scripts/verify-supply-chain.mjs:722-724`
- Cenário de exploração: `packages/Node_Modules/pnpm-workspace.yaml` passa no modo estático. O `--effective` do `pnpm verify` pega.
- Evidência: `gate-bypass/resultados-v2.json` N10 e N11.
- Correção recomendada: pular só o nome literal.
- Teste de regressão sugerido: o modo estático reprova `packages/Node_Modules`.
- Status: ABERTO
- Correção (ciclo 1, lead-infra, commit pendente): a varredura pula só as pastas de nome literal `node_modules` e `.git`. Teste `SEC-048: Node_Modules (grafia diferente) e largura total…` (4 pastas) em `scripts/verify-supply-chain.test.mjs`; verificado que o gate antigo passava.

### SEC-049 — Segredo em número JSON sob chave sensível nunca é mascarado (lead-seguranca, decisão 2 do CORR-04)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N (2,5) | CWE-312
- Área responsável: lead-backend (walker, TS e Rust com paridade)
- Local: `packages/core/src/redact/walker.ts` e `packages/hooks/native/crates/escritorio-redact/src/walker.rs`. O walker só mascara strings.
- Cenário de exploração: falha acidental. Uma ferramenta ou o modelo emite `{"password": 12345678901234}` ou `{"pin": …}` numérico. O valor vai em claro para o spool, o banco e a tela, enquanto a mesma senha em string é mascarada. Senhas e PINs numéricos são minoria, por isso a nota é BAIXA.
- Evidência: `lead-seguranca/corr04-decisoes.out.txt` (B1 vaza, B2 mascara, B3 `pin: 4821` intacto).
- Correção recomendada: no walker, um número sob chave da lista do SR-058 (opcionalmente só a partir de 4 dígitos) vira `"[REDACTED:segredo]"`. A troca de tipo é aceitável no payload de exibição e armazenamento. O vetor entra na conformidade.
- Teste de regressão sugerido: `{"password":12345678901234}` → `{"password":"[REDACTED:segredo]"}` nos dois motores.
- Status: ABERTO (aceitar sem corrigir: decisão do usuário)
- Correção (O3-CORR-1, lead-backend, commit pendente): walker TS (`maskNumberUnderKey`) e Rust (`mask_number`): número ≥ 1000 sob chave que passa o pré-filtro é examinado como `"chave":"<dígitos>"` e vira a string mascarada quando muda (`{"password":12345678901234}` → `{"password":"[REDACTED:segredo]"}`); contadores (`input_tokens`, `max_tokens`), números pequenos, arrays e chaves sem literal ficam números. Testes: `o3-corr1.test.ts`, `o3corr1_sec049_*` (Rust), regressão `P-R045` (comparada em modo evento). `corr04-decisoes.mjs` do lead: B1 agora mascarado; B3 (`pin`) continua intacto, porque `pin` não é palavra-chave do SR-058 nem em string.

### SEC-050 — Falta o teste de corrida de 10 min do SR-048 (HK-06)
- Severidade: BAIXA — CVSS 2,5 | CWE-362 (verificação ausente; o comportamento de limpeza tem teste verde, `engine.test.ts:388`)
- Área responsável: lead-backend
- Local: `apps/desktop/src/main/ingest/**` (não existe teste de integração de corrida)
- Cenário de exploração: uma corrida entre a limpeza do spool e o append do hook perde eventos sem ninguém perceber.
- Evidência: inspeção (`seguranca-codigo/achados.md` §4, SR-048).
- Correção recomendada: integração com 10 000 eventos em 10 min, com limpeza concorrente e 0 perdas.
- Teste de regressão sugerido: o próprio teste.
- Status: ABERTO (SR-048 PARCIAL, HK-06 ALTA: **bloqueia**)
- Correção (O3-CORR-1, lead-backend, commit pendente): `apps/desktop/src/main/ingest/race.test.ts` + `race-writer.fixture.ts`: escritor em outro processo, em rajadas com pausas em volta do limiar, limpeza a cada 1 s. Rodada do gate (`ESCRITORIO_RACE_MS=600000 ESCRITORIO_RACE_EVENTS=10000`): **10 000 eventos em 600 s, 0 perdidos, 0 duplicados, 265 arquivos aposentados e apagados**, spool vazio depois do limiar + carência. No `pnpm test` roda a versão de 20 s (1 000 eventos).

## 5. Requisitos que bloqueiam (§7.1 item 2), por dono

| Dono | SR (ameaça) | Como fecha |
|---|---|---|
| lead-backend | SR-051 (RX-24), SR-048 (HK-06), SR-079 (EL-01, SEC-028), SR-086 (EL-13, SEC-036) | SEC-041, SEC-044, SEC-050, SEC-028, SEC-036 |
| lead-dados | SR-124 (DB-09), SR-129 (RX-24) | SEC-040, SEC-041 |
| lead-frontend | SR-116 (RX-16), SR-120 (EL-12, SEC-027: `trusted-types escritorio-default`, ou decisão registrada de manter report-only) | SEC-042, SEC-027 |
| lead-infra | SR-080 (SC-13, SEC-037), SR-144 (SC-01: o `verify` não roda `install --frozen-lockfile`), SR-148 (SC-08, SEC-031: `verify:security`) | SEC-037, SEC-031 e o script |
| lead-qa (E2E com janela) | SR-105, SR-107, SR-108, SR-154 (RD CRITICA), SR-119 (EL-10), parte DOM do SR-162/163 | Suítes XSS, Trojan Source, `.svg` e canário DOM na O3-QA-01. A varredura equivalente fora da janela (hook real → spool → banco → IPC) deu **0 ocorrências em 7 locais** e é aceita pelo lead para a parte de pipeline do SR-162 |

## 6. Requisitos (resumo das três matrizes)

| Frente | ATENDIDO | PARCIAL | NAO_ATENDIDO | NAO_VERIFICADO | NAO_APLICAVEL | OBSOLETO_ADR-009 |
|---|---|---|---|---|---|---|
| .1 código, dados, renderer, redact (91 SR) | 57 | 13 | 7 | 9 | 3 | 2 |
| .2 controle, IPC, SDK, chave, notificações (51 itens: SR-024..040, 073..078, 090..103, 5 REC, SR-165..173) | 42 | 2 | 0 | 0¹ | 0 | 7 (6 com o substituto ATENDIDO, SR-027 sem guardião) |
| .3 casca, supply chain, build (38 linhas) | 16 | 11 | 2 | 9 linhas / 14 SR (todos só na O4) | 0 | 0 |

¹ SR-165 (SR-NEW-01) está PARCIAL na O3 e NAO_VERIFICADO na O4 (fuses).

## 7. Ferramentas

| Ferramenta | Resultado |
|---|---|
| Semgrep 1.182.1 (offline) com `semgrep-escritorio.yml` + packs em cache | SARIF válido, **346 resultados conferidos pelo lead**, 100 % triados: 334 FP justificados, 2 confirmam achados manuais (SEC-040, SEC-033). Fixtures 17/17 |
| Semgrep com `semgrep-electron.yml` | 21 resultados (conferidos), 0 achados; fixtures 21/21 |
| Electronegativity 1.10.3 (offline) | 5 itens, todos FP justificados |
| detect-secrets 1.5.0 (árvore e histórico `de41625..c515aec`) | 0 segredos reais |
| `pnpm audit` completo / `--prod` | 1 BAIXA só de dev (`deepmerge`) / 0 |
| Gate supply chain + harness B01..B40 e N01..N38 | estático 33/33, `--effective` 34/34, testes do dono 152/152 |
| cargo test (ctl, hook-common, redact) | verdes (56 no controle; o crate do redact 34+10+1+1+2) |
| PoCs do controle (SEC-007, 008, impostor, SEC-020) | executadas contra o binário real |
| **Não rodaram (ausentes, proibido baixar):** gitleaks, OSV-Scanner, Syft, Trivy, Checkov, CodeQL, `cargo audit`; skill `supply-chain-risk-auditor` (precisa de rede) | Compensação: detect-secrets + regex do SR-057, `pnpm audit`, revisão manual do `Cargo.lock`, fichas SR-147. `gitleaks.toml` e `osv-scanner.toml` prontos e **não validados** |
| **Testes com janela (casca, CSP efetiva, navegação, permissões, egress, 2ª instância):** não rodaram | Instrução do usuário de não abrir janelas. Ficam para a O3-QA-01 (specs `tests/e2e/specs/security/*`) e a O4-QA-02 |

## 8. Riscos que dependem do usuário
- **RR-23** (SEC-004b): marcador que corta um token abaixo do mínimo da regra. É BAIXA e foi decidido pelo techlead em modo autônomo; falta o aceite do usuário.
- **SEC-049**: corrigir (recomendado) ou aceitar.
- MEDIA e BAIXA que não forem corrigidos antes da entrega também precisam do aceite do usuário (PROTOCOLO §8).

## 9. Reverificação do ciclo 1 (O3-SE-02-R1) — 2026-10-28

| Campo | Valor |
|---|---|
| Tarefa | Reverificação pedida pelo techlead (PROTOCOLO §8, passo 4), só dos itens corrigidos. Briefings `docs/seguranca/briefings/O3-SE-02-R1.{0,1,2,3}-*.md` |
| Código revisado | `f921b0f` (commits do ciclo 1: `3c3f300`, `a249877`, `33f1938`, `227c23b`, `ec6cbcb`, `f921b0f`). Durante a rodada outros leads comitaram até `dd3a439` (`4dac658` smoke, `0ea9c99` select nativo, `a9ea4ba`/`68c5999` QA, `dd3a439` infra) sem tocar nos caminhos reverificados (conferido pelos três subs com `git diff`); a árvore suja de outros leads (ciclo 2 em andamento) **não** foi revisada |
| Redact | `REDACT_VERSION 1.1.5+bdee269181d2`, TS = Rust; `rules.json` 1.1.5, 48 regras, SHA-256 `dfe35db406719068eb30cf69848696c11be87dea9867d874ae531a8d41f8353b`; hook preparado em `release/resources/hooks` = 1.1.5, `rules_source: core`, hashes iguais ao manifesto |
| Evidências | `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02-reverif-1/{seguranca-codigo,seguranca-auth-dados,seguranca-infra-supplychain,lead-seguranca}/` |
| Janelas | nenhuma (instrução do techlead): sem Electron, nem oculto. Tudo por testes, funções puras, artefatos existentes e PowerShell oculto |
| Segredos reais | **nenhum** (detect-secrets na árvore e no diff `c515aec..4dac658`, regex do SR-057, artefatos e evidências) |

### 9.1 Veredito

**GATE: REPROVADO** (ciclo 1 reverificado) — só pelo §7.1 item 2. **0 CRITICA e 0 ALTA abertos.**

- Requisitos de ameaça CRITICA/ALTA ainda fora de ATENDIDO **por falta de código/teste** (não por janela):
  - **SR-051** e **SR-129** (RX-24 ALTA): a barreira de tipo `Redacted*` está completa só em `ingestBatch` e `pushEvents`. `saveSnapshot`, `registerSession`, `setSessionLiveState`, `reprocessRedaction`, `push('onEvents')`/`pushUntrusted('onEvents')` compilam com valor cru, e `redactText` devolve `string` (o SR-051 pede `RedactedString`). → **SEC-054** (lead-dados + lead-backend).
  - **SR-079** (EL-01 CRITICA): a guarda confere só 10 das 15 linhas da tabela do §4.12, aceita chave extra, e não existe o "snapshot das preferências da fábrica" do critério. Os valores atuais estão certos. → **SEC-055** (lead-backend).
  - As três correções são pequenas (tipos, allowlist e um teste de snapshot), sem mudança de comportamento.
- Tudo o mais que bloqueava no gate original está **ATENDIDO**: SR-048, SR-049, SR-080, SR-086 (pré-O4), SR-116 (unit), SR-120, SR-124, SR-126, SR-127, SR-128, SR-144, SR-148 (sem o OSV).

### 9.2 O que passa se os itens que dependem do usuário forem aceitos como risco temporário

Os itens abaixo **não reprovam** nesta reverificação (instrução do techlead) e ficam PENDENTE_USUARIO:
- E2E com janela: SR-105, SR-107, SR-108, SR-119, SR-154, a parte DOM do SR-162/163, e as partes E2E de SR-079 (`typeof process`/`require`, janela `sandbox:false` destruída), SR-080 (6 vetores de navegação), SR-116 (0 disparos do tripwire), SR-120 (recontagem por tela com o TT imposto) e, de ameaças MEDIA, SR-082, SR-083 e SR-085.
- Ferramentas com download: gitleaks (árvore e histórico, §7.1 item 7), OSV-Scanner (SR-148), Syft, Trivy, `cargo audit` (e CodeQL). Compensação registrada: detect-secrets + regex do SR-057, `pnpm audit` completo e `--prod`, revisão manual do `Cargo.lock`.

**Se o usuário aceitar esses itens como risco temporário:** os SR ligados a ameaças CRITICA/ALTA que dependem só deles (SR-105, 107, 108, 119, 154, 162/163 DOM, a parte E2E de SR-080, SR-116 e SR-120, e o OSV do SR-148) deixam de bloquear, e o gate passa a depender **só** do SEC-054 (SR-051, SR-129) e do SEC-055 (SR-079). Com esses dois corrigidos e verificados, o gate fica **APROVADO_COM_RESSALVAS**: 0 CRITICA/ALTA, as MEDIA e BAIXA da §9.4 corrigidas ou aceitas pelo usuário, e os itens acima como pendência com prazo (O3-QA-01 com janela autorizada; instalação das ferramentas). **Sem** esse aceite, o gate só aprova depois de rodar os E2E com janela e as ferramentas.

### 9.3 Status dos SEC reverificados

| SEC | Status | Evidência (frente) |
|---|---|---|
| SEC-003 (→ SEC-035) | CORRIGIDO_PARCIAL → **SEC-052** | .1: as 7 formas e as 30 variantes antigas não vazam (TS e Rust); variantes comuns ainda vazam |
| SEC-009 (→ SEC-044) | VERIFICADO | .1 (o resto da barreira de tipo está no SEC-054) |
| SEC-010 (→ SEC-037) | CORRIGIDO_PARCIAL → **SEC-058** (BAIXA) | .3 |
| SEC-011 (→ SEC-036) | CORRIGIDO_PARCIAL → **SEC-053** (MEDIA) | .3 |
| SEC-022 (→ SEC-039) | VERIFICADO | .2 |
| SEC-025 | VERIFICADO | .3 `security.test.ts`, `request-policy.test.ts` |
| SEC-026 | VERIFICADO | .3 corpus do gate (122) + 32 variantes, 0 leituras fora da raiz (espião de `fs` corrigido; errata do gate) |
| SEC-027 | VERIFICADO | .3 CSP efetiva = §4.12, diretiva a diretiva (`style-src-attr` mais estrito; nome `default` registrado no threat model v1.2) |
| SEC-028 | CORRIGIDO_PARCIAL → **SEC-055** (BAIXA, bloqueia via SR-079) | .3 `casca/webprefs-r1.txt` |
| SEC-030 | VERIFICADO (build de release); o renderer dentro do ASAR segue no SR-135 (O4-QA-02) | .3 0 `.map`, 0 `sourceMappingURL`, 0 `3417`, sem CSP de dev no `dist` |
| SEC-031 | VERIFICADO (`verify:security`, audit completo, negativos); OSV PENDENTE_USUARIO; Electron 45.1.0 só a partir de 2026-10-30 (SR-151, O4) | .3 `deps/` |
| SEC-033 | CORRIGIDO_PARCIAL → **SEC-057** (BAIXA) | .1: a parte do design está fechada; o atlas sem teto ainda reproduz |
| SEC-034 | CORRIGIDO_PARCIAL → **SEC-051** (MEDIA) | .1 + **reproduzido pelo lead** (`lead-seguranca/cod-r1-01-markdown.out.txt`) |
| SEC-035 | CORRIGIDO_PARCIAL → **SEC-052** (MEDIA) | .1 + **reproduzido pelo lead** (`lead-seguranca/cod-r1-02-repro.out.txt`: 8/8 variantes vazam no TS, os 2 controles não) |
| SEC-036 | CORRIGIDO_PARCIAL → **SEC-053** (MEDIA) | .3 `casca/switches-r1.txt`; o repro do gate não reproduz mais |
| SEC-037 | CORRIGIDO_PARCIAL → **SEC-058** (BAIXA) | .3 `dev-port/poc-port-owner.txt` (servidores falsos na 3417, 4 recusas e 1 aceite corretos) + .2 (`dev-runtime`) |
| SEC-038 | VERIFICADO | .3 hook, core e bundle do main em `1.1.5+bdee269181d2`; `stage-hooks.test.ts` |
| SEC-039 | VERIFICADO (endurecimento → **SEC-060**, BAIXA) | .2 PoC original e 28 variantes, cada uma com timeout |
| SEC-040 | VERIFICADO | .1 `trusted_schema 0` em escrita, leitura, `:memory:`; esquema hostil recusado (a conexão de verificação do backup fica com 1: informativo, sem cenário) |
| SEC-041 | VERIFICADO em `ingestBatch`/`pushEvents` (resto → **SEC-054**) | .1 + **typecheck reproduzido pelo lead** (`lead-seguranca/sr051-sr129-typecheck.out.txt`: `tsc exit=0` com 6 chamadas cruas) |
| SEC-042 | VERIFICADO (unit; E2E PENDENTE_USUARIO) | .1 canário 7/7, mensagem e stack sem o valor, fora do `out/` |
| SEC-043 | VERIFICADO | .1 PoC original + 13 variantes |
| SEC-044 | VERIFICADO (variante → **SEC-056**, BAIXA) | .1 |
| SEC-045 | VERIFICADO | .1 blocos SR-126/127/128 + `engine.test.ts` |
| SEC-046 | VERIFICADO | .1 bloco SR-049 + variantes; `source` não se forja pelo spool |
| SEC-047 | VERIFICADO | .3 N01/N18 bloqueiam |
| SEC-048 | VERIFICADO | .3 N10/N11 bloqueiam |
| SEC-049 | VERIFICADO | .1 24/24 variantes, TS = Rust, contadores continuam número |
| SEC-050 | VERIFICADO | .1 rodada de 10 min: 10 000 eventos, 0 perdidos, 0 duplicados, 237 aposentados = 237 apagados; escrita tardia no arquivo renomeado testada à parte (3/3) |
| SEC-001, 002, 012, 013, 014 (regressão) | VERIFICADO, sem regressão | .3 harness v2 inteiro + 17 variantes (91 casos) |
| SEC-004b (regressão) | VERIFICADO | .1 `cod-spot` 7/7 na 1.1.5 |

### 9.4 Achados novos (SEC-051..SEC-060)

| Área | MEDIA | BAIXA | IDs |
|---|---|---|---|
| lead-frontend | 1 | 2 | SEC-051 · SEC-056, SEC-057 |
| lead-backend | 1 | 2 | SEC-052 · SEC-055, SEC-060 |
| lead-infra (com lead-backend) | 1 | 2 | SEC-053 · SEC-058, SEC-059 |
| lead-dados (com lead-backend) | 0 | 1 | SEC-054 |
| **Total** | **3** | **7** | |

Detalhe completo (cenário, reprodução, correção e teste) nos `achados.md` das frentes; o ID provisório está entre parênteses.

#### SEC-051 — `LIST_ITEM` do parser de Markdown ainda é quadrático com espaços + CR/U+2028 (COD-R1-01, resto do SEC-034)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:N/I:N/A:H (5,5) | CWE-1333
- Área responsável: lead-frontend
- Local: `apps/web/src/components/untrusted/markdown-parse.ts:368` (usado em `:487`, `:496`, `:503`, `:528`, `:539`, `:612`)
- Cenário de exploração: um repositório malicioso ou uma injeção de prompt põe num `status.md`/relatório a linha `- ` + 64 K espaços + `\r` + `x`. O `.` não casa CR, o `$` falha e a regex recua: O(n²). O renderer congela segundos por página, e pausa, parada e cartões de permissão ficam sem resposta.
- Evidência: reproduzido pelo lead (`lead-seguranca/cod-r1-01-markdown.out.txt`): 64 KiB 1,6–2,3 s, 128 KiB 9–10 s ou timeout, razão 128/64 ≈ 4; CRLF puro e CR solto lineares.
- Correção recomendada: testar o terminador de linha antes e casar só o prefixo (`/^( *)([-*+]|\d{1,9}[.)])( +|$)/`, resto por `slice`), ou scanner à mão como os outros.
- Teste de regressão sugerido: `'- ' + ' '.repeat(65536) + '\rx'`, variante U+2028, `1. ` e `'a\n- ' + …`, cada um ≤ 100 ms, com o teste de crescimento 4×.
- Status: ABERTO (SR-109)

#### SEC-052 — Variantes comuns das 7 formas do SEC-035 ainda passam em claro, TS e Rust (COD-R1-02)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N (5,5) | CWE-312
- Área responsável: lead-backend (`packages/core/redact/rules.json` 1.1.5, com paridade no Rust)
- Local: regras `cli_net_use`, `cli_sshpass`, `yaml_anchor_value`, `xml_element`, `xml_entry_key`, `pgpass_line`
- Cenário de exploração: falha acidental. `net use \\srv\share "<senha>"`, `net user app <senha> /add`, `SSHPASS=<senha> sshpass -e`, `export SSHPASS='…'`, YAML `password: &pw !!str <senha>`, `<password><![CDATA[…]]></password>`, `.pgpass` com `\:` e `DBPASS=` levam a senha em claro ao spool, ao banco e à tela.
- Evidência: .1 `raw/sec035-r1-variants.txt` (22 vazam, TS = Rust); reproduzido pelo lead no TS (`lead-seguranca/cod-r1-02-repro.out.txt`, 8/8 vazam, controles mascarados).
- Correção recomendada: a do COD-R1-02 (a)–(e): aspas e `/u:` no `net use` e regra `net user`; `SSHPASS` (e `PGPASSWORD`, `MYSQL_PWD`, `REDISCLI_AUTH`) como palavra-chave; tag `!!\w+` e bloco `|`/`>` no YAML; `CDATA` e `value=` no XML; `\\.` no `.pgpass`. Prefixo literal e quantificadores limitados (SR-062), reconferindo os FP do `pgpass_line` (IPv6 no começo da linha).
- Teste de regressão sugerido: os 22 casos em `regressao.jsonl` (SR-072) e na conformidade, nos dois motores.
- Status: ABERTO (o SR-058 continua ATENDIDO pelo critério literal; aceitar sem corrigir é decisão do usuário)

#### SEC-053 — A família `--inspect*` liga o inspector antes da checagem em JS; `--inspect-brk-node` fora da lista (INF-R1-01, resto do SEC-036)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:H/I:H/A:N (5,6) | CWE-184, CWE-489
- Área responsável: lead-infra (fuse `enableNodeCliInspectArguments:false`, SR-134, O4) e lead-backend (`apps/desktop/src/main/debug-switches.ts:8-34`, autoria lead-infra)
- Cenário de exploração: só no app empacotado. Um atalho alterado inicia `Escritorio.exe --inspect-brk=9229` ou `--inspect-brk-node=9229`. O Node trata a opção antes do `dist/main/index.mjs`: com `-brk`, o processo para na 1ª linha esperando o depurador, e o `app.exit(1)` do SR-086 nunca roda. Outra conta da máquina se conecta à 9229 local e executa código no main.
- Evidência: .3 `casca/switches-r1.txt` (`--inspect-brk-node=9229` → recusados `[]`) e `casca/electron-strings.txt` (a Electron 45 repassa `--inspect-brk-node` ao Node); conferido pelo lead no fonte (a lista não tem `inspect-brk-node`). Não executado contra o `.exe` (proibido nesta rodada).
- Correção recomendada: O4: fuse `enableNodeCliInspectArguments:false` (é a única correção efetiva). Já: `inspect-brk-node` e `inspect-wait` na lista, com comentário apontando o fuse. O threat model v1.2 já registra a pré-condição no SR-086.
- Teste de regressão sugerido: unit `refusedSwitches([..., '--inspect-brk-node=9229'], true)` → `['inspect-brk-node']`; E2E empacotado na O4-QA-02 com `--inspect-brk=9229` e `--inspect-brk-node=9229` (9229 fechada em todo instante) e `@electron/fuses read`.
- Status: ABERTO (SR-086 ATENDIDO pré-O4; a parte empacotada é NAO_VERIFICADO na O4-QA-02, junto com o SR-134)

#### SEC-054 — Barreira de tipo `Redacted*` incompleta na escrita do banco e no push IPC (COD-R1-03, resto do SEC-041)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N (2,5) | CWE-693
- Área responsável: lead-dados (`packages/db/src/repos/snapshots.ts:35`, `repos/sessions.ts:133,138,221`, `reprocess/reprocess.ts:45-50`) e lead-backend (`apps/desktop/src/main/ipc/push.ts:23,25`, `packages/core/src/redact/index.ts:53`)
- Cenário de exploração: falha acidental. Um chamador novo grava snapshot, título ou estado de sessão a partir do texto do evento, ou envia eventos por `push('onEvents', …)`. Compila, e o texto cru vai ao SQLite ou ao renderer. Hoje nenhum chamador de produção faz isso.
- Evidência: typecheck **reproduzido pelo lead** (`lead-seguranca/sr051-sr129-typecheck.out.txt`, `tsc exit=0` com as 6 chamadas cruas; os 2 controles `@ts-expect-error` consumidos).
- Correção recomendada: `saveSnapshot({ state: RedactedState })`; `title`/`projectDir` como `RedactedString`; `RedactFn` devolvendo tipos marcados; `onEvents` fora de `push`/`pushUntrusted` no tipo (e recusa em tempo de execução); `redactText(): RedactedString`.
- Teste de regressão sugerido: um `@ts-expect-error` por função (molde: `seguranca-codigo/scripts/typecheck/sr051-sr129-raw.ts`).
- Status: ABERTO (**bloqueia**: SR-051 e SR-129 PARCIAL, RX-24 ALTA)

#### SEC-055 — A guarda de `webPreferences` confere só 10 das 15 linhas do §4.12, aceita chave extra e a fábrica não tem snapshot (INF-R1-03, resto do SEC-028)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:H/UI:N/S:U/C:L/I:L/A:N (3,0) | CWE-693
- Área responsável: lead-backend (`apps/desktop/src/main/webcontents-guard.ts:8-28`, `window.ts:133-156`, `window.test.ts`)
- Cenário de exploração: falha acidental. Uma edição da fábrica põe `devTools: true` sem `!isPackaged`, `spellcheck: true`, `safeDialogs: false`, `enableBlinkFeatures`, `plugins: true` ou um `preload` fora do ASAR; a guarda aceita e nenhum teste quebra.
- Evidência: .3 `casca/webprefs-r1.txt` (9 combinações → `violações []`), conferido pelo lead no fonte.
- Correção recomendada: tabela completa do §4.12 em `REQUIRED_WEB_PREFERENCES`, allowlist das chaves aceitas (chave fora dela = violação) e snapshot `toStrictEqual` do `webPreferences` da fábrica, empacotado e não empacotado.
- Teste de regressão sugerido: `webPreferencesViolations({...REQUIRED, plugins: true})` → `['plugins']`; snapshot falha com `spellcheck: true`.
- Status: ABERTO (**bloqueia**: SR-079 PARCIAL, EL-01 CRITICA)

#### SEC-056 — Fronteira de lint do web contornável por `import()` dinâmico e caminho relativo ao fonte do core (COD-R1-04, variante do SEC-044)
- Severidade: BAIXA — CVSS 2,5 | CWE-693
- Área responsável: lead-frontend (`apps/web/eslint.trust-boundary.mjs:20-31`)
- Cenário de exploração: falha acidental. `await import('@escritorio/core/trusted')` ou `../../packages/core/src/redacted.ts` (`markRedacted`) passam no lint, e um evento não mascarado vira "mascarado".
- Evidência: .1 `raw/sec044-lint-variants.txt` (casos 8–11 passam).
- Correção recomendada: `patterns` com `**/packages/core/src/**` e `@escritorio/core/src/*`, e `no-restricted-syntax` para `ImportExpression` de `/trusted` fora da store e das fixtures.
- Teste de regressão sugerido: os 4 casos em `trust-boundary-lint.test.ts`.
- Status: ABERTO

#### SEC-057 — Atlas de personagens sem teto por nome distinto (COD-R1-05, resto do SEC-033)
- Severidade: BAIXA — CVSS 2,5 | CWE-770
- Área responsável: lead-frontend (`packages/office-engine/src/render/renderer.ts:595-599`, `atlas.ts:1-3`)
- Cenário de exploração: um repositório malicioso ou uma injeção de prompt faz surgir centenas de `agent_type` distintos; cada um fixa ~0,32 MiB de atlas na CPU e outra cópia na GPU (400 nomes = 128 MiB).
- Evidência: .1 `poc/engine-proto-names-r1.out.txt`.
- Correção recomendada: teto de personagens compostos (visitantes acima dele reusam N receitas por hash) e/ou LRU; `try/catch` em `ensureAgent`.
- Teste de regressão sugerido: 1 000 nomes → páginas ≤ teto.
- Status: ABERTO

#### SEC-058 — Dono da 3417: PID reciclado aceito, sem reconferência na recarga, `smoke:dev` sem a checagem (INF-R1-02, resto do SEC-037)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:L/I:L/A:N (3,3) | CWE-367, CWE-346
- Área responsável: lead-infra (`apps/desktop/scripts/lib/port-owner.ts:40-89`, `dev.ts:113-124`, `smoke.ts:1103`)
- Cenário de exploração: só em dev e só com `ESCRITORIO_DEV_RUNTIME=1`: se o `next dev` morre com a janela aberta, outra conta ocupa a 3417 e a próxima recarga carrega a página dela sem nova conferência; um "pai" com PID reciclado faz a cadeia subir até a árvore confiável.
- Evidência: .3 `dev-port/judge-variantes.txt` (PID reciclado → `ok:true`), leitura de `dev.ts`/`smoke.ts`.
- Correção recomendada: conferir `CreationDate` de cada ancestral; reconferir o dono na recarga/navegação; `assertPortOwner` também no `smoke --dev`.
- Teste de regressão sugerido: ancestral mais novo que o filho → recusa.
- Status: ABERTO (o SR-080 fica ATENDIDO pelo critério de integração; este é o resíduo)

#### SEC-059 — `checkVerifyScript` (SR-144) aceita `pnpm install` não congelado antes do congelado, `|| exit 0` e `pnpm update` (INF-R1-04)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:N/I:L/A:L (3,3) | CWE-697
- Área responsável: lead-infra (`scripts/verify-supply-chain.mjs`, `checkVerifyScript`)
- Cenário de exploração: um PR ou agente muda o `verify` para `pnpm install && pnpm install --frozen-lockfile && …`; o 1º install refaz o lockfile e o teste negativo do SR-144 deixa de falhar, sem o gate acusar.
- Evidência: .3 `gate-bypass/resultados-r1.txt` N50–N53 → `estatico=PASSOU`.
- Correção recomendada: o primeiro comando de instalação tem de ser exatamente `pnpm install --frozen-lockfile`; recusar outros `pnpm (install|i|add|update|up|remove|dedupe|import)`, `--config.frozen-lockfile`, `||` depois do install.
- Teste de regressão sugerido: N50–N53 → FAIL no bloco `SR-144`.
- Status: ABERTO

#### SEC-060 — `jsonBoundsViolation` conta o nó só ao tirá-lo da pilha: array esparso ou referência compartilhada estouram a memória do validador (AUT-R1-01)
- Severidade: BAIXA — CVSS:3.1/AV:L/AC:H/PR:H/UI:N/S:U/C:N/I:N/A:L (1,9) | CWE-770
- Área responsável: lead-backend (`packages/contracts/src/json.ts:101,111,114-117`)
- Cenário de exploração: latente. Hoje nenhuma fonte não confiável chega a esses schemas com valor clonado (o spool, o SDK e os transcripts passam por `JSON.parse`). Se um consumidor futuro validar uma entrada de IPC (structured clone), um array esparso de `length` 5e7 ou um array que aponta 200 mil vezes para si mesmo leva o validador a 1–2 GiB; getter ou `Proxy` que lança faz o `safeParse` lançar.
- Evidência: .2 `poc-sec039-variants.out.txt`.
- Correção recomendada: checar `nodes + length` antes de empilhar, recusar array esparso e protótipo não simples, tudo dentro de `try`.
- Teste de regressão sugerido: array esparso clonado e auto-referência 1 M → `success:false` em < 500 ms; getter que lança → `success:false`.
- Status: ABERTO

### 9.5 Requisitos que bloqueavam

| SR (ameaça) | Antes | Agora | Evidência |
|---|---|---|---|
| SR-048 (HK-06 ALTA) | PARCIAL | **ATENDIDO** | .1 corrida de 10 min, 0/0 |
| SR-049 (HK-07 ALTA) | PARCIAL | **ATENDIDO** | .1 bloco SR-049 + variantes |
| SR-051 (RX-24 ALTA) | PARCIAL | **PARCIAL — bloqueia** | SEC-054 |
| SR-079 (EL-01 CRITICA) | PARCIAL | **PARCIAL — bloqueia** | SEC-055; o E2E com janela é PENDENTE_USUARIO |
| SR-080 (SC-13 CRITICA) | PARCIAL | **ATENDIDO** (integração dev sem Electron); E2E dos 6 vetores PENDENTE_USUARIO | .3 `dev-port/poc-port-owner.txt`; resíduo SEC-058 |
| SR-086 (EL-13 ALTA) | PARCIAL | **ATENDIDO** pré-O4; empacotado NAO_VERIFICADO na O4-QA-02 (com o SR-134) | .3; resíduo SEC-053 |
| SR-116 (RX-16 ALTA) | NAO_ATENDIDO | **ATENDIDO** no unit; E2E (0 disparos) PENDENTE_USUARIO | .1 canário 7/7 |
| SR-120 (EL-12 CRITICA) | PARCIAL | **ATENDIDO** (imposto, decisão no threat model v1.2); recontagem E2E PENDENTE_USUARIO | .3 + `docs/frontend/evidencias/O3-CORR-1/` |
| SR-124 (DB-09 ALTA) | NAO_ATENDIDO | **ATENDIDO** | .1 `sr124-r1.mts` |
| SR-126, SR-127, SR-128 | NAO_ATENDIDO | **ATENDIDO** | .1 `hardening.test.ts`, `engine.test.ts` |
| SR-129 (RX-24 ALTA) | NAO_ATENDIDO | **PARCIAL — bloqueia** | SEC-054 |
| SR-144 (SC-01 CRITICA) | PARCIAL | **ATENDIDO** (`verify`); `pnpm dist` na O4 | .3 negativo real offline: `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`; resíduo SEC-059 |
| SR-148 (SC-08 ALTA) | NAO_ATENDIDO | **ATENDIDO** sem o OSV (PENDENTE_USUARIO) | .3 `deps/` |
| SR-075 | PARCIAL | **ATENDIDO** | .2 |

Matrizes das frentes: .1 18 SR (15 ATENDIDO, 3 PARCIAL: SR-051, SR-129 e SR-116 só pelo E2E); .2 SR-075 ATENDIDO e SR-073/074/076/077/078 sem mudança; .3 14 SR (10 ATENDIDO, 1 PARCIAL: SR-079; 3 NAO_VERIFICADO só-O4: SR-135, 136, 151).

### 9.6 Ferramentas da reverificação
- Semgrep 1.182.1 offline: diff `c515aec..f921b0f` (206 arquivos, regras do projeto + packs em cache) 108 resultados, 100 % triados, 1 confirmado (SEC-051); `semgrep-electron.yml` sobre `apps/desktop` alterado, 24 resultados, 0 achados (regra `esc-select-device-escolhe` precisa aceitar `callback(null)`: ajuste do lead-seguranca).
- detect-secrets 1.5.0 na árvore e no diff: 0 segredos reais.
- Testes do dono rodados filtrados (core 466 no redact, db 116, desktop, web, contracts 557, brand-assets, `node --test scripts/*`), `cargo test` do redact em `CARGO_TARGET_DIR` próprio, harness v2 (91 casos), corpus de traversal.
- **Não rodaram:** gitleaks, OSV-Scanner, Syft, Trivy, Checkov, CodeQL, `cargo audit` (download proibido) e qualquer teste com janela. `pnpm verify` não foi rodado (escreve builds; é verificação do techlead/QA).

### 9.7 Erratas do gate original
- O "0 leituras fora da raiz" do corpus de traversal (SEC-026, gate) não tinha prova: o espião de `fs` ficava cego depois da 1ª requisição. Refeito com o espião corrigido: 0 leituras e 0 toques fora da raiz.
- O gate creditou ao `window.test.ts` o "snapshot da fábrica" do SR-079; ele não existe (virou o SEC-055).

### 9.8 Riscos que dependem do usuário
- Aceitar como risco temporário os E2E com janela e as ferramentas com download (§9.2), ou autorizá-los.
- RR-23 (SEC-004b) continua aguardando o aceite.
- MEDIA (SEC-051, SEC-052, SEC-053) e BAIXA (SEC-054..060, mais as BAIXA antigas) que não forem corrigidas precisam do aceite do usuário. O SEC-054 e o SEC-055 não devem ser aceitos: são correções pequenas que destravam o gate.

## 10. Reverificação 2 (O3-SE-02-R2, ciclo 2) — fase A, 2026-10-28

| Campo | Valor |
|---|---|
| Tarefa | Reverificação 2 adiantada pelo techlead. Fase A = o que já está commitado; fase B = SEC-055 e o resto do SEC-054 (lead-backend, ainda sem commit). Briefings `docs/seguranca/briefings/O3-SE-02-R2.{0,1}-*.md` |
| Código revisado | HEAD `e8b7e1a` (frontend: SEC-051/056/057 e QA-221 no Trusted Types) e `9da4bf0` (dados: `saveSnapshot` com `RedactedState`). `packages/db` avaliado numa cópia `git archive` do commit (0 arquivos da árvore suja). A árvore com o trabalho em andamento do backend (`apps/desktop/**`, `packages/core/**`, resto de `packages/db/**`) **não** foi revisada |
| Evidências | `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02-reverif-2/{seguranca-codigo,lead-seguranca}/` |
| Janelas | nenhuma |
| Segredos reais | nenhum (detect-secrets 1.5.0 nas linhas adicionadas de `9a3847d..e8b7e1a`, 73 arquivos, com controle positivo) |

### 10.1 Status (fase A)

| SEC | Status | Evidência |
|---|---|---|
| SEC-051 (MEDIA, lead-frontend) | **VERIFICADO** | .1 repro original 64K/128K/1 MiB ≤ 6,3 ms, linear; diferencial `matchListItem` × regex antiga em 602 284 linhas, 0 divergências alcançáveis; 72 formas hostis lineares; testes do dono 54/54. **Reproduzido pelo lead** (`lead-seguranca/sec051-repro.out.txt`: 64K/128K/256K entre 0,4 e 1,7 ms; era 1,6–2,3 s em 64K) |
| SEC-056 (BAIXA, lead-frontend) | **VERIFICADO** | .1 casos 8–11 do R1 bloqueados, 34 variantes, teste do dono 5/5, lint exit 0. Resíduo informativo INF-R2-a (`import()` com template literal sem expressão) |
| SEC-057 (BAIXA, lead-frontend) | **VERIFICADO** | .1 1 000 e 10 000 visitantes → 24 personagens, 1 página de atlas (era 400 nomes → 128 MiB); time + visitantes ≤ 57; memo estável. Informativos INF-R2-c (crachá por `instance` sem teto, sem cenário prático) e INF-R2-d |
| SEC-033 (BAIXA, lead-design) | **VERIFICADO**, sem regressão | .1 `__proto__`/`constructor`/`toString` continuam visitantes; `recipes.test.ts` 11/11 |
| SEC-054, lado db (BAIXA) | **CORRIGIDO_PARCIAL** | .1 no commit `9da4bf0` `saveSnapshot` recusa objeto cru, `JsonObject` e snapshot montado à mão (TS2353/TS2322); `tsc` do db exit 0, Vitest 63/63. **Continuam compilando (fase B):** `registerSession`, `setSessionLiveState`, `reprocessRedaction`, `push('onEvents')`, `pushUntrusted('onEvents')`; `redactText()` segue `string`. INF-R2-b: a marca `RedactedState` é só de tipo (o `isRedactedState` em tempo de execução, ainda não commitado, fecha) |
| QA-221 no Trusted Types (SR-120, SR-105/106) | **sem regressão** | .1 modelo WHATWG `URL` com 280 entradas hostis: nenhuma aceita resolve fora de `/_next/static/` da própria origem; validação e retorno usam a mesma string; CSP de produção com `base-uri 'none'` e 0 `<base>` no `out/`; `createHTML` igual; teste do dono 9/9 |
| SEC-058, SEC-059 (BAIXA, lead-infra) | **ABERTO** (sem correção commitada) | `port-owner.ts`, `dev.ts` e `smoke.ts` sem mudança desde `4dac658`; `scripts/verify-supply-chain.mjs` modificado só na árvore (instalador O4 em andamento). `227c23b` é o ciclo 1 e `dd3a439` (build-stamp, electron-lock) não toca nesses pontos |
| SEC-052, SEC-053, SEC-055, SEC-060 | **ABERTO** (fase B) | trabalho do backend não commitado (`rules.json`, `debug-switches.ts`, `webcontents-guard.ts`, `window.ts`, `json.ts`) |

Ferramentas da fase A: Semgrep 1.182.1 offline sobre os 59 arquivos de código alterados (19 resultados, 100 % triados, 0 confirmados); detect-secrets 1.5.0 (0). Não rodaram: gitleaks, OSV, Syft, Trivy, CodeQL, `cargo audit` (risco temporário aceito pelo techlead).

### 10.2 §7.1 reavaliado com as decisões do techlead (status.md, modo autônomo)

| Item | Situação |
|---|---|
| 1. CRITICA/ALTA abertos | 0 ✓ |
| 2. SR de ameaça CRITICA/ALTA fora de ATENDIDO | **Bloqueia:** SR-051 e SR-129 (RX-24 ALTA, SEC-054) e SR-079 (EL-01 CRITICA, SEC-055) → fase B. As partes E2E com janela (SR-079, 080, 105, 107, 108, 116, 119, 120, 154, 162/163 DOM) passam a NAO_VERIFICADO por risco temporário aceito, **com a condição** de estarem marcadas na janela de testes (ver 10.3) |
| 3. SR sem status/evidência | ✓ (matrizes R1 + R2) |
| 4. Verificações da §7.4 | ferramentas com download: pendência com compensação (detect-secrets, regex SR-057, `pnpm audit`, revisão do `Cargo.lock`), risco temporário ✓ |
| 5. Revisão manual | ✓ |
| 6. `pnpm verify` verde | **não verificado**: o `dist` gerado da árvore do backend não abre (`unsafe webPreferences: enableWebSQL, preload`, relatório O3-CORR-2 do frontend). Tem de rodar verde no commit final (techlead/QA) |
| 7. Segredo real | 0 pelo detect-secrets; gitleaks árvore + histórico pendente (risco temporário) |
| 8. Mascaramento | ✓ na 1.1.5; **se o `rules.json` mudar (SEC-052), as métricas G-RX-02, ReDoS e paridade TS × Rust têm de rodar de novo na fase B** |
| MEDIA (decisão do techlead: bloqueiam) | SEC-051 VERIFICADO; **SEC-052 e SEC-053 abertos** (fase B). Para o SEC-053, a correção efetiva é o fuse (O4): na O3 basta a lista com `inspect-brk-node`/`inspect-wait` e o SR-086/SR-134 marcado na O4-QA-02 |
| BAIXA | SEC-058, 059 e 060, se não corrigidas no fim do ciclo 2: RISCO_ACEITO (decisão do techlead em modo autônomo, 2026-10-28; revisão do usuário pendente). SEC-054 e SEC-055 **não** podem ser aceitos: bloqueiam pelo item 2 |

### 10.3 Condição do risco temporário
A janela de testes ainda não cobre a parte de segurança: o `tests/e2e/real/window-all.ts` roda `e2e test` (inclui `specs/security/{csp,navigation,permissions,protocol}`), mas não há spec para SR-105 (XSS), SR-107, SR-108, SR-119, SR-154, o canário DOM do SR-162/163, o `typeof process` do SR-079 e o `--inspect-brk*` do SR-086, e nenhum passo roda gitleaks/OSV/Syft/Trivy/`cargo audit`. O `docs/qa/validacao-real.md` não cita nenhum SR. Para o aceite temporário valer (§7.2, NAO_VERIFICADO exige a reverificação marcada), o techlead precisa pôr esses itens no roteiro da janela (lead-qa) antes da entrega.

> **Atualização (fase B, §11):** a condição acima foi cumprida pelo `57ebfec`.

## 11. Reverificação 2 — fase B (commits `a5e6555` e `46e7696`) e veredito do gate, 2026-10-28

| Campo | Valor |
|---|---|
| Código revisado | `a5e6555` (lead-backend, ciclo 2) e `46e7696` (correção do `delivery-confirm.ts` pedida pelo techlead). Durante a rodada entrou o `57ebfec` (lead-qa, `tests/e2e/**`), sem código de produção. Briefing `docs/seguranca/briefings/O3-SE-02-R2-faseB.md` (B1 seguranca-codigo, B2 seguranca-infra-supplychain, B3 seguranca-auth-dados; os três em Opus e em primeiro plano) |
| Redact | catálogo 1.1.6 com 55 regras; `REDACT_VERSION 1.1.6+fb5772c5da1d` (TS = Rust); SHA-256 do `rules.json` `cd0bb36169f1a90a5342970b71fed417d474424c29200c44eec69a84afb8a504` (conferido pelo lead) |
| Build | `apps/desktop/dist/main/index.mjs` com SHA-256 `53d1d8ea…7c814`, flavor `release` (B2). Os instaladores em `apps/desktop/release/{release,test}` são **anteriores** ao `a5e6555` (redact `1.1.6+2a72ed3f4de8`) e não valem como evidência da O4 |
| Evidências | `gate-o3-se-02-reverif-2/{seguranca-codigo/fase-b,seguranca-infra-supplychain,seguranca-auth-dados,lead-seguranca}/` |
| Segredos reais | nenhum: detect-secrets nos diffs das três frentes; Semgrep `p/secrets` com 32 acertos, todos sintéticos |

### 11.1 Status

| SEC | Status | Evidência |
|---|---|---|
| SEC-052 (MEDIA) | **CORRIGIDO_PARCIAL** → **SEC-061** | .B1: os 22 vazamentos do R1 caíram para 0, com TS = Rust. Nas 105 variantes próprias, 14 vazam. Lead: `lead-seguranca/cod-r2-01-repro.out.txt` (4/4 formas vazam; os 2 controles são mascarados) |
| Fallback do `sshpass` | **VERIFICADO**: linear, pior caso 10,3 ms em 64 KiB | .B1. O FP é mais largo que o aceito: INF-R2-f (decisão de preservação, do techlead) |
| Métricas G-RX-02 na 1.1.6 | **ATENDIDO** | Recall 100 % (226/226), FP 0 % (0/45), 0 em identificadores, preservação 98,79 %, idempotência 100 %, JSON 100 %. `validar-corpus` OK. Paridade 613/613 e 30/30 sem `--build`. ReDoS ≤ 10,3 ms por regra. Sem regressão: SEC-004b 7/7 e SEC-049 24/24 |
| SEC-054 (BAIXA, bloqueava) | **VERIFICADO** | .B1: no tipo, as 16 chamadas cruas são recusadas (`tsc` sai com 0 e os 16 `@ts-expect-error` são consumidos). Em execução, cast, spread, `structuredClone`, JSON, `Proxy` e `Object.create` dão `NOT_REDACTED`, e o `pushEvents` só envia o verificado. Testes do dono: core 11/11, db 61/61, desktop 12/12. Nenhum uso de produção de `trustRedactedState` |
| SEC-055 (BAIXA, bloqueava) | **VERIFICADO** | .B2: as 9 combinações do R1 são recusadas. A tabela do §4.12 foi conferida linha a linha: 14 sem ressalva e 2 parciais (`devTools` e `preload`), cobertas pelo snapshot `toStrictEqual` dev e empacotado. Testes do dono 176/176. Lead: `lead-seguranca/desktop-vitest-faseB.out.txt` (81/81 em guard, window, sec053 e delivery-confirm). Resíduo → **SEC-065** |
| SEC-053 (MEDIA) | **VERIFICADO** (pré-O4) | .B2: `inspect-brk-node` e `inspect-wait` são recusados com os prefixos `--`, `-` e `/`, também em caixa mista. `fusesFor('release')` tem `enableNodeCliInspectArguments: false`. No `Abajur.exe` já empacotado, o fuse wire lido como arquivo mostra os 9 fuses iguais ao SR-134. O E2E do binário (`tests/e2e/packaged/inspect.spec.ts`) fica para a O4-QA-02 |
| SEC-060 (BAIXA) | **VERIFICADO** → resíduo **SEC-067** | .B3: as 28 variantes do R1 e 35 novas dão `success:false` em < 500 ms (esparso 5e7: 1 ms; autorreferência 1 M: 87 ms). Sem regressão no SEC-039 (contracts 568/568) |
| **SEC-063** (MEDIA, revisão automática do techlead sobre o `a5e6555`): evidência de entrega reutilizável no `delivery-confirm.ts` | **VERIFICADO** no `46e7696` → resíduo **SEC-064** | .B3, PoC `poc-delivery-confirm.mts`. No `a5e6555`, três casos dão `unconfirmed: []`: A (1 chamada confirma 2 entregas), B (resultado como prova) e C (prova anterior ao `queued`). **Lead** (`lead-seguranca/delivery-confirm-46e7696.out.txt`, sobre o blob do commit, SHA-256 `442952ed…`): A → `[m2]`, B → `[m3]`, C → `[m4]` e D → `[m5,m6]`, todos corretos. **E** (outro agente da mesma sessão, com o próprio id) ainda dá `[]` |
| SEC-058, SEC-059 (BAIXA, infra) | **ABERTO** → RISCO_ACEITO (§11.4) | Sem correção commitada. O trabalho do lead-infra existe só na árvore (`port-owner`, `dev`, `smoke`, `verify-supply-chain`) e não foi revisado |

### 11.2 Achados novos (SEC-061 a SEC-067; próximo ID livre: **SEC-068**)

| SEC | Sev. | Área | Título (ID provisório) |
|---|---|---|---|
| SEC-061 | MEDIA | lead-backend | Variantes comuns do SEC-035/052 ainda passam em claro na 1.1.6, TS = Rust (COD-R2-01) |
| SEC-062 | MEDIA | lead-infra + lead-backend + lead-qa | Build de teste instalado: inspector do Node e CDP sem autenticação, liberados pelo nome com qualquer host ou porta, e perfil real sem isolamento (INF-R2-02). **Gate da O4** |
| SEC-063 | MEDIA | lead-backend | Evidência de entrega reutilizável (revisão automática do techlead). VERIFICADO no `46e7696` |
| SEC-064 | BAIXA | lead-backend | Confirmador de entrega aceita a prova de outro agente da mesma sessão (AUT-R2-02, resto do SEC-063) |
| SEC-065 | BAIXA | lead-backend | Guarda de `webPreferences`: `devTools` ausente passa no empacotado, `preload` é conferido só pelo texto e chave herdada do protótipo fica invisível (INF-R2-01) |
| SEC-066 | BAIXA | lead-infra + lead-backend | O flavor é provado por uma linha só, e o `dist` de release leva os ganchos `ESCRITORIO_TEST_*` e o SDK de roteiro, guardados só por `app.isPackaged` (INF-R2-03 + AUT-R2-i2) |
| SEC-067 | BAIXA | lead-backend | `jsonBoundsViolation`: TOCTOU por `Proxy` (descritor × `[[Get]]`), só com Proxy montado no próprio processo (AUT-R2-01, resto do SEC-060) |

Cenário, reprodução, correção e teste de cada um estão no `achados.md` da frente. Os dois MEDIA abertos:

#### SEC-061 — Variantes comuns do SEC-035/SEC-052 ainda passam em claro na 1.1.6 (COD-R2-01)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N (5,5) | CWE-312
- Área responsável: lead-backend (`packages/core/redact/rules.json` 1.1.6, com paridade no Rust)
- Local: regras `pgpass_line`, `assignment_keyword`, `env_sshpass`, `cli_net_user`, `xml_element`/`xml_entry_key` e `cli_net_use`
- Cenário de exploração: falha acidental. A sessão escreve uma destas formas e a senha vai em claro para o spool, o banco e a tela (27 formas no total):
  - `echo "db:5432:app:app:<senha>" > ~/.pgpass`;
  - `DBPASS=<senha>`;
  - `SSHPASS: <senha>` num `environment:` do compose;
  - `net user "svc app" <senha> /add`.
- Evidência:
  - .B1 `raw/sec052-residual.txt`: 32 casos, 27 vazam, 0 divergências TS×Rust;
  - **reproduzido pelo lead** (`lead-seguranca/cod-r2-01-repro.out.txt`): 4/4 vazam; os controles `DB_PASS=` e `.pgpass` em coluna 0 são mascarados.
- Correção recomendada, sempre com prefixo literal e quantificadores limitados (SR-062):
  - (a) `.pgpass` depois de `echo`, `printf` ou `RUN echo`, com aspas e indentação limitada;
  - (b) `[A-Z][A-Z0-9]{1,30}(PASS|PWD)=`, só em maiúsculas;
  - (c) `SSHPASS` com `:` e com `name:`/`value:`;
  - (d) `net user` com conta entre aspas e com opção antes;
  - (e) CDATA multilinha com teto;
  - (f) `net` e `use` como literais separados.
- Teste de regressão sugerido: os 27 casos em `regressao.jsonl` (SR-072) e na conformidade, nos dois motores.
- Status: ABERTO. Pela decisão do techlead, MEDIA bloqueia a v1.
  - Recomendação: no ciclo 3, corrigir (a)–(c), que são as formas comuns.
  - Para a cauda longa, levar ao usuário o aceite como residual da RX-23: o mascaramento por catálogo nunca fecha todas as variantes.
  - O SR-058 continua ATENDIDO pelo critério literal, e o G-RX-02 passa.

#### SEC-062 — Build de teste instalado expõe o inspector do Node e o CDP (INF-R2-02)
- Severidade: MEDIA — CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:H/I:H/A:H (6,7) | CWE-489, CWE-306, CWE-668
- Área responsável:
  - lead-infra: `electron-builder.config.ts:60-70` (fuse ligado no flavor `test`);
  - lead-backend: `debug-switches.ts:72-75,96` e `env.ts:198-218`;
  - lead-qa: lançadores `tests/e2e/helpers/packaged.ts` e `scripts/open-test-build.ts`.
- Cenário de exploração: o "Abajur Teste" roda pelo Playwright (`--inspect=0 --remote-debugging-port=0`).
  - **Outra conta Windows** da máquina lista as portas e conecta em `127.0.0.1:<p>`, sem autenticação.
  - Pelo inspector, ela executa código no main. Pelo CDP, faz `Runtime.evaluate` no renderer, com a API do preload.
  - Os switches são liberados pelo nome: `--inspect=0.0.0.0:9229` e porta fixa também passam.
  - Com o fuse ligado, `-brk`, `-brk-node` e `--inspect-port` agem antes da checagem em JS.
  - Sem as variáveis de isolamento, o app de teste usa o perfil, o banco, a chave do controle e o `settings.json` **reais**.
  - Hoje o risco não existe: o build de teste não está instalado.
- Evidência: .B2 `casca/switches-r2.txt` e `release/test/build-info.json`. Não executado: subir o `.exe` está proibido nesta rodada.
- Correção recomendada:
  - (a) no `TEST_BUILD`, recusar a partida se `ESCRITORIO_USER_DATA_DIR`, `LOCALAPPDATA` e `CLAUDE_CONFIG_DIR` não estiverem dentro do temporário do perfil (não do `TEMP` herdado, AUT-R2-i3);
  - (b) aceitar só os valores `--inspect=0` ou `127.0.0.1:0` e `--remote-debugging-port=0`; qualquer outro → `app.exit(1)`;
  - (c) no runbook: o build de teste só roda na janela de testes, em máquina sem outra conta ativa, e é desinstalado depois.
- Teste de regressão sugerido: `refusedSwitches(['x','--inspect=0.0.0.0:9229'], true, undefined, true)` → recusa. O app de teste sem isolamento sai com código ≠ 0 antes de abrir porta.
- Status: ABERTO. Não bloqueia a O3: é artefato da O4/GT-18. **Tem de estar corrigido antes de a janela de testes instalar o build de teste na máquina do usuário.**

### 11.3 Triagem do lead
- **SR-034: ATENDIDO (a B3 tinha marcado PARCIAL por causa do SEC-064).**
  - O critério do SR-034 é "o `tool_use_id` aparece no spool **da sessão** em 60 s". Com o `46e7696` ele está cumprido: a prova vale uma vez, só depois do `queued` e só em chamada.
  - A prova vinda de outro agente da mesma sessão é o caso do PI-06 (MEDIA). O residual dele é o RR-09 (REC-14: o token/chave é legível pelo próprio agente), cujo aceite é do usuário.
  - O PI-08 (ALTA, endereçamento ao par exato) não é afetado, porque a entrega continua pelo par `(session_id, agent_id)`.
  - O SEC-064 fica BAIXA. A correção é de uma linha: comparar o `agent_id` quando a prova o trouxer.
- **INF-R2-f:** o fallback do `sshpass` mascara todo `-p…`. É perda de preservação, não de segurança. O techlead decide: restringir à mesma linha ou registrar a decisão como "todo `-p`".
- **SR-072 (RX-23 ALTA): ATENDIDO** (a B1 deu PARCIAL). Todo SEC de mascaramento corrigido tem caso de regressão: os 22 do SEC-052 estão no `regressao.jsonl`. O requisito liga o caso ao commit da correção, e os 27 casos do SEC-061 são condição desse commit.
- **Errata (INF-R2-i):** no meu `cod-r1-02-repro.mjs`, a linha `pgpass-escapado` usava `\:` num template literal, e o "vaza" dela era falso. A forma com `\\:` é mascarada.
- **INF-R2-h:** a regra `escritorio-trusted-fora-da-fronteira` do `docs/seguranca/scanners/semgrep-escritorio.yml` passou a cobrir `trustRedactedState` (corrigida pelo lead nesta rodada).
- Os demais informativos ficam fora da numeração, porque nenhum tem cenário dentro do modelo: INF-R2-a, c, d, e, g; AUT-R2-i1, i3, i4; e os 6 da B2.

### 11.4 Risco aceito (decisão do techlead em modo autônomo, status.md, 2026-10-28; **o usuário revisa no fim**)
- **BAIXA aberta no fim do ciclo 2 → RISCO_ACEITO:** SEC-058, SEC-059, SEC-064, SEC-065, SEC-066 e SEC-067, mais os informativos. Cada um mantém dono e correção recomendada no `achados.md` da frente. O SEC-064 e o SEC-065 custam uma linha cada; o lead recomenda corrigir.
- **Risco temporário até a janela de testes:**
  - E2E com janela: SR-079, 080, 086 empacotado, 105, 107, 108, 116, 119, 120, 154 e 162/163 DOM; e, de ameaças MEDIA, SR-074 (frame navegando) e SR-076 (diálogo real);
  - ferramentas com download: gitleaks na árvore e no histórico, OSV-Scanner, Syft, Trivy, `cargo audit` e CodeQL.
- **A condição do §10.3 foi cumprida pelo `57ebfec`:**
  - o `tests/e2e/real/window-all.ts` tem os passos `security` (`specs/security`: `xss`, `canary`, `electron-hardening`, `hosted-cards`, `csp-screens`), `sec-packaged` (`inspect.spec.ts`) e `scanners` (`--with-scanners`);
  - o mapa `SECURITY_COVERAGE` liga cada SR ao seu spec;
  - os scanners só rodam se estiverem no PATH. Instalá-los é decisão do usuário na janela; sem eles, a pendência continua.
- **Ainda aguardam o usuário:** RR-23 (SEC-004b) e RR-09 (inclui o SEC-064).

### 11.5 Veredito

**GATE: APROVADO_COM_RESSALVAS** pelos critérios do §7.1 do threat model, **condicionado a `pnpm verify` verde no commit final** (item 6). O comando não foi rodado nesta rodada, porque escreve builds: quem confirma é o techlead ou o QA.

| §7.1 | Situação |
|---|---|
| 1. CRITICA/ALTA abertos | 0 ✓ |
| 2. SR de ameaça CRITICA/ALTA fora de ATENDIDO | ✓ SR-051, SR-129 e SR-079 ATENDIDOS (SEC-054/055). As partes E2E ficam NAO_VERIFICADO com aceite temporário, já marcadas na janela de testes (`57ebfec`) |
| 3. Todo SR com status e evidência | ✓ matrizes do gate, do R1 e do R2 |
| 4. §7.4 | ✓, com as ferramentas pendentes e compensação registrada |
| 5. Revisão manual | ✓ IPC, `senderFrame`, ações privilegiadas, confirmações nativas, `canUseTool`, controle e entrega (B3) |
| 6. `pnpm verify` | **a confirmar** pelo techlead ou pelo QA (o backend registrou smoke 53/53 no build final) |
| 7. Segredo real | ✓ 0 no detect-secrets e no Semgrep; o gitleaks fica pendente para a janela |
| 8. Mascaramento | ✓ G-RX-02 dentro do limite na 1.1.6. Canário do SR-162: pipeline ✓, DOM na janela |

Ressalvas:
1. **Dois MEDIA abertos bloqueiam a v1** pela regra do techlead:
   - SEC-061 (redact): ciclo 3 ou aceite do usuário para a cauda longa;
   - SEC-062 (build de teste): corrigir antes de instalar o build de teste na janela, e no gate da O4.
2. BAIXA e riscos temporários do §11.4, com o aceite final do usuário.
3. Os instaladores atuais estão defasados: refazer na O4.
