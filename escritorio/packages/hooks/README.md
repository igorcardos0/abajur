# @escritorio/hooks

Instalador e desinstalador dos hooks do Escritório no `settings.json` do Claude Code (RF-01, PLANO §5), em TypeScript.
Os executáveis dos hooks (`escritorio-hook.exe`, `escritorio-hook-ctl.exe`) são Rust e vivem em `native/` (outro dono).

O instalador faz o _merge_ seguro das nossas entradas: backup datado, escrita atômica, preservação total do que o
usuário já tem (ordem, chaves desconhecidas, indentação, fim de linha, BOM), verificação de integridade dos binários,
dry-run e status. É chamado pelo app (O2-BE-03) e pelo desinstalador (O4, modo `--escritorio-uninstall-hooks`).

**Regra absoluta:** toda função recebe os caminhos por parâmetro. Nada aqui tem default que aponte para a pasta real do
Claude (`%USERPROFILE%\.claude`, `CLAUDE_CONFIG_DIR`) nem para `%LOCALAPPDATA%\Escritorio`. Os testes só usam
`os.tmpdir()`. Quem sabe onde fica o arquivo real é `resolveSettingsPath({ env })`, e quem o chama é o app.

## API (`src/index.ts`, tudo assíncrono, exceto `resolveSettingsPath`)

| Função                                                                                                                          | Retorno                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `install({ settingsPath, backupDir, binDir, dataDir, appExePath, controlEnabled, pipeName?, maxWaitMs?, now?, skipManifest? })` | `{ changed, backupPath \| null, status }`                                                  |
| `uninstall({ settingsPath, backupDir })`                                                                                        | `{ changed, backupPath \| null, removed }`                                                 |
| `dryRun({ settingsPath, binDir, controlEnabled })`                                                                              | `{ ourEntriesBefore, ourEntriesAfter, diff: { added, removed, unchanged }, willChange }`   |
| `verify({ settingsPath, binDir, controlEnabled })`                                                                              | `{ settings: 'ok' \| 'missing' \| 'outdated' \| 'partial', manifest, control }`            |
| `status({ settingsPath, binDir, dataDir, controlEnabled })`                                                                     | `{ state, inactiveReasons, settingsPath, binDir, dataDirsOk, controlEnabled, control }`    |
| `ensureDataDirs({ dataDir })`                                                                                                   | cria e verifica `spool`, `backups`, `logs`                                                 |
| `writeHookConfig({ binDir, dataDir, appExePath, pipeName?, maxWaitMs? })`                                                       | grava `<binDir>\escritorio-hook.json`                                                      |
| `readHookConfig(binDir)` / `parseHookConfig(bytes)`                                                                             | `{ ok: true, config } \| { ok: false, reason: 'missing' \| 'invalid' }` / `config \| null` |
| `inspectControl(binDir)`                                                                                                        | `{ configured, allowedServerImages, warnings }` (o `control` de `status`/`verify`)         |
| `createManifest({ binDir, version })` / `verifyManifest({ binDir, ignore? })`                                                   | grava `<binDir>\manifest.json` / `{ ok, mismatches[], manifest }`                          |
| `updateManifestEntry({ binDir, file: 'escritorio-hook.json' })`                                                                 | regrava só a entrada desse arquivo no manifesto: `{ changed, entry }`                      |
| `restoreBackup({ backupPath, settingsPath })`                                                                                   | devolve o backup byte a byte pela escrita atômica                                          |
| `resolveSettingsPath({ env })` (puro)                                                                                           | `<CLAUDE_CONFIG_DIR>\settings.json` ou `%USERPROFILE%\.claude\settings.json`               |

Erros são `HooksInstallError` com `code` em `SCREAMING_SNAKE_CASE` e `path`; a mensagem nunca traz o conteúdo do
arquivo (HI-14), só o caminho e, em erro de sintaxe, linha e coluna. Em rollback, o erro traz também `backupPath`.

### Estados de `status`

| `state`                   | Significa                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ausente`                 | Nenhuma entrada nossa no `settings.json` (ou arquivo inexistente)                                                                          |
| `instalado_integro`       | As nossas entradas são exatamente o plano atual **e** os binários batem com o manifesto                                                    |
| `instalado_desatualizado` | Há entradas nossas, mas diferentes do plano (outro caminho, `timeout`, `args`, controle ligado/desligado, versão antiga, faltando eventos) |
| `instalado_corrompido`    | Um binário ou o `escritorio-hook.json` não bate com o manifesto (ou o manifesto falta/está inválido), ou o `settings.json` não parseia     |

`inactiveReasons` lista o que impediria os hooks de rodar mesmo instalados: `disableAllHooks`, `allowManagedHooksOnly`,
`spool_ausente`, `controle_sem_imagem` (controle ligado, mas sem imagem de servidor configurada: o hook de controle fica
mudo) e, quando o arquivo não parseia, `settings_invalido:<CODIGO>`. A verificação ativa (esperar o primeiro evento de
uma sessão nova, SR-019) é do app. O `control` (ver a seção do `escritorio-hook.json`) nunca muda o `state`.

## O que vai para o `settings.json`

Exec form, caminho absoluto, sem `shell` e sem `if` (SR-007, SR-009). `timeout` e `onFailure` sempre explícitos (HK-12).

- **Observação** (`escritorio-hook.exe observe --escritorio-hook=v1`, `async: true`, `timeout: 10`, `onFailure: "continue"`)
  em 13 eventos: `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
  `SubagentStart`, `SubagentStop`, `Notification`, `Stop`, `PermissionRequest`, `PreCompact`, `PostCompact`. `matcher: "*"`
  nos quatro eventos de ferramenta; omitido nos outros (como no spike).
- **Controle**, opcional (`controlEnabled: true`): `escritorio-hook-ctl.exe ctl --escritorio-hook=v1`, síncrono,
  `timeout: 600`, `onFailure: "continue"`, **só em `PreToolUse`** (SR-010), antes do de observação. Sem controle há 0
  entradas `ctl` e a observação não muda.
- Eventos fora da lista (`PermissionDenied`, `ConfigChange`, `StopFailure`...): ver a decisão em `src/hooks-block.ts`.
  Um nome de evento desconhecido só gera "Settings Warning" no Claude Code, mas hoje o contrato
  (`@escritorio/contracts`) não mapeia os dois primeiros e o spike não exercitou o terceiro.

As entradas são **nossas** só quando `args` contém `--escritorio-hook=v<n>` **e** `command` termina (sem caixa) em
`\escritorio-hook.exe` ou `\escritorio-hook-ctl.exe` (SR-017). Reconhece também a versão antiga (`http` com header
`X-Escritorio-Hook`, ou com `X-Escritorio-Token` na URL `http://127.0.0.1:<porta>/hooks/control`, e `command` com
`--escritorio-hook=v0`) para trocá-la ou removê-la. Um hook do usuário parecido fica intocado.

Nunca são alterados: `disableAllHooks`, `allowManagedHooksOnly`, `httpHookAllowedEnvVars`, `allowedHttpHookUrls`,
`permissions`, `env` (SR-020).

## Como o arquivo é lido e escrito

- **Leitura estrita** (SR-015): inexistente vira `{}`; 0 bytes/só espaços vira `{}` **depois de backup**; UTF-8 com ou
  sem BOM (o BOM é preservado). Recusa, citando o caminho: comentários/JSONC, vírgula sobrando, raiz que não é objeto,
  chave duplicada, UTF-8 inválido, arquivo > 8 MiB. Objetos criados sem protótipo: `__proto__`, `constructor` e
  `prototype` ficam como dados inertes (SR-042) e nada é copiado por deep-merge.
- **Escrita que preserva o formato** (SR-016): só o que muda é reescrito; o resto do arquivo é copiado byte a byte (números
  como `1.50`, escapes `é`, arrays em uma linha, espaçamento). O que é novo usa a indentação (2/4 espaços/tab), o fim de
  linha (CRLF/LF) e a quebra final detectados. Arquivo em uma linha continua em uma linha.
- **Merge** (`src/merge.ts`, puro): remove as nossas entradas de qualquer versão e acrescenta as atuais depois das do
  usuário; devolve o mesmo objeto se nada muda (idempotente). Desinstalar remove só as nossas e os contêineres que a remoção
  esvaziou. Esquina conhecida: um contêiner **já vazio** do usuário (`"Stop": []`) que preenchemos some na desinstalação,
  porque não deixamos marcador no arquivo; a configuração continua equivalente.
- **Escrita atômica** (`src/atomic-write.ts`, SR-013): temporário `.settings.json.escritorio-<random>.tmp` na mesma pasta,
  `fsync`, `rename` (até 10 novas tentativas em `EPERM`/`EBUSY`, no máximo 2 s), `fsync` da pasta quando o sistema deixa,
  temporário removido em qualquer falha.
- **Backup** (`src/backup.ts`, SR-014): antes de cada escrita, `<backupDir>\settings-AAAA-MM-DDTHH-mm-ss-SSSZ.json`,
  relido e comparado por SHA-256; ficam os 20 mais recentes (só arquivos desse padrão). A pasta de backups é a do
  app (`<dataDir>\backups`); a ACL restrita (SR-012) é da O2.
- **Corrida** (SR-018): guarda SHA-256 e mtime na leitura e relê logo antes do `rename`. Se o conteúdo mudou, refaz o
  merge por cima (até 3 tentativas) e depois aborta com `CONCURRENT_MODIFICATION`; nunca perde a mudança alheia. Sobra
  uma janela mínima entre a releitura e o `rename` (a plataforma não oferece troca condicional de arquivo); o que cair
  nela é pego pela verificação abaixo.
- **Verificação e rollback** (SR-019): depois de escrever, relê e confere que as nossas entradas são o plano, que as chaves
  protegidas e o resto são _deep-equal_ ao anterior. Se não, restaura o backup pela escrita atômica e lança
  `POST_WRITE_VERIFICATION_FAILED` com `backupPath` (`ROLLBACK_FAILED` se nem isso deu).

## Pastas de dados e MSIX

`ensureDataDirs` cria `<dataDir>\spool`, `<dataDir>\backups` e `<dataDir>\logs`, confere que são pastas e grava, lê e apaga
um arquivo-sonda `.probe-*`. `install` chama isso **antes** de registrar qualquer hook. Motivo (spike O0-BE-01 (b)): as
sessões do Claude Desktop rodam dentro de um pacote MSIX que virtualiza gravações em `%LOCALAPPDATA%` quando a pasta não
existe; um hook ali gravaria o spool numa cópia privada do pacote, invisível ao app. Se a pasta real já existe (criada
pelo app, fora do pacote), o hook grava nela, subpastas novas incluídas. Em produção `dataDir` é
`%LOCALAPPDATA%\Escritorio`, resolvido pelo chamador. `status` só olha (`dataDirsOk`, `spool_ausente`), não cria.

## Configuração do hook nativo (`escritorio-hook.json`)

**Quem grava e quando.** `install` grava `<binDir>\escritorio-hook.json` em **toda** instalação e atualização (via
`writeHookConfig`, escrita atômica), com `allowed_server_images: [appExePath]`. `appExePath` é obrigatório: é o
executável que serve o pipe de controle, a única imagem que o `escritorio-hook-ctl.exe` aceita. Em produção é o próprio
app (o `utilityProcess` do Electron roda o mesmo exe, `<pasta de instalação>\Escritorio.exe`). Uma atualização em MSIX
troca a pasta da versão, então o caminho muda e o arquivo (e a sua entrada no manifesto) precisa ser regravado a cada
instalação/atualização: basta chamar `install` de novo. Sem esse arquivo, ou com a lista vazia, o controle fica mudo sem
erro visível.

```json
{
  "schema_version": 1,
  "spool_dir": "<dataDir>\\spool",
  "key_file": "<dataDir>\\ctl.key",
  "pipe_name": "escritorio-ctl",
  "allowed_server_images": ["<appExePath>"],
  "connect_ms": 20,
  "handshake_ms": 100,
  "max_wait_ms": 570000
}
```

`max_wait_ms` precisa ser inteiro, > 0 e ≤ `timeout` do controle − 30 s = 570 000 (SR-037). A chave `ctl.key` não é gerada aqui (O2).

**Ordem do `install`** (nada no `settings.json` é tocado se um passo anterior falhar):

1. os **binários** batem com o manifesto (`verifyManifest({ ignore: ['escritorio-hook.json'] })`: a entrada antiga da
   configuração pode divergir, porque vai ser regravada; só entradas opcionais podem ser ignoradas, nunca um binário);
2. `ensureDataDirs`;
3. `writeHookConfig`;
4. `updateManifestEntry` troca **só** `files["escritorio-hook.json"]` (`version`, `created_at` e as entradas dos binários
   ficam byte a byte; manifesto ausente ou inválido = erro, nada gravado). Se este passo falha, a configuração anterior
   volta (ou a nova é apagada), para o manifesto e a pasta continuarem de acordo;
5. `verifyManifest` completo (`MANIFEST_VERIFICATION_FAILED` se não bater);
6. merge no `settings.json`.

`skipManifest: true` pula 1, 4 e 5, mas grava a configuração.

**Leitura** (`readHookConfig`/`parseHookConfig`): parse estrito igual ao de `native/crates/hook-common/src/config.rs`
(`schema_version` = 1 inteiro, só chaves conhecidas, caminhos absolutos com até 32 767 bytes e sem NUL, até 16 imagens,
`pipe_name` válido, prazos nas faixas do Rust, arquivo ≤ 64 KiB). Tudo o que o Rust ignora vira `invalid`; além disso,
recusa chave duplicada e BOM, que o instalador nunca grava.

**`control` em `status`/`verify`** = `{ configured, allowedServerImages, warnings }`:

| Aviso                | Significa                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `config_missing`     | Não há `escritorio-hook.json`: os hooks usam os padrões, cuja lista de imagens é vazia (controle mudo)            |
| `config_invalid`     | O arquivo existe, mas o Rust o ignoraria inteiro (mesmo efeito)                                                   |
| `images_empty`       | Arquivo válido sem nenhuma imagem                                                                                 |
| `image_dev_electron` | Uma imagem é `electron.exe` (desenvolvimento, `electron .`): o controle só funciona se o servidor for essa imagem |
| `image_not_found`    | Uma imagem não existe no disco (o app mudou de lugar sem reinstalar)                                              |

`configured` é `true` quando o arquivo é válido e lista ao menos uma imagem. Com `controlEnabled` e `configured: false`,
`inactiveReasons` ganha `controle_sem_imagem`. Uma configuração adulterada aparece como `instalado_corrompido` pelo
manifesto.

## Manifesto de integridade (`manifest.json`)

```json
{
  "schema_version": 1,
  "version": "1.2.3",
  "created_at": "2026-10-27T12:00:00.000Z",
  "files": {
    "escritorio-hook.exe": { "sha256": "…64 hex…", "bytes": 1234567 },
    "escritorio-hook-ctl.exe": { "sha256": "…", "bytes": 1234567 },
    "escritorio-hook.json": { "sha256": "…", "bytes": 321 }
  }
}
```

Gerado no build: `node packages/hooks/scripts/make-manifest.mjs <binDir> <versão>` (sai com 0, 1 em falha, 2 em uso
errado). O build não conhece os caminhos de cada máquina, então o manifesto dele normalmente não lista a configuração:
quem acrescenta (ou atualiza) essa entrada é o `install`, com `updateManifestEntry`. `verifyManifest` recalcula
e devolve `{ ok, mismatches[] }` (`file_missing`, `hash_mismatch`, `size_mismatch`, `not_listed`, `invalid_name`,
`manifest_missing`, `manifest_invalid`). `install` **recusa** instalar sem manifesto ou com hash divergente
(`skipManifest: true` só em testes de merge).

## Testes

`pnpm --filter @escritorio/hooks lint | typecheck | test`. Os testes usam `os.tmpdir()`, 15 cenários de
`fixtures/settings/` (ver o README de lá), injeção de falha em cada passo da escrita, backup, corrida, rollback,
manifesto, dry-run, status, e propriedades com `fast-check` (≥ 1 000 casos por propriedade; semente fixa `20261027`;
para explorar: `HOOKS_FC_SEED=<n> HOOKS_FC_RUNS=<n> pnpm --filter @escritorio/hooks test`).

## Limites

- ACL das pastas de dados (SR-012) e geração da chave do controle: O2. Nada aqui chama `icacls`.
- O modo `--escritorio-uninstall-hooks` e a verificação ativa (primeiro evento de uma sessão nova): O2.
- A releitura anterior ao `rename` não elimina por completo a janela de corrida com o Claude Code (ver acima).
