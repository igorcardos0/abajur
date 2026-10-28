STATUS: APROVADO_COM_RESSALVAS
Tarefa: O3-CORR ciclo 1 (gate O3-SE-02) | Lead: lead-backend | Data: 2026-10-28 | Modelo: Opus 5.5

Tipo CORRECAO: tudo feito pelo lead, sem subagentes (PROTOCOLO §2 e §4). Nenhum commit (o techlead commita).

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| nenhum | CORRECAO é do lead | — |

## Correções feitas pelo lead

### Redact: catálogo 1.1.5 (`1.1.5+bdee269181d2`)
- `rules.json`: SHA-256 `dfe35db406719068eb30cf69848696c11be87dea9867d874ae531a8d41f8353b`, 48 regras.
- **SEC-035** (7 formas de senha):
  - `xml_element` aceita atributos;
  - regras novas: `xml_entry_key`, `yaml_anchor_value`, `cli_net_use`, `cli_redis_password`, `cli_sshpass`, `pgpass_line`;
  - a primeira versão do `cli_redis_password` (janela de argumentos) saiu polinomial no recheck. Ficou o desenho do
    `cli_docker_login`: o literal `redis-cli` é o contexto.
- **SEC-049**: walker TS (`maskNumberUnderKey`) e Rust (`mask_number`).
  - Um número ≥ 1000 sob uma chave com literal passa pelo `maskPair` como `"chave":"<dígitos>"`.
  - Contadores de tokens, números pequenos, arrays e chaves sem contexto continuam números.
- Vetores:
  - regressão `P-R038`–`P-R045` e `N-R007`–`N-R008`;
  - conformidade com 356 casos (31 novos, nenhuma saída antiga mudou).
- Contrato `docs/contratos/redact-regras.md` v1.2: §6.8, changelog, tabela de regras e versão vigente.
- **P-2 do frontend**: `detectSecrets(text)` em `@escritorio/core/redact`.
  - Devolve só os ids das regras.
  - Usa um redactor próprio, criado na primeira chamada (não pesa no import).

### Core e contratos
- **SEC-044**: `assumeRedacted` saiu da entrada principal e foi para `@escritorio/core/trusted`.
  - Os imports internos foram atualizados.
  - `redacted.test.ts` prova a ausência na entrada principal.
- **SR-129**: o tipo `RedactedState` foi publicado; `createSnapshot` é o único produtor (teste de tipos `redacted-state.test.ts`).
- **SEC-039**: `jsonBoundsViolation` é iterativo e roda antes do `z.json()`.
  - `JsonObjectSchema` e `JsonValueSchema` passaram a ser limitados.
  - `ReplaySnapshot.state` deixou de ser `z.unknown()`.
  - Teste: `json-bounds.test.ts`.

### Desktop
- **SEC-043**: os ids de uma linha salva só com metadados vêm só do nível 1 do payload, na cabeça (gêmeo do Rust); a cauda nunca é lida.
- **Pedido O3-CORR-1-dados**:
  - `RedactedEvent` no engine e no pipeline;
  - `NOT_REDACTED` separa o evento do lote;
  - `trustRedacted('fixture')` no teste do REC-23;
  - `diskSpaceLevel` a cada 30 s, com `metadataOnly` quando o disco está crítico. Os códigos `disk_low` e `disk_critical` são avisos e não param a ingestão;
  - `INTEGRITY_CHECK_FAILED` vira `db_integrity_failed`: modo de recuperação, o banco não é reaberto sozinho;
  - `BACKUP_FAILED` vira `db_backup_failed`;
  - **achado próprio:** com `migrationsDir`, o caminho de produção, o backup do SR-127 nunca rodava. O engine agora chama `backupDatabase` antes de migrar.
- **SR-051**:
  - `IngestedBatch.events` e `pushEvents` passaram a `RedactedEvent`;
  - a fachada do worker remarca os eventos com `trustRedacted(e, 'store')` depois da troca de thread;
  - `@ts-expect-error` em `push.test.ts`.
- **SEC-036**:
  - prefixos `--`, `-` e `/`;
  - `app.commandLine.hasSwitch`;
  - `guardDevTools`, que fecha o DevTools no `devtools-opened` do app empacotado.
- **SEC-028 / SR-079**:
  - `webcontents-guard.ts` destrói todo WebContents que não veio da fábrica; só o DevTools em dev é aceito;
  - `window.ts` recusa preferências fora da tabela e registra as janelas.
- **SEC-037**: o runtime real em dev só sobe com `ESCRITORIO_DEV_RUNTIME=1` (`dev-runtime.ts`, `.env.example`).
- **P-1 do frontend (SEC-027 / SR-120)**, no `csp.ts`:
  - CSP de produção com `default-src 'none'`, `font-src 'self'` e `media-src`, `worker-src` e `manifest-src` em `'none'`;
  - **Trusted Types imposto**: `require-trusted-types-for 'script'; trusted-types default`;
  - o modo dev e o cabeçalho report-only não mudaram.
- **SEC-050**: `race.test.ts` + `race-writer.fixture.ts`. O escritor roda em outro processo e a limpeza a cada 1 s.

### Hooks (SEC-038)
- `build:native` sem test-args, `make-manifest` 0.1.0 e `stage:hooks`.
- `release/resources/hooks`: o hook declara `1.1.5+bdee269181d2`, `rules_source: core`, e o manifesto confere.
- Hashes:
  - hook: `be4cdadfc228372978bde7737a5be1920b3be88c57a492e95c6b2f671047daa2`;
  - ctl: `96666e6e3a2bfcc6287f480d1d1a6256529ae47deaaf6518fc03bfe0f368982c`.
- O `target/release` ficou com o build de produção e o manifesto dele.

## Provas de "falha antes, passa depois"
- **TS**: `o3-corr1.test.ts` e `corpus.test.ts` rodados com o `rules.json` e o `walker.ts` do HEAD.
  - 13 falhas, entre elas os 8 casos do SEC-035 e os 3 do SEC-049, mais P-R038..P-R045 no corpus.
  - Depois os arquivos foram restaurados.
- **Rust**: os testes `o3corr1_*` rodados no crate do HEAD (worktree temporário, já removido): 2/2 FAILED (`vazou: <password type="plain">…`).
- **SEC-043**: PoC no HEAD promove `agent_id: a0123456789abcdef`; agora ausente.
- **SEC-039**: profundidade 20 000 dava `RangeError`; agora `success:false`.
- **SR-127**: sem a correção não havia backup com `migrationsDir`; o teste novo exige 1 backup.

## Evidências finais
- `pnpm --filter @escritorio/core test`: **838/838**.
  - Inclui o recheck (76 regexes × 3 sementes, todos seguros), o fuzz e o corpus.
  - Corpus: recall 100 %, FP 0 %, preservação 99,30 %, JSON 100 %.
- `cargo test` do workspace com test-args: todos verdes (crate do redact 36 + 10 + 1 + 1 + 2).
- `redact-compare.mjs --build`:
  - forma canônica TS = Rust;
  - texto 544/544, evento 30/30;
  - o `surrogate_solto` fica fora, por ser irrepresentável.
- Desktop: **1 693/1 693** (95 arquivos), com o build de teste do hook para os testes com o hook real.
- Contracts: **557/557**.
- Typecheck limpo em core, contracts, desktop (com `scripts`), db, web e hooks. Lint limpo em core, contracts, desktop e hooks.
- Desktop `build`: `check-bundles` 6/6 PASS.
- **Corrida SR-048** em 600 s: **10 000 eventos, 0 perdidos, 0 duplicados**, 265 arquivos aposentados e apagados, e o spool ficou vazio.
- **Smoke de produção (janela oculta)**:
  - antes do Trusted Types: **53/53**. A ingestão no worker grava, então o `isRedacted` funciona no bundle;
  - com o Trusted Types imposto, o smoke original para em 18/20: as duas sondas de XSS agora são barradas mais cedo, com `TypeError`;
  - numa cópia temporária do smoke com as duas sondas ajustadas (já apagada): 50/53;
  - as 3 falhas são do servidor de controle, porque outro Electron (12:06, de outro lead) segurava o pipe `escritorio-ctl-<SID>`. Uma rodada sem o Trusted Types deu as mesmas 3;
  - a imagem de evidência da infra regravada pelo smoke foi restaurada.
- Repros do lead-seguranca:
  - `cod-g05-repro.mjs`: 7/7 sem vazamento;
  - `corr04-decisoes.mjs`: B1 mascarado; B3 (`pin`) intacto, porque `pin` não está no SR-058.

## Contratos publicados ou alterados
- `packages/core/redact/rules.json` 1.1.5 e `docs/contratos/redact-regras.md` v1.2.
- `@escritorio/core`:
  - `assumeRedacted` só em `/trusted`;
  - `RedactedState` novo;
  - `detectSecrets` em `/redact`.
- `@escritorio/contracts`: `JsonObjectSchema` limitado, `JsonValueSchema` novo, `ReplaySnapshot.state` JSON limitado.
- IPC do main: códigos novos de `lastErrorCode` (`disk_low`, `disk_critical`, `db_integrity_failed`, `db_backup_failed`).
- `.env.example`: `ESCRITORIO_DEV_RUNTIME`.

## SR pedidos ATENDIDOS (lado backend; o veredito é do lead-seguranca)
- **SR-048**: a corrida de 10 min e o teste de limpeza.
- **SR-051**: tipos `Redacted*` no banco (dados) e no push do IPC, com teste de tipos.
- **SR-079**:
  - fábrica com tabela e guarda global (unit);
  - falta o E2E com janela (`sandbox:false` destruída), que é do QA.
- **SR-086**:
  - switches com `-` e `/`, `hasSwitch` e `devtools-opened`;
  - falta a prova no app empacotado (O4-QA-02).

## Pendências, riscos e dependências
- Pedidos às outras áreas em `docs/techlead/pedidos/O3-CORR-1-backend.md`:
  - **infra**: duas sondas do `smoke.ts` com o Trusted Types imposto; `ESCRITORIO_DEV_RUNTIME` no `env.md`;
  - **QA**: `csp.spec.ts:99` com o Trusted Types; o import em `tests/perf/scripts/reduce-scene.mjs`;
  - **frontend**: textos dos códigos de disco e banco; o lint de `/trusted`;
  - **dados**: `saveSnapshot` pode passar a exigir `RedactedState`.
- O commit `227c23b` da infra levou junto arquivos meus em andamento (`index.ts`, `window.ts`, `webcontents-guard.test.ts`, `debug-switches.test.ts`), mas sem o `webcontents-guard.ts`, o `debug-switches.ts` e o `build-mode.ts` (da infra). O HEAD sozinho não compila: o próximo commit precisa levar a árvore inteira.
- Risco do `cli_redis_password`: um `-a <x>` de outro comando no mesmo texto que cita `redis-cli` também é mascarado. É excesso de máscara, escolhido em vez de ReDoS.
- Risco do `pgpass_line`: uma linha que começa com `a:1:b:c:d` também é mascarada.
- O `tool_use_id` e o `tool_name` que vêm depois de um valor enorme ficam ausentes numa linha salva só com metadados, como no Rust.
- Os exes MSVC não são reprodutíveis. Os hashes acima são do último build; o manifesto da O4 precisa vir do mesmo job.
