# Tarefa O2-BE-03d.2 — Hardening: rótulo `NO_READ_UP` da `ctl.key`, token do `utilityProcess` e ACL das pastas de dados
Para: backend-api | De: lead-backend #7 | Onda: 2 | Tipo: IMPLEMENTACAO | Modelo: opus

## Contexto
Leia primeiro `docs/techlead/tarefas/O2-BE-03d._comum.md`. O cliente `escritorio-hook-ctl.exe` (Rust) já recusa
servidor com integridade < Medium ou em AppContainer e chave com dono/DACL errados (contrato v0.3 §4, passos 3–4b). O
lado do app ainda não garante a sua metade (SEC-008, pedido O1-BE-02b §5 "Servidor real" (a) e (b)) nem o SR-012.

## Objetivo
O app cria a `ctl.key` com DACL só do usuário **e** rótulo de integridade obrigatório `NO_READ_UP`; o servidor de
controle só escuta se o próprio token for ≥ Medium e fora de AppContainer; as pastas `spool` e `secrets` (e a raiz de
dados) têm DACL protegida e são conferidas na abertura (SR-012).

## Entregáveis
1. **`ctl.key` com `NO_READ_UP`** (`control/key/ctl-key.ts`). Depois da DACL (`icacls /inheritance:r /grant:r`), aplique
   o rótulo `S:(ML;;NWNR;;;ME)` (Medium, `SYSTEM_MANDATORY_LABEL_NO_WRITE_UP | NO_READ_UP`) com
   `SetNamedSecurityInfoW(..., LABEL_SECURITY_INFORMATION, ...)` — o `icacls /setintegritylevel` não grava `NR`. Pode
   usar PowerShell com `Add-Type` (P/Invoke), como `control/server/pipe-acl.ts` já faz (caminho absoluto de
   `powershell.exe`, `-NoProfile -NonInteractive`, `windowsHide`, timeout, script sem dados interpolados além do
   caminho validado). **Leia de volta** o descritor e confira dono = usuário, DACL só {usuário, SYSTEM,
   Administrators} e o rótulo com `NR`; se o rótulo não puder ser aplicado, a chave **não** é usada (falha fechada) e
   sai um código (`key_label_failed`) pela via de status/aviso que o `ctl-key` já usa. A chave nunca fica no disco sem
   DACL e rótulo (grave num temporário protegido e renomeie, como hoje).
2. **Token do `utilityProcess` ≥ Medium e fora de AppContainer** (`control/host/utility-entry.ts` + módulo novo
   `control/host/token-check.ts`). Antes de `startControlHost`, o processo utilitário confere **o próprio token** (pelo
   próprio PID: `OpenProcessToken` → `TokenIntegrityLevel` RID ≥ `0x2000` e `TokenIsAppContainer` = 0). Se falhar
   (ou a consulta falhar), posta `{ type: 'status', server: 'failed', code: 'token_refused' }` no port e sai com
   `EXIT_TOKEN_REFUSED` (já em `NO_RESTART_EXIT_CODES`: o main não reinicia). O checador é injetável para teste.
3. **SR-012: ACL das pastas de dados** — módulo novo `apps/desktop/src/main/secrets/data-acl.ts`:
   - `protectDataDir(dir, userSid)`: `icacls <dir> /inheritance:r /grant:r *<sid>:(OI)(CI)F *S-1-5-18:(OI)(CI)F
     *S-1-5-32-544:(OI)(CI)F` (SID validado por regex antes; o SID do usuário: `control/server/user-sid.ts`, só leitura);
   - `checkDataDirAcl(dir)` → `{ status: 'ok' } | { status: 'broad', sids: [...] } | { status: 'unknown' }`: lê a DACL
     (SDDL) e reprova ACE de permissão para `S-1-1-0`, `S-1-5-32-545`, `S-1-5-11`, `S-1-5-32-546` (texto do SR-012);
   - aplicar na criação e conferir na abertura: raiz de dados, `spool` e a pasta de segredos (`secrets/api-key-store.ts`;
     descubra onde ela grava). Pontos de chamada: depois de `ensureDataDirs` em `ingest/service.ts` e `ingest/engine.ts`
     (só essas linhas e o necessário para injetar o módulo), e no `api-key-store`.
   - Achado `broad` não derruba o app: registra o código (`data_acl_broad`) e expõe o resultado por uma função/getter
     que o runtime possa ler depois. "Oferecer corrigir" na UI precisa de contrato novo: **escreva a proposta no
     relatório** (o lead registra o pedido).
   - O hook Rust (mesmo usuário, integridade Medium) continua gravando no `spool`: prove com o exe real ou com
     `runHookCtl`/teste equivalente que a pasta protegida segue gravável pelo usuário.

## Critérios de aceite (verificáveis)
- [ ] `ctl-key.test.ts`: chave criada de verdade no `%TEMP%` → `icacls`/SDDL lida de volta mostra só as 3 ACEs e o
  rótulo Medium com `NR` (teste falha sem a mudança); falha injetada do rótulo → chave não usada + código.
- [ ] Teste com o exe real (`control/server/pipe-server.exe.test.ts` ou arquivo novo em `control/key/`): o
  `escritorio-hook-ctl.exe` (test-args, via `ensureHookCtlExe`) autentica com uma `ctl.key` criada pelo `ctl-key`
  real (rótulo aplicado), ou seja, o rótulo não quebra o cliente Medium.
- [ ] `token-check.test.ts`: o processo de teste real (Node, Medium ou High, sem AppContainer) passa; checador
  injetado "Low"/"AppContainer"/"erro" → `status failed token_refused` + saída `EXIT_TOKEN_REFUSED`, sem `listen`.
- [ ] `data-acl.test.ts`: pasta criada por `protectDataDir` → `checkDataDirAcl` = `ok` e `icacls` sem as 4 ACEs
  amplas; depois de `icacls <dir> /grant *S-1-5-32-545:R` → `broad` com esse SID (o cenário do SR-012);
  ingestor/`api-key-store` chamam o módulo (teste com fake ou pasta real).
- [ ] `tsc`, `eslint`, `prettier --check`, `vitest run src/main/control/key src/main/control/host src/main/secrets
  src/main/ingest --maxWorkers=4` verdes.

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/key/**`, `control/host/utility-entry.ts`,
  `control/host/token-check.ts` (+ teste), `control/server/pipe-server.exe.test.ts` (só um teste novo, se for ali),
  `apps/desktop/src/main/secrets/**`, `apps/desktop/src/main/ingest/service.ts` e `ingest/engine.ts` (só o ponto de
  `ensureDataDirs` e a injeção), testes novos em `ingest/` para isso.
- Não pode alterar: `control/host/control-host.ts`, `control/host/port-protocol.ts`, `control/{domain,service,store,
  shared,api}/**`, `control/index.ts`, `ingest/constants.ts`, `ingest/worker*`, `ipc/**` e o que o anexo proíbe.
  Se precisar passar o SID ou o resultado da ACL por `control/index.ts` ou pelo runtime (`ipc/runtime*.ts`), descreva
  a mudança no relatório.

## Entradas
- `docs/contratos/controle-pipe.md` v0.3 §4 (passos 3–4b e "Requisitos do servidor real").
- `docs/seguranca/threat-model.md`: SR-012, SR-098, SR-123; KS-03, HK-06, DB-01.
- `docs/seguranca/revisao-o3-antecipada.md` SEC-008, SEC-016.
- `packages/hooks/native/README.md` §"Autenticação do servidor e da chave" e `packages/hooks/native/crates/hook-common/src/win.rs`
  (o que o cliente lê da chave e do processo) — só leitura.

## Restrições
- Sem addon nativo novo e sem dependência nova. PowerShell/`icacls` por caminho absoluto de `System32`, sem `shell`.
- Nada de dados do usuário em log ou erro (nem caminho completo: só códigos).
- Tempo de partida: as consultas novas somam ≤ 1 s no caminho de abertura; meça e informe.

## Fora de escopo
- Domínio do controle (fila, parada em lote, `truncated`), watchdog, `openExternal`, DACL do pipe (já feita).
