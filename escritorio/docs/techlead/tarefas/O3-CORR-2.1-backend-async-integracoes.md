# Tarefa O3-CORR-2.1 — Status `unconfirmed` (QA-101), SDK de roteiro para o E2E (QA-211) e cobertura do control-api (QA-121)
Para: backend-async-integracoes | De: lead-backend | Onda: O3 (ciclo 2 de correções) | Tipo: IMPLEMENTACAO (funcionalidade nova pedida por achados)

## Contexto
Abajur (pasta `C:\Users\igord\Desktop\AGENTES\escritorio`): app Electron que observa sessões do Claude Code (hooks → spool → ingestor
→ SQLite) e controla agentes (mensagem/pausa/parada por um servidor de controle num named pipe; sessões hospedadas por um
`utilityProcess` com o Agent SDK). O gate de qualidade O3-QA-01 reprovou. Esta frente fecha 2 achados de produto e 1 de cobertura.
Plano: `docs/techlead/PLANO.md`. Achados: `docs/qa/auditoria-o3/achados.md` (QA-101, QA-121) e
`docs/techlead/relatorios/O3-QA-01.2-qa-e2e-visual-a11y.md` §5 (QA-211), pedido P-311 em `docs/techlead/pedidos/O3-QA-01.md`.
Leia também `docs/techlead/tarefas/_regras-paralelo.md` (trava do pnpm install, janelas ocultas, folga de CPU).

## Objetivo
Uma mensagem entregue a um agente externo cujo `tool_use_id` não aparece no spool da sessão em 60 s vira `unconfirmed` no app
real; o E2E consegue trocar o SDK real por um roteiro determinístico para alcançar perguntas, plano e cartões de permissão.

## Entregáveis
### 1. QA-101 (ALTA): produtor do status `unconfirmed` (RF-15, SR-034, PI-06)
Hoje: `control/api/control-api.ts` recebe `message_delivered` (com `toolUseId` e `target`) do servidor de controle, emite
`message_status: delivered` e um `user_action` (`action: 'message'`, `outcome: 'delivered'`, `tool_use_id`). Nada confirma nem
expira. O contrato (`docs/contratos/ipc.md` ~linha 128, "Status da mensagem"; `docs/contratos/eventos.md:144`; threat model
`docs/seguranca/threat-model.md` SR-034 e PI-06) diz: se o spool da sessão não mostrar esse `tool_use_id` em 60 s, o status vira
"entrega não confirmada" (`unconfirmed`), e o painel oferece "Mandar de novo" (o web já trata `unconfirmed`).
- `ControlApi` ganha `markUnconfirmed(messageId)` (ou nome equivalente) que emite `message_status` `unconfirmed` (mesmo caminho do
  `messageStatus()`, que o `ipc/register.ts` já repassa ao renderer e ao cache do `getMessageStatus`) e um `user_action`
  `action: 'message'`, `outcome: 'unconfirmed'` (sem texto; `content_sha256` do texto, como o `delivered`). Idempotente; mensagem
  desconhecida ou já não-`delivered` é ignorada.
- Novo módulo `apps/desktop/src/main/control/api/delivery-confirm.ts`: `attachDeliveryConfirmer({ control, ingest, now?, setTimer?,
  clearTimer?, timeoutMs = 60_000, warn? }): Unsubscribe`.
  - Ouve `control.onEvent`: `user_action` de `message`/`delivered` com `tool_use_id` → guarda `{ messageId (payload.message_id),
    sessionId, toolUseId }` e arma o prazo; sem `tool_use_id` → não há como confirmar: decida e justifique (recomendado: marcar
    `unconfirmed` já, porque SR-034 exige o id; confira `docs/contratos/controle-pipe.md` ~linha 128 sobre `truncated`).
  - Ouve `ingest.onIngested(batch)`: evento com `session_id` igual e `tool_use_id` igual, vindo **do hook** (`source: 'hook'`;
    nunca `app`, que é a própria trilha; decida sobre `transcript`) → confirma e desarma. Tool_use_id visto **antes** do
    `delivered` (corrida: o hook `observe` grava o PreToolUse no spool ao mesmo tempo em que o hook de controle recebe a mensagem)
    também conta: mantenha uma memória curta e limitada (ex.: últimos N ids por sessão, com TTL) para essa ordem invertida.
  - Prazo vencido → `control.markUnconfirmed(messageId)`. Limites de memória explícitos (máximo de pendentes, descarte do mais velho
    com `warn`). Relógio e timers injetáveis (testes com relógio falso, nada de espera real).
  - `dispose` limpa todos os timers.
- **Não** edite `apps/desktop/src/main/ipc/runtime.ts` (outra frente edita). O lead faz a ligação de 3 linhas no passo 5 do
  runtime. Deixe no relatório o trecho exato a colar e o tipo das dependências (`ControlApi`, `IngestService` de
  `ingest/ports.ts`).
- Testes (relógio falso): confirmação dentro do prazo (não muda nada); vencimento aos 60 s exatos (59.999 ms ainda `delivered`,
  60.000 ms `unconfirmed`, literal 60_000 no teste); `tool_use_id` forjado/de outra sessão não confirma (PI-06); ordem invertida
  (spool antes do `delivered`); evento `app` com o mesmo id não confirma; idempotência; limites de memória; dispose. Um teste
  de integração do `control-api` real (com o transporte de teste `control/api/test-transports.ts`) provando que
  `markUnconfirmed` chega como `message_status` e `user_action` válidos pelos schemas do contrato.

### 2. QA-211 (MEDIA): SDK de roteiro no host de sessões, só em teste (P-311)
O host (`apps/desktop/src/session-host/**`, `utilityProcess`, worker com `sdk-adapter.ts`) sempre carrega o SDK real. O E2E (F4,
passos 8 a 17: pergunta `AskUserQuestion` respondida, plano `ExitPlanMode` aprovar/pedir mudanças, cartão de permissão `Bash` com
trava de 700 ms, aprovar uma vez / para a sessão (regra C1) / negar, canal seguro das respostas, expiração do pedido e fechar o app
com pedidos pendentes) precisa de um roteiro.
- Variável `ESCRITORIO_TEST_SDK_SCRIPT=<caminho absoluto de um .json>` honrada **só** quando o app não está empacotado **e**
  `ESCRITORIO_TEST_HIDE_WINDOW=1` está ligada (mesma regra de `apps/desktop/src/main/env.ts`/`window.ts` para a janela oculta: o
  app empacotado ignora e registra isso no log). Quem decide é o main; o `utilityProcess` só recebe o caminho já aprovado (por
  `env` próprio ou mensagem de init), e o worker recusa o roteiro se a marca do main não vier. Teste que um app "empacotado"
  ignora a variável.
- Um `QueryFn` de roteiro (`session-host/worker/scripted-sdk.ts`, que entra no bundle) que reproduz o comportamento do SDK
  0.3.310 de que o host depende (veja `worker/test-fakes.ts`, que é só de teste e não entra no bundle): emite `system/init`,
  mensagens do assistente (texto do TechLead), chama `canUseTool` com `AskUserQuestion`, `ExitPlanMode` e `Bash` e espera a
  decisão, puxa o streaming input, responde `interrupt()` e termina no `close()`. Formato do roteiro validado com zod estrito
  (versão, passos com tipos fechados, limites de tamanho); roteiro inválido = sessão falha com problema genérico, sem caminho.
- Encurtar a expiração do pedido em teste: `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` (mesma condição de ativação; mínimo e máximo
  validados) sobre o `DEFAULT_INTERACTION_TIMEOUT_MS` de `session-host/worker/interactions.ts` (30 min). Não mude o valor padrão.
- Um roteiro de exemplo para os passos 8 a 17 em `apps/desktop/src/session-host/worker/scripts/f4-roteiro.json` e a documentação
  (formato, variáveis, condição de ativação) em `apps/desktop/src/session-host/README.md`. A QA escreve o E2E com isso.
- Testes: unitários do roteiro e do parse; integração do worker/manager com o roteiro (como os `*.test.ts` de `session-host/worker`
  já fazem com `test-fakes.ts`), cobrindo pelo menos uma pergunta, um plano e uma permissão até a decisão; ativação recusada sem a
  janela oculta e no modo empacotado.
- Segurança: nada disso pode ficar ativo num app empacotado; nenhum caminho do roteiro em mensagem ao renderer; o processo que lê o
  arquivo é o host, só leitura, tamanho máximo (ex.: 256 KiB).

### 3. QA-121 (MEDIA): `control/api/control-api.ts` com ≥ 90 % de linhas e ramos
Medido: 88,6 % linhas / 78,9 % ramos. Cubra os ramos de erro (timeout de comando, transporte que recusa `send`, resposta inválida,
servidor `pipe_in_use`/`down`, notice inválido, `dispose` com pendentes). Para medir sem instalar nada, use um config de cobertura
fora do repositório como o da QA (`docs/qa/evidencias/2026-10-28/o3-qa-01.1/cobertura-cov.config.mjs`, provider por caminho
absoluto do `.pnpm`), copiado para o seu scratchpad.

## Critérios de aceite (verificáveis)
- [ ] `pnpm --filter @escritorio/desktop typecheck` e `lint` limpos.
- [ ] Testes novos e os já existentes de `src/main/control/**` e `src/session-host/**` passam:
      `pnpm --filter @escritorio/desktop exec vitest run src/main/control src/session-host --maxWorkers=2`.
- [ ] Cada achado tem um teste que falharia no código de antes (diga qual e por quê).
- [ ] `control-api.ts` ≥ 90 % de linhas e ramos (número no relatório).
- [ ] Nenhum `setTimeout` real esperando no teste novo (relógio falso/injetado).

## Escopo de arquivos
- Pode criar/alterar: `apps/desktop/src/main/control/api/**`, `apps/desktop/src/session-host/**`,
  `apps/desktop/src/main/session-host-bridge.ts` e o teste dele, e, se precisar passar o caminho do roteiro ao host,
  `apps/desktop/src/main/env.ts` (só acrescentar o leitor da variável nova, com teste em `env.test.ts`).
- Não pode alterar: `apps/desktop/src/main/ipc/**` (inclusive `runtime.ts` e `register.ts`), `apps/desktop/src/main/index.ts`,
  `apps/desktop/src/main/ingest/**`, `apps/desktop/src/main/hooks-config/**`, `apps/desktop/src/main/secrets/**`,
  `window.ts`, `security.ts`, `csp.ts`, `app-protocol.ts`, `protocol-handler.ts`, `navigation.ts`, `packages/**`, `apps/web/**`,
  `tests/**`, `docs/**` (o relatório é a exceção), `~/.claude/**`.

## Entradas
- `apps/desktop/src/main/control/api/control-api.ts` (emissão de `user_action`/`message_status`, linhas ~356-520).
- `apps/desktop/src/main/ipc/runtime.ts` (passo 5: `control.onEvent` → `ingest.submit`; `ingest.onIngested`), só leitura.
- `apps/desktop/src/main/ingest/ports.ts` (`IngestService.onIngested`, `IngestedBatch`).
- `packages/contracts/src/events.ts` (`UserActionEventSchema`, `USER_ACTION_OUTCOMES`), `packages/contracts/src/ipc.ts`
  (`MessageStatusPayloadSchema`).
- `apps/desktop/src/session-host/{manager,protocol,env,options}.ts`, `worker/{host,sdk-adapter,interactions,test-fakes,entry}.ts`.
- `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` (o que a QA quer alcançar), só leitura.

## Restrições
- Node 24, TypeScript estrito, zod 4, Vitest 5. Siga o estilo dos arquivos vizinhos (comentários em inglês, PT-BR nos textos de UI).
- Testes com `--maxWorkers=2` e só os arquivos do seu escopo: o usuário está usando o PC e outros 4 leads trabalham em paralelo.
- **Não rode build** (`pnpm build`, `tsdown`, `cargo build`, nada que escreva `apps/desktop/dist` ou `apps/web/out`). Não abra o
  Electron nem o smoke. Processos filhos com `windowsHide: true`.
- Sem `pnpm install`/`add`. Sem commit. Erros de tipo em pacotes de outros não são seus.
- Modelo: opus.

## Fora de escopo
- A ligação no `runtime.ts` (o lead faz), a trilha das 16 ações (outra frente), o E2E em `tests/e2e` (a QA faz).

## Entrega
Escreva o relatório completo em `docs/techlead/relatorios/O3-CORR-2.1-backend-async-integracoes.md` e retorne o resumo no formato
do protocolo (STATUS, O que foi feito, Arquivos, Verificação, Desvios, Pendências), com o trecho de ligação do runtime.
