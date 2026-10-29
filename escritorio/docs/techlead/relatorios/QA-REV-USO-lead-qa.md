STATUS: APROVADO_COM_RESSALVAS (nenhum item BLOQUEIA mais; 1 ATRAPALHA alta nova no aviso "precisa de você" e 4 itens PARCIAL)
Tarefa: QA-REV-USO (consolidação R29-QA) | Lead: lead-qa (sozinho, sem subagentes) | Data: 2026-10-29, 02:25 a 03:05 | Modelo: Opus 5.5

## O QUE IMPEDE O USO (em ordem de prioridade)
| # | Item | Severidade | Dono | Por quê |
|---|---|---|---|---|
| 1 | **USO-15**: o 2º "precisa de você" da mesma sessão em menos de 60 s não avisa (nem no app, nem no Windows) | ATRAPALHA alta | **lead-backend** | Quem aprova um cartão e volta ao que fazia não é chamado no pedido seguinte: a sessão fica parada esperando, que é o "cartão travado" na prática. Provado no E2E com 1 notificação do Windows para 2 pedidos e 0 aviso no app |
| 2 | **USO-14**: o aviso da sessão que já está aberta entra no layout e encolhe o console | ATRAPALHA média | **lead-frontend** | A 1024x640 (mínimo da janela), com as faixas globais, a conversa fica com cerca de 40 px de altura e o cartão pendente quase some; a 1280x800, cerca de 210 px |
| 3 | **USO-02 (resto)**: a notificação do Windows ainda diz "(sem projeto)" | ATRAPALHA | **lead-backend** | O main monta o título (`notifications/templates.ts`, `NO_PROJECT`); o app web já mostra o nome da pasta no aviso interno |
| 4 | **USO-06 (resto)**: o formulário de Novo projeto não mostra as "Outras configurações" (`model → haiku`) | ATRAPALHA média | **lead-frontend** | O C4 nativo está certo; o formulário mostra a caixa "Configurações do projeto" vazia, então o usuário não vê o que vai carregar |
| 5 | **C-14 (resto)**: parar uma sessão EXTERNA ainda nega com "Parado pelo usuário via Escritório." | cosmético | **lead-backend** | `escritorio-hook-ctl/src/protocol.rs:26` (`DENY_REASON`); a hospedada e o rótulo da mensagem já dizem "via Abajur" |

Fora da lista porque não é defeito, é risco de verificação: o **controle** (mensagem, pausa e parada) das sessões externas do Claude Desktop não pôde ser verificado (o Abajur de produção segura o pipe). O caminho de observação está provado, inclusive em produção (veja USO-01). Roteiro do teste real no fim deste relatório.

## Delegações
| Sub | Frente | Resultado |
|---|---|---|
| qa-unit-integracao (QA-REV-USO.1) | Frente A (unidade 2x), B (hook de produção no contexto MSIX) e C (`specs/uso01`) | Parou sem relatório. Evidências em `docs/qa/evidencias/rev-uso-2026-10-29/{unit,uso01}/`, consolidadas aqui. C1 a C6 verdes 2x pelo sub e 2x por mim; C7 pulado (pipe) |
| qa-e2e-visual-a11y (QA-REV-USO.2) | `specs/uso/*`, ajustes de F2/F3/F4 e `hosted-script.ts` | Parou sem relatório nem rodada registrada. Rodei `specs/uso` eu mesmo (abaixo): 5 falhas na 1ª rodada, 4 da spec e 1 do produto (USO-15) |

Os relatórios `.1` e `.2` não existem e não foram escritos: este relatório os substitui.

## Ambiente e isolamento
- **Build testado:** `apps/desktop/dist` e `apps/web/out` de 2026-10-28 23:45, o mesmo código do instalador do `e09c29a`/`c4746af` (fato do `_comum`). Não rodei `pnpm build`, `verify`, `verify:build` nem `install`. O `launchApp()` não acusou build incoerente (checagem de CSP do `launch.ts`) em nenhuma rodada. As fontes estão sendo mudadas agora pelas frentes R29: o `verify:build` daria STALE por isso, e o resultado abaixo vale para o build das 23:45.
- **Abajur de produção ABERTO** a rodada toda (PIDs 6252, 16888, 21220, 23104, 25256, 28376, 28900 e 28728, conferidos às 02:32, 02:41 e 02:58). Por isso nada que abre o `escritorio-hook-ctl.exe` rodou: `@uso01 C7`, B4, F2, F2b e F3 ficam `NAO_VERIFICAVEL_AQUI (pipe do app de produção aberto)`.
- **Electron** só por `node scripts/electron-lock.mjs run --wait 3600 --owner r29-qa -- …`, um por vez, janela oculta (padrão do E2E), sandbox de `tests/e2e/helpers/sandbox.ts`, retries 0. Todo processo filho dos helpers novos tem `windowsHide: true` (conferido por grep em `uso01.ts`, `uso-hosted.ts`, `hosted-script.ts` e `real/uso01-msix-hook.ts`).
- **`~/.claude/settings.json` real:** intacto. O globalSetup/teardown da suíte compara tamanho e mtime e lança erro se mudar; todas as rodadas terminaram sem esse erro.
- **`%USERPROFILE%\.abajur` real, só nomes (PowerShell, fora do pacote):**
  - antes (02:32): `control\{ctl.key, ctl.key.sealed}`, `diag\{ctl.resolved.jsonl, observe.resolved.jsonl}` (de 00:10), `spool\2026-10-29\{5113c7d8…, 6992c77c…, e083dbe0…}.jsonl`;
  - depois (02:58): igual, menos o `5113c7d8…` (veja USO-01: o Abajur de produção o consumiu e apagou pela regra de 10 min ociosos, SR-048, às 02:42:43). Nenhum arquivo com id de sessão de teste, e nenhum `diag\observe.jsonl`/`ctl.jsonl`.
- **Sobras do sub da Frente B (não apaguei, lista para limpeza):** `%TEMP%\qa-rev-uso01-b1-XEOIW1`, `…-b2-m8VgSs`, `…-b3-mTi31Z`, `…-b1-z4ohfk`, `…-b2a-dh3GTl`, `…-b2b-wfXJSU`, `…-b3-aQZYSA`, e `C:\Users\igord\qa-rev-uso-25976` e `C:\Users\igord\qa-rev-uso-3168` (rodadas com `--keep`). Às 02:58 o PowerShell não achou mais nenhuma delas por nome (`Get-ChildItem -Filter qa-rev-uso*`): parecem já removidas.

## Tabela de vereditos
Legenda das evidências: `rN` = minhas rodadas de E2E (`docs/qa/evidencias/rev-uso-2026-10-29/r29-qa/rodadaN-*.log` e `rodadaN-resumo.json`, com as anotações); `unit r1/r2` = rodadas do sub (`…/unit/`); screenshots em `…/hospedada/` e `…/uso01/`.

| Item | Veredito | Evidência (teste/arquivo/comando) | Observação |
|---|---|---|---|
| USO-01 | **CORRIGIDO** na gravação e na leitura; controle `NAO_VERIFICAVEL_AQUI` | Frente B (`uso01/frente-b-rodada{1,2}.txt`): B1 no `%TEMP%` e no perfil, 4 linhas no `<home>\.abajur\spool`, saída 0, sem diagnóstico, 2x; B5 pelo PowerShell com o mesmo sha256, 2x; B2b reproduz o bug antigo (cópia privada) e agora deixa `spool-reparse` no `diag\observe.jsonl`, visível de fora; B3 `config-absent`. Frente C: `@uso01 C1`, `C2`, `C5` verdes em r1 e r4 (e 2x pelo sub). **Produção:** o spool real `C:\Users\igord\.abajur\spool\2026-10-29\` recebe as sessões do Claude Desktop (MSIX), e o `5113c7d8…` sumiu às 02:42:43, 10 min depois da última escrita: só o Abajur de produção apaga um arquivo de spool, e só depois de ingerir o arquivo inteiro (`engine.ts` `deleteTomb`, `committed === size`) | B4 e C7 (controle) não rodaram: pipe do app de produção. A sonda `msix_virtualisation_probe` (teste ignorado do Rust) não foi rodada; B2a/B2b cobrem a mesma regra com o exe de produção. B2a mostra que, quando a pasta real já existe antes do pacote tocá-la, a escrita de dentro do pacote vai direto para a real (sem cópia privada) |
| USO-02 | **PARCIAL** | r4: `uso-avisos` 1 (some ao responder), 3 (um aviso por sessão), 4 a 1280x800 e 1024x640 (nada cobre "Mandar" e "Começar"; hit test e clique sem dispensar), 5 (1º aviso com "loja", não "(sem projeto)"): verdes. `USO-02-*.png` | Faltam: o 2º pedido em < 60 s fica sem aviso (**USO-15**, `uso-avisos` 2 em `fixme`); a notificação do Windows ainda sai como "(sem projeto)" (anotação do 5b em r2 e r4: `(sem projeto) / O TechLead precisa de você: responder uma pergunta.`); o aviso da sessão aberta encolhe o console (**USO-14**) |
| USO-03 | **CORRIGIDO** | r1 e r4: `USO-03 1` (C13 com Fechar/Cancelar, Cancelar padrão, sessão continua; Fechar fecha), `2` (sem sessão fecha na hora), `3` (`app.quit()` não é segurado). `USO-03-1.png` | — |
| USO-04 | **CORRIGIDO** | r4: `USO-04` (linha do tempo `session_start, prompt, …`, com `/techlead <descrição>`; TechLead na lista sem "Visitante" e sem a faixa "não usa o /techlead"; cartão do Prédio com o título; Métricas com o principal "TechLead"). `uso01 C2` faz o mesmo para a sessão externa. `USO-04-{1,2,3}.png` | O título mostra o comando "/techlead " na frente (**C-19**). Na 1ª rodada a spec falhou por defeito dela (abaixo) |
| USO-05 | **CORRIGIDO** | r1 e r4: `USO-05 a` (Write na pasta com 3 botões, C1 "Regra: Edit(…)" com o alcance, 2º Write sem cartão; `.git/config`, `.claude/settings.json` e `.gitattributes` com 2 botões, mesmo com a regra), `b` (`ls -la src` com regra exata, mesmo comando sem cartão, `ls -la -R src` pede; `git status`, `npm run build`, `rm -rf dist` e `ls -la; whoami` com 2 botões), `c` (Read/Glob em `time-dev` e `skills` sem cartão). `USO-05-{1,2,3}.png` | `agents` continua pedindo, por desenho (`read-rules.ts`) |
| USO-06 | **PARCIAL** | r1 e r4: `USO-06`: o C4 diz "Hooks (rodam comandos): nenhum" e "Outras configurações: model → haiku"; um hook real continua "PreToolUse → echo pre-voo". `USO-06-{1,2}.png` | O formulário não mostra o `otherSettings` (anotação "formulário (model)": a caixa "Configurações do projeto" fica vazia). Pendência #3 já declarada pelo lead-backend |
| USO-07 | **CORRIGIDO** | r1 e r4: `USO-07` ("O TechLead está trabalhando · Lendo o pedido", "1 agente ativo"; some com o cartão e no fim). `USO-07-{1,2,3}.png` | A fala do meio do turno continua não aparecendo (L-09/C-10, limitação conhecida) |
| USO-08 | **CORRIGIDO** | F4 `:178` e `:206` com o CLI real embutido sem credencial (`r29-qa/f4-uso08.log`): faixa `AUTH_REQUIRED` em PT-BR, sem a bolha em inglês, sessão encerrada; em "Aceitar edições" também. Unidade: `host.uso.test.ts` (USO-08), `session-console.uso07-08.test.tsx` (unit r1/r2 verdes) | O F4 `:206` falhou na 1ª rodada só pela asserção de log (defeito da spec, corrigido) |
| USO-09 | **CORRIGIDO** | r3 e r4: `USO-09 + C-14` (Pausar no painel → aprovação de A chega ao roteiro e o pedido B NÃO vira cartão enquanto a contagem anda 2 s; Retomar → B aparece; Parar (C7) → B negado com "Parado pelo usuário via Abajur."). `USO-09-{1..4}.png` | Depois de ir ao Console e voltar, a contagem "libera sozinho em…" some do painel (**C-20**). O cartão negado pelo Parar diz "Expirou sem resposta" (**C-21**) |
| USO-10 | **CORRIGIDO** (o CLI real com login não foi verificado) | r4: `USO-10` (C2 pelo stub; cabeçalho "Aceitar edições", `getHostedSessionInfo.permissionMode` e `session_start.payload.host_session.permission_mode` = `acceptEdits`, nenhum `permission_mode_not_applied`). Unidade: `host.uso.test.ts` "the prompt is NOT pulled before the mode is applied" e o reaplicar quando o `init` diz outro modo (unit r1/r2) | O SDK de roteiro não modela o "forced to default" do CLI, e os códigos `info` do host não chegam ao log do main (por desenho, `hostLogger`), então a ordem só é provada na unidade. Sessão real com login é paga: fora |
| USO-11 | **CORRIGIDO** | r1 e r4: `USO-11` (8 aprovações pelo clique em 9,0 s, sem "Muitas ações em pouco tempo"). Unidade: limite 20/10 s (`limits-literal.test.ts`, `hosted-uso.test.ts`, unit r1/r2) | O 21º pelo canal (F4 passo 14) não rodou nesta consolidação |
| USO-12 | **CORRIGIDO** | r1 e r4: `@uso01 C3` (config antigo reescrito para o `.abajur`, chave migrada, `settings.json` com o mesmo sha) e `C4` (`escritorio-hook.json` apagado → o app regenera e o hook grava). Unidade: `hooks-after-update.e2e.test.ts`. **Produção:** o release do `e09c29a` foi instalado por cima às 00:10:26 e o app regenerou o `escritorio-hook.json` às 00:10:41 (fato do `_comum`) | — |
| USO-13 | **CORRIGIDO** (com o limite de desenho) | r1 e r4: `USO-13 + C-17` (fechar e reabrir no mesmo sandbox: "Respondido às…", "Aprovado uma vez às…", "Negado às…", "Plano aprovado às…", "Você mandou uma mensagem às…"). `USO-13-{1,2}.png` | Por desenho (trilha só com ids e hashes), a resposta e a mensagem aparecem sem o texto |
| C-11 | **CORRIGIDO** | r1 e r4: `C-11` (a 1024x640, `scrollWidth` 1008 = `clientWidth` 1008; "Mais ações da sessão" e "Parar sessão" inteiros na tela). `C-11-1.png` | Meia tela de 1920 continua impossível (`minWidth: 1024`, fora do escopo). O mesmo screenshot mostra o USO-14 |
| C-12 | **CORRIGIDO** | r2 e r4: `C-12` (a célula da duração vai de "menos de 1 min" para "1 min" com o último evento ainda no 1º minuto). `C-12-1.png` | Na 1ª rodada a spec falhou por defeito dela (regex) |
| C-13 | **CORRIGIDO** | r1 e r4: `C-13` ("Responder pergunta" no Prédio → console com o foco no título do pedido). `C-13-1.png` | — |
| C-14 | **PARCIAL** | Hospedada: "Parado pelo usuário via Abajur." (`USO-09 + C-14`, r3/r4). Rótulo da mensagem externa "via Abajur": `message-block.test.ts` (unit r1/r2) e F2 ajustado (só typecheck, não rodou: pipe) | A parada da sessão EXTERNA ainda diz "via Escritório" (`protocol.rs:26`; F3 mantém a expectativa antiga com comentário) |
| C-15 | **CORRIGIDO** | r1 e r4: `C-15` (anotação: linha "TechLead · precisa de você · Esperando sua permissão", painel "precisa de você", nunca "trabalhando · Rodando o build") | — |
| C-16 | **NAO_CORRIGIDO** | r1 e r4: `C-16` (o cartão diz "O agente cancelou este pedido." depois de o usuário clicar em Interromper). `C-16-1.png` | Fora do lote do lead-frontend; continua cosmético |
| C-17 | **CORRIGIDO** | r1 e r4: `USO-13 + C-17` (cabeçalho "Modo: Padrão…" na sessão encerrada, sem "Não deu para ler o modo…"). `USO-13-2.png` | — |
| C-18 | `NAO_VERIFICAVEL_AQUI` no E2E; unidade OK | `host.uso.test.ts` "C-18" (`tool_input` do Agent e `spawned_agent_id` no `tool_end`) e `uso-hosted.test.ts` (unit r1/r2 verdes) | O SDK de roteiro não cria subagente; o painel "Tarefa" do lead na hospedada fica para a sessão real |
| Cartão travado | **CORRIGIDO** | r1 e r4: 4 perguntas longas, plano de 120 itens e Bash destravam em até 1 s na tela; C1 cancelado volta a pendente e é respondido; depois, "Nada esperando você" e "ninguém precisa de você" no Prédio. `cartao-travado-{1,2}.png` | O travamento que sobra é o do aviso (USO-15) |

## Achados novos

### USO-15 — O 2º "precisa de você" da mesma sessão, em menos de 60 s, não avisa nem no app nem no Windows
- Severidade: ATRAPALHA alta (equivalência PROTOCOLO: ALTA)
- Área responsável: lead-backend
- Local: `apps/desktop/src/main/notifications/notifier.ts:331-340` (antirrepetição: chave `kind|subkind|sessão|agente` com `repeatMs` de 60 s) somado ao `notification-bridge.tsx`, que desde o `f11088e` tira o aviso quando a sessão fica sem pedido.
- Reprodução: `node scripts/electron-lock.mjs run --owner <id> -- pnpm --filter @escritorio/e2e exec playwright test specs/uso/uso-avisos.spec.ts` com `USO-02 2` e `USO-15` trocados de `test.fixme` para `test`.
  1. Uma sessão hospedada pede o Bash A; aparece o aviso (ou a notificação do Windows, com a janela sem foco).
  2. O usuário aprova A; o aviso some, como pede o USO-02.
  3. Em seguida (o roteiro tem 3 s de pausa, mais que o agrupamento de 2 s), a sessão pede o Bash B.
- Esperado × obtido: um aviso para B (no app, ou no Windows se a janela estiver sem foco) × nada. No app, `noticeToasts` = 0 com "Pendências (1)" e "1 sessão precisa de você" no topo. No Windows, 1 notificação só para os 2 pedidos.
- Evidência: `r29-qa/rodada1-uso-uso01.log` e `rodada2-correcoes.log` (`USO-02 2`: esperado 1 aviso, recebido 0); `rodada3-resumo.json` (`USO-15`: anotações `[{"title":"(sem projeto)","body":"O TechLead precisa de você: uma permissão."}]` e `avisos no app: 0`); `hospedada/USO-15-1.png`.
- Correção sugerida: para `needs_you`, deixar só o agrupamento de 2 s e zerar a antirrepetição da sessão quando os pedidos pendentes dela vão a zero (resolvido, negado, expirado). Um pedido novo depois de uma resposta é um episódio novo. Manter os 60 s e o limite de 6 por minuto para os outros tipos.

### USO-14 — O aviso "precisa de você" da sessão aberta na tela entra no layout e encolhe o console
- Severidade: ATRAPALHA média (equivalência PROTOCOLO: MEDIA)
- Área responsável: lead-frontend
- Local: `apps/web/src/components/feedback/toast.tsx` (`ToastDock` no `AppShell`) e `notification-bridge.tsx`.
- Reprodução: abrir uma sessão hospedada com um pedido pendente e ficar no Console dela; reduzir a janela para 1024x640 (o mínimo). É o `C-11` de `specs/uso/uso-historico.spec.ts`.
- Esperado × obtido: o cartão pendente visível e respondível × o dock ocupa cerca de 140 px acima das abas. Medido nos screenshots, com as duas faixas do ambiente: a 1024x640 a conversa fica com cerca de 40 px de altura e só mostra a faixa "Entrada do Bash · TechLead" (`hospedada/C-11-1.png`); a 1280x800, cerca de 210 px (`USO-02-4a.png`). Sem as faixas do ambiente, sobram uns 90 px a mais. O aviso repete o que o cartão, logo abaixo, já mostra.
- Evidência: `hospedada/C-11-1.png`, `USO-02-4a.png`, `USO-02-5b.png`.
- Correção sugerida: não mostrar o aviso "precisa de você" da sessão cujo console está aberto e com foco (sugestão original do USO-02) e/ou um dock compacto de uma linha, recolhível. Sem voltar a cobrir os botões.

### C-19 (cosmético) — O título da sessão mostra o comando: "/techlead Uma landing page…"
- Severidade: cosmético (BAIXA) | Área: lead-frontend
- Local: cartão do Prédio, trilha do topo, Histórico e nomes acessíveis (hospedada e externa: `USO-04-2.png`, `uso01/c2-predio-sessao.png`).
- Esperado × obtido: "Uma landing page para a loja…" × "/techlead Uma landing page para a loja…".
- Correção sugerida: tirar o prefixo `/techlead ` (e outros comandos conhecidos) só na exibição; o evento `prompt` continua como está.

### C-20 (cosmético) — A contagem "Pausado · libera sozinho em…" some do painel depois de trocar de aba
- Severidade: cosmético (BAIXA) | Área: lead-frontend
- Local: painel do agente (`agent-panel.tsx`) de uma sessão hospedada.
- Reprodução: Pausar o TechLead no painel, ir à aba Console, voltar à aba Escritório e abrir o painel.
- Esperado × obtido: a contagem continua × o estado diz "pausado · há N s" e há o botão Retomar, mas o `role=timer` some (anotação `C-20 … : 0` em r3 e r4). O usuário perde quando a pausa acaba.
- Evidência: `hospedada/C-20-1.png`, `r29-qa/rodada4-resumo.json`.

### C-21 (cosmético) — O cartão negado pelo "Parar" diz "Expirou sem resposta"
- Severidade: cosmético (BAIXA) | Área: lead-frontend (com lead-backend, se o motivo não chegar ao app)
- Local: console, cartão do pedido pendente quando o usuário para o agente (C7).
- Esperado × obtido: algo como "Você parou o agente; este pedido foi negado." × "Expirou sem resposta. O agente recebeu uma negação." (anotação "cartão B depois de parar", r3/r4). É da família do C-16.

## Situação das specs novas
Rodadas minhas (todas com o app de produção aberto):
| Rodada | Escopo | Resultado |
|---|---|---|
| r1 (02:33-02:39) | `specs/uso` + `specs/uso01`, 33 testes | 27 passaram, 5 falharam, 1 pulado (C7), 6,0 min |
| r2 (02:41-02:43) | os 5 que falharam + `USO-02 5b` + `USO-15` novo | 3 passaram (USO-10, C-12, 5b), 4 falharam |
| r3 (02:46) | `USO-15`, `USO-04`, `USO-09` | USO-09 passou; USO-15 falhou (produto, USO-15); USO-04 falhou (spec, Métricas) |
| r4 (02:48-02:52) | `specs/uso` + `specs/uso01` completos, 34 testes | **31 passaram, 0 falhou, 3 pulados** (2 `fixme` do USO-15 e C7), 4,8 min |
| F4 (02:54-02:55) | `f4 :178` e `:206` | :178 passou; :206 falhou na asserção de log (spec); corrigido, passou |

Falhas da r1 e o que eram:
| Teste | Classe | O que era e o que mudei |
|---|---|---|
| `USO-02 2` | **produto** | USO-15. Virou `test.fixme` com anotação apontando o achado |
| `USO-04` | spec | `filter({ has: sessionCardLink(...) })`: o locator começa na região e não casa dentro do artigo; o título também tem o "/techlead " (C-19). E a tabela de Métricas se chama "Tokens por área em tabela" (não existe "Duração por agente em tabela") |
| `USO-09 + C-14` | spec (revelou o C-20) | A spec voltava ao painel e lia a contagem, que some depois de trocar de aba. Agora aprova A pelo mesmo canal do botão (`answerPermission`, com o vínculo do pedido) sem sair do painel e registra o C-20 à parte |
| `USO-10` | spec | Esperava `permission_mode_applied` no log do main, mas o `hostLogger` (`main/ipc/runtime.ts:215`) descarta `info` por desenho. Agora anota e só exige que não haja `permission_mode_not_applied` |
| `C-12` | spec | `\b1 min\b` no texto da linha inteira ("Hospedada1 min" não tem fronteira antes do "1"). Agora lê a célula da duração |

`fixme` que ficam: `uso-avisos` "USO-02 2" e "USO-15", os dois por causa do USO-15 (com anotação). `@uso01 C7` pula sozinho enquanto o pipe for do app de produção (guarda escrita antes de ligar o cliente).

Arquivos alterados por mim (todos em `tests/e2e/**`):
- `specs/uso/uso-hospedada.spec.ts`: USO-04, USO-09 (+C-20), USO-10 e C-12, como na tabela acima.
- `specs/uso/uso-avisos.spec.ts`: `USO-02 2` em `fixme` e o teste novo `USO-15` (`fixme`).
- `specs/flows/f4-novo-projeto-hospedado.spec.ts:206`: a mesma correção da asserção de log do USO-10.
- `lint`, `typecheck` e `prettier --check` do e2e limpos depois da última mudança.

Não verificado nesta consolidação: o resto das mudanças do sub em `specs/flows/f4` (passos 8 a 17), `f2`/`f3` (pipe) e `helpers/hosted-script.ts` (`dismissNotices` saiu do `startHostedSession`), que não rodaram. Recomendo rodar o F4 inteiro na próxima janela de testes. O screenshot `hospedada/USO-02-6.png` foi tirado antes do console renderizar (só a faixa e o aviso); a asserção do teste está no aviso e vale.

## Testes de unidade: falhas de tempo (ambiente × regressão)
Rodadas cheias do sub (`unit/r1-*.log`, `r2-*.log`), sem mudança de código entre elas:
| Suíte | r1 | r2 |
|---|---|---|
| desktop | 2.721 passaram, 2 falharam, 2 pulados | igual |
| web | 1.150 passaram, 1 falhou, 1 pulado | 1.148 passaram, 3 falharam, 1 pulado |
| contracts | 593 passaram | igual |
| hooks (TS) | 354 passaram | igual |
| hooks (Rust) | 142 passaram, 3 ignorados | igual |
| typecheck (4 pacotes), lint desktop/web, lint/typecheck do e2e | limpos | — |

Reexecutei cada teste de tempo **sozinho**, um por vez, `--maxWorkers=1`, sem Electron rodando (`r29-qa/tempo-*.log`):
| Teste | Na rodada cheia | Sozinho (agora) | Classe |
|---|---|---|---|
| desktop `worker.test.ts` RNF-02 (append → `onIngested`, p95 ≤ 1 s) | p95 2.305 / 1.115 ms; 1.649 na reexecução de 00:38 (2 arquivos, com Electron e hooks rodando ao lado) | **p95 207 ms e 123 ms** (2 vezes; exe p95 107/118 ms) | **ambiente** |
| desktop `runtime.e2e.test.ts` RNF-02 (append → `onEvents`) | p95 1.124 / 2.619 ms | **p95 190 ms** (exe 97 ms) | **ambiente** |
| web `perf.test.ts` RNF-05 (abre em ≤ 2 s) | 2.016 ms (r2) | passou | **ambiente** |
| web `store.test.ts` seek | timeout de 5 s (r1 e r2) | passou (3 testes em 4,7 s) | **ambiente** |
| web `preload.integration` "useIpcQuery… end to end" | falhou em r2 | passou | **ambiente** |

Por que não é regressão:
- Os números sozinhos estão na faixa histórica: RNF-02 com p95 de 111 ms no O2-BE-03c e 607 ms sozinho no O3-CORR-3, que também falhou sob carga (1.749 ms).
- O mesmo RNF-02 já falhava sob carga antes das correções de uso, por exemplo no `338eb0c` (p95 2.795 ms, `docs/seguranca/evidencias/2026-10-28/gate-o3-se-02/…/desktop-vitest-338eb0c.txt`). O `f112703` mexeu no `engine.ts` (várias raízes de spool), e o número sozinho não piorou.
- Nenhum dos commits revistos tocou `apps/web/src/lib/scene` nem `lib/ipc`.
- As rodadas r1/r2 rodaram junto com a Frente B (00:31 e 00:33), o E2E do outro sub, o Abajur de produção e o Claude Desktop.
- Os 5 já estão em `docs/qa/auditoria-o3/fragilidade.md` como testes de tempo frágeis. Sugestão (lead-qa, sem urgência): marcar os de tempo para rodar em série, ou dar timeout próprio ao seek.

Aviso para as frentes R29, não do build revisto: rodando agora, `preload.integration.test.tsx` "calls every invoke method…" falha porque o `packages/contracts/src/ipc.ts` da árvore de trabalho ganhou `resumeSession` (mudança em andamento) sem o caso no teste. Quem adiciona o método precisa completar o teste.

## Roteiro do teste real (Claude Desktop + hooks reais), para quando o Abajur de produção puder ser usado
1. Abajur instalado (`e09c29a` ou mais novo), hooks instalados por Configurações → Hooks, que deve mostrar "gravando".
2. No Claude Desktop (aba Code), começar uma sessão `/techlead <pedido curto>` numa pasta de teste.
3. No Abajur: a sessão aparece no Prédio em poucos segundos, com o título do pedido; o TechLead fica na mesa dele, sem "Visitante".
4. Mandar uma mensagem a um lead pelo painel: "Na fila" e depois "Entregue", e o agente a recebe no próximo passo.
5. Pausar um lead: ele segura o próximo passo; Retomar libera. Parar: o agente recebe a negação (hoje ainda "via Escritório", C-14).
6. Com a janela do Abajur sem foco, deixar o TechLead pedir 2 permissões seguidas: hoje só a 1ª avisa (USO-15).
7. Conferir que `%USERPROFILE%\.abajur\diag` não ganhou `observe.jsonl` nem `ctl.jsonl`.

## Pendências, riscos e dependências de outras áreas
- lead-backend: USO-15 (notifier), "(sem projeto)" da notificação do Windows (USO-02) e `DENY_REASON` do cliente Rust (C-14).
- lead-frontend: USO-14 (dock), `otherSettings` no formulário (USO-06), C-16, C-19, C-20 e C-21.
- lead-qa: rodar F2/F2b/F3 e `@uso01 C7` quando o pipe estiver livre; rodar o F4 inteiro com as mudanças do sub; o roteiro acima com o Claude Desktop real.
- Nada commitado (`git add`/`commit`/`push` não feitos). Nenhum arquivo de produto alterado por mim.
