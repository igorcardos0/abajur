# Auditoria O3 · Cobertura e lacunas (O3-QA-01.1, G-QA-02)

Autor: qa-unit-integracao · Data: 2026-10-28 · Máquina: Windows 11, i5-13420H, 15,7 GiB; usuário usando o PC (prioridade BelowNormal, `--maxWorkers=2`). Vitest 5.0.5, `@vitest/coverage-v8` 5.0.5.

## 1. Método e limitações (leia antes dos números)

- **Provider.** Só `packages/core` declara `@vitest/coverage-v8` (a estratégia §1.2 já avisava). Eu **não instalei nada**: para os outros pacotes carreguei o provider que já está em `node_modules/.pnpm/@vitest+coverage-v8@5.0.5_vitest@5.0.5` por caminho absoluto, com `coverage.provider: 'custom'` e `customProviderModule` num arquivo de configuração **fora do repositório** (`scratchpad/cov/cov.config.mjs`, que reaproveita o `vitest.config.ts` de cada pacote). Para o core usei o comando oficial do pacote (`vitest run --coverage`, `vitest.config.ts` do core). Nenhum arquivo do repositório foi tocado.
- **Comandos** (a partir da raiz, PowerShell ou Git Bash; o `<pacote>` é o diretório): `node scratchpad/cov/cov-run.mjs packages/contracts` (idem db, hooks, office-engine, design-tokens, brand-assets, core, apps/web, apps/desktop). Cada um roda `vitest run --config <cov.config.mjs> --root <pacote> --maxWorkers=2` com cobertura V8 e grava `coverage-summary.json` (e `coverage-final.json` no hooks) fora do repositório. Os resumos por pacote e as linhas não cobertas do hooks estão em `docs/qa/evidencias/2026-10-28/o3-qa-01.1/`.
- **Inclusões/exclusões** (iguais para todos): `include: src/**/*.{ts,tsx}`; excluídos testes, `*.bench.ts`, `*.d.ts`, `test-support*`, `test-utils/`, `testing/`, `__fixtures__/`, `*.test-fixtures.ts`, `src/test/`, `messages.generated.ts`. Arquivos sem nenhum teste aparecem com 0 %.
- **Cegueira do V8 em processos filhos.** O V8 coverage mede o processo do worker do Vitest. Código que só roda em outro processo (utilityProcess, `child_process`, worker thread de ingestão, binários) aparece com 0 % mesmo quando é exercitado pelos testes de integração (ex.: `apps/desktop/src/main/ingest/worker/entry.ts`, `control/host/utility-entry.ts`, `session-host/worker` parcialmente). Quando for esse o caso, está dito na coluna "lacuna".
- **Cobertura do Rust: não existe.** Nenhuma ferramenta de cobertura de Rust foi verificada (estratégia §1.2); o `cargo test` não foi executado (QA-109).
- **Core em modo cobertura** (`CORE_COVERAGE_RUN=1`): o `vitest.config.ts` do core exclui `redos.test.ts` e pula o teste de 1/4/8 MiB; ambos continuam no `vitest run` normal.
- **Arquivos que apareceram depois da minha medição** (outros leads trabalhando em paralelo; não entram nos números): `apps/desktop/src/main/security.test.ts`, `port-owner.test.ts`, `build-mode.ts`, `packages/core/src/redact/o3-corr1.test.ts`, `apps/web/src/lib/ipc/secret-tripwire*.ts`, `…/markdown-parse.*.test.ts`. Em particular, `security.test.ts` (novo) provavelmente fecha a lacuna do `security.ts` abaixo; **não o executei**.

## 2. Cobertura por pacote contra as metas da estratégia §1.2

Números = minha execução de hoje (linhas / ramos / funções). "Meta" = estratégia §1.2.

| Pacote / pasta | Linhas | Ramos | Funções | Meta (§1.2) | Resultado |
|---|---|---|---|---|---|
| `packages/contracts` (9 arquivos) | 95,9 % (682/711) | 83,0 % | 98,9 % | ≥ 90 % | OK em linhas. `redact-rules.ts` 90,2 % / 79,4 %; `normalize.ts` 96,0 % / 80,1 % |
| `packages/core` (29 arquivos) | 99,2 % (2.748/2.769) | 91,2 % | 98,7 % | ≥ 90 % | OK. `office-state` 99,3 % / 92,9 % (limiar de 90 % do `vitest.config.ts` passa), `metrics` 99,6 %, `balloon` 98,3 %, `redact` 99,3 % linhas / **88,0 % ramos** (abaixo de 90 % em ramos) |
| `packages/hooks` (16 arquivos TS) | 94,7 % (1.085/1.146) | 88,8 % | 92,8 % | ≥ 90 % com ramos (instalador) | **Abaixo no instalador**: `installer.ts` 89,6 % / 79,9 %, `backup.ts` 87,3 % / 65,4 %, `mask.ts` 89,5 % / 80,8 % → **QA-103 (ALTA)** |
| `packages/db` (46 arquivos) | 96,8 % (2.326/2.402) | 86,2 % | 98,8 % | ≥ 80 % | OK. `repos/tx.ts` 72,2 % / 37,5 %, `ingest/state.ts` 90,9 % / 62,5 %, `quality/` 97,2 % / 70,8 % ramos |
| `packages/office-engine` (45 arquivos) | 65,3 % (2.111/3.232) | 61,9 % | 66,8 % | ≥ 80 % da **lógica pura** | **Lógica: 96,4 % linhas / 85,1 % ramos (2.075/2.152)**, OK. Fora da meta: desenho Pixi (`render/renderer.ts` 1,5 %, `textures.ts` 1,1 %, `floor.ts` 0 %, `office.ts` 1,6 % = 36/1.080 linhas), coberto por V e E (visual: `fixme`, não executado) |
| `packages/design-tokens` | 100 % (3/3 linhas de `src`) | 100 % | 100 % | sem meta | OK (o código está em `scripts/`, fora do `src`) |
| `packages/brand-assets` (16 arquivos) | 90,1 % (717/796) | 75,4 % | 88,3 % | sem meta | `pixel/scene.ts` 72,8 % / 57,1 %, `recipes.ts` 76,3 % |
| `apps/web` (237 arquivos) | 95,5 % (7.010/7.344) | 85,5 % | 93,0 % | ≥ 80 % da lógica sem DOM | OK. Zero: páginas `app/*/page.tsx` e `metricas-screen.tsx` (casca do Next, 1-6 linhas cada); `agent-panel/trail-section.tsx` 20,7 % / 16,1 % ramos (**ligado ao QA-102**), `components/ui/dropdown-menu.tsx` 64,7 % |
| `apps/desktop` (136 arquivos) | 88,3 % (7.407/8.389) | 80,0 % | 86,2 % | ≥ 80 % (segurança ≥ 90 %) | OK no agregado; ver §2.1 |

### 2.1 Desktop: módulos de segurança e de decisão (meta: segurança ≥ 90 %)

| Arquivo | Linhas | Ramos | Leitura |
|---|---|---|---|
| `main/ipc/sender.ts` (senderFrame, SR-074) | 100 % | 100 % | OK |
| `main/ipc/confirm.ts`, `main/navigation.ts` | 100 % | 100 % | OK |
| `main/ipc/external-allowlist.ts` | 100 % | 94,6 % | OK |
| `session-host/folder-policy.ts` (validação de pasta) | 100 % | 97,3 % | OK |
| `main/ipc/limits.ts` (limites de taxa) | 97,1 % | 84,6 % | OK |
| `main/control/domain/control-state.ts` | 99,0 % | 91,5 % | OK |
| `main/ipc/register.ts` | 94,9 % | 93,7 % | OK |
| `main/control/server/pipe-server.ts` | 93,4 % | 90,6 % | OK |
| `main/secrets/win-security.ts` | 97,7 % | 90,3 % | OK |
| `main/control/api/control-api.ts` (montagem da resposta do controle) | **88,6 %** | 78,9 % | **abaixo de 90 %** |
| `main/secrets/api-key-store.ts` (chave da API, SR-099..101) | **88,4 %** | 77,9 % | **abaixo de 90 %** |
| `main/ingest/engine.ts`, `service.ts` | 86,2 %, 81,5 % | 75,1 %, 71,1 % | decisão do ingestor; ramos de erro e watchdog; parte é exercida pelo worker em outro processo, invisível ao V8 |
| `main/security.ts` (`hardenSession`: permissões negadas, `webRequest` cancela rede) | **0 %** (32 linhas) | 0 % | cola do Electron; só o E2E (`permissions.spec.ts`, `csp.spec.ts`) a exercita. Um `security.test.ts` novo apareceu no disco depois da minha medição (não executado) |
| `main/window.ts` (webPreferences) | testes só de visibilidade | — | nenhum teste de unidade afirma `sandbox`/`contextIsolation`/`nodeIntegration` (QA-115) |
| `main/index.ts`, `control/index.ts`, `ipc/runtime-electron.ts`, `preload/index.ts` | 0 % | 0 % | raízes de composição; cobertas por `pnpm smoke` e pelo E2E (não executados por mim) |

## 3. As regras de negócio com número: o teste falha se o valor mudar?

**Método.** Mutação textual de **uma constante por vez, em memória**, por um plugin do Vite num arquivo de configuração fora do repositório (`scratchpad/mut/mutate.config.mjs`): o arquivo de produto no disco nunca é escrito (`git status` de `packages/`, `apps/` só mostra o que os outros leads editaram). Cada mutação roda com `--bail=1`; "KILLED" exige que o **teste que falhou seja pertinente à regra** (adjudiquei um a um; mortes por teste de tempo alheio estão marcadas como "falsa"). Para as constantes que vivem no `contracts`, rodei também o `desktop` e o `web` (os consumidores).

**Armadilha encontrada e contida.** O Vitest 5 guarda os módulos transformados em disco (`node_modules/.vitest-cache`, `fsModuleCache`, ligado por padrão) e a chave **não inclui os plugins**. Minha primeira rodada contaminou o cache com `MAX_MESSAGE_CHARS = 9e3` (3 entradas) e as mutações seguintes passaram a "sobreviver/morrer" por causa da mutação anterior. Parei, apaguei exatamente essas 3 entradas (conferi com `grep`: 0 restantes) e passei a rodar toda mutação com `fsModuleCache: false`. Nenhuma execução de teste de outro lead pode ter lido o valor mutado depois disso (as entradas foram removidas antes de qualquer execução minha de verificação). Registrado como QA-120.

### 3.1 Resultado das 20 mutações (regra a regra)

Legenda: **MORTA** = pelo menos um teste **pertinente** falhou; **SOBREVIVEU** = nenhum teste do repositório falhou por causa da mutação (rodei o pacote dono inteiro e os consumidores; ver notas). Linhas de teste = primeira linha do `describe`/`it` que matou. As falhas de testes de tempo alheios à regra (ex.: `scene/perf.test.ts`, `ingest/race.test.ts`) **não** contam como morte.

| # | Regra (número) | Constante (arquivo:linha) → mutação | Resultado | Teste que mata / observação |
|---|---|---|---|---|
| M01 | 8.000 caracteres por mensagem | `contracts/src/ipc.ts:26` `8_000 → 9_000` | **MORTA**, mas **não no pacote dono** | `contracts` 552/552 passam (os testes de `ipc.test.ts:417-427` usam `MAX_MESSAGE_CHARS`, não o literal). Morta por `apps/desktop/.../handlers.test.ts:880` ("description + /techlead over 8 000 characters is refused") e por `apps/web/.../agent-panel.test.tsx:224` ("counts code points … blocks above 8,000"), que têm o 8.000 escrito. O host tem o seu próprio 8.001 literal (`session-host/protocol.test.ts:131`, `api.test.ts:193`) |
| M12 | 8.000 unidades UTF-16 do texto no controle | `main/control/shared/ports.ts:14` `8_000 → 8_001` | **MORTA** | `control/api/control-api.test.ts:101` ("validates inputs before anything leaves the main") |
| M02 | 10 mensagens/min por agente | `ipc.ts:680` `max: 10 → 11` | **MORTA** (3 camadas) | `contracts/src/ipc.test.ts:367` (literal `{max:10,…}`), `main/ipc/register.test.ts:308` (11ª = `RATE_LIMITED`), `web/lib/fixtures/control.test.ts:118` |
| M03 | 30 ações/min | `ipc.ts:681` `max: 30 → 31` | **MORTA** (3 camadas) | `ipc.test.ts:367`, `register.test.ts:334` (pausa/retoma compartilham 30), `control.test.ts:271` |
| M04 | 5 respostas / 10 s (máx.) | `ipc.ts:682` `max: 5 → 6` | **MORTA só pelo contrato** | `ipc.test.ts:367`. O **main não tem teste** que faça `answerQuestion/answerPermission` esgotar o limite: `apps/desktop` 709 testes e `web` console/agent-panel 190 passam com 6 |
| M04b | 5 respostas / 10 s (janela) | `ipc.ts:682` `windowMs 10_000 → 20_000` | **MORTA só pelo contrato** | `ipc.test.ts:367`; `desktop` e `web`/console passam (95). Uma primeira execução do web morreu em `session-console.v12.test.tsx` ("asks three questions at once…") e a repetição focada passou: inconclusivo, não conto |
| M05 | Trava de 700 ms no **main** | `main/ipc/handlers-hosted.ts:42` `700 → 600` | **MORTA** | `main/ipc/interactions.test.ts:174` ("CARD_TOO_RECENT before 700 ms") |
| M06 | Trava de 700 ms na **UI** | `web/components/console/approve-guard.ts:10` `700 → 600` | **SOBREVIVEU** no teste pertinente | `session-console.cards.test.tsx` (20 testes, incluindo "locks the two approvals for 700 ms" `:41`, que só confere "travado ao montar e destrava depois") passa com 600. Só o teste de ponta a ponta `session-console.test.tsx:34` morreu numa execução (morte indireta, temporizada). O valor 700 está em 3 lugares sem amarração: token `permission-card.approve-delay` (`tokens.test.ts:125`), `approve-guard.ts:10`, `handlers-hosted.ts:42` (QA-113) |
| M07 | Pausa máxima (`maxPauseMs` 565 s) | `ports.ts:20` `RELEASE_MARGIN_MS 5_000 → 0` (MAX_PAUSE_MS 565.000 → 570.000) | **SOBREVIVEU** | `desktop` completo: 1.678 passam + 2 pulados. `contracts` só exige `positive()` (`ipc.ts:802, 839`); `handlers.test.ts:294` usa `565_000` como dado de fixture, não como asserção sobre a constante |
| M07b | idem | `ports.ts:18` `CLIENT_MAX_WAIT_MS 570_000 → 600_000` | **SOBREVIVEU** | só falharam os 7 testes de integração com o exe real que já falhavam no disco (QA-122); nenhum pertinente |
| M08 | Pedido de interação expira em 30 min | `session-host/worker/interactions.ts:47` `30 → 31` min | **SOBREVIVEU** | `session-host` 427 passam; os testes passam `timeoutMs: 60_000` (`interactions.test.ts:45`) e nunca a constante padrão |
| — | `unconfirmed` em 60 s | **não existe constante nem código** | **sem o que mutar** | QA-101 (ALTA) |
| M09 | Teto de 64 KB por string | `ipc.ts:25` `65_536 → 70_000` | **SOBREVIVEU** | `contracts` 552, `desktop` 1.693 e `web` passam; os testes usam `MAX_STRING_LENGTH + 1` (`ipc.test.ts:430`); nenhum 65.537 literal em lugar nenhum |
| M09b | Teto de 64 KB da requisição do pipe | `ports.ts:8` `64 KiB → 65 KiB` | **MORTA** | `control/server/pipe-server.test.ts:305` ("request above 64 KiB: closed, log request-too-big") |
| M10 | Página de 200 | `ipc.ts:28` `200 → 201` | **SOBREVIVEU** | `contracts` 552 e `desktop` passam; os testes usam `MAX_PAGE_LIMIT + 1` (`ipc.test.ts:448-449`); nenhum 201 literal |
| M11 | `queue_full` por alvo (100) | `ports.ts:26` `100 → 101` | **MORTA** | `control/domain/control-state.test.ts` ("refuses message 101 of a target") e `control-api.test.ts:289` |
| M11b | `queue_full` total (1.000) | `ports.ts:28` `1_000 → 1_001` | **MORTA** | `control-state.test.ts:652` ("the caps are the ports constants and cannot be raised") |
| M13 | Bloco entregue ao agente ≤ 9.000 unidades | `ports.ts:12` `9_000 → 9_001` | **SOBREVIVEU** | `desktop` completo 1.688 passam; os testes de `control-state` injetam `maxContextUnits` próprio |
| M14 | Chamadas retidas por sessão (64) | `ports.ts:24` `64 → 65` | **SOBREVIVEU** | `desktop` completo 1.691 passam (SR-037: acima disso vai `none`; sem teste do número) |
| M15 | 6 notificações/min | `notifier.ts:74` `perWindow 6 → 7` | **MORTA** | `notifications/notifier.test.ts:269` ("LG-09: at most 6 per minute…") |
| M16 | `HOOK_TIMEOUT_MS` 600 s | `ports.ts:16` `600_000 → 660_000` | **SOBREVIVEU (mutante equivalente)** | a constante só é exportada: `rg HOOK_TIMEOUT_MS apps/desktop/src` mostra uso apenas em `ports.ts`. O timeout real (600 s) é de `packages/hooks`, fixado em `hooks-block.test.ts:84` e `data-dirs-and-config.test.ts:126` |

**Contagem.** Das 20 mutações com código: **11 mortas** (M01 só fora do pacote dono, M12, M02, M03, M05, M09b, M11, M11b, M15 e M04/M04b só pelo contrato) e **9 sobreviveram** (M06, M07, M07b, M08, M09, M10, M13, M14, M16). Das 9, M16 é mutante equivalente (constante morta). Sobram **8 regras com número cujo valor pode mudar sem que nenhum teste falhe**: pausa máxima (565 s), 30 min do pedido, 64 KB do contrato, página de 200, 9.000 unidades, 64 retidas, trava de 700 ms na interface e o limite de 5 respostas no main. Isso reprova o critério do G-QA-02 ("cada regra … tem teste que falha se o valor mudar, amostra de 10 mutações, cada uma derrubando ≥ 1 teste") para 8 regras (9 das 20 mutações; 1 equivalente) → **QA-112**.

Reprodução: `node scratchpad/mut/run-mutations.mjs scratchpad/mut/spec2.json scratchpad/mut/results.json` (spec2 = rodada com exclusões de testes pesados; spec3/4/5 = reexecuções dos sobreviventes com o pacote inteiro). Saídas cruas: `docs/qa/evidencias/2026-10-28/o3-qa-01.1/mutacoes-*.json` e `mutacoes-run*.log`.


## 4. Lacunas por regra/arquivo (severidade sugerida e área dona)

| Regra / arquivo | Cobertura atual | Lacuna | Severidade | Área |
|---|---|---|---|---|
| `packages/hooks/src/installer.ts`, `backup.ts` (verificação pós-escrita, restauração) | 89,6 % / 79,9 % e 87,3 % / 65,4 % | 7 motivos de recusa da verificação e `RESTORE_FAILED` nunca executados | **ALTA** (QA-103) | backend |
| Trilha `user_action` (RF-21, SR-040) | 5 de 16 ações | 11 ações sem produtor; teste de varredura de handlers inexistente | **ALTA** (QA-102) | backend |
| `unconfirmed` em 60 s | sem código | regra do contrato sem implementação nem teste | **ALTA** (QA-101) | backend |
| Constantes sem teste que as fixe | ver §3 | MAX_PAUSE_MS, 30 min, 9.000 unidades, 64 retidas, 64 KB, página 200 | MEDIA (QA-112) | backend |
| `main/control/api/control-api.ts`, `secrets/api-key-store.ts` | 88,6 % e 88,4 % | abaixo da meta de segurança de 90 % | MEDIA (QA-121) | backend |
| `main/security.ts`, `window.ts` (hardening) | 0 % / só visibilidade | sem teste de unidade que falhe se `sandbox`/`contextIsolation`/permissões mudarem | MEDIA (QA-115) | backend |
| `packages/core/src/redact` ramos | 88,0 % | 2 pontos abaixo da meta em ramos; linhas 99,3 % | BAIXA | backend |
| `apps/web/.../trail-section.tsx` | 20,7 % | seção "Suas ações" quase sem teste | MEDIA (ligada a QA-102) | frontend |
| `office-engine` desenho Pixi | 1-2 % | coberto só por V/E (V `fixme`, nada executado) | MEDIA (dono: QA-E2E) | frontend |
| `office-engine/src/runtime/easing.ts` | 67,7 % | funções de easing sem caso | BAIXA | frontend |
| `db/src/repos/tx.ts` | 72,2 % / 37,5 % | helper de transação: ramos de erro | BAIXA | dados |
| `brand-assets/src/pixel/scene.ts` | 72,8 % / 57,1 % | composição de cena: ramos de luz/estado | BAIXA | design |
| Rust (observe, ctl, redact) | sem medida | `cargo test` não rodado; sem ferramenta de cobertura | MEDIA (QA-109) | backend |
