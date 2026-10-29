# Tarefa QA-REV-USO.2 — E2E das correções nas sessões hospedadas, console e avisos, e manutenção da suíte E2E
Para: qa-e2e-visual-a11y | De: lead-qa | Onda: pós-O4 (bugs de uso) | Tipo: REVISAO

## Contexto
- O Abajur é um app desktop (Electron + Next) que mostra e controla o time de agentes do Claude Code (`docs/techlead/PLANO.md`).
- Pelo app, o usuário abre uma **sessão hospedada**: "Novo projeto" → "Começar com o TechLead", e o host roda o Agent SDK. O console mostra perguntas, plano e cartões de permissão.
- Na madrugada de 2026-10-28, o QA achou bugs de uso (`docs/qa/bugs-uso-2026-10-28.md`). Os commits `f11088e`, `f112703`, `4aa9f85` e `e09c29a` os corrigiram.
- Esta tarefa reverifica, no app real (build do HEAD, Playwright for Electron, janela oculta, SDK de roteiro), os itens das sessões hospedadas, do console e dos avisos. Ela também deixa a suíte E2E verde com o comportamento novo.
- O outro sub (qa-unit-integracao) cuida do USO-01/USO-12 (hooks e spool) e da auditoria de unidade. Os specs dele ficam em `tests/e2e/specs/uso01/`, com títulos que começam com `@uso01`.
- **Leia primeiro `docs/techlead/tarefas/QA-REV-USO._comum.md`.**

## Objetivo
Dar a cada item do seu escopo um veredito com evidência de E2E (teste verde 2× e screenshot) e deixar a suíte E2E inteira verde 2× seguidas, sem afrouxar nada.

## Entregáveis
1. **Rodada de base:**
   - **Antes, leia o item 3.** Com o app de produção aberto, exclua os specs de controle (`f2-*`, `f2b-*`, `f3-*`).
   - comando: `node scripts/electron-lock.mjs run --wait 3600 --owner qa-rev-uso-2 -- pnpm --filter @escritorio/e2e exec playwright test --grep-invert @uso01 <lista de specs sem f2/f2b/f3>`, a partir de `C:\Users\igord\Desktop\AGENTES\escritorio`, pelo Bash;
   - classifique cada falha em:
     - (a) mudança intencional de comportamento, que leva a atualizar o teste para o comportamento novo, citando o item e o commit;
     - (b) regressão, que vira achado;
     - (c) defeito do teste.
   - Já se sabe de alguns casos (a); confirme cada um:
     - `specs/flows/f4-novo-projeto-hospedado.spec.ts:177-201`: sem login o app não mostra mais "Not logged in". Agora mostra a faixa em PT-BR "Você não está conectado ao Claude Code…" (USO-08, `AUTH_REQUIRED`). A sessão termina e o compositor fica desabilitado. **Ajuste esse teste** para esperar a faixa, a ausência da bolha em inglês e a sessão encerrada.
     - `specs/flows/f2-mensagem-agente-externo.spec.ts:120`: o rótulo passou a ser "Mensagem do usuário via Abajur" (C-14).
     - O F4 passo 11/12 (`:481`, `:538`): desde o `4aa9f85`/`e09c29a`, a regra de sessão de Bash/PowerShell só vale para leitura pura da allowlist, com allowlist de opções e comando exato. `npm …`, `git …` e comando com opção fora da lista não têm mais "Aprovar para esta sessão". Use um comando da allowlist (ex.: `ls -la src`) onde o teste precisa do botão. Prove também que um comando fora dela (ex.: `npm run build` e `git status`) tem só 2 botões.
     - O F4 passo 12b (`:653`, "Write sem regra tem só 2 botões"): agora o Write dentro da pasta da sessão oferece "Aprovar para esta sessão" com a regra `Edit(<pasta>/**)`. Write fora da pasta ou em `.git/`, `.claude/` ou `.gitattributes` continua com 2 botões.
     - O F4 passo 14 (`:981-1017`): o limite agora é **20 respostas a cada 10 s** por sessão (USO-11).
     - Os `test.fixme` de QA-230, QA-232 e QA-235 (`:309`, `:345`, `:1238`):
       - o QA-235 é o USO-13 (histórico ao reabrir);
       - o QA-232 é o "(sem projeto)" do aviso (USO-02, parte do app web);
       - o QA-230 foi tratado no `9080e9d`.
       - Rode cada um trocando `fixme` por `test` localmente. Se passar, deixe como `test`. Se não passar, mantenha o `fixme` com a anotação atualizada e o achado.
     - `helpers/hosted-script.ts:305` (`dismissNotices`): depois do USO-02, os avisos entram no layout e não cobrem botões. Remova o contorno onde ele só existia por isso. O teste do USO-02 tem de provar que não precisa dele.
   - O `f3-pausar-retomar-parar.spec.ts:210` espera "Parado pelo usuário via Escritório." no cliente Rust das sessões externas. Isso **não** foi trocado (pendência do lead-backend #1). Mantenha o teste e registre o C-14 como PARCIAL.
2. **Spec novo `tests/e2e/specs/uso/uso-hospedada.spec.ts`** (pode ser mais de um arquivo em `specs/uso/`). Um teste por item, com o SDK de roteiro (`tests/e2e/helpers/hosted-script.ts`; os tipos de passo estão em `apps/desktop/src/session-host/worker/scripted-sdk.ts`). Cada teste guarda um screenshot do estado final provado em `docs/qa/evidencias/rev-uso-2026-10-29/hospedada/<item>-<n>.png`. Itens:
   - **USO-02, os avisos "precisa de você":**
     1. responder o cartão faz o aviso daquela sessão sumir;
     2. 3 pedidos seguidos da mesma sessão dão 1 aviso só;
     3. o aviso de uma sessão não some ao responder outra;
     4. a 1280×800 e a 1024×640 (use `helpers/window.ts` ou `setSize` no main), nenhum aviso cobre "Começar com o TechLead" nem o "Mandar" do compositor: os bounding boxes não se cruzam e o clique funciona sem dispensar nada;
     5. o primeiro aviso, que chega antes de 1 s, mostra o nome da pasta e não "(sem projeto)".
     - A notificação do Windows ainda sai com "(sem projeto)" (o main não mudou). Confira pela captura das notificações, se o helper existir, e registre.
   - **USO-03, fechar no X com sessão em andamento:**
     - `BrowserWindow.close()` na janela principal (o mesmo caminho do X), com uma sessão hospedada `running`, abre o diálogo C13 (stub em `helpers/dialogs.ts`): "Há uma sessão em andamento. Fechar vai encerrá-la.", com Fechar e Cancelar, Cancelar como padrão;
     - Cancelar mantém o app e a sessão; Fechar fecha;
     - sem sessão, fecha na hora;
     - `app.quit()` não é segurado.
   - **USO-04, o TechLead na sessão hospedada:**
     - na aba Escritório, o agente principal fica na mesa do TechLead, sem o selo "Visitante" e sem a faixa "Esta sessão não usa o /techlead";
     - o título do cartão no Prédio vem da descrição;
     - Métricas chamam o principal de TechLead;
     - a linha do tempo da sessão (IPC `getSessionTimeline`, se exposto, ou o banco) tem o evento `prompt` logo depois do `session_start`.
   - **USO-05, permissões que deixam usar:**
     - Write dentro da pasta com 3 botões → "Aprovar para esta sessão" → o diálogo C1 com o texto da regra de pasta (veja `apps/desktop/src/main/ipc/texts.ts`, `c1AllowSession`) → o 2º Write na pasta **não** pede cartão;
     - Write em `.git/config`, `.claude/settings.json` e `.gitattributes` continua pedindo, com 2 botões;
     - `ls -la src` → regra de comando exato → o mesmo comando não pede de novo, mas `ls -la -R src` pede;
     - `git status`, `npm run build`, `rm -rf dist` e `ls -la; whoami` têm 2 botões;
     - **sem pedidos de Read do time**: Read/Glob em `~/.claude/time-dev/**`, `~/.claude/skills/**` e `~/.claude/agents/**` do **sandbox** não geram cartão, como no passo 12b.
   - **USO-06, o pré-voo:** a pasta com `.claude/settings.json` = `{"model":"haiku"}` não aparece mais como "Hooks (rodam comandos)".
     - O diálogo C4 (stub) diz "Outras configurações: model → haiku" e "Hooks (rodam comandos): nenhum".
     - Registre o que o formulário mostra. O backend diz que o `preflight-panel.tsx` ainda não mostra `otherSettings`: confirme e classifique PARCIAL se for o caso.
     - Um hook de verdade (`hooks` com `command`) continua como "rodam comandos".
   - **USO-07, o indicador de trabalho:**
     - durante um turno sem cartão pendente (roteiro com `text` e `pause`), o console mostra a linha "O TechLead está trabalhando…";
     - a coluna "Sessão" conta 1 agente ativo;
     - a linha some quando chega um cartão e quando a sessão termina.
   - **USO-08:** coberto pelo ajuste do F4 `:177` acima.
     - Acrescente, se der, a mesma sessão sem login em "Aceitar edições", confirmando o diálogo de modo pelo stub. O CLI real sem credencial não faz chamada paga.
     - Registre no main log os códigos do host sobre o modo (`permission_mode_*`/`cli_permission_mode_forced`). Isso dá uma evidência do USO-10 com o CLI real.
   - **USO-09, pausar a hospedada:**
     - painel do agente principal → Pausar → o próximo passo do roteiro (um `permission`) **não** vira cartão enquanto pausado;
     - Retomar → o cartão aparece;
     - Parar o agente principal (C7 pelo stub) interrompe a sessão.
     - Use o texto "pausado · libera sozinho em …" como evidência visual.
   - **USO-10, o modo inicial:**
     - começar em "Aceitar edições" (com o diálogo de confirmação pelo stub): o `system/init` do roteiro e o cabeçalho dizem `acceptEdits`/"Aceitar edições";
     - o host chamou `setPermissionMode` antes do primeiro prompt (pela ordem dos eventos ou pelo log);
     - se o SDK de roteiro modela o acceptEdits para Write, o Write na pasta passa sem cartão. Leia o `scripted-sdk.ts` e diga o que ele modela.
   - **USO-11, a rajada de aprovações:** 8 cartões aprovados pelo clique, assim que cada um destrava (~1 a 1,6 s), sem "Muitas ações em pouco tempo". O 21º em 10 s pelo canal do passo 14 dá `RATE_LIMITED`.
   - **USO-13 e C-17, o histórico ao reabrir:**
     1. sessão com 1 pergunta respondida, 2 permissões (uma aprovada, uma negada), plano aprovado e 1 mensagem do compositor;
     2. feche o app (`app.close()`) e reabra no mesmo sandbox (veja F4 passo 17 e a opção `sandbox` do `launchApp`);
     3. a aba Console mostra os cartões resolvidos ("Respondido às…", "Aprovado uma vez às…", "Negado às…", "Plano aprovado às…") e "Você mandou uma mensagem às…";
     4. o cabeçalho mostra o modo da sessão encerrada, e não "Não deu para ler o modo…".
   - **C-11:** a 1024×640, sem rolagem horizontal (`scrollWidth <= clientWidth` do documento), com o "…" do topo e "Parar sessão" visíveis.
   - **C-12:** no Histórico, a duração de uma hospedada viva cresce com o tempo, e não conta só até o último evento. Use o relógio do app se houver gancho; senão, compare duas leituras com espera por estado.
   - **C-13:** "Responder pergunta" no cartão do Prédio abre o console com o foco no título do pedido pendente (`document.activeElement`).
   - **C-14:** na hospedada, parar mostra "Parado pelo usuário via Abajur.". Na externa, F2 com "via Abajur" e F3 ainda com "via Escritório" (PARCIAL).
   - **C-15:** reproduza o achado original ("trabalhando · Rodando o build" com o cartão pendente) e dê o veredito.
   - **C-16:** "Interromper" com pergunta pendente → o texto do cartão. Não foi corrigido segundo os relatórios: confirme.
   - **C-18:** o SDK de roteiro não cria subagentes. Marque `NAO_VERIFICAVEL_AQUI` no E2E, a menos que ache um jeito pelo roteiro. A unidade fica com o outro sub.
   - **Cartão travado** (a prioridade do techlead):
     - nenhum cartão fica preso: todo cartão destrava em ≤ 1 s depois de visível a 50 %, inclusive o cartão longo de 4 perguntas e o plano longo;
     - depois de "Aprovar para esta sessão" → cancelar o C1, o cartão volta a pendente e pode ser respondido;
     - depois de responder, o cartão sai de pendente na tela e no Prédio ("ninguém precisa de você").
3. **O app de produção do usuário está aberto e segura o pipe de controle** (veja o `_comum.md`). Enquanto `Get-Process | ? Path -like '*\Programs\Abajur\*'` achar processo:
   - **não rode** `specs/flows/f2-mensagem-agente-externo.spec.ts`, `f2b-mensagem-nao-confirmada.spec.ts`, `f3-pausar-retomar-parar.spec.ts` nem nenhum teste que abra o `escritorio-hook-ctl.exe`. O cliente do sandbox iria ao pipe REAL do usuário. Rode o resto passando a lista de specs, ou com `--grep-invert`;
   - faça só a atualização de texto do F2 (`:120`, C-14) e confira por leitura que compila (typecheck). Registre F2/F2b/F3 como `NAO_VERIFICAVEL_AQUI (pipe do app de produção aberto)`, a menos que o app seja fechado durante a tarefa. Nesse caso, rode-os 2 vezes;
   - já se sabe que `specs/flows/nav-links.spec.ts:58` e `specs/visual/screens.visual.spec.ts:259` esperam `waitForRuntime(page, { control: true })`, então falham por ambiente;
   - todo app de teste mostra a faixa global "O controle das sessões externas está fora do ar…" e tem `controlServer: 'down'`. Falha causada SÓ por essa faixa (regressão visual, layout, contagem de faixas, `waitForRuntime({ control: true })`) é do ambiente. Classifique como (c'), mostre a evidência (diff, `logs\control.jsonl` do sandbox com `pipe-in-use`) e não mude o teste nem a baseline para escondê-la;
   - para os seus testes novos que dependem de layout (USO-02 e C-11), prove o critério com a faixa presente. Se der, prove também sem ela, no caso de o app de produção fechar.
4. **Suíte verde 2× seguidas** (sem o `@uso01`, que é do outro sub, e sem os specs de controle enquanto o app de produção estiver aberto). Os specs visuais entram:
   - se uma baseline mudar por causa de uma correção (ex.: `ToastDock` ou `min-width`), **não** atualize. Mostre o diff e registre: o lead-qa decide;
   - lint e typecheck do e2e limpos.
5. **Relatório** `docs/techlead/relatorios/QA-REV-USO.2-qa-e2e-visual-a11y.md`, com:
   - a tabela de vereditos;
   - a lista de testes alterados, com o motivo (item e commit) de cada um;
   - as falhas da rodada de base e a classificação de cada uma;
   - os achados.

## Critérios de aceite (verificáveis)
- [ ] O F4 `:177` espera a faixa `AUTH_REQUIRED` em PT-BR e a sessão encerrada, e passa.
- [ ] Todo teste alterado cita no comentário o item ou commit que mudou o comportamento. Nenhum limite foi afrouxado e nenhum `fixme`/`skip` novo existe sem achado.
- [ ] O `specs/uso/*.spec.ts` cobre os itens acima, com um screenshot por item em `docs/qa/evidencias/rev-uso-2026-10-29/hospedada/`.
- [ ] A suíte (`--grep-invert @uso01`, sem os specs de controle se o app de produção estiver aberto) ficou verde **2 vezes seguidas**, com o resumo das 2 rodadas no relatório: total, passou, falhou, pulado, fixme e tempo. As falhas de ambiente (c') estão separadas e com evidência. O lint e o typecheck do e2e estão limpos.
- [ ] Nenhum processo seu se conectou ao pipe do app de produção. Nenhum arquivo novo no `.abajur` real tem o id de uma sessão dos seus testes: no fim, liste só os nomes pelo PowerShell.
- [ ] Nenhum arquivo de produto foi alterado. Nenhuma baseline visual foi atualizada sem o lead-qa.

## Escopo de arquivos
- **Pode criar ou alterar:**
  - `tests/e2e/specs/flows/**`, `tests/e2e/specs/security/**`, `tests/e2e/specs/a11y/**`, `tests/e2e/specs/uso/**`, `tests/e2e/specs/smoke.spec.ts` e `tests/e2e/specs/zz-isolation-guard.spec.ts`;
  - `tests/e2e/helpers/**`, menos `helpers/uso01.ts`, que é do outro sub;
  - `tests/e2e/README.md`;
  - `docs/qa/evidencias/rev-uso-2026-10-29/hospedada/**`;
  - `docs/techlead/relatorios/QA-REV-USO.2-qa-e2e-visual-a11y.md`.
- **Não pode alterar:**
  - `tests/e2e/specs/uso01/**`, `tests/e2e/real/uso01-*.ts` e `tests/e2e/helpers/uso01.ts`, que são do outro sub;
  - as baselines em `specs/visual/**-snapshots`;
  - `apps/**`, `packages/**`, `scripts/**`, `docs/qa/bugs-uso-2026-10-28.md` e `docs/contratos/**`.
- Ao mudar um helper que o outro sub usa (`hooks-bin.ts`, `ctl.ts`, `dialogs.ts`, `sandbox.ts`, `fixtures.ts`, `launch.ts`), mantenha a assinatura compatível.

## Entradas
- `docs/qa/bugs-uso-2026-10-28.md`, com o esperado e o obtido de cada item.
- Relatórios das correções:
  - `docs/techlead/relatorios/USO-03-06-lead-backend.md`, que tem o que mudou por item, os textos C1/C4/C13 e os comandos do host;
  - `USO-05-CORR-lead-backend.md`, `USO-05-CORR-2-lead-backend.md` e `SEC-REV-USO05-lead-seguranca.md`, com as regras atuais de Bash/PowerShell/Edit;
  - `USO-02-lead-frontend.md` e `USO-07-08-lead-frontend.md`.
- Código, só leitura:
  - `apps/desktop/src/session-host/{command-rules,edit-rules}.ts` e `worker/{host,interactions,tool-gate,scripted-sdk}.ts`;
  - `apps/desktop/src/main/{close-guard.ts,ipc/texts.ts,ipc/handlers-hosted.ts,ipc/handlers-control.ts}`;
  - `apps/web/src/components/{console,feedback,new-project,building}/**`.
- Helpers e specs: `tests/e2e/**`, em especial `helpers/hosted-script.ts`, `helpers/dialogs.ts` e `specs/flows/f4-novo-projeto-hospedado.spec.ts`.
- Textos para o usuário: `apps/web/src/lib/i18n/*.ts`. Use os textos de lá nas asserções, e não invente.

## Restrições
- Todas as do `QA-REV-USO._comum.md`: Electron só pela trava, janela oculta, SDK de roteiro ou CLI real **sem credencial**, nada de build/install/commit e nada fora do sandbox.
- Seletores por role, label e texto acessível. Nada de `waitForTimeout`, nada de `force: true` e retries 0.
- Ao converter um `fixme` em `test`, rode o teste sozinho 2 vezes antes.
- Modelo: opus.

## Fora de escopo
- USO-01 e USO-12 (hooks, spool, migração, LocalCache), auditoria de unidade e `specs/uso01/`: são do qa-unit-integracao.
- Sessão real com login: é paga e está proibida. Corrigir produto. Atualizar baselines visuais.

## Entrega
Relatório completo em `docs/techlead/relatorios/QA-REV-USO.2-qa-e2e-visual-a11y.md`. Retorne o resumo no formato do PROTOCOLO §6 (subagente → lead), com até 40 linhas.
