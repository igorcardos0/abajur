STATUS: CONCLUIDO · Tarefa: O3-CORR ciclo 3 (CORRECAO) · Lead: lead-backend · Data: 2026-10-28 · Modelo: Opus 5.5

Fiz sozinho, sem subagente. Entradas: `docs/seguranca/relatorio-2026-10-28.md` §11, `docs/techlead/relatorios/O3-SE-02-reverif-2-lead-seguranca.md` (fase B) e as evidências de `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02-reverif-2/`. No meio da tarefa o techlead reduziu o escopo: só as formas mais comuns do SEC-061 (pgpass, `DBPASS=`, `SSHPASS:` no compose e no k8s, `net user`), mais o SEC-064 e o SEC-065, sem caçar a cauda longa.

## 1. SEC-061 (MEDIA): catálogo 1.1.7

O motor não mudou, só as regras de `packages/core/redact/rules.json` (55 → 61 regras).

| Forma (gate, `raw/sec052-residual.txt`) | Regra | Casos |
|---|---|---|
| `.pgpass` indentado (Markdown, bloco YAML `\|`) | `pgpass_line`: até 16 espaços/tabs depois do começo da linha | 2 |
| `.pgpass` escrito por script entre aspas (`echo "…"`, `echo '…' >>`, `RUN echo`, `printf`, `Set-Content …\pgpass.conf "…"`) | nova `pgpass_quoted` (contexto: o literal `pgpass` no texto; a senha vai até a aspa) | 5 |
| `.pgpass` com `echo` sem aspas | nova `pgpass_bare` (literal `pgpass`; a senha vai até o espaço) | 1 |
| `DBPASS=`, `export DBPASS="…"`, `SMTPPASS=`, `ROOTPASS=`, `ADMINPASS=`, `FTPPASS=`, `MYSQLPASS=`, `DBPWD=` | nova `env_name_pass_upper` (`[A-Z][A-Z0-9]{1,30}(PASS\|PWD)=`, só maiúsculas e só `=`) | 8 |
| `dbpass: <senha>` (YAML) | nova `env_name_pass_prefixed` (lista fechada de prefixos: db, sql, mysql, pg, smtp, mail, ftp, root, admin, user, app, api, ldap, vpn…, qualquer caixa, `:` ou `=`) | 1 |
| `SSHPASS:` no `environment:` do compose (com e sem aspas), `env:` do Actions e JSON | nova `env_sshpass_map` (`SSHPASS` em maiúsculas, no começo da linha ou entre aspas) | 4 |
| `- name: SSHPASS` / `value: <senha>` do Kubernetes | nova `env_name_value` (nome em maiúsculas terminado em PASSWORD/PASSWD/PASS/PWD/SECRET/TOKEN; também cobre `DB_PASSWORD`) | 1 |
| `net user "svc app" <senha> /add`, `net user /add app <senha>`, `net user /domain app <senha>` | `cli_net_user`: conta entre aspas e uma opção `/x` antes; pré-filtro `net` | 3 |
| (bônus, 1 linha) `net  use` com dois espaços | `cli_net_use`: pré-filtro `net` (padrão igual) | — |

**Resultado: 25 das 27 formas fechadas.** As 2 que sobram são as de CDATA com quebra de linha (cauda longa, §1.3).

### 1.1 Verificação

- **Script do gate** `sec052-residual.mjs` (TS e Rust): de 32 casos e 27 vazamentos, caiu para **32 casos e 2 vazamentos** (os 2 de CDATA), com **0 divergências TS×Rust**. Os 5 controles continuam mascarados.
- **Variantes do B1** `sec052-variants.mjs`: os vazamentos caíram de 14 para **4** (todos cauda longa: `SSHPASS -p` em maiúsculas, tag YAML verbosa, CDATA com quebra e `.pgpass` com 3 escapes). Os FP continuam 9, e são os mesmos de antes: 8 do fallback do `sshpass` (INF-R2-f, decisão do techlead, que não mexi) e o alias YAML do INF-R1-e. Nenhum FP novo.
- **Paridade:** `node packages/hooks/scripts/redact-compare.mjs --build` deu `redactText` **689/689** e `redactEvent` **31/31**, com `REDACT_VERSION 1.1.7+76dea6f1e66a` igual nos dois lados. A falha fechada é a mesma nos dois (`P-R037`).
- **Corpus G-RX-02** (`corpus.test.ts`):
  - recall **100 % (251/251)**, FP **0 % (0/49)**, identificadores 0;
  - preservação 98,95 % (era 98,79 %), idempotência 100 %, JSON 100 % (31).
  - As falhas de preservação são as mesmas de antes: `P-010` e `P-R043` (fallback).
- **recheck** (3 sementes, backend `pure`, sem limite de relógio, só as regras mudadas): **seguras** em `pgpass_line`, `pgpass_quoted`, `pgpass_bare`, `env_name_pass_upper`, `env_name_pass_prefixed`, `env_sshpass_map`, `env_name_value` e `cli_net_user`. Uma primeira versão do `env_name_value` (nome com prefixo lazy, sem diferenciar caixa) estourou a memória do recheck e foi trocada pela versão em maiúsculas. A CDATA multilinha deu `timeout` numa semente sob carga, e essa é mais uma razão para ter ficado fora. O `redos.test.ts` completo está na suíte do core (§4).
- **Sonda de FP própria** (36 textos negativos perto das formas novas): 2 FP, e os 2 **já existiam na 1.1.6**, conferido contra uma cópia do motor do HEAD:
  - `use o net user para listar contas`;
  - `ansible_ssh_pass: "{{ … }}"`.

### 1.2 Testes que reproduzem
- `packages/core/src/redact/o3-corr3.test.ts`: 27 formas, contexto preservado e 14 negativos.
- Rust `o3corr3_sec061_common_forms_are_masked` em `packages/hooks/native/crates/escritorio-redact/src/tests.rs`.
- `regressao.jsonl`: P-R068..P-R092 (25 positivos) e N-R009..N-R012 (4 negativos), que atendem o SR-072.
- Conformidade regenerada: 450 casos.
- Vetores `tests` em cada regra nova ou alterada.
- O "antes" é o `raw/sec052-residual.txt` do gate: as mesmas 27 entradas vazam na 1.1.6.

### 1.3 Cauda longa (para o aceite do usuário, residual da RX-23)
| Forma | Por que ficou |
|---|---|
| XML CDATA com quebra de linha (`<password><![CDATA[\n<senha>\n]]>`, também em `<entry>`) | Fora do escopo reduzido. O recheck deu `timeout` numa semente sob carga |
| `.pgpass` com 3 ou mais escapes `\:` num campo | Rara, e exigiria mais grupos opcionais |
| Tag YAML verbosa (`!<tag:yaml.org,2002:str>`) | Rara |
| Binário `SSHPASS -p` em maiúsculas | O Linux diferencia maiúsculas: esse comando não existe |
| `sshpass:` em minúsculas como chave YAML, k8s em JSON (`{"name":"SSHPASS","value":…}`), nome k8s em minúsculas, `XYZPASS:` com prefixo fora da lista | Variantes menos comuns |
| **FP aceitos:** `BYPASS=`/`COMPASS=` em maiúsculas são mascarados (`env_name_pass_upper`) | Escolhi segurança antes de preservação, no mesmo espírito do fallback |

## 2. SEC-064 (BAIXA): só o agente alvo confirma a entrega
- O `apps/desktop/src/main/control/api/delivery-confirm.ts` agora compara o agente: a prova só confirma se o `agent_id` dela for igual ao do alvo da entrega. Ausente nos dois lados quer dizer o agente principal.
- Exceção documentada: um evento `sdk` sem `agent_id` vale para qualquer agente da sessão, porque o stream do SDK não traz o campo nas chamadas de subagente. O resíduo fica dentro do RR-09.
- A regra vale também para a prova lembrada, na ordem inversa. Uma prova de outro agente não é consumida e não marca o par como usado.
- Testes em `delivery-confirm.test.ts`:
  - o caso E do gate (A2 usa o próprio id para uma mensagem de X) e mais 3 casos dão `unconfirmed`;
  - alvo X com prova de X (nas duas ordens), principal com principal e `sdk` sem `agent_id` confirmam.
  - O teste novo **falha no código do HEAD** (`expected [] to deeply equal [ …(4) ]`) e passa no novo (28/28).

## 3. SEC-065 (BAIXA): guarda de `webPreferences`
O `apps/desktop/src/main/webcontents-guard.ts` agora recusa:
- (a) no app empacotado, `devTools` diferente de `false`: ausente ou `undefined` é violação, porque o padrão da Electron é `true`. No dev, só booleano.
- (b) `preload` que não seja caminho local canônico: UNC, `//srv`, `\\?\`, `\\.\pipe`, NUL e segmento `.`, `..` ou vazio. No empacotado, ele tem de estar dentro de `<resourcesPath>/app.asar/`, e não de outro `app.asar`. O `window.ts` passa `process.resourcesPath` quando o app está empacotado.
- (c) objeto com protótipo diferente de `Object.prototype` ou `null` (violação `prototype`) e propriedade acessora (getter).

Testes em `webcontents-guard.test.ts`: as 9 variantes de `preload` da §C do INF-R2-01, `devTools` ausente, chave herdada e getter. **13 testes falham no HEAD.** Com o código novo, guard e window dão 63/63.

## 4. Verificação (rodada por mim)
| Pacote | lint | typecheck | test |
|---|---|---|---|
| core | ok | ok | 939/939 (26 arquivos), com `redos.test.ts` completo: recheck 264/264 safe |
| hooks | ok | ok | 315/315 (20 arquivos). `test:native`: todos verdes, redact 38 + 2 ignorados |
| desktop | ok | ok | 2111/2111, 2 pulados (121 arquivos). Na 1ª rodada, junto com o core, o E2E RNF-02 deu p95 de 1 749 ms por carga da máquina; sozinho, deu p95 de 607 ms e passou |

Build no fim, nesta ordem: `build:native:test` → testes → `build:native` → `make-manifest` → `stage:hooks`. Os hooks em stage em `apps/desktop/release/resources/hooks` são de build de produção, com manifest 0.1.0 e `REDACT_VERSION 1.1.7+76dea6f1e66a` (`escritorio-hook.exe version` com `rules_source: core`). SHA-256: `escritorio-hook.exe` `6417e549…7f85`, `escritorio-hook-ctl.exe` `3a36f7a8…fe25` e `manifest.json` `b9b509e5…449b`. O exe do MSVC não é reprodutível: o manifest só vale para este build.

Não fiz build de web nem de desktop. Não toquei em `~/.claude`.

## 5. Pendências e observações
- `REDACT_VERSION` mudou para `1.1.7+76dea6f1e66a`. O SHA-256 do `rules.json` é `70c58e30300840c58feea9e4716ef92acdcec967dbcfaad6138c26f50f981efa`. O manifest e os hooks em stage saíram deste build. O dist ou instalador de desktop tem de ser refeito pelo techlead.
- `prettier --check` passa nos meus arquivos. Ele acusa 4 arquivos que eu não toquei, todos já estavam assim antes desta tarefa: `packages/core/src/redact/redos.test.ts`, `apps/desktop/src/main/control/api/electron-transport{,.test}.ts` e `small-units.test.ts`.
- A árvore tem trabalho de outros leads, do infra e do QA (scripts, `port-owner`, `verify-supply-chain`, specs e2e), que não revisei e não comitei.
- O INF-R2-f (fallback do `sshpass`) continua como o techlead decidiu.

## Arquivos meus
`packages/core/redact/rules.json`, `packages/core/src/redact/{README.md,o3-corr3.test.ts,__fixtures__/regressao.jsonl,__fixtures__/conformidade.jsonl}`, `packages/hooks/native/crates/escritorio-redact/src/tests.rs`, `apps/desktop/src/main/control/api/delivery-confirm{,.test}.ts`, `apps/desktop/src/main/webcontents-guard{,.test}.ts`, `apps/desktop/src/main/window.ts`.
