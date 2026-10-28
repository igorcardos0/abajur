# Tarefa O3-CORR-2.2 — Trilha das 16 ações (QA-102), handlers antes da janela (QA-212), `lastErrorCode` no contrato, reparo de hook adulterado (QA-210)
Para: backend-api | De: lead-backend | Onda: O3 (ciclo 2 de correções) | Tipo: IMPLEMENTACAO (funcionalidade nova pedida por achados)

## Contexto
Abajur (pasta `C:\Users\igord\Desktop\AGENTES\escritorio`): app Electron que observa sessões do Claude Code e controla agentes.
O main expõe ao renderer o contrato IPC `packages/contracts/src/ipc.ts` (`IPC_CONTRACT`, 46 métodos, doc `docs/contratos/ipc.md`)
pelos handlers de `apps/desktop/src/main/ipc/**`. O gate O3-QA-01 reprovou. Achados: `docs/qa/auditoria-o3/achados.md` (QA-102) e
`docs/techlead/relatorios/O3-QA-01.2-qa-e2e-visual-a11y.md` §5 (QA-210, QA-212, QA-214). Plano: `docs/techlead/PLANO.md`.
Leia também `docs/techlead/tarefas/_regras-paralelo.md`.

## Objetivo
Toda ação privilegiada do usuário deixa linha na trilha RF-21, o renderer nunca chama um handler ainda não registrado, a UI recebe
o código de erro da ingestão e "Reparar hooks" sobre um executável adulterado repara ou explica.

## Entregáveis
### 1. QA-102 (ALTA): trilha RF-21/SR-040 das 16 ações
`USER_ACTIONS` (`packages/contracts/src/events.ts`, 16 valores) × produtor real: só `control/api/control-api.ts` grava
(`message`, `pause`, `resume`, `stop_agent`, `stop_session`), e só para sessões externas. Faltam: `approve_once`,
`approve_session`, `deny`, `answer_question`, `create_session`, `set_permission_mode`, `install_hooks`, `uninstall_hooks`,
`set_api_key`, `remove_api_key`, `delete_project`, e também `message`/`stop_session` (e qualquer outra) quando a sessão é
**hospedada** (`ipc/handlers-control.ts` manda direto ao host sem trilha). Requisitos: `docs/seguranca/threat-model.md` SR-040
(~linha 899), IP-07 (~407), SD-10 (~454) e a tabela de ações privilegiadas de §4.5 (~linha 411); `docs/contratos/eventos.md`
(campos de `user_action`, "Trilha" em `docs/contratos/ipc.md`).
- Um módulo de trilha no main (`apps/desktop/src/main/ipc/audit-trail.ts`): `record({ action, outcome, confirmation, sessionId |
  null, agentId?, toolUseId?, tool?, contentSha256?, payload })`.
  - Com sessão: monta um `UserActionEvent` válido pelo `UserActionEventSchema` (`source: 'app'`, `redact_version:
    USER_ACTION_REDACT_VERSION`, `payload` só com ids e enums, **nunca texto livre**) e entrega ao ingestor
    (`ingest.submit([e], 'app')`, como o runtime já faz com o control-api no passo 5).
  - Sem sessão (`install_hooks`, `uninstall_hooks`, `set_api_key`, `remove_api_key`, `delete_project`): `user_action` exige
    `session_id`, e `delete_project` não pode ficar numa sessão que a própria exclusão apaga (`docs/dados/ingestao.md` ~linha 147:
    "um registro fora de `events`"). Grave num registro local só de acréscimo `<dataDir>/audit/app-actions.jsonl` (uma linha
    JSON por ação, schema zod estrito local, mesmos campos menos sessão; teto de tamanho com rotação simples; falha de disco =
    `warn('<código>')`, a ação não é desfeita). Documente em `docs/contratos/eventos.md` (seção da trilha).
  - Desfechos: `applied` (feito), `cancelled` (usuário cancelou o diálogo nativo), `rejected` (validação/precondição recusou),
    `failed` (erro). Confirmação: `native_dialog` quando houve diálogo, `card` para aprovar/negar pelo cartão, `none` nos demais.
  - SD-10: decisão de cartão grava `requestId` (no `payload`), ferramenta (`tool`), `content_sha256` = hash SHA-256 da entrada
    **que o main guardou para o pedido** (não o que o renderer mandou) e a decisão.
- Ligue o módulo em cada handler de `ipc/handlers-hosted.ts`, `handlers-settings.ts`, `handlers-data.ts` (`deleteProject`) e
  `handlers-control.ts` (caminho hospedado), passando a dependência pelo contexto (`ipc/context.ts`/`types.ts`) e criando-a em
  `ipc/runtime.ts` (passo 7). Não duplique o que o control-api já grava para sessões externas.
- Teste de varredura (SR-040/IP-07): itera `IPC_CONTRACT` e, para cada método de uma tabela `PRIVILEGED_ACTIONS` (método →
  ações possíveis), chama o handler com dependências falsas e falha se não houver registro; e falha se um método com
  `nativeConfirmation !== 'never'` ou que muda estado não estiver na tabela nem numa lista explícita de "não privilegiados" com o
  motivo (método novo sem trilha derruba o teste). Mais: 1 mensagem + 1 pausa + 1 parada → 3 registros sem o texto (SR-040).

### 2. QA-212 (MEDIA): handlers registrados antes da janela carregar
Log do main na abertura: "No handler registered for 'escritorio:getConnectionState'" (e `getHooksStatus`, `listSessions`,
`listProjects`, `listPendingInteractions`) enquanto a janela já chama; faixas falsas "controle fora do ar"/"hooks não instalados"
por alguns segundos. Causa: `apps/desktop/src/main/index.ts` cria a janela em `start()` e o runtime (`registerRuntime` →
`ipc/runtime-electron.ts` → `runtime.ts` passo 7 `registerIpc`) só registra depois de abrir banco, ingestor, host etc.
- Registre todos os handlers antes do `loadURL` da janela; enquanto as dependências não estão prontas, cada handler espera a
  prontidão (com prazo) ou responde um estado honesto (`getConnectionState` com `ingest: 'starting'` etc.). Nunca "No handler".
  Nada de estado global novo que quebre o `dispose`.
- Logs de tempo de partida sem dados (`[boot] ipc_registered +Nms`, `[boot] runtime_ready +Nms`), para a parte "launch > 60 s"
  do QA-214.
- Teste: chamada IPC feita antes de o runtime ficar pronto recebe a resposta certa depois (não erro de handler ausente).

### 3. Contrato: `lastErrorCode` em `ConnectionState` (pedido do O3-CORR-1b-lead-frontend)
`IngestStateView.lastErrorCode` (`apps/desktop/src/main/ingest/ports.ts`) não cruza o IPC. Acrescente em
`ConnectionStateSchema` (`packages/contracts/src/ipc.ts` ~linha 381) um campo **opcional** `lastErrorCode` com
`z.enum([...códigos conhecidos]).nullable()` (recomendação do lead-seguranca, AUT-R1-i2: nunca código livre). Levante TODOS os
códigos que o ingestor produz (`apps/desktop/src/main/ingest/engine.ts`, `service.ts`: `disk_low`, `disk_critical`, `disk_full`,
`io_error`, `db_integrity_failed`, `db_backup_failed`, `db_open_failed`, `worker_crashed`, ...); código fora da lista vira `null`
no mapeamento do main (com teste). Preencha em `getConnectionState` e `onConnectionState`. Changelog em `docs/contratos/ipc.md`
(mudança compatível, campo opcional; decida se sobe para 1.3 e justifique) e testes de contrato em `packages/contracts`.
Avise no relatório o nome final do campo e o enum: o lead-frontend liga o `computeBanners` nele.

### 4. QA-210 (MEDIA): "Reparar hooks" sobre executável adulterado
`apps/desktop/src/main/hooks-config/hooks-config.ts`: com o exe instalado alterado (`executable_hash_mismatch`), a UI oferece
"Reparar hooks", mas `install` recusa o hash errado com `CONFLICT` e a tela diz "Algo mudou enquanto você agia". Esperado
(`tests/e2e/specs/flows/f7-hooks-settings.spec.ts`, teste QA-210): o reparo restaura os executáveis instalados a partir da cópia
do app (pasta de origem com `manifest.json`, cujos hashes conferem) e termina "Instalado e íntegro"; se a **origem** também não
confere, um problema próprio (ex.: `HOOKS_BINARIES_TAMPERED`, título/detalhe PT-BR dizendo que o programa dos hooks foi alterado e
que é preciso reinstalar o app), nunca `CONFLICT`. Código novo de erro = acréscimo no catálogo do contrato + doc + teste.
Mantenha a confirmação nativa e a verificação pós-escrita.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/contracts typecheck lint test` e `pnpm --filter @escritorio/desktop typecheck lint` limpos.
- [ ] `pnpm --filter @escritorio/desktop exec vitest run src/main/ipc src/main/hooks-config --maxWorkers=2` verde.
- [ ] Teste de varredura da trilha falha se um handler privilegiado for removido da tabela ou deixar de gravar (mostre isso
      apagando uma chamada temporariamente).
- [ ] Cada achado tem teste que falharia no código de antes.
- [ ] `docs/contratos/ipc.md` e `docs/contratos/eventos.md` atualizados.

## Escopo de arquivos
- Pode criar/alterar: `packages/contracts/src/**`, `docs/contratos/ipc.md`, `docs/contratos/eventos.md`,
  `apps/desktop/src/main/ipc/**` (exceto `ipc/e2e/runtime.e2e.test.ts`, que outra frente edita; crie arquivos de teste novos se
  precisar), `apps/desktop/src/main/hooks-config/**`, `apps/desktop/src/main/index.ts`, `apps/desktop/src/preload/**` (só se
  o contrato exigir).
- Não pode alterar: `apps/desktop/src/main/control/**`, `apps/desktop/src/session-host/**`, `session-host-bridge.ts`,
  `apps/desktop/src/main/ingest/**`, `apps/desktop/src/main/secrets/**`, `window.ts`, `security.ts`, `csp.ts`,
  `app-protocol.ts`, `protocol-handler.ts`, `navigation.ts` (o lead-frontend investiga a navegação nelas), `packages/db/**`,
  `packages/core/**`, `apps/web/**`, `tests/**`, `~/.claude/**`.
- Em `ipc/runtime.ts`, o passo 5 (`attachControl`) vai ganhar 3 linhas do lead depois de você: não reorganize esse trecho.

## Entradas
- `packages/contracts/src/{ipc,events}.ts`, `docs/contratos/{ipc,eventos}.md`.
- `apps/desktop/src/main/control/api/control-api.ts` (`userAction()`, ~linha 365: modelo do evento), só leitura.
- `apps/desktop/src/main/ipc/{runtime,runtime-electron,register,context,types,handlers-*}.ts`, `apps/desktop/src/main/index.ts`.
- `apps/desktop/src/main/hooks-config/{hooks-config,paths,problems,ports}.ts`.
- `docs/seguranca/threat-model.md` (SR-040, IP-07, SD-10, §4.5), `docs/dados/ingestao.md` (~147, ~190).

## Restrições
- Node 24, TypeScript estrito, zod 4 (`z.strictObject`), Vitest 5. Erros RFC 9457 (`problem()` do contrato) sem caminho nem stack.
- Testes com `--maxWorkers=2`, só os arquivos do seu escopo (o usuário está usando o PC; outros 4 leads em paralelo).
- **Não rode build** (`pnpm build`, `tsdown`, nada que escreva `apps/desktop/dist` ou `apps/web/out`). Não abra o Electron nem o
  smoke. Processos filhos com `windowsHide: true`. Sem `pnpm install`/`add`. Sem commit.
- Mudança de contrato só compatível (campo opcional, código novo). O adaptador de fixtures de `apps/web` é do frontend: se o
  tipo dele quebrar, registre no relatório, não edite.
- Modelo: opus.

## Fora de escopo
- O status `unconfirmed` (outra frente), testes do instalador em `packages/hooks`, `ingest/**`.

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O3-CORR-2.2-backend-api.md` e retorne o resumo no formato do protocolo
(STATUS, O que foi feito, Arquivos, Verificação, Desvios, Pendências).
