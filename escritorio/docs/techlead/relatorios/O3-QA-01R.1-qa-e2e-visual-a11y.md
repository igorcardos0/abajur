# O3-QA-01R.1 (qa-e2e-visual-a11y): E2E da F4, passos 8 a 17, com o SDK roteirizado, e F2b (QA-101)

Gate O3-QA-01, reverificação do ciclo 2. Data: 2026-10-28. Briefing: `docs/techlead/tarefas/O3-QA-01R.1-qa-e2e-visual-a11y.md`.

## Resumo

- Os 4 `test.fixme` de QA-211 viraram **9 testes reais** dos passos 8 a 17 (um por grupo, cada um com o próprio app e o
  próprio roteiro mínimo) e **5 `test.fixme` justificados** (QA-230, QA-231, QA-232, QA-233, QA-235). Os 4 primeiros testes
  do arquivo ficaram intactos.
- Item extra 10: spec novo `f2b-mensagem-nao-confirmada.spec.ts` com 2 testes; a ligação de `attachDeliveryConfirmer` no app
  real está provada nos dois sentidos (sem `tool_use_id` vira "não confirmada" em ~0,3 s; id que o spool nunca mostra vira
  "não confirmada" em 60,2 a 60,6 s; id visto pelo hook `observe` segue "Entregue" depois do prazo).
- **2 execuções seguidas verdes** de cada spec, pela trava de Electron, janela oculta, `retries: 0`: F4 13 passed + 5
  skipped (fixme) nas duas; F2b 2 passed nas duas. `lint` e `typecheck` do `@escritorio/e2e` limpos.
- Achados novos: **QA-230 (ALTA)**, QA-231, QA-232, QA-233, QA-234, QA-235 e QA-236 (MEDIA), QA-237 (BAIXA, documentação).
- Nenhum arquivo de produto, `playwright.config.ts`, `.gitignore` ou outro spec foi alterado. Nada de `git add`/`commit`.
  `~/.claude` não foi tocado (tudo no sandbox; o roteiro é gravado em `<sandbox>/sdk-script/roteiro.json`).

## Arquivos

| Arquivo                                                  | O quê                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` | cabeçalho atualizado; 4 testes originais intactos; `describe('com o SDK de roteiro (passos 8 a 17)')` com 9 testes + 5 fixme; helpers `hosted()`, `fileStamp()`                                                                                                                                                                                                 |
| `tests/e2e/helpers/hosted-script.ts` (novo)              | roteiro tipado + `checkScript` (as regras do zod estrito do host, falha antes de abrir o app); `writeScript` no sandbox; `launchHosted` (`ESCRITORIO_TEST_SDK_SCRIPT` + `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`); `startHostedSession`; stub de foco; localizadores do console; IPC "como um XSS"; respondedor no mesmo tick; observador da trava; linha do tempo; árvore de processos por PID |
| `tests/e2e/specs/flows/f2b-mensagem-nao-confirmada.spec.ts` (novo) | QA-101 ponta a ponta, só observando o app                                                                                                                                                                                                                                                                                                                 |

Não fiz `.test.ts` do helper: as regras de `checkScript` são exercidas por todos os roteiros dos specs, e um roteiro inválido
falha na hora com a mensagem `Invalid SDK script: ...`.

## Como o teste prova o que o roteiro recebeu (decisão de método)

O briefing pede "o assistente fala o `afterAllow` no console". **Não é alcançável pela tela**: o console só mostra a fala do
FIM do turno (`stop.payload.result`, `techlead-speech.tsx`, lacuna de contrato **L-09**: não existe `assistant_text`). As
falas `afterAllow`/`afterDeny` e o `tool_result` que o roteiro escreve depois de cada decisão chegam ao app como eventos
`usage` (o texto do assistente vai no `payload.message.content`) e `tool_end`/`tool_error` (o `payload.block.content` é
exatamente o que o `canUseTool` devolveu: as respostas, a mensagem do usuário, "Aprovado; …", a negação fixa). Os testes leem
isso por `window.escritorio.getSessionTimeline` (API do renderer, já mascarada) com `scriptSpeech`/`scriptToolResults`:

- "chegou": `expectScriptResult` espera **exatamente um** resultado para o `toolUseId`, com `error` e `content` esperados;
- "não chegou": `expectNoScriptResult` (nenhum resultado, nenhuma das falas), e o pedido segue em `listPendingInteractions`.
  Como cada teste depois responde de verdade e confere que há **um** resultado só, uma resposta indevida anterior apareceria.
- A fala do fim do turno ("Fim do roteiro.") é conferida na tela (`said()`), provando que o roteiro andou.

## Foco da janela oculta (descoberto)

Com `ESCRITORIO_TEST_HIDE_WINDOW=1` a janela nunca é mostrada: no main `BrowserWindow.isFocused()` = **false** (medido) e no
renderer `document.hasFocus()` = true (emulação de foco do Playwright). Sem tratar isso, toda resposta pelo cartão daria
`WINDOW_NOT_FOCUSED`. `setMainWindowFocused(app, page, v)` troca o `isFocused` da **instância** da janela principal por
`app.evaluate` (o mesmo tipo de stub de `helpers/dialogs.ts`; `focus()` mostraria a janela) e dispara `focus`/`blur` no
`window` do renderer (o que `useWindowFocused` escuta). O teste do canal usa o mesmo stub para tirar o foco.

## Tabela passo -> teste -> resultado

Spec: `tests/e2e/specs/flows/f4-novo-projeto-hospedado.spec.ts` (linhas atuais). Execução 1 começou 18:27:54Z (97 s);
execução 2 começou 18:30:55Z (106 s). Durações em segundos.

| Passo | Teste (linha)                                                                                                     | Exec. 1        | Exec. 2        |
| ----- | ------------------------------------------------------------------------------------------------------------------- | -------------- | -------------- |
| 1-7   | 4 testes originais (78, 147, 161, 175)                                                                              | verde (10,2/5,4/3,2/8,8) | verde (10,1/5,0/3,3/7,2) |
| 8-9   | pergunta do TechLead (209): cartão, chip, rádios com descrição, 2x "Outro", 2x "Comentário", "Enviar respostas" `aria-disabled` com a descrição, "expira em 29/30 min", "Pendências (1)" com a linha, aviso "precisa de você"; uma opção + "Outro" com texto; "Respondido às HH:MM:" + "Clientes finais · Em duas semanas"; "Nada esperando você."; roteiro recebe as 2 respostas e fala o `afterAllow` | verde 5,1      | verde 8,1      |
| 8     | fixme (307): título "(1) loja · Abajur", contador "1 sessão precisa de você", prédio "Precisa de você · 1 pergunta" | fixme QA-230   | fixme QA-230   |
| 8     | fixme (343): aviso "precisa de você" nomeia o projeto                                                                | fixme QA-232   | fixme QA-232   |
| 10    | plano (376): Markdown renderizado dentro da moldura "conteúdo de fora do app", links só `https`; "Pedir mudanças" -> "O que mudar" (vazio bloqueia) -> `deny` com o texto -> "Mudanças pedidas às"; o roteiro repropõe `_r1`; "Aprovar o plano" -> "Plano aprovado às"; `tool_end` "O usuário aprovou o plano." | verde 6,0      | verde 12,1     |
| 11    | trava de 700 ms (448): respondedor no MESMO tick do `onInteractionRequest` -> `CARD_TOO_RECENT`; o renderer anotou (MutationObserver instalado antes do cartão) os dois "Aprovar" com `aria-disabled="true"`, sem `disabled`, `tabIndex` >= 0, descritos por "Confira antes de aprovar…", destravados só depois de >= 690 ms; origem "Pedido de TechLead · TechLead", comando inteiro, validade; janela sem foco: "Volte à janela do Abajur para aprovar.", botões travados e focáveis, Enter/Espaço não enviam; foco de volta -> trava conta de novo -> "Aprovado uma vez" chega ao roteiro | verde 8,5      | verde 6,8      |
| 12    | C1 (535): com o diálogo segurado, "Confirmando no Windows…" e os 3 botões `aria-disabled`; C1 capturado (`question`, título "Abajur", "Aprovar Bash para o resto da sessão?", detalhe com "Regra: Bash(npm run build)" e "A regra não fica salva…", botões ["Aprovar para a sessão","Cancelar"], `defaultId`/`cancelId` 1, `noLink`, com janela-mãe); Cancelar -> pendente, foco volta ao botão, nada chega; confirmar -> "Aprovado para a sessão às HH:MM · Bash(npm run build)"; o 2º `npm run build` NÃO gera cartão nem diálogo (`tool_end` "Permitido pela regra da sessão (roteiro)."; só 1 `permission_request`; `user_action` `approve_session`); 3 settings (instalador, `CLAUDE_CONFIG_DIR`, `<cwd>/.claude/settings.local.json`) com o mesmo SHA-256 antes/depois | verde 9,6      | verde 6,0      |
| 13    | uma vez e negar (645): com o título do cartão focado e destravado, Enter, Espaço, y, Y, s, Ctrl+Enter, Alt+a, Alt+A, Ctrl+y não aprovam nem negam; "Aprovado uma vez às" + `tool_end`; "Dizer o motivo ao agente" -> "Motivo (opcional)" -> "Negado às" + `tool_error` com o texto do usuário; `afterDeny` sim, `afterAllow` não | verde 7,4      | verde 7,1      |
| 14    | canal seguro (721): `CARD_TOO_RECENT` (respondedor no mesmo tick, com uma NEGAÇÃO); `WINDOW_NOT_FOCUSED`; `INPUT_HASH_MISMATCH` (hash trocado); `REQUEST_ALREADY_ANSWERED` (o cartão nega e o mesmo `requestId` é repetido aprovando); `RATE_LIMITED` no pedido seguinte (rajada de 6: 5 com hash trocado e a 6ª válida; a 6ª é recusada qualquer que seja a janela). Em todos, o pedido segue pendente e o roteiro não recebe nada; ao fim, um único `tool_error` "O usuário negou esta ação." | verde 6,1      | verde 7,8      |
| 14    | fixme (837): `INPUT_HASH_MISMATCH` pelo próprio cartão recarrega ("O pedido mudou…") e reinicia a trava              | fixme QA-233   | fixme QA-233   |
| 15    | `allow_session` por `evaluate` (851): `toolUseId` trocado -> `INPUT_HASH_MISMATCH`; `updatedPermissions` e `suggestions` no payload -> `VALIDATION_FAILED` sem diálogo; `allow_session` válido -> o main abre o C1, o stub responde Cancelar -> `{outcome:"cancelled"}`, nada chega ao roteiro; nenhuma regra: o MESMO comando pede de novo (2º cartão) | verde 5,0      | verde 7,1      |
| 16    | expiração (930) com `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS=5000`: `expiresAt - createdAt` = 5000; "expira em N s"; "Expirou sem resposta. O agente recebeu uma negação."; `tool_error` "Sem resposta do usuário a tempo; a ação foi negada." + `afterDeny`; "Nada esperando você."; responder depois -> `REQUEST_EXPIRED`; aviso interno "Um pedido ficou 30 min sem resposta e foi negado." | verde 8,3      | verde 9,2      |
| 16    | fixme (969): aviso de 5 min restantes + 1 anúncio                                                                    | fixme QA-231   | fixme QA-231   |
| 17    | fechar com pendentes (983): 2 sessões hospedadas (um roteiro só espera 1 decisão por vez), 2 pendentes; árvore de processos do app por PID (main + filhos, > 2); `closeKeepingData`; **nenhum** PID da árvore vivo (PID + data de criação); reabrir no mesmo sandbox: nenhum pendente, nas 2 sessões "A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta.", sem campo de mensagem, "Nada esperando você."; o roteiro de cada sessão recebeu `tool_error` "A sessão foi encerrada; a ação foi negada." | verde 11,6     | verde 14,9     |
| 17    | fixme (1053): ao reabrir, os pedidos aparecem como "A sessão terminou antes da resposta."                            | fixme QA-235   | fixme QA-235   |

F2b (`tests/e2e/specs/flows/f2b-mensagem-nao-confirmada.spec.ts`):

| Caso                                                                                                                       | Exec. 1                          | Exec. 2                          |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------- |
| sem `tool_use_id` (131): o ctl de produção entrega o bloco; "Entrega não confirmada · o agente pode não ter recebido" na lista e "Mensagem · não confirmada" em "Suas ações", com "Mandar de novo" | verde 9,5 s; 233 ms até "não confirmada" | verde 11,4 s; 342 ms |
| com `tool_use_id` (161, `test.slow()`): B entregue no PreToolUse real + hook `observe` de produção grava a chamada no spool; A entregue com id que o spool nunca mostra; A vira "não confirmada" (espera por estado até 90 s) e só depois do prazo; B segue "Entregue" já passado o prazo dela; 2 "entregue" e 1 "não confirmada" em "Suas ações" | verde 70,5 s; A em 60.582 ms | verde 69,8 s; A em 60.228 ms |

Observação do F2b: a confirmação de B usa o `escritorio-hook.exe observe` de produção (a linha do spool com a hora de agora).
A fixture `produto-medio` reancorada no passado não serve de prova: o confirmador (versão do build) exige evento com `ts` não
anterior ao `queued` da mensagem; o teste 1 de `f2-...spec.ts` não chega a provar a confirmação (verifica antes dos 60 s).

## Comandos e saídas

```
pnpm electron:lock run --owner qa-f4  --wait 600 -- pnpm --dir tests/e2e exec playwright test specs/flows/f4-novo-projeto-hospedado.spec.ts --reporter=list,json
pnpm electron:lock run --owner qa-f2b --wait 600 -- pnpm --dir tests/e2e exec playwright test specs/flows/f2b-mensagem-nao-confirmada.spec.ts --reporter=list,json
```

| Execução | F4                                              | F2b                       |
| -------- | ----------------------------------------------- | ------------------------- |
| 1        | 13 passed, 5 skipped (fixme), 0 flaky, 1,6 min  | 2 passed, 0 flaky, 1,4 min |
| 2        | 13 passed, 5 skipped (fixme), 0 flaky, 1,8 min  | 2 passed, 0 flaky, 1,4 min |

`pnpm --filter @escritorio/e2e lint` e `typecheck`: limpos. Prettier aplicado nos 3 arquivos.

`pnpm verify:build` (15:34):

```
build-stamp: STALE (HEAD c4b3f72c60, sources d7c8a8166916)
  - the sources changed after the build (sources hash differs from the stamp)
```

O STALE vem de edições de outros agentes depois das 14:48, fora do caminho deste trabalho: `delivery-confirm.ts` (citado no
briefing) e também `apps/desktop/src/main/window.ts`, `webcontents-guard.ts`, `packages/core/redact/rules.json` e scripts de
`apps/desktop/scripts/`. **Os artefatos testados são os do build do gate**: o `check --json` mostra os SHA-256 de
`dist/main/index.mjs`, `dist/preload/index.cjs`, `renderer-csp.json` e `web/out/index.html` iguais aos do carimbo de
17:48:43Z. Não rodei `pnpm build`. Atenção: o F2b testou o confirmador do build (HEAD a5e6555); a edição em curso de
`delivery-confirm.ts` só vale depois do próximo build.

Evidência das execuções (JSON do Playwright, temporário):
`C:\Users\igord\AppData\Local\Temp\claude\C--Users-igord-Desktop-AGENTES\5113c7d8-1c77-4ca6-85c3-79f482003985\scratchpad\run{1,2}-{f4,f2b}.json`.
Passou, nada de trace é guardado (fixtures.ts); em falha, trace/log do main/console/screenshot ficam em
`tests/e2e/node_modules/.cache/e2e/test-results/`.

## Achados

### QA-230 — "Precisa de você" nunca acende no título, na barra nem no prédio

- **Severidade:** ALTA
- **Área responsável:** backend (main/db), com frontend para conferir
- **Tipo:** defeito
- **Requisito:** RF-19, F-4 passo 8
- **Local:** `packages/db/src/repos/sessions.ts:230` (`setSessionLiveState`) sem nenhum chamador em `apps/`; a tela lê
  `needsAttention` (`apps/web/src/components/shell/needs-you-counter.tsx:23`, `app-shell.tsx:99`)
- **Reprodução:** teste fixme na linha 307 do spec F4 (tire o `.fixme`); ou qualquer sessão hospedada com cartão pendente.
- **Esperado × obtido:** "(1) loja · Abajur", botão "1 sessão precisa de você" e prédio "Precisa de você · 1 pergunta" ×
  título "loja · Abajur", sem contador, prédio sem alerta (conferido 10 s com o cartão na tela; a coluna "sessions.needs_attention"
  fica sempre 0, porque nenhuma parte do app a escreve).
- **Evidência:** 1ª execução exploratória (`toHaveTitle` recebeu "loja · Abajur"); `rg setSessionLiveState apps packages` só
  acha a definição e o export.
- **Correção sugerida:** ligar/desligar `needsAttention` quando o main registra/resolve interações (registro de
  `interactions.ts`) e nos `needs_you` de sessões externas, ou derivar o "precisa de você" das pendências no renderer.
- **Status:** aberto · **Ciclo:** 1/3

### QA-231 — Não há aviso de 5 min restantes no cartão

- **Severidade:** MEDIA · **Área:** frontend (e design) · **Tipo:** defeito/acessibilidade · **Requisito:** SR-095,
  `docs/design/ux/acessibilidade.md` linhas 81-82 (WCAG 2.2.1)
- **Local:** `apps/web/src/components/console/*` (nenhum texto nem anúncio de "restam 5 min"; só "expira em N min")
- **Reprodução:** prazo de 302.000 ms deixa 5 min 2 s; nada aparece. Teste fixme na linha 969.
- **Esperado × obtido:** aviso no cartão + um anúncio aos 5 min × nada.
- **Correção sugerida:** aviso e anúncio único quando `expiresAt - now <= 5 min`. **Status:** aberto · **Ciclo:** 1/3

### QA-232 — Aviso "precisa de você" de sessão hospedada sai como "(sem projeto)"

- **Severidade:** MEDIA (na dúvida, a maior: com 2 sessões o usuário não sabe qual pede) · **Área:** backend (notifier)
- **Tipo:** defeito · **Requisito:** RF-19
- **Local:** `apps/desktop/src/main/notifications/notifier.ts:347-356` (`lookupProjectDir` sem pasta ainda) ->
  `templates.ts:74` `NO_PROJECT`
- **Reprodução:** passo 8-9 (as 2 execuções anotaram o texto): o cartão chega antes de a sessão ter evento ingerido.
- **Esperado × obtido:** título "loja" × "(sem projeto) / O TechLead precisa de você: responder uma pergunta."
- **Correção sugerida:** usar a pasta que o main já conhece da sessão hospedada (`ctx.hosted`) ou esperar o `session_start`.
- **Status:** aberto · **Ciclo:** 1/3

### QA-233 — Pedido de gancho: mudar o input de um pedido já exibido

- **Severidade:** MEDIA · **Área:** backend (SDK de roteiro) · **Tipo:** lacuna de cobertura (E2E)
- **Requisito:** SR-077, F-4 passo 14
- **Local:** `apps/desktop/src/session-host/worker/scripted-sdk.ts` (sem passo que reemita o mesmo `requestId` com outro input)
- **Esperado × obtido:** E2E do caminho do cartão ("O pedido mudou depois que apareceu na tela…" + trava reiniciada) × só
  alcançável por unitário (`session-console.cards.test.tsx:242`); o código `INPUT_HASH_MISMATCH` está coberto no E2E pelo canal.
- **Correção sugerida:** passo de roteiro que troque o `input` (e o hash) de um pedido pendente. Teste fixme na linha 837.

### QA-234 — "Negar" fica livre nos primeiros 700 ms, mas o main recusa com CARD_TOO_RECENT

- **Severidade:** MEDIA · **Área:** frontend + backend (decisão de contrato) · **Tipo:** divergência entre o cartão e o main
- **Requisito:** SR-077; `console-sessao.md` §9.2 ("Negar sempre disponível")
- **Local:** `apps/web/src/components/console/permission-card.tsx` (Negar sem trava) × `apps/desktop/src/main/ipc/handlers-hosted.ts:453`
  (trava vale para qualquer decisão)
- **Reprodução:** passo 14 (respondedor no mesmo tick com `deny` -> `CARD_TOO_RECENT`, determinístico); passo 11 (o renderer
  registra "Negar" sem `aria-disabled` durante a trava). Na 1ª rodada do passo 13, clicar "Negar" logo que o 2º cartão
  apareceu deixou o cartão pendente e reiniciou a trava ("Confira antes de aprovar…" voltou).
- **Esperado × obtido:** negar na hora (ou botão travado e explicado) × toast de erro "O cartão acabou de aparecer…" e o
  pedido segue pendente.
- **Correção sugerida:** o main aceitar `deny` antes de 700 ms (negar não precisa da trava) ou o cartão travar "Negar" também.
- **Status:** aberto · **Ciclo:** 1/3

### QA-235 — Ao reabrir, a sessão encerrada perde os cartões e diz que o TechLead está lendo a descrição

- **Severidade:** MEDIA · **Área:** frontend (+ backend se precisar persistir) · **Tipo:** defeito · **Requisito:** F-4 passo 17
- **Local:** `apps/web/src/components/console/use-interactions.ts` (os pedidos só vivem na janela) e `session-console.tsx:566`
- **Reprodução:** teste da linha 983 até reabrir; abrir o Console de "loja".
- **Esperado × obtido:** pendências como "A sessão terminou antes da resposta." × nenhum cartão, "O TechLead está lendo a
  descrição do projeto." e "Não deu para ler o modo de permissão desta sessão." numa sessão encerrada. O roteiro recebeu a
  negação (`tool_error` na linha do tempo), então o dado existe.
- **Correção sugerida:** montar os cartões encerrados a partir de `permission_request`/`question` + `tool_error` da linha do
  tempo; trocar o vazio por um texto de sessão encerrada. Teste fixme na linha 1053. **Status:** aberto · **Ciclo:** 1/3

### QA-236 — Com a janela de teste oculta, o app mostra notificações reais do Windows (PLAUSÍVEL, por leitura de código)

- **Severidade:** MEDIA · **Área:** backend (main) / infra de teste · **Tipo:** defeito (isolamento do E2E na máquina compartilhada)
- **Local:** `apps/desktop/src/main/ipc/runtime-electron.ts:219-223` (`isWindowFocused` exige `isVisible()`, sempre false na
  janela oculta) + `notifications/notifier.ts` ("sem foco => notificação do Windows E push")
- **Reprodução:** qualquer teste hospedado (cada cartão gera `needs_you`; o passo 16 gera `error.expired`). Não verifiquei o
  toast na tela (a suíte não enxerga a área de notificação).
- **Esperado × obtido:** janela de teste não incomoda quem usa a máquina × toasts "O TechLead precisa de você…" a cada teste.
- **Correção sugerida:** com `ESCRITORIO_TEST_HIDE_WINDOW=1` (não empacotado), não criar `Notification` nativa (só o push).

### QA-237 — Estratégia §4.4 diverge do produto em 3 pontos (documentação)

- **Severidade:** BAIXA · **Área:** qa · **Tipo:** documentação
- Passo 15: "o stub do diálogo não foi acionado" — o main mostra o C1 para qualquer `allow_session` (SR-076, correto): o teste
  prova "sem efeito sem confirmar o C1". Passos 8 e 11: "expira em 30 min" — a tela arredonda para baixo ("29 min";
  `console-sessao.md` também diz 29). Passos 8-13: "o mock recebe…/fala no console" — por L-09 isso só é verificável pela
  linha do tempo. Ajustar o texto da estratégia.

## Ganchos que faltaram / limites

- Falas intermediárias do TechLead fora do console (L-09, lacuna de contrato já conhecida): prova pela linha do tempo.
- Roteiro só espera uma decisão por vez: os "2 pedidos pendentes" do passo 17 vêm de 2 sessões hospedadas.
- Sem como mudar o input de um pedido exibido (QA-233). Não cobri "rolar o cartão para fora da tela reinicia a contagem"
  (o `IntersectionObserver` numa janela que nunca é pintada não é confiável).
- Playwright não clica botão com `aria-disabled` e `force` é proibido: a "tentativa de aprovar travado" é por teclado
  (Enter/Espaço no botão focado), o caminho real de quem usa teclado.
- Os corpos dos fixme QA-230 e QA-232 têm o teste escrito, mas nunca rodaram verdes (o produto ainda não deixa): quando o
  dono corrigir, tirar o `.fixme` e rodar.
- Uma vez (1ª rodada) o observador da trava registrou o cartão sem achar o botão "Negar"; passei a exigir os 3 botões antes de
  anotar. As 2 execuções oficiais saíram limpas; se reaparecer, investigar a ordem de montagem do rodapé do cartão.
- `tests/e2e/README.md` ainda diz "F4: passos 8 a 17 fixme, QA-211" (fora do meu escopo de arquivos): atualizar.

## Subagente -> lead

- **Status:** CONCLUIDO (com fixme justificados)
- **Entregue:** 9 testes reais F4 (passos 8-17) + 2 F2b, todos verdes 2x; 5 fixme (QA-230/231/232/233/235)
- **Achados:** QA-230 ALTA; QA-231..236 MEDIA; QA-237 BAIXA
- **Pendências para o lead:** encaminhar QA-230/232/236 ao lead-backend, QA-231/234/235 ao lead-frontend (QA-234 também ao
  lead-backend/segurança: decisão de contrato), QA-233 ao lead-backend (gancho), QA-237 é nosso; atualizar o README do e2e.
