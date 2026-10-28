STATUS: CONCLUIDO_COM_RESSALVAS
Tarefa: O2-BE-03d.2 | Agente: backend-api (modelo opus)

Hardening do lado do app: a `ctl.key` com rótulo `NO_READ_UP`, o token do `utilityProcess` conferido antes do `listen`
e a ACL das pastas de dados (SR-012). Fecha a metade do app do SEC-008 e o pedido O1-BE-02b §5, "Servidor real", (a)
e (b). As ressalvas estão no fim: o tempo de partida a frio, o dono da chave não conferido no caminho de carga, a
proposta de contrato para "oferecer corrigir" e um teste instável de outra frente.

## O que foi feito

### 1. `ctl.key`: rótulo Medium + NO_READ_UP, dono = usuário, leitura de volta e falha fechada
- `control/key/key-security.ts` (novo):
  - Roda o Windows PowerShell 5.1 com `Add-Type` (P/Invoke, sem addon). O caminho e o SID chegam por variável de
    ambiente, já validados, sem interpolação.
  - `SetNamedSecurityInfoW(OWNER | LABEL_SECURITY_INFORMATION)` grava o dono = SID do usuário e `S:(ML;;NWNR;;;ME)`
    (o SACL vem de `ConvertStringSecurityDescriptorToSecurityDescriptorW`).
  - `GetNamedSecurityInfoW` lê de volta dono, DACL e rótulo. O script imprime `ok|<dono>|<SDDL>` ou `err:<código>`.
  - `verifyKeySecurity`, em TS puro, faz o mesmo que o `file_security_ok` do cliente Rust, mais o rótulo:
    - dono == usuário;
    - DACL protegida (`P`), só com ACEs `A` para {usuário, SYSTEM, Administrators} e com uma ACE do usuário que vale
      para o próprio arquivo;
    - DACL nula ou tipo de ACE desconhecido → `key_acl_weak`;
    - exatamente um rótulo, Medium (`S-1-16-8192`), com NW e NR. Low, High (que trancaria o cliente Medium), sem NR
      ou dois rótulos → `key_label_failed`.
- `control/key/ctl-key.ts`:
  - `writeKeyFile` cria o temporário vazio (`wx`) e passa pelo `icacls /inheritance:r /grant:r *sid:F`, como antes.
  - Agora aplica também o rótulo e o dono, lê de volta e só então grava os bytes e renomeia. A chave nunca fica no
    disco sem DACL e rótulo.
  - Qualquer falha remove o temporário e lança `CtlKeyError`. Os códigos novos são `key_label_failed`,
    `key_owner_mismatch` e `key_acl_weak`, mais um `reason` curto (`set_5`, `timeout`, `powershell_missing`,
    `apply_threw`, `readback`). Nada de caminho ou nome de conta.
  - A via de status continua a mesma: `prepare` lança, o transporte chama `fail(code)` e a UI recebe
    `server: 'down'` com o aviso `server_down` e o código `key_label_failed`. Conferi que o regex de `errorCode` aceita
    o código. A chave não é usada.
- Caminho de carga (toda abertura):
  - `ensureRawSecured` lê DACL e rótulo da `ctl.key` existente com `icacls /save` (cerca de 25 ms).
  - Se a chave veio de uma versão antiga, sem rótulo, ou se a DACL foi alargada à mão, regrava o arquivo com os mesmos
    bytes por `writeKeyFile`.
  - Se isso falhar, lança e a chave não é usada.
  - O status (`loaded`, `resealed`, `sealed_unavailable`) não muda. `CtlKeyStatus` ficou igual.
- `keySecurity` é injetável em `loadOrCreateCtlKey` (é a costura de teste).

### 2. Token do `utilityProcess` ≥ Medium e fora de AppContainer
- `control/host/token-check.ts` (novo):
  - `readOwnToken` usa PowerShell com `Add-Type` e lê pelo próprio PID: `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)`
    → `OpenProcessToken(TOKEN_QUERY)` → `TokenIntegrityLevel` (último RID) e `TokenIsAppContainer`. São as mesmas
    leituras do `inspect_process` do Rust.
  - `evaluateToken` cobra RID ≥ `0x2000` e AppContainer = 0.
  - `checkOwnToken` é o checador de produção. Uma consulta que falha vira `query_failed` e é recusada.
  - `runTokenGate({ check, post, exit, start })` tem duas saídas:
    - token ok → chama `start()`;
    - senão → posta `{type:'status', server:'failed', code:'token_refused'}`, validado por `HostStatusSchema`, e chama
      `exit(EXIT_TOKEN_REFUSED)` depois de 200 ms, para o port entregar o status antes. Um checador que lança conta como
      `query_failed`.
- `control/host/utility-entry.ts`: o `startControlHost` agora roda dentro do `start` do gate. Enquanto o token é
  conferido, o port não é iniciado, e o `MessagePortMain` guarda as mensagens do main até lá.

### 3. SR-012: ACL das pastas de dados
- `secrets/win-security.ts` (novo):
  - `parseSddl`: parser estrito de dono, DACL e SACL. Resolve os aliases conhecidos (`SY`, `BA`, `WD`, `BU`, `AU`,
    `BG`, `ME`…) para `S-1-…`; um alias relativo ao domínio vira `null`. Qualquer parte malformada faz o parse inteiro
    falhar.
  - `labelPolicy`, `isSafeTarget`.
  - `readSddlByIcacls`: `icacls <alvo> /save <tmp>` é a única saída do icacls com SIDs em vez de nomes localizados.
    O temporário fica em `%TEMP%` e é apagado. Retorna `null` em qualquer falha.
- `secrets/data-acl.ts` (novo):
  - `protectDataDir(dir, userSid)` roda `icacls <dir> /inheritance:r /grant:r *<sid>:(OI)(CI)F *S-1-5-18:(OI)(CI)F
    *S-1-5-32-544:(OI)(CI)F /remove:g *S-1-1-0 *S-1-5-32-545 *S-1-5-11 *S-1-5-32-546 [+ outros trustees explícitos]`.
    O SID e o caminho são validados antes. Depois lê de volta e exige DACL protegida, só com os três.
  - `checkDataDirAcl(dir)` retorna:
    - `{status:'ok'}`;
    - `{status:'broad', sids}`: ACE de permissão, inclusive inherit-only ou herdada, para os quatro SIDs do SR-012; uma
      DACL nula conta como `S-1-1-0`;
    - `{status:'unknown'}`.
  - `createDataAclGuard().secure(targets, warn)` é a política:
    - pasta `ok` e ainda não protegida → protege. Isso cobre a primeira abertura e as pastas criadas por versões
      antigas;
    - pasta `broad` → **não mexe**, emite `data_acl_broad` e guarda o achado;
    - pasta `unknown` → `data_acl_unknown`; falha ao proteger → `data_acl_protect_failed`.
    - O SID (`getCurrentUserSid`, só leitura) só é pedido quando é preciso proteger.
    - Nunca lança.
  - `getDataAclFindings()` dá o último achado por papel (`root`, `spool`, `secrets`, sem caminho), para o runtime ler
    depois.
- Pontos de chamada, todos logo depois de `ensureDataDirs` ou do `mkdir`:
  - `ingest/engine.ts`: `EngineConfig.dataAcl` mais `dataAclTargets(dataDir)` = [root, spool]. No modo inline, o
    engine chama o guard depois de `ensureDataDirs`.
  - `ingest/service.ts`: no modo inline, `InlineInternals.dataAcl` passa o guard real por padrão ao engine. No modo
    worker, `WorkerIngestService.doStart` chama o guard na thread principal, antes do `spawn`. O engine do worker não
    recebe guard, então há uma passada só por start, na thread que reporta. `null` desliga.
  - `secrets/api-key-store.ts` (`dataAcl` injetável): `open()` confere a pasta `secrets` se ela existir;
    `writeAtomically` protege a pasta logo depois do `mkdir` e **antes** de gravar o cifrado.

## Arquivos
- criado: `apps/desktop/src/main/control/key/key-security.ts` — rótulo e dono por P/Invoke, leitura de volta e veredito.
- alterado: `apps/desktop/src/main/control/key/ctl-key.ts` — rótulo na escrita, conferência e regravação na carga,
  códigos novos. Ainda passou pelo `prettier --write`: o arquivo já não estava formatado no HEAD.
- criado: `apps/desktop/src/main/control/key/low-integrity-runner.ts` — **só para teste**, não é importado por
  produção. Roda um programa com uma cópia Low do próprio token (`DuplicateTokenEx` + `SetTokenInformation` +
  `CreateProcessAsUserW(CREATE_NO_WINDOW)`).
- alterado: `apps/desktop/src/main/control/key/ctl-key.test.ts` — o helper de ACL passou a ler SDDL (o `icacls`
  localizado agora mostra a linha do rótulo); 9 testes novos.
- criado: `apps/desktop/src/main/control/key/key-security.test.ts`, `apps/desktop/src/main/control/key/ctl-key.exe.test.ts`.
- criado: `apps/desktop/src/main/control/host/token-check.ts` e `token-check.test.ts`.
- alterado: `apps/desktop/src/main/control/host/utility-entry.ts` — o gate de token antes do host.
- criado: `apps/desktop/src/main/secrets/win-security.ts`, `win-security.test.ts`, `data-acl.ts`, `data-acl.test.ts`.
- alterado: `apps/desktop/src/main/secrets/api-key-store.ts` (+ testes), `apps/desktop/src/main/secrets/index.ts`
  (exporta o data-acl).
- alterado: `apps/desktop/src/main/ingest/engine.ts`, `apps/desktop/src/main/ingest/service.ts` — só o ponto de
  `ensureDataDirs` e a injeção.
- criado: `apps/desktop/src/main/ingest/data-acl.test.ts`.
- Não toquei em: `control-host.ts`, `port-protocol.ts`, `control/{domain,service,store,shared,api}`, `control/index.ts`,
  `ingest/constants.ts`, `ingest/worker*`, `ipc/**`, `packages/**`. Aparecem no `git status` como alterados ou novos
  por outras frentes ou pelo lead: `control-host*.ts`, `port-protocol*.ts`, `ingest/constants.ts` e
  `ingest/watchdog.test.ts`.

## Verificação (evidência)
Todos os comandos rodaram em `apps/desktop`.
- `npx tsc --noEmit` → exit 0. `npx tsc --noEmit -p scripts` → exit 0.
- `npx eslint <19 arquivos> --max-warnings 0` → exit 0.
- `npx prettier --check <19 arquivos>` → "All matched files use Prettier code style!".
- `npx vitest run src/main/control/key src/main/control/host src/main/secrets src/main/ingest --maxWorkers=4`:
  - minhas suítes: 14 arquivos verdes, cerca de 195 testes, cerca de 50 s;
  - o único vermelho da última rodada foi o `ingest/watchdog.test.ts`, de outra frente (está em "Pendências").
- Regressão em `src/main/ipc` e `src/main/control` → 705/707. A falha é `ipc/handlers.test.ts > openExternal`
  (VALIDATION_FAILED): é de outra frente, e `openExternal` está fora do meu escopo.
- Cobertura dos critérios de aceite:
  - `ctl-key.test.ts`:
    - chave real em `%TEMP%` → SDDL `D:P(A;;FA;;;<usuário>)` com uma ACE só, rótulo `S:(ML;;NWNR;;;ME)`, linha do
      `icacls` localizado `…:(NW,NR)` e dono lido com `Get-Acl` = usuário;
    - um processo **Low real** do mesmo usuário não lê a chave (exit 1) e lê uma cópia sem rótulo (exit 0);
    - falha injetada (`set_5`, rótulo só NW como o `icacls /setintegritylevel` grava, dono errado, port que lança,
      PowerShell ausente) → código, chave não usada, nada no disco;
    - chave legada → rotulada na carga, mesma chave e mesmo status;
    - DACL alargada → regravada.
  - `ctl-key.exe.test.ts`: o `escritorio-hook-ctl.exe` real (test-args, via `ensureHookCtlExe`) autentica, com
    `action-none` e exit 0, contra uma chave criada pelo `ctl-key` real com rótulo. A chave legada rotulada na carga
    também autentica. Controle: um servidor com outra chave dá `server-hmac-mismatch`.
  - `token-check.test.ts`:
    - o Node real do teste dá ok (Medium), também com o `minimalEnv` do main;
    - um **Node real em Low** (via `low-integrity-runner`) dá `integrity_low`; sem `TEMP` gravável dá `query_failed`.
      Nos dois casos é recusado;
    - checador injetado Low, AppContainer, erro ou que lança → `status failed token_refused` válido no schema, depois
      `EXIT_TOKEN_REFUSED`, e o `start` nunca é chamado;
    - teste com pipe real: recusado → o nome **não** aparece em `\\.\pipe\`; aceito → aparece.
  - `data-acl.test.ts`:
    - pasta protegida → `ok`, e o `icacls` não tem nenhuma das quatro ACEs;
    - `icacls <dir> /grant *S-1-5-32-545:R` → `{broad, ['S-1-5-32-545']}`; os quatro SIDs como inherit-only → `broad`;
    - `protectDataDir` corrige a pasta `broad`, os filhos herdam a DACL e um trustee extra é removido;
    - a política: `broad` não é alterada e emite `data_acl_broad`; os achados saem só por papel.
  - Ingestor e `api-key-store`, contra o guard falso e contra o real:
    - ordem `mkdir` → `secure` → `writeFile` na pasta `secrets`;
    - o inline chama depois de `ensureDataDirs`, com o spool já existente; o worker chama na thread principal;
    - `null` desliga;
    - o guard real protege a raiz, o spool e a pasta `secrets`;
    - spool `broad` → aviso, sem crash.
  - O **hook real** (`escritorio-hook.exe observe`, mesmo usuário, Medium) continua gravando no spool protegido, e os
    eventos chegam ao banco.
- "Falha sem a mudança", conferido trocando temporariamente pelo arquivo do HEAD (`git show HEAD:…`) e restaurando
  depois. O `git diff` confirma a restauração.
  - `ctl-key.ts` do HEAD → 13 testes de `ctl-key.test.ts` falham.
  - `service.ts`, `engine.ts` e `api-key-store.ts` do HEAD → 9 testes de wiring e SR-012 falham. O teste de "`null`
    desliga" passa nos dois, como esperado.
  - `token-check.ts` e `win-security.ts`/`data-acl.ts` são módulos novos: sem eles, os testes nem importam. A prova com
    processo Low real cobre o comportamento.
- Tempos medidos nesta máquina (`node`, aquecido, `scratchpad/measure.mts`):

  | Caminho | Tempo |
  |---|---|
  | Guard em regime, 3 pastas, só leitura | 66–85 ms |
  | `ctl-key` em regime (`icacls /save`) | 23–32 ms |
  | Token check (PowerShell + `Add-Type`, próprio PID) | ~390 ms aquecido; ~1,3 s na primeira execução fria |
  | Só uma vez: proteção das 3 pastas | 337 ms |
  | Só uma vez: criação da chave com rótulo | 583 ms aquecido; ~1,06 s frio |

  - No main, as consultas novas somam cerca de 100 ms por abertura.
  - O token check roda no `utilityProcess`, em paralelo com o main, e atrasa o `server: 'up'` do controle em cerca
    de 0,4 s.
  - Soma aquecida ≈ 0,5 s, dentro de ≤ 1 s. A frio (primeira execução do PowerShell depois do boot), o token check
    sozinho chega a cerca de 1,3 s (ver "Pendências").

## Desvios do briefing
- **A DACL da chave continua com uma ACE só (o usuário).** Li "só {usuário, SYSTEM, Administrators}" e "as 3 ACEs"
  como o conjunto permitido, e não como obrigação de conceder a SYSTEM e Administrators. Motivos: o contrato v0.3 §4
  diz "ACL só do usuário"; é o menor privilégio; e o cliente aceita as duas formas. A verificação aceita SYSTEM e
  Administrators se aparecerem. As pastas de dados têm as 3 ACEs, como pede o SR-012.
- O dono da chave é gravado = usuário na mesma chamada do rótulo, porque `SetNamedSecurityInfoW` recebe
  `OWNER | LABEL`. Sem isso, um admin elevado ficaria com BUILTIN\Administrators como dono, e o cliente recusaria com
  `key-owner-mismatch`.
- O caminho de carga também confere e regrava a chave. O briefing fala só da criação, mas sem isso as instalações
  existentes ficariam sem rótulo para sempre.
- `protectDataDir` também remove outros trustees explícitos e usa `/remove:g` para os quatro SIDs amplos. Só o
  `/grant:r` do briefing não removeria um `Users:R` explícito, e a correção futura da UI não funcionaria.
- A política do guard protege automaticamente só a pasta `ok` sem proteção. A pasta `broad` não é alterada sem o
  usuário, como pede o briefing.
- Códigos de erro da chave em minúsculas (`key_label_failed`…), como o briefing nomeia. Os antigos (`ICACLS_FAILED`…)
  ficaram como estavam.

## Pendências e riscos
- **Proposta de contrato para o SR-012 "oferecer corrigir"** (o lead registra o pedido):
  - Nova query IPC `getDataAclStatus()` → `{ folders: { role: 'root'|'spool'|'secrets'; status: 'ok'|'broad'|'unknown';
    broadSids?: string[]; protected: boolean; checkedAt: string /* ISO UTC */ }[] }`. Vem de `getDataAclFindings()`,
    sem caminho.
  - Novo comando `fixDataAcl({ roles: DataDirRole[] })`, com confirmação nativa REC-13. Chama
    `protectDataDir(<pasta do papel>, getCurrentUserSid())` para cada papel e devolve o status novo, ou
    `INTERNAL_ERROR` com detalhe constante.
  - Novo push `dataAclChanged` e um aviso `data_acl_broad`, com texto PT-BR constante. Sugestão: "As pastas de dados
    do Escritório estão acessíveis a outras contas deste computador." e o botão "Corrigir".
  - No runtime (`ipc/runtime.ts`, fora do meu escopo), ler `getDataAclFindings()` depois de `apiKey.open()` e
    `ingest.start()`.
- **Opcional, fora do meu escopo** (`control/index.ts`): incluir `CtlKeyError.reason` no `console.warn`, por exemplo
  `[control] key_label_failed (set_5)`. Hoje só o código chega ao aviso `server_down`.
- **Opcional, UI**: textos próprios para `server_down` com `token_refused` e `key_label_failed` (frontend /
  `control-api`).
- **Docs** (o dono é o lead-backend): marcar em `docs/contratos/controle-pipe.md` §3/§4, "Requisitos do servidor real",
  que (a) e (b) estão implementados (O2-BE-03d.2).
- **Tempo a frio do token check (~1,3 s)**: acima de 1 s só na primeira execução do PowerShell depois do boot.
  - Não bloqueia a janela: roda no `utilityProcess`, e os comandos esperam na fila do port.
  - Uma otimização possível é definir os P/Invoke com `Reflection.Emit`, sem o `csc` do `Add-Type`, o que poupa
    cerca de 200 ms. Não fiz para não aumentar a superfície.
- **O dono da chave não é conferido no caminho de carga**: o `icacls /save` não lê o dono, e o PowerShell custaria
  cerca de 0,4 s por abertura. Se o dono mudar depois da criação, o próprio cliente recusa (`key-owner-mismatch`).
  O dono é conferido em toda escrita.
- A primeira proteção de uma raiz grande propaga a ACL a todos os filhos. É uma vez só, com timeout de 60 s; se cair,
  a próxima abertura refaz. O spool costuma ser pequeno, porque a limpeza roda em até 10 min de ociosidade.
- **`ingest/watchdog.test.ts` (novo, de outra frente) é instável**: falhou em 2 de 8 rodadas, uma vez com
  `SqliteError: no such table: events`. A causa é o helper `eventsIn`, que abre o banco assim que o arquivo existe,
  antes das migrations do worker. O teste mede os tempos a partir do `spawn`, então os cerca de 70 ms do guard antes
  do `spawn` não entram na medida. Com o guard desligado passou 4 de 4, o que não é conclusivo. Fica para o dono do
  teste.
- O AppContainer só foi testado com checador injetado. Criar um processo AppContainer real exige `CreateAppContainerProfile`;
  fica para a PoC do gate (lead-seguranca).
- `utility-entry.ts` não tem teste próprio: os efeitos rodam no topo do módulo e só existem dentro do Electron. O gate
  é testado por `runTokenGate` com as mesmas dependências.
