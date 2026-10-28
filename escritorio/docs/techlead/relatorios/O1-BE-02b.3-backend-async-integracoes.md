# Relatório O1-BE-02b.3 — Instalador e desinstalador dos hooks (`packages/hooks`)

De: backend-async-integracoes | Para: lead-backend (#3) | STATUS: **CONCLUÍDO** (com os desvios e pendências abaixo)

## O que foi feito

Módulo `@escritorio/hooks` (`packages/hooks/src`, TypeScript 6, ESM, só sintaxe apagável, zero dependências de runtime):
`install`, `uninstall`, `dryRun`, `verify`, `status`, `ensureDataDirs`, `writeHookConfig`, `createManifest`/`verifyManifest`,
`resolveSettingsPath`, `restoreBackup`, erros tipados `HooksInstallError` (`code` + `path`, sem conteúdo do arquivo).
Decisões de projeto que valem registro:

- **Parser JSON próprio com posições** (`json.ts`): detecta chave duplicada, comentário, vírgula sobrando; objetos sem
  protótipo. A escrita (`settings-file.ts`) **copia byte a byte tudo que não mudou** (números como `1.50`, escapes
  `\u00e9`, arrays em uma linha) e formata só o que é novo com a indentação/EOL/BOM/quebra final detectados. Resultado:
  `uninstall(install(x))` devolve os **mesmos bytes** de `x` (não só o mesmo dado) para arquivos em layout canônico.
- **Merge puro** (`merge.ts`): remove as nossas entradas (qualquer versão) e acrescenta as atuais depois das do usuário;
  devolve o mesmo objeto se nada muda (idempotência). Nunca altera os grupos do usuário.
- **Transação** (`installer.ts`): lê (SHA-256+mtime) → merge → backup verificado → relê → escrita atômica → relê e valida
  → rollback pelo backup se divergir.

### Filas/eventos/webhooks
Não se aplica (tarefa de instalador local). Nenhuma fila, evento ou webhook novo.

### Eventos de hook registrados (decisão pedida no item 1)
13 eventos do briefing, os mesmos provados no spike e mapeados em `HOOK_EVENT_KIND` de `@escritorio/contracts`.
Doc oficial (`code.claude.com/docs/en/hooks`) lista 33 eventos. Ficaram **de fora**: `PermissionDenied` (o spike o capturou,
mas o contrato não o mapeia: iria para quarentena), `ConfigChange` (idem), `StopFailure` (mapeado no contrato, mas
não exercitado no spike). Recomendação: o lead-backend/contratos decidir se entram; é só acrescentar o nome em
`OBSERVED_EVENTS` (`hooks-block.ts`). Nome de evento desconhecido gera só "Settings Warning" no Claude Code, não invalida o arquivo.

## O que confirmei na documentação oficial
(WebFetch de `code.claude.com/docs/en/hooks` e `/settings`, 2026-10-28)

- Formato `hooks.<Evento>[].{matcher, hooks[]}`; handler `command` com `args` = **exec form** (sem shell, `command` é só o
  executável); sem `args` = shell form. Exec form no Windows exige executável real (`.cmd`/`.bat` não servem).
- Campos: `type`, `command`, `args`, `async` (**o `timeout` não é aplicado a hooks async**), `timeout` (padrão 600 s),
  `onFailure` (`"continue"|"block"`, exige v2.1.295+, **sem efeito em hooks async**), `if` (só em eventos de ferramenta),
  `shell` (ignorado com `args`). Mesmo assim gravo `timeout` e `onFailure` explícitos nos dois hooks (SR-009), como o spike.
- Matchers: `"*"`, `""` ou omitido casam tudo; eventos sem suporte a matcher (`UserPromptSubmit`, `Stop`...) ignoram o campo.
  Eventos de ferramenta casam o nome da ferramenta; `SessionStart` casa o tipo de início; `SubagentStart/Stop` o tipo de agente;
  `PreCompact/PostCompact` `manual|auto`. Omitir o matcher nesses = casa tudo (o que o spike usou).
- `settings.json` é **JSON estrito**: comentário `//` ou vírgula sobrando é erro de sintaxe e o Claude Code mostra "Settings Error"
  (arquivo inteiro ignorado); entrada individual inválida (nome de evento desconhecido) é só "Settings Warning".
- `CLAUDE_CONFIG_DIR` muda onde ficam os settings (`<CLAUDE_CONFIG_DIR>/settings.json`); no Windows `~/.claude` = `%USERPROFILE%\.claude`.
- O Claude Code observa os arquivos de settings e recarrega `hooks` sem reiniciar a sessão (confirma o spike).
- `disableAllHooks`, `allowManagedHooksOnly`, `allowedHttpHookUrls`, `httpHookAllowedEnvVars` existem como descrito; não os altero.

## Arquivos (todos dentro do escopo, em `C:\Users\igord\Desktop\AGENTES\escritorio\packages\hooks`)

Produção (`src/`): `index.ts`, `installer.ts`, `merge.ts`, `ours.ts`, `hooks-block.ts`, `settings-file.ts`, `json.ts`,
`atomic-write.ts`, `backup.ts`, `data-dirs.ts`, `hook-config.ts`, `manifest.ts`, `mask.ts`, `paths.ts`, `fs-ops.ts`, `errors.ts`.
Testes (`src/`): `index`, `json`, `hooks-block`, `ours`, `paths`, `merge`, `merge.property`, `settings-file`, `scenarios`,
`atomic-write`, `backup`, `installer`, `manifest`, `data-dirs-and-config`, `no-real-paths` (`*.test.ts`) e
`test-utils/{env,format,generators,scenarios}.ts`.
Outros: `README.md`, `scripts/make-manifest.mjs`, `vitest.config.ts`, `fixtures/settings/{03,04,05,06,07,08,10}-*.json` +
`fixtures/settings/README.md`, `fixtures/snapshots/hooks-block.{observe-only,with-control}.json`.
Alterados: `package.json` (só `fast-check` em devDependencies, via `pnpm add`), `tsconfig.json` (ver Desvios), `src/index.ts`,
`src/index.test.ts` (eram `export {}` e um teste de módulo vazio).

## Verificação (comandos e saídas reais)

```
$ pnpm --filter @escritorio/hooks lint
$ eslint . --max-warnings 0                       (sem saída = 0 erros, 0 warnings)
$ pnpm --filter @escritorio/hooks typecheck
$ tsc --noEmit                                    (sem saída = 0 erros)
$ pnpm --filter @escritorio/hooks test
 Test Files  15 passed (15)
      Tests  248 passed (248)
   Duration  11.08s
$ pnpm exec prettier --check README.md fixtures scripts src vitest.config.ts tsconfig.json package.json
All matched files use Prettier code style!
```

Verificações extras:
- Propriedades com semente aleatória e 5 000 casos por propriedade: `HOOKS_FC_SEED=<random> HOOKS_FC_RUNS=5000` → 8 passed (33 s).
- Teste de mutação: tirar a remoção de contêineres vazios de `removeOurEntries` faz 3 propriedades falharem
  (round-trip, idempotência, reinstalação) → as propriedades de fato pegam regressão.
- `scripts/make-manifest.mjs` roda em Node 24 direto sobre `src/manifest.ts` (type stripping) e é testado por `spawnSync`
  (exit 0 com manifesto escrito; exit 1 com binário faltando; exit 2 em uso errado).

### Critérios de aceite
- [x] `lint`, `typecheck`, `test` verdes no pacote.
- [x] 10 cenários aceitos (11 variantes: o 2 tem "0 bytes" e "só espaços") preservam hooks e formato; 5 recusados (6 variantes: 11 tem
      `//` e `/* */`) sem escrever, sem backup, sem temporário, erro cita o caminho (`scenarios.test.ts`).
- [x] `uninstall(install(x)) ≡ x` em 1 000 casos (dados **e** bytes) + idempotência, chaves protegidas, ordem dos hooks do
      usuário, reinstalação sobre outra versão/pasta/controle, sem poluição de protótipo.
- [x] Escrita atômica com injeção de falha em abrir/escrever (parcial)/fsync/close/rename (ENOENT, EPERM contínuo = 1+10
      tentativas, EBUSY transitório, orçamento de 2 s) e fsync de pasta que falha; backup verificado (SHA-256), 21 instalações → 20
      backups; rollback com leitura corrompida (mock), com arquivo antes inexistente e com falha do próprio rollback
      (`ROLLBACK_FAILED` + `backupPath`); corrida (mudança entre leitura e rename → as duas mudanças sobrevivem; escritor
      incansável → `CONCURRENT_MODIFICATION` sem perda).
- [x] Nenhuma função com default para pasta real; nenhum teste fora de `os.tmpdir()`; teste varre `src/**/*.ts` (sem testes) contra
      `console.log/info/debug`, `process.stdout/stderr`, `~/.claude`, `homedir()`, `node:os`, `process.env`, `LOCALAPPDATA`,
      `APPDATA`, `USERPROFILE` fora de `paths.ts`, `icacls` e defaults com caminho `C:\...`.
- [x] Nenhum arquivo fora do escopo alterado por mim, exceto o `pnpm-workspace.yaml` (ver Desvios 1).

### Semente do fast-check
`20261027` (constante `PROPERTY_SEED` em `src/merge.property.test.ts`), 1 000 casos por propriedade (8 propriedades), com
override por `HOOKS_FC_SEED`/`HOOKS_FC_RUNS`.

### Variáveis de ambiente novas
Nenhuma em produção. Só para testes: `HOOKS_FC_SEED`, `HOOKS_FC_RUNS`.

## Desvios do briefing (todos intencionais)

1. **`pnpm add -D fast-check@4.10.2` escreveu `fast-check: 4.10.2` no `catalog:` de `pnpm-workspace.yaml` (raiz)** e o
   `packages/hooks/package.json` ficou com `"fast-check": "catalog:"` (a política `catalogMode: prefer` do pnpm faz isso). Não
   editei esse arquivo à mão; o lockfile já está coerente. O `packages/core` usa `"4.10.2"` direto. O lead-infra/techlead decide se mantém o catalog.
2. **`packages/hooks/tsconfig.json` alterado** (não estava na lista de arquivos): `allowImportingTsExtensions` + `erasableSyntaxOnly` +
   `vitest.config.ts` no `include`, igual a `packages/core`. Sem isso a convenção "imports com `.ts`" do briefing não compila.
3. **Fixtures**: só os cenários cujo conteúdo é JSON "limpo" são arquivos (`03..08`, `10`). 1, 2, 9 e 11–15 são montados em
   `src/test-utils/scenarios.ts` porque o `.gitattributes` (`eol=lf`) e o `prettier --check .` da raiz normalizariam ou
   rejeitariam CRLF, BOM, tab, UTF-8 inválido e JSON inválido. Explicado em `fixtures/settings/README.md`.
4. **Identificação do `http` antigo (SR-017 × briefing)**: o briefing diz "header `X-Escritorio-Hook` **ou** URL de controle"; o
   threat model (HI-05) exige que um hook do usuário **na mesma URL sem o nosso header fique intocado**. Reconciliei: é nosso o
   `http` com header `X-Escritorio-Hook`, ou com `X-Escritorio-Token` **e** a URL `http://127.0.0.1:<porta>/hooks/control`; a URL sozinha
   é do usuário (fixture 06 e `ours.test.ts`). Se quiserem a leitura literal do briefing, é uma linha em `ours.ts`.
5. **`__proto__`/`constructor`/`prototype` (SR-042)** não são descartados do arquivo do usuário: viram dados inertes em objetos sem
   protótipo e são preservados na escrita (descartar apagaria conteúdo do usuário, contra SR-016). Sem poluição (testado).
6. **Contêiner já vazio do usuário que preenchemos** (ex.: `"Stop": []`) some na desinstalação: sem marcador no arquivo não há
   como distinguir. Documentado no README e num teste; a propriedade usa contêineres não vazios.
7. **Comparação de corrida**: a mudança é detectada por **SHA-256**; só o mtime mudar (sem mudar o conteúdo) não conta como
   mudança. O mtime é registrado e lido, mas não decide.
8. **`PermissionDenied`/`ConfigChange`/`StopFailure`** não registrados (ver decisão acima).
9. `install` devolve `backupPath: null` quando não havia arquivo antes (nada a salvar).

## Pendências / pedidos
- **Pedido de decisão (contratos/lead-backend):** incluir `StopFailure`, `PermissionDenied` e/ou `ConfigChange` em `OBSERVED_EVENTS`
  se o contrato passar a mapeá-los (`HOOK_EVENT_KIND`).
- **Pedidos de schema ao lead-dados:** nenhum.
- **Credenciais de terceiros:** nenhuma.
- **O2:** ACL das pastas (SR-012, nada de `icacls` aqui), chave `ctl.key`, modo `--escritorio-uninstall-hooks`, verificação ativa
  (primeiro evento de uma sessão nova), confirmação nativa com o diff do `dryRun`. Gerar o `manifest.json` **depois** de
  `writeHookConfig` para cobrir o JSON de configuração (O4: `node packages/hooks/scripts/make-manifest.mjs <binDir> <versão>`).
- **Residual conhecido:** janela mínima entre a releitura e o `rename` (sem troca condicional de arquivo no Windows); coberta
  pela verificação pós-escrita, que restaura o backup (e, nesse caso raro, perderia a escrita alheia).
- O arquivo `packages/hooks/test-server/ctl-test-server.mjs` (outro sub) não entra na minha verificação; `lint` do pacote passou limpo quando rodei.

## Restrições respeitadas
Nada em `~/.claude`, `CLAUDE_CONFIG_DIR` real ou `%LOCALAPPDATA%\Escritorio` real (tudo em `os.tmpdir()`); um único `pnpm add`
(com a trava do `_regras-paralelo.md` §1, liberada ao fim); nada em `native/`, `test-server/`, `bench/`, `packages/core`,
`packages/contracts`, `tests/fixtures`; nenhum commit. Sem subagentes usados.
