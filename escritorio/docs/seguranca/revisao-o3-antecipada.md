# Revisão de segurança antecipada (O3-SE-00)

| Item | Valor |
|---|---|
| Data | 2026-10-28 |
| Tarefa | O3-SE-00 (REVISAO). Briefing: `docs/techlead/tarefas/O3-SE-00-lead-seguranca.md` |
| Responsável | lead-seguranca (consolidação, triagem e reprodução), com seguranca-codigo, seguranca-auth-dados e seguranca-infra-supplychain (todos em opus) |
| Commits vistos | `d221f73` (auth-dados e infra), `764d5e0` → `1b1cdcb` (seguranca-codigo, retomada). O `1b1cdcb` não toca os caminhos revisados |
| Árvore | Suja por trabalho em andamento de outros leads: `packages/core/src/office-state/{derive,index,types}.ts`, `escritorio-redact/src/{lib,rules,tests}.rs` e pastas novas em `apps/desktop/src/main/` (`hooks-config/`, `ingest/`, `secrets/`, `notifications/`, `transcripts/`), que não foram revisadas |
| `rules.json` | **Duas versões vistas.** No início da tarefa (anexo comum e auth-dados): `catalog_version 1.0.2`, SHA-256 `8fe2ccae041fa4744171a516256e2631773757d76c562e1b6f10a87f2874ce9c`. Na revisão do redact (seguranca-codigo, 05:24Z e 05:34Z) e na conferência final do lead: `catalog_version 1.0.3`, SHA-256 `841cd3190027cf9fcf4c5c2b903557fbbba0e12e1d50fee872ff722a340edf32`. `REDACT_VERSION` TS = Rust = `1.0.3+98720e4c0e21`. **Os achados do redact valem para a 1.0.3** |
| Segredos reais | **Nenhum.** Árvore e histórico Git varridos (detect-secrets mais varredura própria por regex do SR-057). Todo valor encontrado é sintético (corpus, fixtures, vetores RFC) |
| Detalhe por frente | `docs/seguranca/evidencias/2026-10-28/{seguranca-codigo,seguranca-auth-dados,seguranca-infra-supplychain}/achados.md` |

Esta revisão é **antecipada**: ela não é o gate O3-SE-02, mas serve de base para ele. Se fosse o gate, o resultado seria **REPROVADO**, porque há 2 ALTA abertos (SEC-001, SEC-002).

## 1. Contagem (severidade × área dona)

| Área dona | CRITICA | ALTA | MEDIA | BAIXA | Total |
|---|---|---|---|---|---|
| lead-backend | 0 | 0 | 9 | 15 | 24 |
| lead-infra | 0 | 2 | 3 | 3 | 8 |
| lead-design + lead-frontend | 0 | 0 | 0 | 1 | 1 |
| **Total** | **0** | **2** | **12** | **19** | **33** |

Há ainda **9 itens informativos** (INF-COD-a…i, §4) e 9 requisitos novos sugeridos para o threat model (§6). Mapa dos IDs provisórios: COD-NN (seguranca-codigo), AUT-NN (seguranca-auth-dados), INF-NN (seguranca-infra-supplychain).

**Reprodução pelo lead:**
- SEC-001 e SEC-002 (as duas ALTA) reproduzidas em cópia temporária, com o pnpm só em modo de leitura (`config list`, `permissions list`): o gate sai com código 0 nos dois casos. A saída está em `evidencias/2026-10-28/lead-seguranca/repro-inf.out.txt`.
- SEC-003, SEC-004 e SEC-005 conferidas contra o redact TS 1.0.3: os três casos vazam e os controles são mascarados (`lead-seguranca/cod-spot.out.txt`).
- Linhas citadas em SEC-006 e SEC-033 conferidas na fonte.

## 2. Achados

Formato curto: o cenário completo, a PoC e o teste de regressão estão no `achados.md` da frente, sob o ID provisório entre parênteses.

### 2.1 ALTA

#### SEC-001 — `permissions` do pnpm 12.11 libera build e skills de qualquer pacote, e o gate passa (INF-01)
- Severidade: ALTA — CVSS:3.1/AV:L/AC:L/PR:L/UI:R/S:U/C:H/I:H/A:H (7,3) | CWE-1357, CWE-693
- Área dona: lead-infra
- Local: `scripts/verify-supply-chain.mjs:35` (`POLICY_KEYS` sem `permissions`) e `:156` (`checkPolicy`)
- SR/REC violado: SR-145 (SC-02, SC-17), REC-17
- Reprodução: cópia temporária com `permissions: {"*": {build: true, skills: true}}` no `pnpm-workspace.yaml`. O gate sai com código 0, e o `pnpm permissions list` mostra `Granted: * build, skills`. Reproduzido pelo lead.
- Correção: incluir `permissions` em `POLICY_KEYS`; proibir `"*"` e `skills: true`; exigir para cada `build: true` uma linha no runbook §8.3. O melhor é o gate **falhar em qualquer chave de topo desconhecida** (allowlist).

#### SEC-002 — `pnpm-workspace.yaml` aninhado num pacote vira a raiz do pnpm e anula a política (INF-02)
- Severidade: ALTA — CVSS:3.1/AV:L/AC:L/PR:L/UI:R/S:U/C:H/I:H/A:H (7,3) | CWE-1357, CWE-427
- Área dona: lead-infra
- Local: `scripts/verify-supply-chain.mjs:96` (só lê o YAML da raiz) e `:774` (`workspaceManifests`)
- SR/REC violado: SR-144, SR-145
- Reprodução: `apps/web/pnpm-workspace.yaml` com `dangerouslyAllowAllBuilds: true` e `minimumReleaseAge: 0`.
  - O gate sai com código 0.
  - Com cwd em `apps/web`, o `pnpm config list` dá `minimumReleaseAge=0`, `dangerouslyAllowAllBuilds=true`, sem `trustPolicy` e sem `verifyDepsBeforeRun` (o padrão volta a `install`).
  - Na raiz, os valores continuam 4320, `no-downgrade` e `warn`.
  - Reproduzido pelo lead. Que o Turborepo dispare um install nesse diretório é inferência, não foi executado.
- Correção: procurar `pnpm-workspace.y{a,}ml`, `.pnpmfile.*` e `.npmrc` em toda a árvore versionada (`git ls-files`) e falhar em qualquer arquivo fora da raiz.

### 2.2 MEDIA — lead-backend

#### SEC-003 — Senhas em formatos comuns passam em claro (TS e Rust) (COD-01)
- MEDIA 5,5 — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N | CWE-312
- Local: `packages/core/redact/rules.json` (regras `assignment_*` e `entropy_near_keyword`)
- SR/REC violado: SR-058 (espírito), SR-072, REC-06
- Reprodução: `seguranca-codigo/scripts/redact-forms.mjs`. Com senha de 12 caracteres, vazam nos dois motores: YAML com o valor na linha seguinte ou em bloco `|`/`>`, XML `<password>`, `<add key value>`, tabela Markdown, SQL `IDENTIFIED BY` e `password=\r\n valor`. O lead conferiu os casos YAML e SQL no TS.
- Correção: regras novas no catálogo para essas 8 formas, com prefixo literal e quantificadores limitados, mais casos novos em `regressao.jsonl`.

#### SEC-004 — Marcador `[REDACTED:…]` forjado colado ao valor faz o redact pular o valor (COD-02)
- MEDIA 4,7 — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:H/I:N/A:N | CWE-184
- Local: `packages/core/src/redact/engine.ts:556`, `:577-585` e `:654-661`; `escritorio-redact/src/engine.rs:211` e `:232`
- SR/REC violado: SR-056, SR-052, SR-053
- Reprodução: `password=<v>[REDACTED:x]fim` vaza no TS e no Rust. O lead reproduziu no TS.
- Correção: quando a máscara sobrepõe só spans de marcador, cortá-la até o marcador em vez de descartar o match; ou tirar `[` das classes de valor.

#### SEC-005 — Visão base64 desiste em silêncio depois de 64 sequências ou de 16 KiB (falha aberta) (COD-03)
- MEDIA 5,5 — CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N | CWE-636
- Local: `packages/core/src/redact/views.ts:474` e `:494`; `escritorio-redact/src/views.rs:357-362`; `rules.json` (`views.base64`)
- SR/REC violado: SR-061, SR-054
- Reprodução: o base64 de uma chave AWS sintética depois de 64 ou mais blobs vaza nos dois motores; sozinho, é mascarado. O lead reproduziu no TS com 70 blobs.
- Correção: ao atingir o limite com sequências ainda não examinadas, falhar fechado (`budget_exceeded`) ou mascarar como `[REDACTED:base64_nao_examinado]`.

#### SEC-006 — Reducer `office-state` com custo superlinear: 4000 agentes levam 39 s (COD-04)
- MEDIA 4,7 — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:N/I:N/A:H | CWE-407
- Local:
  - `packages/core/src/office-state/reducer.ts:215`: `nextInstance`, com `while (used.includes(...))` depois de varrer todos os agentes;
  - `:147`: `put` copia o mapa inteiro a cada evento;
  - `:528-529`: `addDistinct`;
  - `records.ts:25`: `withOwn`;
  - `dedup.ts:38-46`: baldes de 12 bits.
- SR/REC violado: robustez (DoS por cardinalidade); afeta o SR-003/SR-034 por tabela, se o reducer rodar no main.
- Reprodução: `poc/reducer-cardinality.mjs`. 500 agentes levam 182 ms; 1000, 1,1 s; 2000, 7,0 s; 4000, 39,2 s. Com 16 000 `filesRead`, 5,2 s. Os vetores são replay importado, sessão longa e a forja do SEC-007.
- Correção: índice por nome de instância, estrutura persistente para `agents`/`sessions`, tetos com agregação ("+N") e benchmark com orçamento.

#### SEC-007 — `agent_id`/`tool_use_id` forjáveis quando o stdin passa de 1 MiB (AUT-01)
- MEDIA 4,5 — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:L | CWE-20, CWE-345
- Local: `packages/hooks/native/crates/hook-common/src/fields.rs:115-152`; `escritorio-hook-ctl/src/protocol.rs:47-56`
- SR/REC violado: SR-034, SR-064
- Cenário: injeção de prompt monta um `tool_input` com a chave crua `"agent_id":"<subagente>"` e mais de 1 MiB. A varredura da cabeça promove esse valor. Resultado: a ferramenta escapa de um "Parar"/pausa do agente principal ou rouba a entrega de mensagens. Verificado por leitura de código; a PoC no binário fica para o gate.
- Correção: tokenizador JSON em streaming que extrai só as chaves de nível 1. Requisito para a O2: com `truncated:true`, aplicar o estado mais restritivo da sessão.

#### SEC-008 — Servidor do mesmo SID com integridade baixa ou AppContainer passa nos passos 2–5; chave legível por esse processo (AUT-02)
- MEDIA 6,6 — CVSS:3.1/AV:L/AC:H/PR:H/UI:N/S:C/C:L/I:H/A:L | CWE-287, CWE-269
- Área dona: lead-backend; dependência do lead-infra para os fuses (SR-134)
- Local: `hook-common/src/win.rs:230-241`; `escritorio-hook-ctl/src/main.rs:175-206`; `docs/contratos/controle-pipe.md:64-77`
- SR/REC violado: REC-01, SR-021 (reinterpretado), SR-012
- Reprodução: leitura de código. Não há nenhuma checagem de `TokenIntegrityLevel`/`TokenIsAppContainer` nem do rótulo da chave. A PoC com processo de integridade baixa fica para o gate.
- Correção: exigir integridade ≥ Medium e token não AppContainer no mesmo handle; criar a chave com DACL protegida e rótulo `NO_READ_UP` (O2); a allowlist de imagem só conta depois do SR-134.

#### SEC-009 — `RedactedEvent` fabricável sem o redact; balão recebe string crua (AUT-06, com a nota de SR-066 do COD)
- MEDIA 4,7 — CVSS:3.1/AV:L/AC:H/PR:N/UI:R/S:U/C:H/I:N/A:N | CWE-693
- Local:
  - `packages/core/src/ports.ts:17-26`: `assumeRedacted` público na entrada browser-safe;
  - `ports.ts:63-73`: `BalloonInput` com `string`;
  - `packages/contracts/src/ipc.ts:446` e `:747`: IPC tipado com `NormalizedEvent` cru;
  - uso em produção em `apps/web/src/lib/scene/store.ts:227` e `:268` (a verificar no gate).
- SR/REC violado: SR-051, SR-066
- Correção: mover `assumeRedacted` para os subcaminhos `/testing` e `/store` e proibir o uso por lint; fazer `redactText` devolver `RedactedString`; usar no IPC um schema com saída marcada.

#### SEC-010 — Origem de dev aceita `localhost` e qualquer porta, sem conferir quem escuta (INF-05)
- MEDIA 6,0 — CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:H/I:H/A:N | CWE-346
- Área dona: lead-backend (autor: lead-infra, O0-IN-01); o `apps/desktop/scripts/dev.ts` é do lead-infra
- Local: `apps/desktop/src/main/env.ts:8`; `apps/desktop/scripts/dev.ts:44`
- SR/REC violado: SR-080 (SC-13)
- Correção: aceitar só `127.0.0.1:3417` e conferir o PID dono da porta antes de carregar. Vale apenas para dev (`!isPackaged`).

#### SEC-011 — A partida não aborta com `--remote-debugging-port`, `--inspect` ou `--no-sandbox` (INF-06)
- MEDIA 5,6 — CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:H/I:H/A:N | CWE-489
- Área dona: lead-backend (autor: lead-infra, O0-IN-01)
- Local: `apps/desktop/src/main/index.ts:84`
- SR/REC violado: SR-086 (NAO_ATENDIDO)
- Correção: em produção, conferir `process.argv`/`app.commandLine` antes do `ready` e sair; tratar `devtools-opened`. Complementa os fuses do SR-134 (O4).

### 2.3 MEDIA — lead-infra

#### SEC-012 — Espaço Unicode (U+FEFF, U+00A0, U+3000) na chave: o gate lê a política e o pnpm a ignora (INF-03)
- MEDIA 6,0 | CWE-436
- Local: `scripts/lib/mini-yaml.mjs:266`
- SR/REC violado: SR-145
- Reprodução: harness B01–B03. O gate passa, e o pnpm ignora a chave (vale o padrão).
- Correção: recusar no parser qualquer caractere fora de `[A-Za-z0-9_-]` na chave e qualquer espaço que não seja ASCII.

#### SEC-013 — `registry`/`registries` no YAML e `npm_config_registry` no ambiente não são verificados (INF-04)
- MEDIA 6,0 | CWE-494, CWE-829
- Local: `scripts/verify-supply-chain.mjs:35` e `:374`
- SR/REC violado: SR-145, REC-17
- Reprodução: harness B23, B24 e B26 (o registro efetivo vira o do atacante). As hashes de integridade do lockfile protegem as versões já fixadas, o que limita o impacto às resoluções novas.
- Correção: proibir `registry`/`registries` diferentes do oficial e conferir o ambiente no `pnpm verify`.

#### SEC-014 — O gate não cobre `overrides` externos, `auditConfig`, `packageManager`/`devEngines` (INF-07)
- MEDIA 5,0 | CWE-1357
- Local: `scripts/verify-supply-chain.mjs:58`
- SR/REC violado: SR-145, SR-147
- Reprodução: harness B28, B29, B30 e B40.
- Correção: a allowlist de chaves do SEC-001 cobre a maior parte; validar `overrides` contra o runbook.

### 2.4 BAIXA — lead-backend

| ID | Título | Local | SR | Correção (resumo) |
|---|---|---|---|---|
| SEC-015 (COD-05) | O rollback do instalador restaura o backup às cegas e apaga a escrita concorrente de outro processo (PoC: escrita perdida) | `packages/hooks/src/installer.ts:276-305`, `backup.ts:146-176` | SR-018, SR-019 | Restaurar só se o arquivo atual tiver o SHA-256 que gravamos; se não tiver, `CONCURRENT_MODIFICATION` e `mergeUninstall` sobre o conteúdo atual |
| SEC-016 (COD-06) | O hook segue junction pré-criada no spool (PoC: arquivo gravado fora); spool sem DACL | `escritorio-hook/src/main.rs:111-122`, `spool.rs:155` | SR-004, SR-012, REC-06 | `FILE_FLAG_OPEN_REPARSE_POINT` ou `GetFinalPathNameByHandleW`, mais DACL na O2 |
| SEC-017 (COD-07) | `entropy_near_keyword` reprovada no recheck (polinomial); 91,8 ms em 1 MiB; o `redos.test.ts` do backend falha (62/63) | `rules.json` (`entropy_near_keyword`) | SR-071, SR-062 | Achatar o contexto num grupo repetido limitado; recheck com 3 sementes |
| SEC-018 (COD-08) | JWT com payload acima de 8 KiB não casa; no `Bearer`, só 1 024 caracteres são mascarados e a assinatura sai | `rules.json` (`jwt`, `*_header`) | SR-057, SR-055 | Estender a máscara até o fim da sequência de caracteres de token |
| SEC-019 (AUT-03) | Corrida de PID: o processo servidor é aberto duas vezes nos passos 3–4 | `escritorio-hook-ctl/src/main.rs:184-197`, `win.rs:209-241` | REC-01 | Abrir uma vez só e tirar imagem, token e integridade do mesmo handle; reconferir o PID |
| SEC-020 (AUT-04) | O binário de produção aceita `--allow`, `--key-file`, `--pipe` e cai em `LOCALAPPDATA` | `hook-common/src/config.rs:62-66, 174-267` | SR-008 | Pôr os args atrás da feature `test-args`; sem config, silêncio |
| SEC-021 (AUT-05) | O cliente não confere dono nem ACL da chave | `escritorio-hook-ctl/src/main.rs:201-206` | SR-012 | `GetSecurityInfo` antes do HELLO → `key-acl-weak` |
| SEC-022 (AUT-07) | `z.json()` sem limite de profundidade (`RangeError` lançado); `ReplaySnapshot.state` sem schema | `packages/contracts/src/json.ts:83`, `ipc.ts:220, 319, 446, 747` | SR-075, SR-042 | `BoundedJsonSchema` via `toSafeJson` |
| SEC-023 (AUT-08) | `additionalContext` deixa passar bidi e largura zero; com chave duplicada, vale a última | `escritorio-hook-ctl/src/protocol.rs:107-119` | SR-036 | Remover `Cf` de bidi e largura zero; recusar chave duplicada |
| SEC-024 (AUT-09) | Nome de pipe previsível + DACL padrão do Node: outra conta pode fazer squatting e tirar o controle do ar | `docs/contratos/controle-pipe.md:47-60` | SR-025/026 (reinterpretados), SR-037 | Na O2: pipe nativo com DACL restrita, alerta e "controle indisponível" na UI |
| SEC-025 (INF-08) | Permissões tratadas só no `defaultSession`; sem Bluetooth/`select-*-device`; corretor ligado; filtro do `webRequest` parcial | `apps/desktop/src/main/security.ts:11, 24` | SR-082, SR-085 | Handlers por sessão e partição, `setSpellCheckerEnabled(false)`, filtro `<all_urls>` |
| SEC-026 (INF-09) | Handler `app://` sem allowlist de extensão (serve `.exe` e `.env`) e sem `initiatorOrigin` | `apps/desktop/src/main/protocol-handler.ts:147`, `mime.ts:35` | SR-083 | Allowlist de extensões e recusa de `%` codificado |
| SEC-027 (INF-10) | CSP de produção mais larga que a do §4.12 em 5 diretivas, sem justificativa | `apps/desktop/src/main/csp.ts:19` | SR-084 | Estreitar as diretivas ou registrar em ADR (o `worker-src` depende do PixiJS, lead-frontend) |
| SEC-028 (INF-11) | A guarda `web-contents-created` não destrói `webContents` fora da configuração | `apps/desktop/src/main/security.ts:66` | SR-079 | Validar `getLastWebPreferences` e destruir |
| SEC-029 (INF-14) | O `build.rs` do redact aceita regras por variável de ambiente e cai no exemplo v0 só com aviso. Dono compartilhado com o lead-infra (pipeline de `dist`) | `escritorio-redact/build.rs:36-53` | SR-138, SR-067 | Falhar o build sem `rules.json`; variável só com feature de teste |

### 2.5 BAIXA — lead-infra

| ID | Título | Local | SR | Correção (resumo) |
|---|---|---|---|---|
| SEC-030 (INF-12) | Renderer fora do ASAR: o manifesto da CSP não protege os chunks JS; o bundle de produção leva código de dev e `.map`. Partes de comentário e de `paths.ts` cabem ao lead-backend | `apps/desktop/src/main/paths.ts:20`, `scripts/csp-manifest.ts:1` | SR-135, SR-136 | Renderer dentro do ASAR com integridade (O4); remover o dev do build |
| SEC-031 (INF-13) | `pnpm audit --prod` não enxerga o Electron (devDependency); falta `verify:security`; Electron 45.0.0 com 45.1.0 já publicado | `package.json` (raiz), catálogo | SR-148, SR-151 | `verify:security` com audit completo + OSV; atualizar depois das 72 h |
| SEC-032 (INF-15) | Telemetria do Next e do Turborepo só "opcional" no `.env.example` | `turbo.json:6`, `.env.example:9` | SR-152 | `NEXT_TELEMETRY_DISABLED=1` e `TURBO_TELEMETRY_DISABLED=1` nos scripts |

### 2.6 BAIXA — lead-design (`packages/brand-assets`) + lead-frontend (`packages/office-engine`)

| ID | Título | Local | SR | Correção (resumo) |
|---|---|---|---|---|
| SEC-033 (COD-09) | Agente chamado `constructor`/`__proto__`/`toString` lança exceção na composição e fica invisível; o atlas cresce sem teto por nome distinto (PoC headless) | lead-design: `packages/brand-assets/src/pixel/recipes.ts:75`. lead-frontend: `packages/office-engine/src/render/renderer.ts:595-599`, `atlas.ts:1-3` | SR-042 (analogia) | `Object.hasOwn` nos lookups por nome; arte de visitante por `hash(nome) mod N`; teto/LRU no atlas; `try/catch` em `ensureAgent` |

## 3. Falsos positivos e triagem (resumo)
- **Semgrep (seguranca-codigo):** 284 alertas em 131 regras, triados até **0 achados confirmados**; os achados COD vieram da revisão manual.
  - O lead corrigiu duas regras próprias com defeito (§7) e rodou de novo as regras próprias (`seguranca-codigo/raw/semgrep-regras-proprias-v2.json`).
  - A `escritorio-child-process` caiu de 76 FP para 17 usos reais. Todos estão em bench, test-server, scripts ou `apps/desktop/src/main/control/**`, que fica fora do escopo e vai para o gate.
  - A `escritorio-json-parse-sem-schema`, que estava zerada, deu 59 alertas. Os do escopo foram conferidos: `normalize.ts:321,600` (validação zod depois do `toSafeJson`), `walker.ts` (`FORBIDDEN_KEYS`), `snapshot.ts:48` (clone do próprio estado), `index.ts:47` (passa por `parseCspManifest`) e o gate (lê arquivos do próprio repositório). Nenhum é achado.
- **Semgrep e Electronegativity (casca Electron):** 9 e 4 alertas, todos falso positivo ou fora do escopo (`seguranca-infra-supplychain/achados.md` §8).
- **Segredos:** os 12 casos marcados "revisar" e os 46 arquivos fora do padrão no detect-secrets são sintéticos ou artefatos ignorados pelo Git (`seguranca-codigo/achados.md` §5.2).
- **Dependências:** `pnpm audit --prod` deu 0; o audit completo deu 1 BAIXA (`deepmerge`, só em dev). `cargo audit` não compilou; a compensação foi a revisão manual do `Cargo.lock` (23 crates, todos do crates.io com checksum).

## 4. Informativos (sem cenário dentro do modelo ou já mitigados)
- **INF-COD-a:** nomes reservados do Windows (`NUL`, `CON`) como `session_id`.
- **INF-COD-b:** `agent_type` e `project_dir` não passam pelo redact no hook.
- **INF-COD-c:** `CLAUDE_PROJECT_DIR` está fora da allowlist literal do SR-001.
- **INF-COD-d:** symlink no `settings.json` é trocado por arquivo comum (seguro, mas quebra dotfiles sem aviso).
- **INF-COD-e:** a identificação das nossas entradas não exige a pasta.
- **INF-COD-f:** o manifesto de integridade é autorreferente.
- **INF-COD-g:** o watchdog pode deixar linha parcial (quarentena no ingestor).
- **INF-COD-h:** `perf-hook` só existe se o host chamar (conferir no `apps/web`).
- **INF-COD-i:** o motor não tem sink de DOM; o texto vira pixels, truncado e com LRU; `pixi.js/unsafe-eval` é compatível com a CSP sem `unsafe-eval`.

## 5. SR atendidos por pacote (base do gate O3-SE-02)

Legenda:
- **A** = ATENDIDO, **P** = PARCIAL, **N** = NAO_ATENDIDO, **O** = OBSOLETO pelo ADR-009 (com o controle substituto), **2/4** = NAO_APLICAVEL_AINDA (onda 2/4).
- A evidência curta de cada item está na matriz da frente indicada.

| Pacote | Atendidos (evidência na frente) | Parciais / não atendidos | Obsoletos e a fazer na O2/O4 |
|---|---|---|---|
| `packages/contracts` + `docs/contratos` (auth-dados §6, §8) | **A:** SR-042, SR-043 (contrato), SR-073, SR-076, SR-077, SR-100, SR-101 (contrato); schema do `redact-rules` recusa regex perigosa (lookaround, backreference, ilimitado, aninhado); `.strict()` em todas as fronteiras; 450/450 testes | **P:** SR-075 (SEC-022). **N:** SR-051 (SEC-009) | **2:** SR-074, SR-078, SR-039/040 (limites declarados) |
| `packages/hooks`: observe (Rust) (codigo §4) | **A:** SR-001 (com desvio documentado), SR-002, SR-003, SR-005, SR-006, SR-064 (formatos), REC-07 | **P:** SR-004 (SEC-016), SR-064 em payload grande (SEC-007), REC-05, REC-06 | **2:** SR-012 |
| `packages/hooks`: ctl e pipe (Rust) (auth-dados §1, §8) | **A:** passos 1, 2 e 5 do contrato §4 (SQOS Identification, dono == SID, HMAC mútuo com contextos distintos e `ct_eq`); SR-033, SR-035, SR-037, SR-038 (cliente); REC-03, REC-04, REC-14; SR-010 reinterpretado (controle só em `PreToolUse`, nunca em `PermissionRequest`) | **P:** passos 3–4 (SEC-008, SEC-019), SR-034 (SEC-007), SR-036 (SEC-023), REC-01 | **O:** SR-011, SR-021, SR-024..SR-029 (pipe autenticado, chave HMAC); SR-030 reinterpretado A no cliente; SR-027/SR-142 (sem guardião: app fechado = silêncio). **2:** SR-031, SR-032, servidor (requisitos §7 do auth-dados) |
| `packages/hooks`: instalador TS (codigo §4) | **A:** SR-007, SR-009, SR-010, SR-013, SR-015, SR-016 (1 000 casos property), SR-020, SR-022 | **P:** SR-008, SR-014, SR-017, SR-018, SR-019 (SEC-015) | **2:** SR-012, SR-023 |
| `packages/core`: reducer, métricas e balão (codigo §4) | **A:** SR-042 (`getOwn`/`setOwn`, testes `__proto__`) | **P:** SR-066 (SEC-009); robustez: SEC-006 | SR-041 é do ingestor (onda 2) |
| `packages/core` + `escritorio-redact`: redact 1.0.3 (codigo §4, §6) | **A:** SR-053, SR-055, SR-059, SR-060, SR-063, SR-067, SR-068 (recall 100 %, FP 0 %), SR-069, SR-070; paridade TS × Rust 46/46; 36 de 37 regras seguras no ReDoS (≤ 7,2 ms em 64 KiB) | **P:** SR-054 (SEC-005), SR-056 (SEC-004), SR-057 (SEC-018), SR-058 (SEC-003), SR-061 (SEC-005), SR-062, SR-072. **N:** SR-071 (SEC-017) | **2:** SR-052 (9 pontos no main/IPC), SR-065 |
| `scripts/verify-supply-chain.mjs` + `scripts/lib` (infra §4, §6) | **A:** SR-146, SR-147 (o controle disparou para o SDK sem ficha), REC-18, REC-19; 15 construções YAML bloqueadas | **P:** SR-144 (SEC-002), SR-145 (SEC-001, 002, 012, 013), REC-17. **N:** SR-148 (SEC-031), SR-152 (SEC-032) | **4:** SR-149, SR-150 |
| `apps/desktop/src/main`, a casca (infra §2–§4) | **A:** SR-084 (CSP por header com hashes, sem `unsafe-*` em script), SR-087, SR-088, SR-137, REC-16; corpus de traversal do `app://`: 122 requisições, 0 leituras fora da raiz | **P:** SR-079 (SEC-028), SR-080 (SEC-010), SR-082 e SR-085 (SEC-025), SR-083 (SEC-026), SR-120. **N:** SR-086 (SEC-011) | **2/4:** SR-081, SR-089, SR-133..SR-143 |
| `packages/office-engine` (escopo extra) (codigo §3.10) | Sem sink de DOM, `Assets.load` ou `fetch` vindo do estado; textos truncados e em LRU; CSP sem `unsafe-eval` (RNF-08); 251/251 testes headless | **P:** robustez por nome (SEC-033) | `perf-hook` em produção: conferir no `apps/web` |

**Divergência resolvida pelo lead.** As frentes classificaram o SR-010 de formas diferentes: a de código como ATENDIDO, a de auth-dados como OBSOLETO. Pelo espírito, ele vale: controle só em `PreToolUse`, nunca em `PermissionRequest`, em modo opcional. Fica como **ATENDIDO, reinterpretado pelo ADR-009** (hook `command` ctl no lugar de `http`). O SR-020 fica como **ATENDIDO** quanto às chaves protegidas; a parte de `allowedHttpHookUrls` e do token por interpolação ficou obsoleta pela REC-14.

## 6. Requisitos novos sugeridos para o threat model (pipe)
- SR-NEW-01..09, propostos pelo seguranca-auth-dados (`seguranca-auth-dados/achados.md` §8.4). Cobrem: allowlist de imagem válida só com fuses; integridade ≥ Medium; chave com `NO_READ_UP`; DACL do pipe sem WD/AN e app nunca elevado; metadados só do nível 1; abertura única do processo; binário sem args de teste; resposta sem chave duplicada; limites do servidor.
- A incorporação ao `threat-model.md` fica para a O3-SE-02. O documento é gerado por script (`evidencias/2026-10-27/lead-seguranca/consolidacao/build.py`).

## 7. Correções feitas pelo lead nos artefatos de segurança
- `evidencias/2026-10-28/seguranca-codigo/regras/escritorio.yaml`, regra `escritorio-child-process`: o padrão `$CP.exec(...)` casava `RegExp.prototype.exec` (76 FP). Agora exige import ou require de `child_process` e o nome de uma função dele. Validada em fixtures: casa `execFileSync(...)` importado e `cp.spawn(...)`, não casa `re.exec(...)`. Na nova rodada, foram 17 usos reais.
- Mesmo arquivo, regra `escritorio-json-parse-sem-schema`: o `pattern-not-inside: $S.parse(...)` casava o próprio `JSON.parse` e a regra nunca disparava. Agora ela só exclui quando o resultado vai para `$SCHEMA.parse`/`.safeParse`. Na nova rodada, foram 59 alertas, triados no §3.
- Consolidação: dois achados de frentes diferentes, sobre a fabricação de `RedactedEvent` e o `BalloonInput` cru, viraram o SEC-009. A divergência do SR-010/SR-020 foi resolvida no §5.

## 8. Pendências para o gate O3-SE-02
- **PoCs ainda não executadas:** forja do SEC-007 contra o binário `ctl`; servidor de integridade baixa (SEC-008); servidor de pipe impostor (casos 5 e 7 da §2 do auth-dados).
- **Testes com janela, quando o techlead liberar:** CSP efetiva, navegação, permissões e Bluetooth, `fetch('app://…%5c..')` no renderer e violações de Trusted Types.
- **Ferramentas que não rodaram:** gitleaks, OSV-Scanner, Trivy, Syft (sem instalação autorizada; o daemon do Docker está parado) e `cargo audit` (não compilou em 25 min). Para o gate, pedir o binário pré-instalado ou autorização para o Docker.
- **Fora do escopo agora, para revisar no gate:**
  - `apps/desktop/src/main/control/**` (inclui `child_process` com `icacls` em `ctl-key.ts:102` e `pipe-acl.ts:91`);
  - `session-host/**`;
  - as pastas novas `hooks-config/`, `ingest/`, `secrets/`, `notifications/`, `transcripts/`;
  - `packages/db`;
  - `apps/web`, em especial o uso de `assumeRedacted` em `store.ts:227,268` e o `perf-hook`.
- **Redact em finalização:** rever o SEC-003/004/005/017/018 contra o `catalog_version` que for entregue, porque o crate Rust estava sendo alterado durante a revisão.
