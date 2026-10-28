# Tarefa O1-BE-02b.3b — Instalador grava `allowed_server_images` (config do hook + manifesto) e o `status`/`verify` avisam da imagem
Para: backend-async-integracoes (model opus) | De: lead-backend (#3) | Onda: 1 | Tipo: IMPLEMENTACAO (acréscimo do techlead à O1-BE-02b, origem: `docs/techlead/pedidos/O2-BE-03b.md` §3)

## Contexto
O `escritorio-hook-ctl.exe` só aceita o servidor do pipe se a **imagem do processo** estiver em `allowed_server_images` do
`escritorio-hook.json` (padrão `[]` = o `ctl` não autentica ninguém e o controle fica mudo, sem erro visível). Em produção o
servidor é o `utilityProcess` do Electron, que roda o mesmo exe do app (`<instalação>\Escritorio.exe`); em desenvolvimento é
`node_modules\electron\dist\electron.exe`.

Estado atual (verificado pelo lead em 2026-10-28): `src/hook-config.ts` já tem `buildHookConfig`/`writeHookConfig` que gravam
`allowed_server_images: [appExePath]` (testes em `data-dirs-and-config.test.ts`). **Mas `install()` não chama `writeHookConfig`**,
`verify()`/`status()` ignoram a config, e o manifesto (`manifest.ts`: `MANIFEST_OPTIONAL_FILES = [escritorio-hook.json]`) só cobre a
config se ela existir quando o manifesto foi criado pelo build (`scripts/make-manifest.mjs`), o que nunca acontece com caminhos
por máquina. Leia antes: `docs/techlead/tarefas/_regras-paralelo.md`, `docs/techlead/pedidos/O2-BE-03b.md` §3, `src/installer.ts`,
`src/hook-config.ts`, `src/manifest.ts`, `src/data-dirs.ts`, `src/installer.test.ts`, `packages/hooks/README.md`,
`native/crates/hook-common/src/config.rs` (parse estrito do lado Rust: o que você grava tem de ser aceito por ele; nada muda lá).

## Objetivo
`install()` grava o `escritorio-hook.json` com a imagem do app, o manifesto passa a cobrir essa config, e `verify()`/`status()`
dizem se o controle vai funcionar (imagem configurada; aviso quando é o `electron.exe` de desenvolvimento).

## Entregáveis
1. **`InstallOptions`**: `appExePath: string` (obrigatório, absoluto, `assertAbsolutePath`), `pipeName?`, `maxWaitMs?` (repassados a
   `buildHookConfig`). Atualize todas as chamadas nos testes.
2. **Ordem do `install()`** (nada no `settings.json` é tocado se qualquer passo anterior falhar):
   1. manifesto: os **binários** batem (`escritorio-hook.exe`, `escritorio-hook-ctl.exe`); a entrada antiga da config, se houver,
      pode divergir neste ponto (ela vai ser regravada) — acrescente a `verifyManifest` uma opção explícita para isso
      (ex.: `ignore: [HOOK_CONFIG_FILE]`), nunca um relaxamento silencioso;
   2. `ensureDataDirs` (já existe);
   3. `writeHookConfig` (atômico, já existe);
   4. **atualiza o manifesto**: regrava `<binDir>\manifest.json` atomicamente trocando **só** `files["escritorio-hook.json"]`
      (sha256 + bytes do arquivo recém-gravado); `version`, `created_at` e as entradas dos binários ficam byte a byte iguais;
      manifesto ausente/ inválido → erro, nada gravado. Função nova em `manifest.ts` (ex.: `updateManifestEntry`);
   5. `verifyManifest` completo tem de dar `ok` (senão `MANIFEST_MISMATCH` e nada no settings);
   6. merge no `settings.json` (`transact`, **não altere a função `transact`, `verifyAfterWrite`, `restoreBackup` nem
      `backup.ts`: o lead está corrigindo o rollback nelas em paralelo**).
   `skipManifest: true` (seam de testes do merge) continua pulando o manifesto, mas a config é gravada do mesmo jeito.
3. **Leitura da config** em `hook-config.ts`: `readHookConfig(binDir, fs)` com parse estrito espelhando `config.rs`
   (`schema_version === 1`, chaves conhecidas, caminhos absolutos, `allowed_server_images` array de ≤ 16 absolutos, prazos nas faixas);
   resultado `{ ok: true, config } | { ok: false, reason: 'missing' | 'invalid' }`. Arquivo > 64 KiB = `invalid`.
4. **`verify()` e `status()`** ganham `control` no resultado:
   `{ configured: boolean; allowedServerImages: string[]; warnings: ControlWarning[] }` com
   `ControlWarning = 'config_missing' | 'config_invalid' | 'images_empty' | 'image_dev_electron' | 'image_not_found'`
   (`image_dev_electron`: nome do arquivo `electron.exe`, sem distinguir caixa — "o controle só funciona se o servidor for essa
   imagem"; `image_not_found`: `fs.stat` falha). Com `controlEnabled` e `configured === false` (ou `images_empty`),
   `inactiveReasons` ganha `controle_sem_imagem`; o `state` não muda por causa disso (a corrupção do manifesto já cobre a config
   adulterada: `instalado_corrompido`).
5. **Exports** em `index.ts` (`readHookConfig`, tipos novos). **README** de `packages/hooks`: seção do `escritorio-hook.json`
   (quem grava, quando é regravado — toda instalação/atualização muda o caminho do exe em MSIX —, o aviso de dev).
6. **Testes (vitest, `--maxWorkers=4`)**, cada um contra pastas temporárias, nunca `~/.claude`:
   - `install` grava a config com `appExePath` e, depois dele, `verifyManifest` é `ok` e o `status` é `instalado_integro`;
   - adulterar `allowed_server_images` depois da instalação → `status` `instalado_corrompido` (manifesto) e `control.warnings`
     coerente;
   - reinstalar com outro `appExePath` regrava config + entrada do manifesto; as entradas dos binários e `version`/`created_at`
     não mudam byte a byte;
   - falha injetada (via `fs`) na escrita da config ou do manifesto → `settings.json` intacto (snapshot antes/depois);
   - manifesto com uma entrada de config antiga divergente não impede o `install` (passo 1) mas um binário divergente impede;
   - `status`/`verify` com `electron.exe` → `image_dev_electron`; sem config → `config_missing` + `controle_sem_imagem`
     quando `controlEnabled`; `controlEnabled: false` não gera `controle_sem_imagem`;
   - `readHookConfig` recusa o que o Rust recusa (reaproveite a lista de `strict_file_is_ignored_entirely` de `config.rs`).
   Os 248 testes existentes continuam verdes (ajuste só as chamadas de `install` que agora exigem `appExePath`).

## Critérios de aceite
- [ ] `pnpm --filter @escritorio/hooks lint typecheck test` verdes (`vitest run --maxWorkers=4`).
- [ ] Config gravada pelo `install` é aceita pelo parse Rust: rode `cargo test --release -j 4 -p hook-common` a partir de
  `packages/hooks/native` (não mude nada lá; se o formato não bater, o problema é do TS).
- [ ] Nenhuma mudança em `transact`/`verifyAfterWrite`/`backup.ts`/`atomic-write.ts`; nenhuma em `native/**`; nada em `~/.claude`.
- [ ] Relatório curto em `docs/techlead/relatorios/O1-BE-02b.3b-backend-async-integracoes.md` (PROTOCOLO §6: o que mudou, arquivos,
  comandos e saídas reais, desvios) e o mesmo resumo no chat (≤ 30 linhas).

## Escopo de arquivos
- Pode: `packages/hooks/src/hook-config.ts`, `src/manifest.ts`, `src/installer.ts` (**só** as interfaces de opções/resultado e as
  funções `install`, `verify`, `getStatus`/`status`, `inactiveReasonsOf`; crie helpers novos em vez de mexer no resto),
  `src/index.ts`, `src/errors.ts` (código novo se precisar), `src/*.test.ts`, `packages/hooks/README.md`, o relatório.
- Não pode: `src/installer.ts` fora das regiões acima, `src/backup.ts`, `src/atomic-write.ts`, `src/merge.ts`, `src/ours.ts`,
  `packages/hooks/native/**`, `packages/hooks/bench/**`, `scripts/**` (exceto se `make-manifest.mjs` precisar de uma linha de
  doc), `packages/core/**`, `packages/contracts/**`, `apps/**`, `~/.claude/**`. Nada de `pnpm install`/`add`.
