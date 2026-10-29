# Tarefa QA-REV-USO.1 — USO-01 e USO-12 de ponta a ponta + auditoria dos testes de unidade e integração de todas as correções
Para: qa-unit-integracao | De: lead-qa | Onda: pós-O4 (bugs de uso) | Tipo: REVISAO

## Contexto
- O Abajur é um app desktop (Electron + Next) que mostra o time de agentes do Claude Code trabalhando. O plano está em `docs/techlead/PLANO.md`.
- Os dados das sessões externas chegam por hooks nativos em Rust (`escritorio-hook.exe observe` e `escritorio-hook-ctl.exe ctl`), que gravam um spool lido pelo app.
- O **USO-01** era o bug que bloqueava o uso: as sessões abertas no Claude Desktop (um pacote MSIX) não chegavam ao Abajur. Os hooks herdavam a virtualização do AppData, e o spool e a `ctl.key` ficavam na cópia privada do pacote.
- A correção (`f112703`) fez quatro coisas:
  - moveu spool, chave e diagnóstico para `%USERPROFILE%\.abajur\{spool,control,diag}`;
  - fez o hook gravar o diagnóstico em vez de descartar em silêncio;
  - fez o app regenerar o `escritorio-hook.json` no arranque, migrar a chave e importar, só lendo, o que ficou no LocalCache dos pacotes MSIX;
  - corrigiu o **USO-12**: depois de uma atualização, o app repara a config dos hooks sozinho.
- Esta tarefa reverifica isso no build atual. Também audita e roda os testes de unidade e integração de **todas** as correções da lista. O outro sub (qa-e2e-visual-a11y) cuida dos E2E das sessões hospedadas.
- **Leia primeiro `docs/techlead/tarefas/QA-REV-USO._comum.md`.** Os fatos do ambiente estão lá, inclusive que o Bash desta máquina roda DENTRO do pacote do Claude Desktop e o PowerShell, FORA.

## Objetivo
Dar a cada item (USO-01, USO-12 e a parte de unidade e integração dos outros) um veredito com evidência reproduzível. No USO-01, isso inclui o hook de produção rodando dentro do contexto MSIX real desta máquina.

## Entregáveis
1. **Frente A — auditoria e execução dos testes de unidade e integração das correções** (sem Electron).
   - Rode **duas vezes seguidas**:
     - `pnpm --filter @escritorio/desktop test -- --maxWorkers=4`
     - `pnpm --filter @escritorio/web test -- --maxWorkers=4`
     - `pnpm --filter @escritorio/contracts test -- --maxWorkers=4`
     - `pnpm --filter @escritorio/hooks test -- --maxWorkers=4`
     - `pnpm --filter @escritorio/hooks test:native` (já usa `-j 4`)
   - Rode também, uma vez cada: o typecheck de `desktop`, `web`, `contracts` e `hooks`, e o lint de `desktop` e `web`. Se o typecheck do web falhar em `hooks-section.tsx` (o relatório USO-07-08 cita um `case` faltando para `hooks_dir_unsafe`), confirme e registre.
   - Para cada item USO-01..13 e C-11..C-18, liste os arquivos de teste que cobrem a correção e diga, lendo o teste, se a asserção prova o comportamento pedido no `bugs-uso-2026-10-28.md`. Ponto de partida: `grep -rlE "USO-|C-1[1-8]"` nos `*.test.ts(x)` e `*.rs`.
   - Aponte lacunas: regra ou borda sem teste, com arquivo e área.
   - Exemplos do que conferir:
     - USO-10: o primeiro prompt fica segurado até o `setPermissionMode` voltar.
     - USO-05: a regra só vale com a allowlist de opções, o `git` não ganha regra nenhuma, o `.gitattributes` fica de fora e o `Edit(<pasta>/**)` não vale fora da pasta.
     - USO-11: 20 respostas em 10 s passam e a 21ª dá `RATE_LIMITED`.
     - C-18: o `tool_input` e o `spawned_agent_id` do SDK.
   - Não rode o teste ignorado de tempo do redact.
   - O teste ignorado `msix_virtualisation_probe` (`packages/hooks/native/crates/escritorio-hook/tests/observe.rs:865`) **deve** ser rodado uma vez, isolado:
     - comando: `ESCRITORIO_MSIX_PROBE=1 cargo test --release -j 4 --features escritorio-hook/test-args,escritorio-hook-ctl/test-args --manifest-path packages/hooks/native/Cargo.toml -p escritorio-hook --test observe msix_virtualisation_probe -- --ignored --nocapture`, **a partir do Bash**, que está dentro do pacote;
     - ele usa só pastas com o PID no nome (`%LOCALAPPDATA%\escritorio-msix-probe-<pid>` e `%USERPROFILE%\.abajur-msix-probe-<pid>`) e as remove;
     - leia o teste antes e confirme isso. Guarde as linhas `evidence msix:`.
2. **Frente B — o hook de PRODUÇÃO no contexto MSIX real** (sem Electron).
   - Crie um script reutilizável em `tests/e2e/real/uso01-msix-hook.ts`. Ele precisa rodar com `node tests/e2e/real/uso01-msix-hook.ts`, pois o Node 24 tira os tipos. **Ele é rodado a partir do Bash.**
   - O script faz:
     - Cria um sandbox. Use `createSandbox` de `tests/e2e/helpers/sandbox.ts` com o pai em `%TEMP%`, mais uma variante com o pai em `C:\Users\igord\qa-rev-uso-<pid>`: é uma pasta do perfil fora do AppData, a mesma classe de lugar do `.abajur` real. Apague essa pasta no fim.
     - Copia os exes staged para o `hooksBinDir` do sandbox (`installHooksBinCopy` de `tests/e2e/helpers/hooks-bin.ts`).
     - Escreve o `escritorio-hook.json` igual ao do app, com o `reconcileHookConfig`/`installHooks` de `@escritorio/hooks` (leia `packages/hooks/src`). Se não der para importar o TS do pacote, escreva o JSON com o mesmo esquema e diga no relatório. O `spool_dir` fica em `<sandbox>\home\.abajur\spool` e o `key_file` em `<sandbox>\home\.abajur\control\ctl.key`.
     - Roda `escritorio-hook.exe observe` com payloads reais de `SessionStart`, `UserPromptSubmit` (`/techlead teste`), `PreToolUse` e `Stop`. Tire os payloads das fixtures de `tests/fixtures/qa/` ou de `packages/hooks/native/.../tests/` (copie, não altere). O env do processo tem **só** `SystemRoot`, `USERPROFILE`, `LOCALAPPDATA` e `APPDATA` do sandbox.
   - Casos:
     - **B1 (layout novo):** as linhas caem em `<sandbox>\home\.abajur\spool\<dia UTC>\<session>.jsonl`. Saída 0, stdout vazio e nenhum diagnóstico ativo.
     - **B2 (controle do bug antigo, caso A'):**
       1. Pelo PowerShell (FORA do pacote), crie `%LOCALAPPDATA%\qa-rev-uso-a1-<pid>\spool`.
       2. Pelo Bash (DENTRO), toque a mesma pasta, criando a cópia privada no LocalCache.
       3. Rode o hook com um config antigo (`spool_dir` nessa pasta).
       - Esperado: nenhuma linha na pasta real, arquivo de 0 byte na cópia privada e uma linha `spool-reparse` em `<sandbox>\home\.abajur\diag\observe.jsonl`, visível pelo PowerShell.
       - Remova as duas cópias no fim, com caminho literal.
       - Se o resultado for outro, registre exatamente o que viu.
     - **B3:** sem `escritorio-hook.json` → `config-absent` no `diag\observe.jsonl` do sandbox.
     - **B4:** com o layout novo, sem app aberto, `escritorio-hook-ctl.exe ctl` com um payload `PreToolUse` sai rápido, com código 0 e stdout vazio. Registre o código no diagnóstico, se houver.
       - **Só rode se o Abajur de produção estiver fechado.** O cliente usa o pipe por usuário, e com o app de produção aberto ele se conectaria ao pipe REAL. Se estiver aberto, marque B4 como `NAO_VERIFICAVEL_AQUI`.
     - **B5:** confirme **pelo PowerShell** (fora do pacote) que os arquivos do B1 estão no caminho real, com o mesmo tamanho e as mesmas linhas. É a prova de que o Abajur instalado, que roda fora do pacote, os vê.
   - Guarde a saída de cada caso em `docs/qa/evidencias/rev-uso-2026-10-29/uso01/`.
3. **Frente C — o app sandbox lendo o `.abajur` (E2E Playwright for Electron, a partir do Bash).**
   - Crie `tests/e2e/specs/uso01/uso01-hooks-abajur.spec.ts`. Todo título de teste começa com `@uso01`, para o outro sub poder excluir o seu spec enquanto você trabalha.
   - Use a fixture `launch`/`desktop` de `tests/e2e/helpers/fixtures.ts` e os helpers `hooks-bin.ts`, `dialogs.ts`, `app.ts` e `ctl.ts`, só para leitura.
   - Se precisar de um helper novo, crie `tests/e2e/helpers/uso01.ts`, que é seu. Não altere os helpers existentes.
   - Casos:
     - **C1:** instalar os hooks pelo app (como no F7: IPC `installHooks` ou Configurações → Hooks, com o diálogo C5 pelo stub).
       - O `escritorio-hook.json` gerado aponta `spool_dir`/`key_file` para `<sandbox>\home\.abajur`.
       - A pasta `.abajur` tem DACL protegida: rode `icacls` no sandbox e confira o que o `USO-01-lead-backend.md` descreve.
       - O status fica "instalado".
     - **C2:** com os hooks instalados, o teste roda o `escritorio-hook.exe observe` **do sandbox** com os payloads de uma sessão nova: `SessionStart`, `UserPromptSubmit` `/techlead …`, `PreToolUse` e `PostToolUse`.
       - A sessão aparece no Prédio com o título vindo do prompt.
       - O TechLead fica na mesa dele, sem selo "Visitante". O processo do teste roda a partir do Bash, então o hook roda dentro do pacote.
     - **C3 (migração da atualização):**
       1. Antes de abrir o app, prepare no sandbox o estado de uma versão antiga: hooks instalados no `settings.json` do sandbox, `escritorio-hook.json` com `spool_dir`/`key_file` em `<sandbox>\localappdata\Escritorio\…` e uma `ctl.key` antiga lá. Veja `apps/desktop/src/main/ipc/e2e/hooks-after-update.e2e.test.ts`, que faz o mesmo em nível de main.
       2. Abra o app.
       - Esperado: o config é reescrito para o `.abajur`, `<dataDir>\logs\hooks.jsonl` registra `rewritten`, a chave é migrada (os arquivos antigos ficam), o status não fica "Adulterado" e o `settings.json` não muda (sha igual).
     - **C4 (USO-12):** hooks instalados, `escritorio-hook.json` apagado e app aberto. O app regenera o arquivo sozinho e um hook `observe` grava de novo.
     - **C5 (importação do LocalCache, só leitura):**
       1. Antes de abrir o app, crie em `<sandbox>\localappdata\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\Escritorio\spool\<dia>\` um `<sessão>.jsonl` com linhas válidas, de fixture convertida com `tests/fixtures/qa/to-spool.ts`, e um arquivo de 0 byte.
       2. Abra o app e feche.
       3. Reabra.
       - Esperado: a sessão aparece uma vez, sem duplicar no reinício. Os dois arquivos ficam com nome, tamanho, mtime e sha iguais, e nada é apagado ou renomeado.
     - **C6 (falha visível):** com os hooks instalados, provoque uma falha do hook. Por exemplo, rode o `observe` com o config apagado depois de o app abrir, ou com `spool_dir` num caminho inválido.
       - A tela Configurações → Hooks mostra que os hooks não estão gravando, com o motivo, como em `apps/web/src/components/settings/settings.uso01.test.tsx`.
       - Quando o hook volta a gravar, o aviso some.
       - Tire um screenshot do aviso.
     - **C7 (controle pela chave nova):** com os hooks instalados, o `escritorio-hook-ctl.exe` do sandbox (`tests/e2e/helpers/ctl.ts`) recebe a pausa e a mensagem do app, como no F2/F3. Basta um caso de mensagem entregue e um de pausa segurando e liberando. Isso prova que o cliente lê a chave do `.abajur\control`.
       - Escreva o caso com uma guarda no início: se `getConnectionState().controlServer` não ficar `up` e o `logs\control.jsonl` do sandbox disser `pipe-in-use`, o caso faz `test.skip` com a anotação "pipe do app de produção aberto". **Antes de ligar** o cliente.
       - **Nunca** ligue o cliente com o app de produção aberto.
       - Rode o C7 de verdade só quando `Get-Process` não achar o Abajur de produção. Se ele nunca fechar durante a tarefa, o C7 fica `NAO_VERIFICAVEL_AQUI`, com o caso pronto para o lead rodar depois.
     - A faixa global "O controle das sessões externas está fora do ar…" vai aparecer em todos os seus casos enquanto o app de produção estiver aberto. Não dependa da ausência dela.
   - Screenshots dos pontos-chave em `docs/qa/evidencias/rev-uso-2026-10-29/uso01/`: Prédio com a sessão, painel do TechLead, tela de Hooks com o aviso e tela de Hooks OK.
   - O spec passa **duas vezes seguidas**: `node scripts/electron-lock.mjs run --wait 3600 --owner qa-rev-uso-1 -- pnpm --filter @escritorio/e2e exec playwright test specs/uso01`.
   - Rode também, uma vez, o `pnpm --filter @escritorio/e2e lint` e o `typecheck`.
4. **Relatório** `docs/techlead/relatorios/QA-REV-USO.1-qa-unit-integracao.md`, com:
   - a tabela de vereditos (USO-01 e USO-12 completos; para os outros, a coluna "unidade/integração");
   - a lista de lacunas;
   - os achados.
   - Para o USO-01, separe o que foi provado aqui do que só o teste com o Claude Desktop de verdade prova: uma sessão real do Claude Code com os hooks reais instalados. Este último é `NAO_VERIFICAVEL_AQUI`, e o lead-qa escreve o roteiro.

## Critérios de aceite (verificáveis)
- [ ] As 5 suítes da Frente A rodaram 2 vezes, com os números de cada rodada no relatório. A sonda MSIX rodou, com as linhas `evidence msix:` copiadas.
- [ ] O B1..B5 rodou a partir do Bash, com o B5 conferido pelo PowerShell e as saídas guardadas.
- [ ] O `specs/uso01/uso01-hooks-abajur.spec.ts` tem os casos C1..C7, verdes 2 vezes seguidas, com lint e typecheck do e2e limpos.
- [ ] Todo item tem veredito com evidência. Toda lacuna e todo defeito estão no formato de achado.
- [ ] Nenhum processo seu gravou no `.abajur` real, que está vivo pelos hooks reais do usuário. Antes e depois, liste só os nomes dos arquivos dele. Nenhum arquivo novo tem o id de uma sessão dos seus testes ou fixtures, e o `diag\` real não ganhou `observe.jsonl`/`ctl.jsonl` ativo nos horários das suas rodadas. O `~/.claude` real não mudou: o `zz-isolation-guard` passou na sua rodada.
- [ ] Nenhum arquivo de produto foi alterado: `git status` só com os seus caminhos.

## Escopo de arquivos
- **Pode criar ou alterar:**
  - `tests/e2e/specs/uso01/**`
  - `tests/e2e/real/uso01-*.ts`
  - `tests/e2e/helpers/uso01.ts` (novo)
  - `docs/qa/evidencias/rev-uso-2026-10-29/uso01/**`
  - `docs/qa/evidencias/rev-uso-2026-10-29/unit/**`
  - `docs/techlead/relatorios/QA-REV-USO.1-qa-unit-integracao.md`
- **Não pode alterar:**
  - todo o resto de `tests/e2e/**`: helpers existentes, `specs/flows`, `specs/security`, `specs/a11y`, `specs/visual`, configs (são do outro sub);
  - `apps/**`, `packages/**`, `scripts/**`, `docs/qa/bugs-uso-2026-10-28.md` e `docs/contratos/**`.

## Entradas
- `docs/qa/bugs-uso-2026-10-28.md`: USO-01, USO-12 e as notas de cada item.
- `docs/techlead/relatorios/USO-01-lead-backend.md`, com os 4 pontos que o QA cobra, a medição da virtualização e a DACL esperada.
- `docs/techlead/relatorios/USO-01.1-backend-async-integracoes.md` e `USO-01.2-backend-dados-cache.md`.
- `docs/contratos/eventos.md` (1.3.x: pasta do spool, raízes lidas e diagnóstico dos hooks) e `docs/contratos/controle-pipe.md` (v0.4: chave e diagnóstico).
- Código, só leitura:
  - `packages/hooks/src/hooks-dirs.ts`, `hook-diag.ts` e o instalador;
  - `packages/hooks/native/crates/*`;
  - `apps/desktop/src/main/hooks-data.ts`, `hooks-config/**`, `ingest/spool-roots.ts`, `ingest/engine.ts` e `control/key/ctl-key.ts`.
- Helpers de E2E: `tests/e2e/helpers/*.ts`. Fixtures: `tests/fixtures/qa/`.

## Restrições
- Todas as do `QA-REV-USO._comum.md`.
- **Nunca rode um exe dos hooks sem `USERPROFILE` do sandbox.** O binário de produção grava diagnóstico em `%USERPROFILE%\.abajur\diag`, e o real não pode ganhar nada.
- Toda pasta de sonda criada fora do sandbox tem PID ou "qa-rev-uso" no nome, é removida com caminho literal e é listada no relatório: `%LOCALAPPDATA%\qa-rev-uso-a1-<pid>`, a cópia dela no LocalCache e `C:\Users\igord\qa-rev-uso-<pid>`.
  - O `rm -rf` com variável é bloqueado pela ferramenta: use um caminho literal ou `Remove-Item -LiteralPath` pelo PowerShell.
  - Não crie nada dentro de `%LOCALAPPDATA%\Escritorio`, nem na cópia dele no LocalCache.
- Modelo: opus.

## Fora de escopo
- E2E das sessões hospedadas (F4, permissões, avisos, console): é do qa-e2e-visual-a11y.
- Teste com o Claude Desktop real e os hooks reais instalados: o lead-qa escreve o roteiro.
- Corrigir produto. Rodar instalador.

## Entrega
Relatório completo em `docs/techlead/relatorios/QA-REV-USO.1-qa-unit-integracao.md`. Retorne o resumo no formato do PROTOCOLO §6 (subagente → lead), com até 40 linhas.
