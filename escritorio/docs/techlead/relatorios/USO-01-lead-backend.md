STATUS: APROVADO_COM_RESSALVAS
Tarefa: USO-01 (+ USO-12, acréscimo do techlead) | Lead: lead-backend | 2026-10-28

## Resumo

- Spool, `ctl.key` e diagnóstico dos hooks saíram do AppData e ficam em `%USERPROFILE%\.abajur\{spool,control,diag}`.
  - DACL protegida, igual à da pasta `Escritorio`.
  - Junction e symlink são recusados.
  - O banco e o resto dos dados ficam em `%LOCALAPPDATA%\Escritorio`.
- O hook não descarta mais em silêncio: grava uma linha só com metadados em `diag\<hook>.jsonl`, e a tela de Hooks mostra "os hooks não estão gravando", com o motivo.
- No arranque, o app regenera o `escritorio-hook.json` (USO-12 e a migração de caminho do USO-01):
  - não toca no `settings.json`;
  - registra só o código em `<dataDir>\logs\hooks.jsonl`.
- O app lê também o spool antigo (`%LOCALAPPDATA%\Escritorio\spool`) e importa, só lendo, o que ficou no LocalCache dos pacotes MSIX, inclusive arquivos de 0 byte.
- A chave antiga é migrada.

**Ressalvas** (detalhes em "Pendências"):
- O desinstalador ainda não apaga o `.abajur` (pedido à infra).
- Os smokes não foram rodados (proibido nesta tarefa).
- A revisão de segurança está pedida.

## Delegações

| Sub | Modelo | Frente | Resultado |
|---|---|---|---|
| backend-async-integracoes | opus | USO-01.1: Rust dos hooks (`diag.rs`, política, `set_diag` no `run.rs`), `@escritorio/hooks` (`hooksDir`, `hook-diag.ts`, `reconcileHookConfig`), `apps/desktop/src/main/hooks-config/**` (falhas, `hooks_dir_unsafe`, estado `outdated`, `reconcile` e `hooks-log.ts`), teste da atualização com o exe real (3 variantes), docs de contrato (`eventos.md` 1.3.2, `controle-pipe.md` v0.4) e READMEs | Entregue. Revisado; 1 correção minha (ordem das pastas do diagnóstico) |
| backend-dados-cache | opus | USO-01.2: `hooks-data.ts`, migração da `ctl.key` (`migrated`), `prepareControl`, ingestão com várias raízes (`spool-roots.ts`), MSIX só leitura, ACL com o papel `hooks`, `init` do worker, runtime (`hooksDir` obrigatório, `reconcile` antes do IPC), `runtime-electron.ts` (mínimo), `failures` no `getHooksStatus`, e2e do arranque depois da atualização, testes do contrato, tela de Hooks (`texts.hooks.ts` e banner) e isolamento de `USERPROFILE` nos smokes | Entregue. Revisado; 1 correção minha (guarda de pulo no e2e) |

**Seam escrito pelo lead antes do disparo** (as portas que ligam as frentes):
- `packages/hooks/src/hooks-dirs.ts`: layout, `ensureHooksDirs`, `inspectHooksDirs` e `resolveHooksDataDir`.
- `resolveProfileHome` em `paths.ts`, o código `HOOKS_DIR_UNSAFE` e o `probeFolder`.
- No contrato `packages/contracts/src/ipc.ts`: `HOOK_FAILURE_REASONS`, `HookFailureSchema`, `HooksStatus.failures` e a issue `hooks_dir_unsafe`.
- `hooks-config/ports.ts`: `HookFailureView`, `HooksReconcileOutcome` e `reconcile?()`.
- `ingest/ports.ts`: `hooksDir?` e `packagesDir?`.
- O `fakeHooks()` com `reconcile`.

Briefings em `docs/techlead/tarefas/USO-01._comum.md`, `USO-01.1-…` e `USO-01.2-…`.

## Os 4 pontos que o QA vai cobrar (pedido do techlead)

| # | Ponto | Como ficou | Evidência |
|---|---|---|---|
| 1 | `ctl.key` fora do AppData | A chave fica em `%USERPROFILE%\.abajur\control\ctl.key` (+ `.sealed`), e `key_file` aponta para lá. Na primeira abertura, a chave de `%LOCALAPPDATA%\Escritorio` é copiada para a pasta nova pelo caminho seguro (`migrated`), e os arquivos antigos ficam. A cópia velha que o pacote guarda em `LocalCache\Local\Escritorio\ctl.key` (06:45) não é mais lida por ninguém. | `ctl-key.test.ts` (+8: migração da selada, da bruta, nova existente, antigas intactas); teste de atualização variante 3 |
| 2 | Config regenerado aponta para `.abajur`; `status` diz desatualizado com o AppData antigo | `reconcileHookConfig` reescreve `spool_dir = <hooksDir>\spool` e `key_file = <hooksDir>\control\ctl.key`. Com o config ausente, inválido ou nas pastas antigas, o `getHooksStatus` dá `outdated`, mesmo com o manifesto íntegro. Uma divergência do manifesto sobre `escritorio-hook.json` nunca vira "executável ausente". | `hooks-config.uso01.test.ts`, `hooks-config.update.test.ts`, `installer.uso01.test.ts`, `hooks-after-update.e2e.test.ts` |
| 3 | Importação do LocalCache aceita 0 byte e nunca apaga | As raízes `msix-<pacote>/` não têm `fs.watch` nem limpeza: nunca renomeiam, apagam nem removem pasta. O arquivo de 0 byte é aceito e ignorado sem erro. | `roots.test.ts`: depois de uma limpeza que comprovadamente rodou (na raiz antiga), mesmos nomes, tamanho, mtime e pasta do dia; arquivo de 0 byte intacto; no reinício, `batches/inserted/duplicates = 0` |
| 4 | DACL do `.abajur` igual à da pasta `Escritorio` | O guarda SR-012 protege `.abajur` (papel `hooks`) e `.abajur\spool`: DACL protegida (sem herança), (OI)(CI)F só para o usuário, SYSTEM e Administrators. `control\` e `diag\` herdam da raiz protegida. A `ctl.key` tem DACL só do usuário, o usuário como dono e o rótulo Medium NW+NR. **Para o lead-seguranca revisar (SEC-016/SR-167): ver "Pedidos" §2.** | icacls abaixo, com o código real em um perfil temporário |

```
Escritorio (dataDir)   BUILTIN\Administradores:(OI)(CI)(F)  AUTORIDADE NT\SISTEMA:(OI)(CI)(F)  <usuário>:(OI)(CI)(F)
.abajur                BUILTIN\Administradores:(OI)(CI)(F)  AUTORIDADE NT\SISTEMA:(OI)(CI)(F)  <usuário>:(OI)(CI)(F)
.abajur\spool          (igual ao .abajur, explícito)
.abajur\control        (I)(OI)(CI)(F) dos mesmos três (herdado da raiz protegida)
.abajur\diag           (I)(OI)(CI)(F) dos mesmos três
.abajur\control\ctl.key  <usuário>:(F)  Rótulo Obrigatório\Nível Obrigatório Médio:(NW,NR)   SDDL D:PAI(A;;FA;;;<SID do usuário>)
guard findings: root ok/protected, hooks ok/protected, spool ok/protected; sem avisos
```

## Medição real da virtualização (refina a causa do USO-01)

Feita com o binário de produção e o shell Bash desta sessão (virtualizado pelo pacote do Claude Desktop). O PowerShell desta sessão não é virtualizado e serviu de "app de fora".

| Situação | Resultado |
|---|---|
| A. Pasta do spool só no AppData real (criada de fora do pacote) | O hook gravou no real (`observed`). O spike estava certo para este caso. |
| A'. Pasta no real **e** na cópia privada do pacote, a situação do usuário (as execuções de dev do app dentro de sessões do Claude Desktop criaram `LocalCache\Local\Escritorio`) | Arquivo de **0 byte** no LocalCache, `spool-reparse`, saída 0 e stdout vazio: **reprodução exata do USO-01**. A linha do diagnóstico foi para `<perfil>\.abajur\diag\observe.jsonl`. |
| B. Layout novo (`.abajur`), mesmo shell | Linha gravada; o diagnóstico ativo foi arquivado em `observe.resolved.jsonl`. |
| C. Sem `escritorio-hook.json` (o que a atualização deixa) | `config-absent` gravado em `observe.jsonl` e `ctl.jsonl` do perfil. |
| Pasta nova no `%LOCALAPPDATA%` (medido pela frente 1) | Ela e o arquivo nascem na cópia privada, e o `spool_dir` canônico também. O hook diz `observed` num lugar que o app não vê. |

**Conclusão:** basta um processo do pacote tocar o caminho uma vez para a cópia privada encobrir a real para sempre. O perfil não é virtualizado em nenhum caso, o que confirma a decisão do `.abajur`. As sondas foram removidas: as pastas reais, as cópias no LocalCache e as pastas temporárias. Os textos de `controle-pipe.md` §8, `eventos.md`, `hooks-dirs.ts`, `data-dirs.ts` e do README foram corrigidos para esta regra.

## Revisão (checklist da área e universal)

**OK:**
- Escopo respeitado: nenhum arquivo da outra frente ou dos proibidos foi tocado pelas frentes do USO-01. Conferi `interactions.ts`, `folders.ts`, `handlers-hosted.ts`, `index.ts`, `window.ts` e `electron-transport.ts`, que só têm mudanças do outro lead. O `runtime-electron.ts` convive com o close-guard do USO-03.
- Validação estrita em toda fronteira: config do hook (esquema inalterado), linha do diagnóstico (regex exata e data que existe), `init` do worker (`LocalPath`), contrato (`strictObject`, ≤ 2 itens).
- Fail closed: junction ou symlink → não usa; binários que não conferem → o `reconcile` não escreve.
- Sem dado sensível em log: o diagnóstico tem só tokens; o `hooks.jsonl` tem só códigos; o código cru vai só para o `warn` do main.
- Idempotência: o checkpoint por raiz não lê nada duas vezes, e o banco descarta repetidos.
- Invariantes do hook: stdout vazio, código 0 e uma linha de stderr por execução.
- Testes do comportamento novo nas duas linguagens.

**Falhas encontradas e corrigidas por mim:** as 2 listadas abaixo.

**Não aplicável** (app desktop, não NestJS): OpenAPI, paginação HTTP, Testcontainers.

## Correções feitas pelo lead

- **`packages/hooks/native/crates/hook-common/src/diag.rs` (`dirs_for`):** no binário de produção, a pasta do perfil (`%USERPROFILE%\.abajur\diag`, a única que o app lê) passou para **antes** da pasta derivada do `spool_dir`.
  - Com um config antigo sob o MSIX, a derivada (no AppData) seria criada na cópia privada: a gravação "daria certo" num lugar invisível e a reserva nunca seria tentada.
  - Provado no caso A' acima. Também atualizei o teste unitário, o comentário do módulo, o README nativo e o `eventos.md`.
- **`apps/desktop/src/main/ipc/e2e/hooks-after-update.e2e.test.ts`:** tirei o `it.runIf(RECONCILE_READY)` e o teste "informativo".
  - Com as duas frentes prontas, um `reconcile` que sumir tem de **falhar** o teste do USO-12, nunca pulá-lo.
- **`apps/desktop/scripts/smoke-installed.ts`:** o `installHooks(...)` do smoke passou a receber `hooksDir` (`<tmp>\home\.abajur`). Sem isso, o `tsc -p scripts` falhava e o smoke daria `INVALID_ARGUMENT`.
- **Textos da causa** (`controle-pipe.md` §8, `eventos.md`, `hooks-dirs.ts`, `data-dirs.ts`, `packages/hooks/README.md`): passaram a descrever a regra medida (cópia privada que encobre a real), não "todo arquivo novo do AppData".
- **Fora das subfrentes:**
  - `apps/desktop/src/main/ipc/test-support.ts`: tipo do `fakeHooks()` com membro opcional.
  - `problems.ts`: mapeamento de `HOOKS_DIR_UNSAFE`.
  - `docs/contratos/ipc.md`: changelog e linha do `getHooksStatus`.

## Evidências finais (rodadas por mim)

| Comando | Resultado |
|---|---|
| `pnpm --filter @escritorio/hooks test:native` | **142 passaram**, 3 ignorados de propósito (sonda MSIX opcional e 2 de tempo do redact); observe 15, ctl 21, hook-common 37 |
| `pnpm --filter @escritorio/hooks clippy:native` | sem avisos |
| `pnpm --filter @escritorio/hooks test -- --maxWorkers=4` | **354/354** (23 arquivos) |
| `pnpm --filter @escritorio/hooks typecheck` / `lint` | ok / ok |
| `pnpm --filter @escritorio/desktop test -- --maxWorkers=4` | **2550 passaram, 2 pulados, 0 falhas** (140 arquivos; build `test-args` fixado) |
| hooks-config + `hooks-after-update.e2e` com o exe de **produção** fixado | 54/54 |
| `pnpm --filter @escritorio/desktop typecheck` (src + scripts) / `lint` | ok / ok |
| `pnpm --filter @escritorio/contracts test` | **593/593** |
| `pnpm --filter @escritorio/web exec vitest run src/components/settings src/lib/i18n` / `tsc --noEmit` | 55/55 / ok |
| `prettier --check` nos arquivos da tarefa e `rustfmt --check` no `diag.rs` | ok |
| `pnpm --filter @escritorio/hooks build:native` → `make-manifest … 0.1.0` → `pnpm --filter @escritorio/desktop stage:hooks` | ok. Build de produção, `REDACT_VERSION 1.1.7+76dea6f1e66a` |

Hashes dos arquivos em `apps/desktop/release/resources/hooks`:

| Arquivo | Tamanho | SHA-256 |
|---|---|---|
| `escritorio-hook.exe` | 1.933.824 B | `b12b550c30f50be315188590e6df939e2e1bd6cd2b971436df88f9188de28f4b` |
| `escritorio-hook-ctl.exe` | 297.984 B | `c83af716cb47cb4af2f21f3a620177aa61b7b797f62fcdb140f91e7e8eef7d60` |
| `manifest.json` | — | `71537c554cd048ca6a5c527ae4e6ed87bd8d80ac0b0b99b348ea17fac36a3cfb` |

Isolamento:
- `Test-Path %USERPROFILE%\.abajur` deu `False` antes e depois de todas as rodadas (minhas e das duas frentes).
- O `~/.claude` real, os hooks reais e o app instalado não foram tocados.
- As sondas no AppData real e no LocalCache foram criadas só para a medição e removidas.

Não foi feito: build de web ou desktop, smoke, E2E com Electron e commit.

## Contratos publicados ou alterados

- **`packages/contracts/src/ipc.ts`:** `HooksStatus.failures` (opcional) e a issue `hooks_dir_unsafe`.
  - A versão continua `1.4`, de propósito, porque o lead-backend #2 também acrescentou campos.
  - O techlead escolhe o rótulo. O `ipc.md` está atualizado.
- **`docs/contratos/eventos.md` (1.3.2):** pasta do spool nova, raízes lidas pelo app e a seção nova "Diagnóstico dos hooks" (formato, política e tabela de motivos).
- **`docs/contratos/controle-pipe.md` (v0.4):** local da chave, códigos gravados no diagnóstico e a lição do MSIX corrigida pela medição.
- **`escritorio-hook.json`:** o esquema **não mudou**. Só os valores mudaram (`.abajur`); uma chave nova faria um binário antigo ignorar o arquivo inteiro.

## Pendências, riscos e dependências de outras áreas

Pedidos em `docs/techlead/pedidos/USO-01.md`:
1. **Infra:**
   - a desinstalação com "apagar dados" ainda não apaga `%USERPROFILE%\.abajur`;
   - pôr `.abajur` nos "lugares reais vigiados" dos smokes e rodar os smokes, que agora isolam `USERPROFILE` e não foram validados aqui;
   - conferir a atualização no instalador real (deve sair `hooks.jsonl` com `rewritten`);
   - runbook (§11.10, §12.8, §14.5).
2. **Segurança:**
   - revisar a DACL e os reparse points (SEC-016/SR-012/SR-167), a leitura de `USERPROFILE` pelo hook de produção (SR-001) e o conteúdo do diagnóstico;
   - revisar a importação do LocalCache e o `reconcile` sem confirmação (só o config por máquina);
   - decidir se apaga a `ctl.key` antiga do AppData real depois da migração. Hoje ela fica, para permitir voltar de versão.
3. **Frontend e design:** `texts.hooks.ts` e o banner da tela de Hooks foram feitos pela frente backend; os textos ainda têm de ir para o `microcopy.md`.

Riscos conhecidos:
- **Junction trocada com o app aberto:** a recusa da raiz principal só vale no próximo arranque, porque a checagem é feita no `start`.
- **Descoberta MSIX:** um `readdir` de `%LOCALAPPDATA%\Packages` e até 4 `lstat` por pacote, uma vez, no worker. Não foi medida com centenas de pacotes.
- **Sucesso com config antigo:** custa 4 consultas de atributo em vez de 2, até o `reconcile` reescrever o config, o que é imediato no arranque.
- **Sessões sem config:** entre a atualização e a primeira abertura do app, as sessões que rodarem perdem os eventos (`config-absent`). Agora isso fica registrado no diagnóstico e some quando o app abre.
- **A causa no PC do usuário** é a cópia privada `LocalCache\Local\Escritorio`, que continua lá, com `ctl.key` e `escritorio.db` de dev. Com o `.abajur` ela deixa de importar: o app só a lê na importação do spool, e lá só há arquivos de 0 byte.
