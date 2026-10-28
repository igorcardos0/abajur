# Tarefa O1-BE-02b.3 — Instalador e desinstalador dos hooks (`packages/hooks/src`, TypeScript)
Para: backend-async-integracoes | De: lead-backend (#3) | Onda: 1 | Tipo: IMPLEMENTACAO

## Contexto
Escritório: app Electron + Next que observa e controla o time de agentes do Claude Code. Raiz: `C:\Users\igord\Desktop\AGENTES\escritorio`.
Os eventos chegam por **hooks globais** registrados em `~/.claude/settings.json` (RF-01, PLANO §5): um hook `command` assíncrono em
todos os eventos (`escritorio-hook.exe observe`) e um hook `command` síncrono só em `PreToolUse` (`escritorio-hook-ctl.exe ctl`),
ambos binários Rust feitos em paralelo por outro sub. Sua tarefa é o **instalador/desinstalador em TypeScript** que faz o merge
seguro desses hooks no `settings.json` do usuário, com backup datado, preservação total do que já existe, verificação de hash dos
binários, dry-run, verificação de integridade e status. Ele vai ser chamado pelo app (O2-BE-03) e pelo desinstalador NSIS (O4).

**Regra absoluta:** o instalador roda **só contra arquivos temporários nos testes**. Nunca toque `~/.claude/settings.json`,
`%USERPROFILE%\.claude`, `CLAUDE_CONFIG_DIR` real nem `%LOCALAPPDATA%\Escritorio` real. Toda função recebe os caminhos por parâmetro.

Leia antes de começar (obrigatório):
1. `docs/techlead/tarefas/_regras-paralelo.md` (trava do pnpm §1 — você vai precisar de `pnpm add`).
2. `docs/seguranca/threat-model.md` §4.1 (HK-08, HK-09, HK-12), **§4.9 (HI-01 a HI-14)** e §5.1 **SR-007, SR-008, SR-009, SR-010,
   SR-012 (só a criação das pastas), SR-013 a SR-023**.
3. `docs/techlead/adr/ADR-009-ajustes-de-seguranca-o0.md` (REC-01: não existe mais hook `http`; REC-04: timeout 600 s; REC-05:
   binários por caminho absoluto com hash) e `docs/contratos/controle-pipe.md` §2 (configuração do hook de controle).
4. `docs/techlead/spike-o0-be-01.md` §(b): exec form só por caminho absoluto, shell padrão, **MSIX** (`%LOCALAPPDATA%\Escritorio\spool`
   precisa existir antes de qualquer hook rodar) e "hooks recarregam pelos arquivos de settings".
5. Os templates de settings que funcionaram no spike: `tests/fixtures/spike/hooks/settings.*.template.json` (não edite).
6. Documentação oficial de hooks do Claude Code 2.1.x para o formato do `settings.json` (`hooks.<Evento>[].{matcher,hooks[]}`,
   campos `type`, `command`, `args`, `async`, `timeout`, `onFailure`): consulte `https://code.claude.com/docs/en/hooks` (WebFetch)
   para confirmar nomes de eventos e campos; registre no relatório o que confirmou.
7. `packages/hooks/package.json`, `tsconfig.json`, `eslint.config.mjs` (preset `node` de `@escritorio/config`: strict, type-aware,
   `no-console` só `warn`/`error`).

## Objetivo
Módulo `@escritorio/hooks` (`packages/hooks/src/index.ts`) com `install`, `uninstall`, `dryRun`, `verify`, `status`, `ensureDataDirs`,
`writeHookConfig`, `createManifest`/`verifyManifest`, testados em ≥ 10 cenários de `settings.json` e com teste de propriedades,
preservando 100 % dos hooks existentes.

## Entregáveis (tudo em `packages/hooks/src/**` e `packages/hooks/fixtures/**`)
1. **Geração do bloco de hooks** (`hooks-block.ts`), exec form, caminho absoluto, sem `shell`, sem `if` (SR-007, SR-009):
   - observe, em **todos** estes eventos: `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
     `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `Stop`, `PermissionRequest`, `PreCompact`, `PostCompact`
     (confirme na doc se há outros eventos de sessão que valham capturar, ex.: `PermissionDenied`, `ConfigChange`; registre a decisão):
     `{"type":"command","command":"<binDir>\\escritorio-hook.exe","args":["observe","--escritorio-hook=v1"],"async":true,"timeout":10,"onFailure":"continue"}`;
     `matcher` só onde a doc exige/permite (`"*"` em eventos de ferramenta; omitido nos outros) — siga o que o spike usou nos templates;
   - controle (opcional, `controlEnabled: true`), **só em `PreToolUse`**, `matcher: "*"`:
     `{"type":"command","command":"<binDir>\\escritorio-hook-ctl.exe","args":["ctl","--escritorio-hook=v1"],"timeout":600,"onFailure":"continue"}`;
     nunca em `PermissionRequest`/`PostToolUse` (SR-010); sem controle → 0 entradas do `ctl` e observação intacta;
   - snapshot do bloco gerado para um `binDir` com espaços, acentos e `&` (`C:\Users\João & Maria\AppData\Local\Programs\Escritório\resources\hooks`).
2. **Identificação das nossas entradas** (`ours.ts`, SR-017): entrada é nossa se `args` contém `--escritorio-hook=v<n>` **e** o
   `command` termina (sem caixa) em `\escritorio-hook.exe` ou `\escritorio-hook-ctl.exe`; também reconhece a **versão antiga** do
   Escritório (`type: "http"` com header `X-Escritorio-Hook` ou URL `http://127.0.0.1:<porta>/hooks/control`, e `command` com
   `--escritorio-hook=v0`) para remover/atualizar na reinstalação. Hook do usuário parecido (mesmo exe sem o marcador, ou marcador
   com outro exe) fica intocado.
3. **Leitura estrita** (`settings-file.ts`, SR-015): inexistente → `{}` (cria); 0 bytes/só espaços → `{}` após backup; UTF-8 com ou
   sem BOM (BOM preservado na escrita); recusa com erro que cita o caminho: comentários/JSONC, vírgula sobrando, raiz que não é
   objeto, **chave duplicada**, UTF-8 inválido. Implemente um parser JSON recursivo pequeno (ou tokenizador) que detecta chave
   duplicada e preserva a ordem; detecte indentação (2/4 espaços/tab), fim de linha (CRLF/LF) e quebra final, e reproduza na escrita
   (SR-016). Objetos criados **sem protótipo** ou com `__proto__`/`constructor`/`prototype` descartados (SR-042).
4. **Merge** (`merge.ts`, SR-016/SR-017/SR-020): puro (`(settings, plan) => settings'`). Preserva ordem dos hooks do usuário, chaves
   desconhecidas e tudo o mais; só acrescenta/substitui as nossas entradas; idempotente (2× instalar = 1×); desinstalar remove só as
   nossas entradas e os contêineres vazios (`matcher` sem hooks, evento sem matchers, `hooks` vazio) **que nós criamos**; nunca
   altera `disableAllHooks`, `allowManagedHooksOnly`, `httpHookAllowedEnvVars`, `allowedHttpHookUrls`, `permissions`, `env`.
   Invariante testada por propriedade: `uninstall(install(x)) deep-equal x` e `install(install(x)) deep-equal install(x)`.
5. **Escrita atômica** (`atomic-write.ts`, SR-013): temporário no mesmo diretório (`.settings.json.escritorio-<random>.tmp`), `fsync`
   do arquivo e do diretório quando possível, `rename` sobre o original com até 10 tentativas em `EPERM`/`EBUSY` (≤ 2 s no total),
   temporário removido em qualquer falha, original intacto. Testes com injeção de falha em cada passo (mock de `fs/promises`).
6. **Backup** (`backup.ts`, SR-014): antes de cada escrita, `<backupDir>\settings-<AAAA-MM-DDTHH-mm-ss-SSSZ>.json`, verificado por
   SHA-256 igual ao original; mantém os **20** mais recentes; `restoreBackup(path)` devolve byte a byte pela escrita atômica.
7. **Corrida e verificação** (SR-018/SR-019): registra SHA-256 + mtime na leitura, relê logo antes do `rename`; mudou → refaz o
   merge (até 3×) e depois aborta com erro; após escrever, relê e valida que as nossas entradas estão como esperado e o resto é
   deep-equal ao anterior; se não, restaura o backup atomicamente e lança erro com o caminho do backup.
8. **Pastas de dados e MSIX** (`data-dirs.ts`): `ensureDataDirs({ dataDir })` cria `<dataDir>\spool`, `<dataDir>\backups`,
   `<dataDir>\logs` **antes** de registrar os hooks e verifica (`stat` é diretório; escreve e lê um arquivo-sonda `.probe` e apaga).
   `dataDir` em produção = `%LOCALAPPDATA%\Escritorio` (resolvido pelo chamador; nos testes, temporário). Registre no README por que
   (virtualização MSIX do Claude Desktop). ACL (SR-012) fica para a O2 — **não** rode `icacls` aqui.
9. **Configuração do hook nativo** (`hook-config.ts`): `writeHookConfig({ binDir, dataDir, appExePath, pipeName?, maxWaitMs? })`
   grava `<binDir>\escritorio-hook.json` (atômico) com o formato que o binário lê:
   `{"schema_version":1,"spool_dir":"<dataDir>\\spool","key_file":"<dataDir>\\ctl.key","pipe_name":"escritorio-ctl","allowed_server_images":["<appExePath>"],"connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}`
   (`max_wait_ms` = timeout do ctl − 30 000; validar `maxWaitMs ≤ timeout − 30 000`, SR-037). Não gera chave (é do app, O2).
10. **Manifesto e integridade** (`manifest.ts`, REC-05/SR-008): `createManifest({ binDir, version })` lê `escritorio-hook.exe`,
    `escritorio-hook-ctl.exe` (e `escritorio-hook.json`, se existir) e escreve `<binDir>\manifest.json`
    `{"schema_version":1,"version":"…","created_at":"…","files":{"escritorio-hook.exe":{"sha256":"…","bytes":n},…}}`;
    `verifyManifest({ binDir })` recalcula e devolve `{ ok, mismatches[] }`. `install` **recusa** instalar se o manifesto faltar ou
    algum hash divergir (opção `skipManifest` só em testes de merge). Script `scripts/make-manifest.mjs <binDir> <version>` para o
    build (lead-infra chama na O4).
11. **API pública** (`index.ts`), todas assíncronas, com opções explícitas (sem defaults que apontem para pastas reais):
    - `install({ settingsPath, backupDir, binDir, dataDir, controlEnabled, now?, skipManifest? })` → `{ changed, backupPath, status }`;
    - `uninstall({ settingsPath, backupDir })` → `{ changed, backupPath, removed: n }`;
    - `dryRun({ settingsPath, binDir, controlEnabled })` → `{ ourEntriesBefore, ourEntriesAfter, diff }` — mostra **só** as nossas
      entradas; qualquer valor do bloco `env` do usuário e chaves `*token*`/`*key*` mascarados com `***` (SR-021/HI-14);
    - `verify({ settingsPath, binDir, controlEnabled })` → `{ settings: 'ok'|'missing'|'outdated'|'partial', manifest: {...} }`;
    - `status({ settingsPath, binDir, dataDir, controlEnabled })` → `{ state: 'ausente'|'instalado_integro'|'instalado_desatualizado'|'instalado_corrompido', inactiveReasons: string[], settingsPath, binDir, dataDirsOk, controlEnabled }`;
      `inactiveReasons` inclui `disableAllHooks` true, `allowManagedHooksOnly`, spool ausente (SR-019/HI-12);
    - `resolveSettingsPath({ env })` → `CLAUDE_CONFIG_DIR` se definido, senão `%USERPROFILE%\.claude\settings.json` (SR-022; puro,
      recebe `env` por parâmetro);
    - `restoreBackup({ backupPath, settingsPath })`.
    Erros tipados (`HooksInstallError` com `code` SCREAMING_SNAKE_CASE e `path`), sem conteúdo do arquivo na mensagem (HI-14).
12. **Testes (vitest)** em `src/**/*.test.ts`, todos com `os.tmpdir()`:
    - **10 cenários de `settings.json`** em `packages/hooks/fixtures/settings/*.json` (+ descrição em `fixtures/settings/README.md`):
      (1) inexistente; (2) vazio/só espaços; (3) `{}`; (4) sem `hooks`, com `permissions`, `env` (valor sintético `ANTHROPIC_API_KEY`),
      `model`, chaves desconhecidas; (5) hooks de terceiros em vários eventos (shell form, exec form, `http`, com `if`, `matcher`
      variados), CRLF + 4 espaços; (6) hook do usuário parecido com o nosso (mesmo exe sem marcador); (7) versão antiga do Escritório
      (`http` com `X-Escritorio-Hook` + `command` com `--escritorio-hook=v0`); (8) já instalado (idempotência); (9) BOM + tab + sem
      quebra final; (10) `disableAllHooks: true` + `allowedHttpHookUrls`; **recusados**: (11) JSONC com comentários; (12) vírgula
      sobrando; (13) raiz array; (14) chave duplicada; (15) UTF-8 inválido (bytes). Para cada aceito: instalar → nossas entradas
      presentes, resto deep-equal, formato preservado; desinstalar → deep-equal ao original (ou `{}` nos casos 1/2).
    - **Propriedades** com `fast-check` (≥ 1 000 casos; semente registrada): gerador de settings aleatórios (eventos, matchers,
      hooks de terceiros com campos variados, chaves desconhecidas, valores aninhados) → `uninstall(install(x)) ≡ x`,
      `install(install(x)) ≡ install(x)`, chaves protegidas idênticas, ordem dos hooks do usuário preservada.
    - Atômico: injeção de falha em escrever/fsync/rename/EPERM → arquivo final é o antigo ou o novo, JSON válido, temporário ausente.
    - Backup: hash igual; 21 instalações → 20 backups; restaurar byte a byte.
    - Corrida: escritor concorrente entre leitura e rename → resultado com as duas mudanças ou erro, nunca perda.
    - Pós-escrita corrompida (mock) → rollback a partir do backup.
    - Manifesto: hash divergente → `install` recusa; `verifyManifest` lista o arquivo.
    - `dryRun`: `env.ANTHROPIC_API_KEY` sintético mascarado; só nossas entradas no diff.
    - `status` para cada estado (ausente, íntegro, desatualizado = entrada nossa com `timeout`/`args`/caminho diferentes do plano
      atual, corrompido = hash divergente), `inactiveReasons`.
    - `ensureDataDirs` cria e verifica; `writeHookConfig` snapshot; `resolveSettingsPath` com e sem `CLAUDE_CONFIG_DIR`.
    - Teste que varre `src/**/*.ts` (exceto testes) e falha se houver `console.log`, `process.stdout`, caminho `~/.claude` literal
      ou `os.homedir()` fora de `resolveSettingsPath`.
13. **`packages/hooks/README.md`**: API, estados, formato do manifesto e da configuração, o que vai para o `settings.json`, backup,
    MSIX, limites (ACL na O2, chave na O2).

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/hooks lint`, `typecheck`, `test` verdes.
- [ ] 10 cenários aceitos preservam 100 % dos hooks e do formato; 5 cenários recusados sem escrever.
- [ ] Propriedade `uninstall(install(x)) ≡ x` em ≥ 1 000 casos.
- [ ] Escrita atômica com injeção de falha; backup verificado; rollback; corrida.
- [ ] Nenhuma função tem default apontando para `~/.claude` ou `%LOCALAPPDATA%`; nenhum teste toca pastas reais.
- [ ] Nenhum arquivo fora do escopo alterado.

## Escopo de arquivos
- Pode criar/alterar: `packages/hooks/src/**`, `packages/hooks/fixtures/**`, `packages/hooks/scripts/make-manifest.mjs`,
  `packages/hooks/README.md`, `packages/hooks/vitest.config.ts`, `packages/hooks/package.json` (**só** para acrescentar
  `devDependencies` `fast-check` e `dependencies` `@escritorio/contracts`/`zod` se usar; não remova scripts existentes), `pnpm-lock.yaml`
  (só pelo `pnpm add` com a trava).
- Não pode alterar: `packages/hooks/native/**` (dois subs em paralelo), `packages/hooks/test-server/**`, `packages/hooks/bench/**`,
  `packages/core/**`, `packages/contracts/**`, `tests/fixtures/**`, `docs/**` (exceto seu relatório), `~/.claude/**`, qualquer arquivo
  da raiz além do `pnpm-lock.yaml` via `pnpm add`.

## Entradas
- Nomes/args dos binários e do arquivo de configuração: definidos acima (o backend-api implementa os binários com esse contrato).
- Templates do spike, threat model, contrato do pipe, doc oficial de hooks.

## Restrições
- TypeScript 6 strict, ESM, imports relativos com extensão `.ts` e só sintaxe apagável (convenção do monorepo, `erasableSyntaxOnly`);
  Node 24 (`node:fs/promises`, `node:crypto`), zero dependências de runtime além das do workspace; `fast-check` só em dev.
- `pnpm add -D fast-check@<versão exata ≥ 72 h; a 4.10.2 já está no lockfile>` **com a trava** de `_regras-paralelo.md` §1 — rode
  **uma vez**, nunca dentro de testes; `pnpm add @escritorio/contracts@workspace:*` se precisar dos schemas (opcional).
- Sem `console.*` no código de produção. Erros sem conteúdo do arquivo.
- Nada em `~/.claude`; nada em `%LOCALAPPDATA%\Escritorio`; nada de `icacls` (O2).

## Fora de escopo
Binários Rust, servidor do pipe, geração da chave `ctl.key`, ACLs, UI do Electron, modo `--escritorio-uninstall-hooks` (O2).

## Entrega
Relatório completo em `docs/techlead/relatorios/O1-BE-02b.3-backend-async-integracoes.md` (formato PROTOCOLO §6, com comandos e
saídas reais, semente do fast-check, o que confirmou na doc oficial) e o resumo no chat no mesmo formato.
