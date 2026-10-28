STATUS: APROVADO_COM_RESSALVAS
Tarefa: O4-IN-02 (instalador do Windows, retomada depois da pausa) | Lead: lead-infra (Opus) | Data: 2026-10-28

## Resumo (para o techlead)

- **Instalador de produção:** `apps/desktop/release/release/Abajur-Setup-0.1.0.exe`, 200 881 701 bytes (~201 MB),
  SHA-256 `e862327d233a703f32be05fb04eab6ec4e048dce3f5703991ee91fd9660258da`.
- **Instalador de teste (GT-18):** `apps/desktop/release/test/Abajur-Teste-Setup-0.1.0.exe`, 200 851 665 bytes,
  SHA-256 `9244fd328f0454404463d4f5d8d9107cbbe2c795fcb2734141bd317c0591c63c`. Ainda **sem** o SEC-062.
- **Build:** do HEAD `9080e9d` (com o O3-CORR-4: QA-240 e QA-230), mais os 6 arquivos de infra desta tarefa, no lugar
  (`pnpm dist`).
  - `pnpm verify:build` **OK na árvore principal**: HEAD `9080e9d297`, fontes `39fdaed72485`, 921 arquivos,
    `stableDuringBuild: true`.
  - REDACT_VERSION `1.1.7+76dea6f1e66a`, igual nos hooks e no core.
  - Fuses conferidos com contraprova nos dois exes. O `createNeedsAttention` (QA-230) está no bundle.
- **Smoke do instalado nesses artefatos:** **86/86**. Produção e teste, janela oculta, ambiente isolado, sob
  `electron:lock`.
  - Teste: controle up, ingestor live, evento no renderer e no banco, 3 aberturas (2,0 s / 0,6 s / 0,4 s).
  - Os dois: desinstalação com código real, hooks removidos do `settings.json` temporário, guarda do teste (saída 3).
- **Nada sobrou** (conferido também fora do smoke):
  - 0 `Abajur*.lnk`;
  - as 4 chaves HKCU dos GUIDs ausentes;
  - 0 entradas em Adicionar/Remover;
  - sem `%LOCALAPPDATA%\abajur*-updater` nem `%APPDATA%\Abajur*`;
  - nenhum processo, nenhuma pasta do smoke.
  - O `~/.claude/settings.json` real foi escrito pela última vez às 15:33, antes de todas as rodadas; o smoke só faz
    stat dele.
- **Smoke corrigido:**
  - nunca cria nem apaga atalho (`--escritorio-no-shortcuts`, novo no instalador, e `--keep-shortcuts`);
  - só mata por caminho;
  - recusa instalar se o sabor já existir no PC (instalar rodaria o desinstalador real), o que provei com um processo
    falso;
  - roda instalador, desinstalador e app de teste na área oculta;
  - limpa as pastas laterais que o NSIS cria.
- **Correção no desinstalador** (pega usuário real): esperar os processos do `--escritorio-uninstall-hooks` antes de
  apagar arquivos. Antes, o `Abajur.exe` podia ficar na pasta.
- **Verificações:** lint e typecheck do desktop limpos; Vitest do desktop 125 arquivos e 2140 testes passaram
  (2 pulados); `verify:supply-chain` 35/35 e 36/36.
- **Pendente:**
  1. SEC-062 não aplicado (não era rápido): o desenho está no pedido §6 e tem de entrar antes da janela de testes, com
     o instalador de teste regerado.
  2. BAIXOS 058/059/066 ficam como risco aceito.
  3. Pedido §5 ao backend: o `%APPDATA%\Abajur` que sobra depois de cada desinstalação.

## Delegações

| Sub | Frente | Modelo | Resultado |
|---|---|---|---|
| infra-kubernetes-escala | O4-IN-02.1: pipeline de empacotamento, electron-builder, fuses, build de teste, desinstalador | opus | CONCLUIDO_COM_RESSALVAS (antes da pausa) |
| infra-cicd-observabilidade | O4-IN-02.2: gate de fuses, área de trabalho oculta, asar adulterado, SEC-053, smoke do instalado, docs | opus | CONCLUIDO_COM_RESSALVAS (antes da pausa) |
| (retomada) | correção do smoke e do instalador, build final, smoke final | — | feito pelo lead, sem delegar (é CORRECAO de entrega dos subs) |

## 1. O incidente e as causas

Antes da pausa, o `smoke:installed` instalou o sabor release com `/S /D=<tmp>`. O NSIS criou um atalho **real** na área de
trabalho (e outro no menu Iniciar), o usuário abriu o app por ele e a limpeza do smoke rodou `taskkill /IM Abajur.exe /T /F`,
fechando o app do usuário. Lendo o template do app-builder-lib 26.18.0, achei mais riscos do mesmo tipo:

| # | O que acontecia | Onde |
|---|---|---|
| 1 | Atalhos criados em `$DESKTOP` e `$SMPROGRAMS`. São pastas de shell: o ambiente isolado do smoke não as redireciona | `include/installer.nsh` `addDesktopLink`/`addStartMenuLink` |
| 2 | `taskkill /IM <exe>` no `finally` e espera por `tasklist` pelo nome da imagem | `scripts/smoke-installed.ts` antigo |
| 3 | Se o appId já estiver instalado, o instalador **roda o desinstalador da instalação real**, mesmo com `/D` para outra pasta | `include/installUtil.nsh` `uninstallOldVersion` |
| 4 | O instalador copia a si mesmo para `%LOCALAPPDATA%\abajur[-teste]-updater\installer.exe` (pasta real, 200 MB) | `include/installer.nsh` (`APP_INSTALLER_STORE_FILE`) |
| 5 | O `--escritorio-uninstall-hooks` roda antes do `setPath('userData')`, e o Chromium cria `%APPDATA%\Abajur[ Teste]` real | `src/main/index.ts` (backend) |
| 6 | O desinstalador do NSIS se recopia para `%TEMP%` e retorna na hora: a checagem de HKCU corria contra uma desinstalação ainda em andamento (os FAIL "HKCU entry removed" da evidência antiga) | `uninstaller.nsh` |
| 7 | Reaberturas do app de teste levavam 20 s: o `DevToolsActivePort` da rodada anterior apontava para uma porta morta | `scripts/smoke-installed.ts` antigo |

## 2. Correções feitas pelo lead

- `apps/desktop/build/installer.nsh`
  - **`--escritorio-no-shortcuts`** (passo do instalador, macro `customFiles_x64`): roda depois da extração e antes de
    `addStartMenuLink`/`addDesktopLink`, e põe `$keepShortcuts = "true"`. Numa instalação nova não há atalho de nome
    antigo para mover, então o template não cria **nenhum** atalho. Sem o switch, nada muda. Não substitui nenhuma
    macro do template.
  - **`un.escritorioWaitAppExit`** (achado no pré-teste, afeta usuário real): depois do `ExecWait` do
    `--escritorio-uninstall-hooks`, um processo auxiliar dessa execução ainda mapeava o exe, e o `RMDir /r $INSTDIR`
    deixava o `Abajur Teste.exe` na pasta. Agora o desinstalador espera, no máximo ~10 s, até nenhum processo rodar
    exatamente `$INSTDIR\<exe>`. O caminho é exato para não esperar pelo próprio desinstalador em `_?=`. É o mesmo teste
    PowerShell do `FIND_PROCESS` do template; sem PowerShell, espera 2 s fixos.
- `apps/desktop/scripts/lib/install-footprint.ts` (reescrito): GUID do appId (UUID v5, igual ao do builder-util-runtime),
  pastas de shell, `Abajur*.lnk` com alvo, as duas chaves HKCU do GUID, entradas de Adicionar/Remover, processos **por
  caminho**, e remoções que só agem no que aponta para dentro da pasta do smoke. Pastas laterais só são apagadas se o
  smoke as criou e se contêm o esperado.
- `apps/desktop/scripts/smoke-installed.ts` (reescrito; regras no runbook §14.9):
  1. instala com `--no-desktop-shortcut --escritorio-no-shortcuts` e desinstala com `--keep-shortcuts`;
  2. mata só por caminho dentro da pasta do smoke;
  3. **recusa** um sabor com chaves HKCU, entrada em Adicionar/Remover ou exe de mesmo nome rodando;
  4. instalador, desinstalador e app de teste rodam na área de trabalho Win32 oculta;
  5. desinstala **no lugar** (`_?=`), com o código de saída real;
  6. contabiliza antes e depois atalhos, HKCU, `%LOCALAPPDATA%\*-updater`, `%APPDATA%\Abajur*`, `~/.claude` (só stat),
     processos e pastas temporárias;
  7. só roda sob o `electron:lock`;
  8. apaga o `DevToolsActivePort` antes de cada abertura e conta o `[control] server up` na saída inteira.
- `apps/desktop/scripts/lib/hidden-desktop.ts`: o `runOnHiddenDesktopAsync` devolve `readOutput()` (stdout e stderr
  enquanto o processo roda).
- Testes: `src/main/install-footprint.test.ts` (novo: GUIDs conferidos contra o builder-util-runtime 9.7.0, caminhos e
  nomes) e `src/main/package-app.test.ts` (+2: passo do instalador só com a `customFiles_x64`; espera depois do
  `--escritorio-uninstall-hooks` com caminho exato).
- Docs: runbook §14.1 (build do HEAD numa worktree quando há trabalho alheio na árvore), §14.5, §14.7, §14.8 e **§14.9**
  (regras do smoke); pedidos O4-IN-02 §5 (backend: `%APPDATA%\<productName>`) e §6 (SEC-062, desenho pronto).

## 3. Build final

**Duas montagens; vale a segunda:**

1. **Do HEAD `8f16313`, numa worktree isolada (18:38–18:50).** Naquela hora, o O3-CORR-4 do backend estava sendo escrito,
   sem commit, em `src/main`. Montar no lugar empacotaria código pela metade, então montei do HEAD numa worktree.
   - Ela também passou: `verify:build` OK, smoke 86/86. Os artefatos foram **substituídos** pela montagem 2.
   - A worktree foi removida.
   - O turbo 2.x tinha posto o cache dela em `AGENTES\.turbo` (7,9 MB, fora do `.gitignore` da raiz). Também removi.
2. **Do HEAD `9080e9d`, no lugar (19:00–19:09), a pedido do techlead.** O backend fechou QA-240 e QA-230 nesse commit,
   e a árvore não tinha mais código em andamento: só os meus 6 arquivos e o `status.md`.

| Etapa (montagem 2) | Resultado |
|---|---|
| build-stamp begin → `turbo run build --concurrency=2` → end | 66 s; carimbo HEAD `9080e9d297`, fontes `39fdaed72485` (921 arquivos) |
| `cargo build --release --locked --offline -j 4` (hooks, produção) → `make-manifest` → `stage:hooks` | ok (21 s); REDACT_VERSION `1.1.7+76dea6f1e66a` (recusa divergência) |
| package release (+ gate de fuses) | ok (252 s); `Abajur-Setup-0.1.0.exe` 200 881 701 B, `e862327d…258da` |
| desktop com `ESCRITORIO_TEST_BUILD=1` → package test | ok (239 s); `Abajur-Teste-Setup-0.1.0.exe` 200 851 665 B, `9244fd32…1c63c` |
| `pnpm verify:build` (árvore principal) | **OK** (HEAD `9080e9d297`, fontes `39fdaed72485`), de novo OK depois da suíte de testes |
| `check:fuses --counter-proof` nos dois exes | saída 0 nos dois (release: NodeCliInspect OFF; teste: ON; o resto igual; cada fuse trocado faz a checagem falhar) |
| `build-info.json` → `source` | `head 9080e9d2970695257fecec85b7886278f4beba98`, `headDirty: true` (só os 6 arquivos de infra), `stableDuringBuild: true`, `mode: in-place` |
| O3-CORR-4 no bundle | `createNeedsAttention` (QA-230) presente em `dist/main/index.mjs`; `app.asar` passou de 6 096 024 para 6 113 680 B |

Tamanhos: instalador ~201 MB, `Abajur.exe` 249,8 MB, `app.asar` 6,1 MB, instalado ~607 MB (o `claude.exe` ocupa 297 MB).
O `apps/web/out` e o `apps/desktop/dist` da árvore agora são este build, carimbado.

## 4. Smoke do instalado

| Rodada | Contra | Resultado |
|---|---|---|
| Pré-teste 1 (só teste) | instalador de rascunho: o `win-unpacked` das 16:32 reempacotado (prepackaged) com o `installer.nsh` novo | 56/58. O switch de atalhos funcionou (0 atalhos). Dois achados: a contagem do `[control] server up` corria contra o poller, e o `Abajur Teste.exe` ficava na pasta depois da última desinstalação. Os dois foram corrigidos (§2) |
| Pré-teste 2 (os dois sabores) | rascunhos com as duas correções | **86/86** |
| Prova negativa da recusa | processo inofensivo chamado `Abajur Teste.exe` (cópia do `PING.EXE`) rodando fora da pasta do smoke | `REFUSED`, nada instalado, real intacto. O processo falso foi encerrado **pelo PID** |
| Montagem 1 (`8f16313`) | artefatos da worktree | 86/86 |
| **Final (montagem 2, `9080e9d`)** | `apps/desktop/release/{release,test}` | **86/86, 0 FAIL** (`docs/infra/evidencias/O4-IN-02-smoke-installed.txt`) |

O que o smoke final provou:
- **Produção:**
  - instalação silenciosa na área oculta (saída 0, sem janela, **sem atalho**, sem abrir o app);
  - chaves HKCU com o GUID `06cd82bb-…` apontando para a pasta temporária;
  - arquivos presentes (exe, desinstalador, `app.asar`, unpacked com `claude.exe` e `.node`, hooks, notices, sem
    `resources\renderer`), hook com REDACT igual ao do core, fuses do exe instalado;
  - hooks instalados num `settings.json` **temporário** com um hook de terceiros;
  - desinstalação silenciosa no lugar com saída 0, que removeu arquivos, chaves e os nossos hooks, manteve o de
    terceiros, deixou backup e preservou os dados.
- **Teste:** o mesmo, mais:
  - página `app://escritorio/` do asar com o título "Abajur", `window.escritorio` congelado (46 métodos),
    `[main] test build`, `controlServer up` e `ingest live`, `[control] server up` uma vez só;
  - um evento do spool chega ao renderer e ao banco;
  - 3 aberturas de 2035, 573 e 448 ms (média 1019 ms; meta do PLANO 3000 ms);
  - desinstalação apagando os dados só com `--escritorio-test-delete-data`;
  - guarda sem isolamento com saída 3.
- **Limpeza:** as 4 pastas laterais criadas pelo NSIS e pelo `--escritorio-uninstall-hooks` foram removidas, com o
  conteúdo conferido antes.
- **Lugares reais:** `%APPDATA%\Escritorio*`, `%LOCALAPPDATA%\Escritorio` e `~/.claude` iguais (`+0 -0 ~0`);
  `Abajur*.lnk` igual ao de antes (0 → 0); nenhuma chave nem entrada de Adicionar/Remover; pastas temporárias
  removidas; nenhum processo.

**Sobras das rodadas anteriores à pausa** (não eram desta rodada):
- `%LOCALAPPDATA%\abajur-updater` e `abajur-teste-updater`: cópias antigas do instalador;
- `%APPDATA%\Abajur` e `%APPDATA%\Abajur Teste`: caches do Chromium.
- **Movi** as quatro para `%TEMP%\esc-o4-sobras-20261028` (385 MB; reversível) antes de rodar, para o antes e o depois
  ficarem limpos. Não apaguei porque é o perfil do usuário. Podem ser apagadas.
- Apaguei três pastas órfãs do smoke interrompido em `%TEMP%` (uma vazia e dois `esc-hidden-*`) e o meu rascunho do
  pré-teste (`%TEMP%\esc-o4-pretest`, 1,6 GB).

## 5. Verificações

| Comando | Onde | Resultado |
|---|---|---|
| `pnpm --filter @escritorio/desktop lint` (eslint, `--max-warnings 0`) | árvore principal no `9080e9d` | limpo |
| `pnpm --filter @escritorio/desktop typecheck` (`tsc` + `tsc -p scripts`) | árvore principal no `9080e9d` | 0 erros |
| `pnpm electron:lock run -- pnpm --filter @escritorio/desktop test -- --maxWorkers=4` | árvore principal no `9080e9d` | **125 arquivos e 2140 testes passaram**, 2 pulados |
| `node scripts/verify-supply-chain.mjs` / `--effective` | árvore da montagem 1 (o lockfile e os manifests não mudaram até o `9080e9d`) | 35/35 e 36/36 PASS |
| `pnpm verify:build` | árvore principal | OK (antes e depois dos testes) |
| `check:fuses --counter-proof` (release e teste) | artefatos finais | saída 0 |
| Resíduos, fora do smoke | PC | `find` de `Abajur*.lnk` nas áreas de trabalho e nos menus Iniciar: 0. `reg query` das 4 chaves: ausentes (o mesmo comando acha uma chave que existe). Adicionar/Remover: 0. Pastas laterais: 0. Pastas temporárias do smoke: 0. Processos: 0. `settings.json` com mtime 15:33:51 |

## 6. SEC-062 e BAIXOS 058/059/066: não feitos nesta rodada

- **SEC-062 (MEDIA, build de teste): não é rápido de fazer direito agora.** Muda o contrato de partida do build de teste
  e as sondas `sec053-probe.ts` (que hoje espera que `--inspect` sem valor abra a porta no build de teste),
  `asar-tamper.ts` e `open-test-build.ts`. Só vale depois de regerar o instalador de teste. O desenho está pronto para
  aplicar no pedido O4-IN-02 §6:
  - (a) isolamento obrigatório dentro de `<perfil>\AppData\Local\Temp`, com o perfil de `os.userInfo().homedir`. Esse
    valor vem do token e não do `USERPROFILE`/`TEMP` herdado, o que conferi nesta rodada. Resolve o AUT-R2-i3 sem
    mexer no `index.ts`;
  - (b) só `--inspect=0`, `--inspect=127.0.0.1:0` e `--remote-debugging-port=0`.
  Tem de entrar **antes** da janela de testes instalar o "Abajur Teste".
- **SEC-066 (BAIXA):** mudaria o bundle de release, o que pediria outro build. Fica como está (RISCO_ACEITO no gate).
- **SEC-058/059 (BAIXA, dev e CI):** não tocam o instalador. Ficam RISCO_ACEITO, como decidido no gate.

## 7. Pendências, riscos e dependências

1. **SEC-062 (MEDIA)** antes da janela de testes: desenho no pedido §6, e depois regerar o instalador de teste
   (`pnpm dist`, ~10 min) e rodar o smoke (~5 min).
2. **Pedido §5 (backend, BAIXO):** o `--escritorio-uninstall-hooks` deixa `%APPDATA%\<productName>` com caches depois
   de cada desinstalação real.
3. **Commit:** os 6 arquivos de §2, mais o runbook, o pedido, a evidência e este relatório. A pasta `release/` é ignorada
   pelo git. O `build-info.json` diz `headDirty: true` por causa desses 6 arquivos, cujos hashes são os mesmos do que
   foi empacotado.
4. **Uso futuro do smoke:** quando o usuário instalar o Abajur, o smoke do sabor release passa a recusar neste PC. É o
   esperado (§14.9). O de teste continua rodando enquanto o "Abajur Teste" não estiver instalado.
5. **Menor:** `scripts/lib/hide-child-windows.ts` existe e tem teste, mas o `package.ts` não o importa. Nenhuma janela
   apareceu porque o makensis herda o console oculto do empacotador. Fica para uma limpeza.
6. Electron 45.1.0 fica elegível em 2026-10-30 (regra das 72 h).

## 8. Checklist da área (seção 7 do agente)

Itens aplicáveis a um instalador de desktop (Terraform, Helm, Docker, CDN e SLOs não se aplicam):

- [x] Build reprodutível pelo pipeline do repositório, com proveniência no `build-info.json`; `verify:build` OK.
- [x] Fuses do SR-134 conferidos no binário, com contraprova; integridade do asar ligada (provada na O4-IN-02.2).
- [x] Zero segredo em código; nenhum hook real instalado; `~/.claude` real intacto.
- [x] Nada aplicado em ambiente real: as instalações foram só em `%TEMP%`, pelo smoke, como o briefing pede. As únicas
  mudanças no perfil real foram limpezas de sobras de teste, já descritas.
- [x] Rollback documentado: reinstalar o instalador anterior (§14.5).
- [x] Processos filhos com `windowsHide`; instalador, desinstalador e app em área oculta; sem janela visível (o helper
  confere).
- [x] Docs: runbook §14.1, §14.5, §14.7, §14.8 e §14.9; pedidos §5 e §6.
- [x] Escopo: só `apps/desktop/build/**`, `apps/desktop/scripts/**`, 2 testes em `apps/desktop/src/main`, `docs/infra/**`,
  o pedido e o relatório. Não toquei `apps/web/**`, `packages/**` nem o código do main.
- [ ] SEC-062 (pendência 1).
