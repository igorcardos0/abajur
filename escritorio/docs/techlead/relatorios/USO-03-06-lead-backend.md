STATUS: APROVADO_COM_RESSALVAS
Tarefa: USO-03 a USO-06 (lote 1) + acréscimos USO-08 (backend), USO-09, USO-10, USO-11, C-14, C-17, C-18 | Lead: lead-backend
(2ª instância) | Tipo: CORRECAO (achados do QA, feita pelo lead, sem delegação)

## Delegações

| Sub | Frente | Resultado |
|---|---|---|
| — | nenhuma (correções de achados do QA: o lead corrige; escopo acoplado no host e no main) | — |

O USO-05 foi refeito no meio do caminho por decisão do techlead depois da revisão de segurança (ALTA): a primeira versão
(denylist + prefixo com subcomando, `npm run test:*`, `git status:*`) foi trocada por allowlist só de leitura.

## O que mudou, por item

### USO-04 — o prompt da sessão hospedada vira evento `prompt`
- `packages/contracts/src/normalize.ts`: `normalizeSdkUserPrompt` (novo): `prompt`, `source: "sdk"`, sem `agent_id`,
  `payload: { prompt }` (a chave do `UserPromptSubmit`, que os consumidores leem: `first_prompt`/título do Prédio,
  `mainIsTechlead` das métricas, o reducer do escritório, o console).
- `worker/input-queue.ts`: `onDeliver` (o SDK pegou a mensagem da fila). `worker/host.ts`: cada texto entregue ao SDK (o
  `/techlead <descrição>` e as mensagens do compositor) passa pelo pipeline (redact + schema); antes do `system/init` espera
  o `session_id` e sai **logo depois do `session_start`** (ordem dos hooks), o que faz o principal virar TechLead.
- Nada mudou em `handlers-hosted.ts` para isso: o host já recebe o prompt no `start`/`send`.
- Teste: `host.uso.test.ts` (ordem `session_start` → `prompt`, mensagens, segredo mascarado no evento e intacto no SDK).

### USO-05 — "Aprovar para esta sessão" de Write/Edit e de comandos
- `session-host/edit-rules.ts` (novo): Write/Edit/MultiEdit/NotebookEdit com arquivo **estritamente dentro** da pasta da
  sessão → `Edit(//c/.../pasta/**)` (`scope: "edit_folder"`). Nunca fora da pasta; nunca para os lugares que o CLI pergunta
  mesmo com a regra (lista do CLI 2.1.310: `.git`, `.claude`, `.vscode`, `.idea`, `.husky`, `.cargo`, `.devcontainer`,
  `.yarn`, `.mvn`, `.config/git` e 37 nomes como `.gitconfig`, `.bashrc`, `.mcp.json`, `.npmrc`); nunca para pasta que a
  regra não nomeia literalmente, que contém o perfil, ou que fica na configuração do Claude (`~/.claude`,
  `CLAUDE_CONFIG_DIR`, `~/.claude.json`) ou no AppData. Lido no CLI: a checagem de segurança de escrita (`r_` → `cK`) roda
  **antes** das regras de allow, então a regra não libera esses arquivos.
- `session-host/command-rules.ts` (novo), **decisão do techlead após a revisão de segurança**:
  - prefixo `prog:*` (`scope: "command_prefix"`) só para programa da ALLOWLIST `READ_ONLY_PROGRAMS` (`ls`, `cat`, `head`,
    `tail`, `wc`, `od`, `cmp`, `diff`, `grep`, `stat`, `pwd`, `basename`, `dirname`, `realpath`, `which`, `cut`, `tr`, `nl`,
    `sha*sum`/`md5sum`, `du`, `df`, `whoami`, `Get-ChildItem`, `Get-Content`, `Test-Path`, `Get-Item`, `Resolve-Path`,
    `Split-Path`, `Join-Path`, `Get-Location`, `Measure-Object`, `Select-String`, `Get-FileHash`, `Format-Hex`,
    `Compare-Object`, com os aliases do PowerShell) e só quando **nenhuma** palavra seguinte começa com `-`;
  - comando **exato** (`command`) para todo o resto que é simples: `git` (pager, `--output=`, drivers), quem roda código do
    projeto (`npm`/`pnpm`/`yarn run`, `cargo run/test`, `go run/test`, `make`, `pytest`, `vitest`, `jest`, `dotnet test`,
    `tsc`), programa da lista com opção, e os de leitura que ficaram de fora de propósito (`rg --pre`, `sort -o`, `uniq`,
    `xxd`, `tree -o`, `file -C`, `date`, `echo`);
  - **nada** para comando composto ou com metacaractere (`;`, `&`, `|`, `<`, `>`, `$`, crase, parênteses, chaves,
    colchetes, `*`, `?`, `!`, `#`, `^`, quebra de linha, controle/bidi/largura zero, aspas abertas; no PowerShell também `@` e
    aspas/travessões tipográficos) e para `DANGEROUS_PROGRAMS` (lista explícita: `rm`, `del`, `format`, `curl`, `wget`,
    `powershell`/`pwsh` (inclusive `-enc`), `cmd`, `bash`, `node`, `python`, `npx`, `sed`, `awk`, `find`, `xargs`, `env`,
    `sudo`, `cp`, `mv`, `tee`, `tar`, `ssh`, `docker`, `kubectl`, `Remove-Item`, `iex`, `Start-Process`, `Set-Content`,
    `Invoke-WebRequest`, `New-Object`, `Add-Type`... com aliases e sufixo `.exe`); programa chamado por caminho ou entre aspas.
- `worker/interactions.ts`: `buildSessionRule` usa as duas; o broker recebe `editRules` (pasta da sessão). A confirmação
  nativa C1 continua obrigatória e agora diz o que a regra cobre (`texts.ts`, `c1AllowSession`: "Vale para criar e editar
  arquivos em {pasta} e nas subpastas. Arquivos sensíveis (.git, .claude, .vscode e outros) continuam pedindo." / "Vale para
  todo comando que começa com "wc", com qualquer argumento.").
- Contrato: `SESSION_RULE_SCOPES` + `command_prefix`, `edit_folder` (o `session-rule.ts` do renderer já cai no texto
  derivado certo).
- Testes: `command-rules.test.ts` (positivos e **um negativo por vetor** da revisão: `git log --output=`, `git diff
  --ext-diff`, `git grep --open-files-in-pager=`, `git show --textconv`, `git -c core.pager=`, `npm run test`, `cargo
  test`, `make`, `pytest`, `vitest run`, `rg --pre`, `sort -o`, `uniq a b`, `xxd a b`, `tree -o`, `file -C`, `ls -la`,
  `wc --files0-from=`, metacaracteres, invisíveis, perigosos, aliases), `edit-rules.test.ts`, `interactions.test.ts`
  (Write com regra de pasta, `.git`/`.claude`/fora sem regra), `scripted-uso.test.ts` (2º Write sem cartão, `.git` com
  cartão, `wc:*`), `hosted-uso.test.ts` (texto do C1).

### USO-06 — `"model": "haiku"` não é mais "Hooks (rodam comandos)"
- `main/ipc/folders.ts`: chave documentada **de dados** com texto vai para `otherSettings` (`{ file, name, value }`,
  mascarado); se ela guarda `command`/`*Helper` em qualquer nível (ou é funda/grande demais para varrer), continua com o que
  roda. Fail-closed mantido: chave desconhecida, valor que não cabe, lista cortada → pré-voo incompleto (recusa carregar).
- Contrato: `ProjectFolderInspection.otherSettings` (opcional). O nome do campo é `name` (com `key`, o invariante SR-100 do
  contrato acusava).
- Diálogo nativo C4 (`texts.ts`): "• Outras configurações: model → haiku"; "• Hooks (rodam comandos): nenhum".
- Testes: `folders.test.ts` (4 novos e 2 ajustados), `hosted-uso.test.ts` (texto do C4).
- **Pendente do frontend**: o formulário (`preflight-panel.tsx`) ainda não mostra `otherSettings`.

### USO-03 — fechar a janela com sessão hospedada em andamento
- A UX não define bandeja → confirmação nativa. `main/close-guard.ts` (novo) + `runtime-electron.ts`: no `close` da janela,
  com sessão hospedada `running`/`stopping`, `preventDefault` e C13 (`texts.ts`, `c13CloseWithSessions`, tipo `warning`):
  "Há uma sessão em andamento. Fechar vai encerrá-la." [Fechar] [Cancelar] (Cancelar padrão; plural para N sessões).
  "Fechar" fecha de verdade; Cancelar mantém tudo. Um segundo X com o diálogo aberto não abre outro.
- Nunca segura: `app.quit()` (`before-quit`: instalador, desinstalador, Playwright, que fecha com `app.quit()` — conferido no
  `playwright-core` 1.64.1), `query-session-end`/`session-end` do Windows. Sem sessão, fecha na hora como antes. O `dialog`
  é lido na hora (o stub do E2E pega).
- Teste: `close-guard.test.ts` (8 casos).

### USO-10 (ALTA) — o modo pedido vale desde o primeiro prompt
- Causa conferida no CLI embutido (`fgo`): com `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` o modo inicial vira `default`. O scrub
  fica (`env.ts` sem mudança).
- `worker/host.ts`: para modo ≠ `default`, o host **segura o primeiro prompt**, chama `setPermissionMode(modo)` e só depois
  entrega o prompt (o CLI processa o `set_permission_mode` no laço do stdin, antes do primeiro turno: nenhuma janela em que
  o primeiro `Write` rode em `default`). Se o `system/init` ainda disser outro modo, aplica de novo uma vez (o caminho que o
  techlead pediu). Falha ou demora: o prompt sai mesmo assim depois do timeout de controle (8 s) e fica no log
  (`permission_mode_not_applied`). O aviso do CLI no stderr vira só o código `cli_permission_mode_forced`.
- Testes: `host.uso.test.ts` (4 modos, prompt segurado enquanto o pedido de modo não volta, reaplicação única, `default`
  sem chamada), `scripted-uso.test.ts` (o `init` do roteiro informa `plan`), `host.test.ts` ajustado.

### USO-09 — pausar, retomar e parar numa sessão hospedada
- Protocolo do host: comandos `pause_agent`, `resume_agent`, `stop_agent` e a mensagem `control_released`; manager e API
  com `pauseAgent`/`resumeAgent`/`stopAgent`.
- `worker/tool-gate.ts` (novo): pausa por agente (`null` = principal), no máximo 565 s (o mesmo `MAX_PAUSE_MS` do canal dos
  hooks, SR-037) e então libera sozinha; parada de subagente "grudenta" (nega todas as próximas); no máximo 64 chamadas
  seguradas; `close()` no fim da sessão nega o que estiver segurado.
- Aplicado em dois pontos: o **callback `PreToolUse` do SDK** (registrado em `options.ts` para toda ferramenta, timeout
  600 s; ele só devolve `{}` ou `deny` com "Parado pelo usuário via Abajur.") e o `canUseTool` (para chamada que não passou
  pelo hook). Isso segura também as ferramentas que não pedem cartão: "pausado" passa a ser verdade. (O techlead pediu
  "segura o próximo canUseTool"; o `PreToolUse` vem antes dele no CLI e cobre mais; o `canUseTool` também segura.)
- `stop_agent`: subagente = nega o cartão pendente dele e todas as próximas chamadas; principal = `interrupt` com a fila
  cancelada (não retoma sozinho; mensagem nova retoma).
- Main (`handlers-control.ts`): sessão hospedada → host (C7 continua para parar); externa → canal dos hooks, como antes.
  `register.ts`: `control_released` → `onControlNotice` `pause_auto_released` + `onControlState` `running` (mesmo texto do
  canal dos hooks). O SDK de roteiro chama os `PreToolUse` de `options.hooks`, então os E2E podem testar.
- Testes: `tool-gate.test.ts` (11), `host.uso.test.ts` (8), `hosted-uso.test.ts` (6), `scripted-uso.test.ts`.

### USO-08 (parte do backend) — sem login
- `worker/host.ts`: mensagem do assistente com `error: "authentication_failed"` ou `"oauth_org_not_allowed"` (o CLI 2.1.310
  cria a mensagem sintética "Not logged in · Please run /login" com esse campo) encerra a sessão na hora: `session_end` com
  `payload.error_code: "AUTH_REQUIRED"`, `status` `ended` com o problema `AUTH_REQUIRED` (`detail` em PT-BR por modo de
  acesso), `exit(0)`. Nada do CLI depois disso vai ao pipeline: o `stop` com o aviso em inglês nunca vira fala do TechLead.
  Outros erros (ex.: `rate_limit`) não encerram.
- Contrato: `AUTH_REQUIRED` (401, "O Claude Code não está conectado") no catálogo; `normalizeSdkSessionEnd` aceita
  `error_code` (só SCREAMING_SNAKE_CASE). O `authRequiredOf` que o frontend escreveu em paralelo já lê `error_code`.
- Testes: `host.uso.test.ts` (2), `uso-hosted.test.ts` (contratos).

### USO-11 — limite das respostas a cartões
- `APPROVAL_LIMIT` (compartilhado por `answerQuestion` e `answerPermission`): **20 a cada 10 s por sessão** (antes 5).
  Trava de 700 ms por cartão, janela em foco e confirmação nativa do `allow_session` mantidas.
- Testes: `limits-literal.test.ts`, `ipc.test.ts` (literais), `hosted-uso.test.ts` (20 passam, o 21º é `RATE_LIMITED`,
  perguntas na mesma janela, outra sessão e 10 s depois livres).

### C-14 — "via Escritório" → "via Abajur"
- `main/control/domain/message-block.ts`: `MESSAGE_LABEL = "Mensagem do usuário via Abajur"`; o rótulo antigo continua
  neutralizado no texto do usuário (ninguém imita a regra antiga do PROTOCOLO). Sessão hospedada: "Parado pelo usuário via
  Abajur." (`STOPPED_BY_USER`).
- **Não troquei** o `DENY_REASON` das sessões externas: quem imprime é o cliente Rust (`packages/hooks/native/.../
  escritorio-hook-ctl/src/protocol.rs`), área do outro lead-backend; o `ports.ts` precisa mudar junto (testes de integração
  com o exe comparam). Pedido registrado.
- Testes: `message-block.test.ts` (rótulo novo, antigo neutralizado), `control.integration.test.ts` ajustado.

### C-17 — modo de sessão hospedada encerrada depois de reabrir o app
- `worker/host.ts`: o primeiro `session_start` leva `payload.host_session` (`hosted_session_id`, `access`,
  `permission_mode`, `project_settings_loaded`).
- `handlers-hosted.ts`: `getHostedSessionInfo` de sessão que o host não conhece lê os eventos dela (o `session_start`
  `sdk` com `host_session` + a última troca de modo aplicada, `user_action` `set_permission_mode` `applied`, `payload.to`,
  até 25 páginas) e responde `state: "ended"`. Sem esse dado (sessão de versão anterior, ou externa) → `SESSION_NOT_FOUND`.
- Testes: `host.uso.test.ts`, `hosted-uso.test.ts` (3).

### C-18 — tarefa do lead na sessão hospedada
- `normalize.ts`: no `tool_start`/`question` do SDK a entrada do `tool_use` vai para `payload.tool_input` (movida de
  `block.input`, sem crescer o payload), a chave que o `taskOf` do painel e as tarefas das métricas leem.
- `worker/event-pipeline.ts`: quando chega o `agent_start` do subagente, o `tool_end`/`tool_error` da chamada `Agent` ganha
  `spawned_agent_id` (como o `PostToolUse` dos hooks).
- Testes: `host.uso.test.ts`, `uso-hosted.test.ts`.

## Revisão (checklist da área, adaptado ao host do SDK e ao main)
- lint, typecheck e testes rodados por mim, depois da última mudança (abaixo). Contrato compatível (só acréscimos e um
  limite maior), `apps/web` compila com ele.
- Validação na fronteira: comandos novos do host com `strictObject` nos dois lados (`agentId` = `AgentRef`, duração
  1..565000); `error_code` só com o padrão; `host_session` validado ao ler (UUIDv7, enums, booleano).
- Autorização no servidor: o host monta as regras (o renderer nunca manda regra); pausa/parada de hospedada só para sessão
  `running` conhecida pelo host.
- Nenhum estado em memória novo fora da sessão (o portão vive no host da sessão; o main só repassa).
- Logs só com códigos e contagens; nenhum texto de prompt ou de comando em log.
- Não se aplicam: OpenAPI, Prisma, filas, cache.

## Correções feitas pelo lead (arquivos)
- Novos: `apps/desktop/src/session-host/command-rules.ts` (+ teste), `edit-rules.ts` (+ teste),
  `worker/tool-gate.ts` (+ teste), `worker/host.uso.test.ts`, `worker/scripted-uso.test.ts`, `apps/desktop/src/main/
  close-guard.ts` (+ teste), `main/ipc/hosted-uso.test.ts`, `packages/contracts/src/uso-hosted.test.ts`.
- Alterados: `session-host/{protocol,manager,api,options,test-support,README}`, `worker/{host,interactions,event-pipeline,
  input-queue,scripted-sdk}` (+ testes `host`, `interactions`, `protocol`, `options`, `api`), `main/ipc/{handlers-control,
  handlers-hosted,register,folders,texts,runtime-electron,test-support}` (+ `folders.test`), `main/control/domain/
  message-block` (+ teste), `main/control/integration/control.integration.test.ts`, `packages/contracts/src/{ipc,
  normalize}` (+ `ipc.test`, `ipc-v1-4.test`, `limits-literal.test`).
- Docs: `docs/contratos/ipc.md` (entrada "1.4 + bugs de uso"), `docs/contratos/eventos.md` (1.3.3),
  `docs/techlead/pedidos/USO-03-11-backend.md`.
- Não toquei: spool, `ctl.key`, caminhos de dados, `packages/hooks`, ingest (área do outro lead-backend). Em
  `packages/contracts/src/ipc.ts`, `docs/contratos/eventos.md` e `main/ipc/test-support.ts`, editados pelos dois, mexi só nos
  meus trechos; `IPC_CONTRACT_VERSION` ficou `'1.4'` com nota (o techlead escolhe o rótulo, como o outro lead fez).

## Evidências finais (depois da última mudança de código)
- `pnpm --filter @escritorio/desktop lint` → limpo.
- `pnpm --filter @escritorio/desktop typecheck` → limpo (`tsc --noEmit` + `-p scripts`).
- `pnpm --filter @escritorio/desktop test --maxWorkers=4` → **138 arquivos ok, 2 pulados; 2.549 testes ok** (antes:
  2.232 na hosted-perms). Os 7 arquivos novos: 238 testes.
- `pnpm --filter @escritorio/contracts test --maxWorkers=4` → **15 arquivos, 593 testes ok**; `lint` e `typecheck` limpos.
- `apps/web`: `tsc --noEmit` limpo com o contrato novo.
- `prettier --check` nos meus arquivos: ok.
- Os três scripts rodados separados (numa linha só o pnpm passaria `typecheck test` como argumentos do `lint`).
- Sem build (instrução). O `~/.claude` real não foi tocado: testes com ambiente falso; o CLI embutido só foi lido com
  `grep -a`/`dd`, nunca executado.

## Contratos publicados/alterados
- `packages/contracts/src/ipc.ts`: `AUTH_REQUIRED`, `SESSION_RULE_SCOPES` + 2, `ProjectFolderInspection.otherSettings`,
  `APPROVAL_LIMIT` 20/10 s.
- `packages/contracts/src/normalize.ts`: `normalizeSdkUserPrompt`, `SDK_PROMPT_MAX_LENGTH`, `SESSION_END_ERROR_CODE_PATTERN`,
  `normalizeSdkSessionEnd` com `error_code`, SDK `tool_use` → `payload.tool_input`.
- Protocolo interno do host (`session-host/protocol.ts`): `pause_agent`, `resume_agent`, `stop_agent`, `control_released`.

## Pendências, riscos e dependências
1. **Verificação no app instalado e com o SDK real** (não feita: exige build e sessão real com custo). Roteiro: começar em
   "Aceitar edições" e ver o `Write` passar sem cartão; Write no projeto → "Aprovar para esta sessão" → o próximo sem cartão,
   `.git` ainda pede; `wc x` → prefixo; Pausar no painel do principal e ver o agente parar no próximo passo; fechar no X com
   sessão → C13; perfil sem login → aviso em PT-BR e sessão encerrada; reabrir o app → modo da sessão encerrada.
   Não executei o CLI: o `set_permission_mode` antes do primeiro prompt e o `PreToolUse` segurando 565 s foram lidos no
   binário 2.1.310 e no `sdk.d.ts` (o `timeout` do matcher), não medidos.
2. **lead-backend #1**: `DENY_REASON` do cliente Rust (C-14) para "via Abajur" + `ports.ts` + `controle-pipe.md` + rebuild.
3. **lead-frontend**: mostrar `otherSettings` no pré-voo (hoje some do formulário; o C4 mostra).
4. **lead-design**: C13 no catálogo; linha do C4; acréscimo do C1; textos do `AUTH_REQUIRED`.
5. **lead-seguranca**: validar SR-039 (20/10 s), as listas de `command-rules.ts`, a regra de pasta, o callback `PreToolUse`,
   L-07 (prompts da hospedada no banco, mascarados, como os do `UserPromptSubmit`) e o rótulo novo (SR-036/038).
   Residual registrado: um prefixo de leitura lê qualquer caminho (UNC inclusive) e uma chamada futura pode redirecionar a
   saída para um arquivo comum do projeto (o CLI ainda pede fora das pastas de trabalho e nos alvos sensíveis).
6. **techlead**: PROTOCOLO do time cita "mensagens do usuário via Escritório" (REC-12) → "via Abajur" (o antigo segue
   neutralizado até lá). C-11 do frontend depende de baixar `minWidth` em `main/window.ts` (não pedido aqui; não mexi).
7. **lead-qa**: E2E com o SDK de roteiro mudam de expectativa (Write/Edit na pasta com 3 botões; `rm` sem regra nenhuma;
   prefixo para leitura sem opção). As mudanças locais não commitadas do QA em `tests/e2e/` não foram tocadas.
8. Sessão hospedada com os hooks também rodando terá dois `prompt` por mensagem (`hook` e `sdk`, sem identidade entre
   origens, como já acontece com `Stop`); nenhuma métrica conta prompts. Uma chave de dedup própria exigiria mudar o
   `EXPECTED_DEDUP_KEY` do banco (lead-dados).
