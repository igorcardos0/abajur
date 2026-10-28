# O3-QA-01R.1 (qa-e2e-visual-a11y): E2E da F4, passos 8 a 17, com o SDK roteirizado

Lead: lead-qa. Gate O3-QA-01, reverificação do ciclo 2. Sub: qa-e2e-visual-a11y (1ª e única chamada desta tarefa).

## Objetivo
Trocar os 4 `test.fixme` (QA-211) de `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` por testes reais dos
passos 8 a 17 da F4 (`docs/qa/estrategia.md` §4.4, tabela "Ação / Resultado esperado" e "Passos de segurança do canal"),
usando o SDK de roteiro que o backend entregou (QA-211, P-311). Os 4 primeiros testes do arquivo (formulário, modos,
settings, criação da sessão) ficam como estão.

## Entradas (leia antes)
- `apps/desktop/src/session-host/README.md`, seção "SDK de roteiro" (variáveis, condição de ativação, formato do JSON,
  tipos de passo, exemplo). Roteiro de exemplo: `apps/desktop/src/session-host/worker/scripts/f4-roteiro.json`.
  Schema real: `apps/desktop/src/session-host/worker/scripted-sdk.ts` (zod estrito).
- `docs/contratos/ipc.md` (SR-077: `answerPermission`/`answerQuestion`, `listPendingInteractions`, `onInteractionRequest`,
  códigos `CARD_TOO_RECENT`, `WINDOW_NOT_FOCUSED`, `INPUT_HASH_MISMATCH`, `REQUEST_ALREADY_ANSWERED`, `RATE_LIMITED`,
  `VALIDATION_FAILED`), `docs/design/ux/` (textos exatos dos cartões e dos diálogos C1 a C4).
- Helpers existentes: `tests/e2e/helpers/{launch,app,fixtures,dialogs,sandbox,main-log}.ts`. `launchApp({ env })` aceita
  variáveis extras (o launcher já põe `ESCRITORIO_TEST_HIDE_WINDOW=1`, que o roteiro exige). `stubDialogs` troca
  `showMessageBox`/`showOpenDirectory` e registra as chamadas (use para o C1 de "Aprovar para a sessão").
- Código do cartão no web: `apps/web/src/components/**` (busque `Pergunta do TechLead`, `O TechLead propôs um plano`,
  `Aprovar para a sessão`, `Confira antes de aprovar`). Código do main: `apps/desktop/src/main` (busque `CARD_TOO_RECENT`).

## Entregáveis (escopo de arquivos: SOMENTE estes)
- `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` (substituir os fixme; manter os 4 testes atuais intactos).
- Novo `tests/e2e/helpers/hosted-script.ts` (construtor de roteiro tipado + gravação do `.json` num diretório do sandbox
  + `launch` com `ESCRITORIO_TEST_SDK_SCRIPT`/`ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`) e, se precisar, um `.test.ts` dele.
- Não altere código de produto (`apps/`, `packages/`), outros specs, `playwright.config.ts` nem `.gitignore`. Se faltar um
  gancho no produto, NÃO invente: deixe o passo `test.fixme` com o motivo exato e registre como pedido/achado no relatório.

## Passos a cobrir (um teste por grupo; cada teste cria o próprio app e o próprio roteiro)
1. **8-9 Pergunta.** Cartão "Pergunta do TechLead" (chip do `header`, rádios com label e descrição, "Outro", "Enviar
   respostas" desabilitado até responder), pendências (1), contador da barra. Responder e conferir o resumo
   "Respondido às …: <rótulo>" e "Nada esperando você.". A resposta chega ao roteiro: o assistente fala o `afterAllow`
   no console.
2. **10 Plano.** Cartão "O TechLead propôs um plano" com o Markdown renderizado como conteúdo não confiável. "Pedir
   mudanças" (campo "O que mudar", `deny` com mensagem) -> o roteiro (`ifDenied: repeat`) repropõe o plano com `_r1`;
   "Aprovar o plano" -> resumo "Plano aprovado às …".
3. **11 Trava de 700 ms.** Cartão "quer rodar um comando" com o comando inteiro, origem, "expira em 30 min". Nos 700 ms
   os botões de aprovar têm `aria-disabled="true"` e continuam focáveis; depois habilitam (espere por ESTADO, nunca por
   tempo fixo). Para provar que clicar/responder cedo não envia nada, de forma DETERMINÍSTICA: registre no renderer um
   `onInteractionRequest` por `addInitScript`/`evaluate` que chama `answerPermission` no MESMO tick em que o pedido chega
   (sempre < 700 ms) e confira `CARD_TOO_RECENT` e que o cartão segue pendente. Nada de clicar "no instante certo".
4. **12 Aprovar para a sessão (C1).** Cancelar no diálogo (cartão volta pendente), depois confirmar: capture o C1 (tipo,
   mensagem, detalhe com "Regra:", botões, padrão Cancelar); resumo "Aprovado para a sessão às …"; o segundo pedido igual
   (`npm run build` do roteiro) NÃO gera cartão (regra C1); `settings.json` do sandbox e `<cwd>/.claude/settings.local.json`
   byte a byte iguais antes/depois (hash).
5. **13 Uma vez e negar.** "Aprovar uma vez" e "Negar" com "Dizer o motivo ao agente": resumos "Aprovado uma vez" e
   "Negado"; o `afterAllow`/`afterDeny` do roteiro prova qual decisão chegou. Nenhum atalho de teclado aprova (varra
   Enter, Espaço, `y`, Ctrl+Enter, Alt+A com o cartão focado).
6. **14 Canal seguro.** Por `page.evaluate` chamando `window.escritorio.*` como faria um XSS: `CARD_TOO_RECENT`,
   `WINDOW_NOT_FOCUSED` (descubra como o app em janela oculta trata o foco; use `BrowserWindow.blur()` por
   `app.evaluate` se for o caso), `INPUT_HASH_MISMATCH` (o cartão recarrega e reinicia a trava), `REQUEST_ALREADY_ANSWERED`,
   `RATE_LIMITED` (6 respostas em 10 s). Em todos: o roteiro não recebe resposta (o assistente não fala `afterAllow`/`afterDeny`).
7. **15** `allow_session` por `evaluate` sem o diálogo: sem efeito, o stub do C1 não foi chamado; `updatedPermissions`
   e `suggestions` no payload dão `VALIDATION_FAILED`.
8. **16 Expiração.** Roteiro próprio e app lançado com `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` curto (ex.: 5000):
   "Expirou sem resposta. O agente recebeu uma negação." e o assistente fala o `afterDeny`. O aviso de "5 min restantes"
   só entra se for alcançável com esse prazo; senão `test.fixme` com o motivo e o número (não simule com `sleep`).
9. **17 Fechar com pedidos pendentes.** Dois pedidos pendentes, fechar o app (`closeKeepingData`), reabrir no mesmo
   sandbox: sessão encerrada, "A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.",
   pendências "A sessão terminou antes da resposta."; nenhum processo `claude`/utility do app sobra (confira por PID da
   árvore do app, como o teardown de `fixtures.ts` faz).

## Regras do time (valem para tudo)
- Janela OCULTA (padrão do launcher; não use `E2E_VISIBLE`). Não meça fps. Zero `waitForTimeout`/`sleep`/`force: true`/
  `test.skip`; seletores por papel/nome acessível (`getByRole`), nunca classe CSS; retries 0; nada depende de ordem entre
  testes. `test.fixme` só com o achado/motivo citado na descrição.
- Ordem das cartas do roteiro de exemplo: cada passo espera a decisão do anterior; monte um roteiro MÍNIMO por teste (só
  os passos que o teste usa) para o teste ser curto e independente.
- Rode SEMPRE com a trava de Electron: `pnpm electron:lock run --owner qa-f4 --wait 600 -- pnpm exec playwright test
  specs/flows/f4-novo-projeto-hospedado.spec.ts` dentro de `tests/e2e`. NÃO rode `pnpm build` nem rebuilde `out/`/`dist/`
  (o build do gate foi feito às 14:48 e é único). Se `pnpm verify:build` disser STALE só por `delivery-confirm.ts`
  (edição em curso da segurança, fora do caminho da F4), siga em frente e cite no relatório.
- Rode o spec inteiro 2 vezes seguidas, verde, e `pnpm --filter @escritorio/e2e lint` e `typecheck` limpos.
- NUNCA toque `~/.claude` (o sandbox já isola; o guard `zz-isolation-guard.spec.ts` não pode disparar).
- Não faça git add/commit. Agentes só em primeiro plano; não chame outros agentes.
- Achado de produto (cartão errado, código de erro diferente do contrato, vazamento do caminho do roteiro etc.): formato
  `QA-<nn>` com severidade, área dona, reprodução, esperado x obtido, evidência. Numere a partir de QA-230.

## Aceite
Cada um dos passos 8 a 17 vira teste verde 2x ou `test.fixme` justificado com número do achado/pedido; relatório em
`docs/techlead/relatorios/O3-QA-01R.1-qa-e2e-visual-a11y.md` (tabela passo -> teste -> resultado das 2 execuções, saída
do `verify:build`, achados, ganchos que faltaram).

## Item extra 10 (QA-101 ponta a ponta; spec novo, escopo adicional permitido)
Arquivo novo `tests/e2e/specs/flows/f2b-mensagem-nao-confirmada.spec.ts` (não altere o `f2-...spec.ts`). O ciclo 2 ligou
`attachDeliveryConfirmer` em `apps/desktop/src/main/ipc/runtime.ts` (linha ~306) e hoje NENHUM teste prova a ligação no
app real (os unitários testam o confirmador isolado). Reaproveite a montagem do teste 1 de
`specs/flows/f2-mensagem-agente-externo.spec.ts` (feeder `produto-medio`, `installHooksBinCopy`, `installHooks` com stub
de diálogo, mensagem para o "Lead de Backend", `runCtl` com `preToolUse(...)`), mas entregue a mensagem com um PreToolUse
SEM `tool_use_id` (remova o campo do payload JSON). Esperado (contrato, `docs/contratos/ipc.md` e relatório
`O3-CORR-2-lead-backend.md`): o status passa de "Na fila" a "Entregue" e, logo em seguida (sem `tool_use_id` não há como
confirmar), a "não confirmada" (`painel.message.unconfirmed` em `apps/web/src/components/agent-panel/message-status.tsx`;
procure o texto exato em `apps/web/src/**/texts*.ts`), na lista de Mensagens e em "Suas ações", sem esperar 60 s. Segundo
caso (se o tempo permitir, com `test.slow()` e espera por ESTADO até 90 s, sem sleep): entrega COM `tool_use_id` e o spool
avançando com OUTRO id -> vira "não confirmada" por volta dos 60 s; entrega com o id certo no spool -> segue "Entregue".
Não toque o app: só observe. 2 execuções verdes.
