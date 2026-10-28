# Relatório O1-BE-02b.3b — backend-async-integracoes → lead-backend (#3)

Data: 2026-10-28 · Origem: `docs/techlead/pedidos/O2-BE-03b.md` §3 · Subagentes: nenhum (trabalho feito direto, modelo opus).

## O que mudou

- **`install()`** exige `appExePath` (absoluto, `assertAbsolutePath`) e aceita `pipeName?`/`maxWaitMs?`, validados por
  `buildHookConfig` **antes** de qualquer escrita. Ordem nova: (1) `verifyManifest({ ignore: ['escritorio-hook.json'] })`
  (binários têm de bater); (2) `ensureDataDirs`; (3) `writeHookConfig` com `allowed_server_images: [appExePath]`;
  (4) `updateManifestEntry` troca só `files["escritorio-hook.json"]`; se falhar, a config anterior é reposta (ou a nova
  apagada); (5) `verifyManifest` completo (`MANIFEST_VERIFICATION_FAILED`); (6) `transact` (inalterado).
  `skipManifest` pula 1, 4 e 5 e grava a config.
- **`manifest.ts`**: `verifyManifest` ganhou `ignore?` (só nomes de `MANIFEST_OPTIONAL_FILES`; binário = `INVALID_ARGUMENT`).
  `updateManifestEntry({ binDir, file })` edita o texto cirurgicamente (entrada existente: só os nós `sha256`/`bytes`;
  entrada nova: copia o layout da última entrada; BOM/CRLF/tabs preservados), relê e compara tudo antes de gravar
  atomicamente; manifesto ausente → `MANIFEST_MISSING`, inválido → `MANIFEST_INVALID`, nada gravado; entrada igual → `changed: false`.
- **`hook-config.ts`**: `parseHookConfig(bytes)`/`readHookConfig(binDir, fs)` espelhando `config.rs` (schema 1 inteiro
  sem fração/expoente, chaves conhecidas, caminhos absolutos ≤ 32 767 bytes sem NUL, ≤ 16 imagens, `pipe_name`, faixas
  0–5 000 / 1–60 000 / 0–3 600 000, ≤ 64 KiB). `inspectControl(binDir)` → `{ configured, allowedServerImages, warnings }`.
- **`verify()`/`status()`** devolvem `control`; `inactiveReasons` ganha `controle_sem_imagem` com `controlEnabled` e
  `configured: false` (também no caminho de `settings.json` inválido). `state` não muda por isso.
- `errors.ts`: código novo `MANIFEST_UPDATE_FAILED`. `index.ts`: exports novos. README: seção do `escritorio-hook.json`.

## Arquivos tocados

`packages/hooks/src/`: `hook-config.ts`, `manifest.ts`, `installer.ts` (imports, `InstallOptions`, `VerifyResult`,
`StatusResult`, `install` + helpers novos `hookConfigOptions`/`readIfPresent`/`restoreHookConfig`/`writeControlConfig`,
`verify`, `controlWithoutImage` (novo), `inactiveReasonsOf`, `getStatus`, doc de `status`), `index.ts`, `errors.ts`,
`installer.test.ts`, `scenarios.test.ts`, `backup.test.ts` (1 linha), `control-config.test.ts` (novo, 22 testes);
`packages/hooks/README.md`; este relatório. Sem mudança: `transact`, `verifyAfterWrite`, `backup.ts`, `atomic-write.ts`,
`merge.ts`, `ours.ts`, `native/**`, `~/.claude`. Nenhum `pnpm install`.

## Comandos e saídas reais

```
pnpm --filter @escritorio/hooks lint        -> $ eslint . --max-warnings 0   (sem saída, exit 0)
pnpm --filter @escritorio/hooks typecheck   -> $ tsc --noEmit                (sem saída, exit 0)
pnpm --filter @escritorio/hooks exec vitest run --maxWorkers=4
                                            -> Test Files 16 passed (16) · Tests 270 passed (270)   (248 antigos + 22 novos)
npx prettier --check src README.md          -> All matched files use Prettier code style!
(native) cargo test --release -j 4 -p hook-common
                                            -> test result: ok. 23 passed; 0 failed (installer_format_is_accepted ok)
```

Prova extra, só leitura, com o binário release real (`native/target/release/escritorio-hook.exe observe --config <arquivo>
--spool-dir <tmp> --trace`, tudo em pasta temporária do scratchpad): com a config gravada por `writeHookConfig` o stderr é
só `observed` (aceita); com `{"schema_version":1,"extra":1}` aparece `config-ignored` (o teste distingue).

## Desvios e observações

1. O briefing cita `MANIFEST_MISMATCH`; esse código não existe. O passo 5 usa o já existente `MANIFEST_VERIFICATION_FAILED`.
2. `scenarios.test.ts`: o cenário "ja instalado" usava `binDir` fixo `C:\Escritorio Fixture\...` com `skipManifest`. Como
   a config agora é gravada mesmo com `skipManifest`, isso escreveria fora da pasta temporária. O `setup` passou a apontar os
   caminhos do fixture para o `binDir` temporário, e o cenário roda o fluxo completo (com manifesto).
3. `installer.test.ts` (`corruptingFs`): agora conta só os `rename` cujo destino é o `settings.json` (config e manifesto
   são renomeados antes). **Atenção ao merge com a correção do rollback**, que mexe nesses mesmos testes.
4. `parseHookConfig` é mais estrito que o serde em dois pontos que o instalador nunca grava: chave duplicada e BOM. Aceita
   caminho absoluto dos dois sabores (Windows e POSIX), como `isAbsolutePath`; o Rust no Windows só aceita o de Windows.
5. `image_not_found` não torna `configured` falso (a config está certa, o exe é que sumiu).
6. Pedidos ao lead-dados: nenhum. Credenciais: não se aplica.
