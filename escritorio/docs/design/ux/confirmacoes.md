# Confirmações nativas do Windows (REC-13, SR-076)

| Versão | Data | Autor |
|---|---|---|
| 1.0 | 2026-10-27 | design-ux-ui (O0-DS-01.3) |

## 1. Quando é nativo e quando é cartão

- **Diálogo nativo** = `dialog.showMessageBox` aberto pelo **processo principal**, fora da página do app. É a
  confirmação das **ações críticas**: um XSS no renderer não consegue clicar nele (IP-04). O renderer só chama o método
  (`stopAgent`, `installHooks`…); o main monta o texto e abre o diálogo; **Cancelar não é erro** (`outcome: "cancelled"`).
- **Cartões do app** continuam para os pedidos comuns: aprovar uma vez um `Bash`, `Edit` ou `Write`, responder
  perguntas, aprovar o plano (`console-sessao.md`), com a trava de 700 ms e o vínculo `requestId` + hash.
- Ações sem confirmação: mandar mensagem, pausar, retomar.

## 2. Regras para todos os diálogos

| Regra | Valor |
|---|---|
| Janela | Modal, presa à janela do app (`showMessageBox(win, …)`); título da janela = "{app}" |
| Tipo | `warning` nas ações destrutivas (C6, C7, C8, C9, C12); `question` nas demais |
| Mensagem (`message`) | O efeito concreto, em pergunta curta (guia §3: o efeito no título) |
| Detalhe (`detail`) | O que muda, o que não muda e o que não dá para desfazer; listas com "•", "+" e "−" |
| Botões | **[verbo da ação]** e **[Cancelar]**, nessa ordem (convenção do Windows: confirmar à esquerda, cancelar à direita); `noLink: true` |
| Padrão | **Cancelar** (`defaultId` e `cancelId` = Cancelar): `Enter` e `Esc` cancelam |
| "Não perguntar de novo" | **Nunca** (sem `checkboxLabel`) |
| Texto | Montado pelo main a partir de modelos fixos (esta tabela); só campos estruturais entram: nome do projeto, rótulo e nome técnico do agente, ferramenta, regra montada pelo main, caminho, contagens. Partes dinâmicas passam pela mesma limpeza dos balões (controles, bidi e largura zero viram `⟨U+…⟩`), nomes até 60 caracteres e caminhos até 80 (corte no meio com "…"), listas até 10 itens + "e mais N" |
| Antes | O botão que disparou mostra "Confirmando no Windows…" e fica desabilitado; o resto da tela continua utilizável |
| Depois | Confirmado: o app mostra o resultado (toast/estado). Cancelado: nada muda e o foco volta ao botão que disparou |
| Trilha | O main registra a ação com `confirmation: "native_dialog"` (RF-21) |

## 3. Catálogo

### C1 — Aprovar para a sessão (`answerPermission`, `decision: "allow_session"`)

| Campo | Texto |
|---|---|
| Momento | Clique em **Aprovar para a sessão** num cartão de permissão destravado |
| Tipo | `question` |
| Mensagem | Aprovar `{ferramenta}` para o resto da sessão? |
| Detalhe | Regra: {regra}<br>Enquanto a sessão de "{projeto}" estiver aberta, chamadas que batem com essa regra rodam sem perguntar. A regra não fica salva no projeto nem nas suas configurações. |
| Botões | **Aprovar para a sessão** · Cancelar |
| Antes | Cartão: os três botões desabilitados, "Confirmando no Windows…" |
| Depois | Confirmado: o cartão recolhe ("Aprovado para a sessão às 21:44 · `Bash(pnpm add:*)`"). Cancelado: o cartão volta a pendente |

### C2 — Começar em modo permissivo (`createHostedSession` com `acceptEdits` ou `auto`)

| Campo | Texto |
|---|---|
| Momento | **Começar com o TechLead** com um modo permissivo |
| Tipo | `question` |
| Mensagem | Começar o projeto no modo {modo}? |
| Detalhe (`acceptEdits`) | Neste modo, o Claude edita os arquivos de {pasta} sem pedir sua aprovação. Comandos continuam pedindo permissão. Você pode voltar ao modo Padrão no console. |
| Detalhe (`auto`) | Neste modo, o Claude decide sozinho o que roda em {pasta}, inclusive comandos. Use só numa pasta que você consiga recuperar. Você pode voltar ao modo Padrão no console. |
| Acréscimo (pasta no 1º nível) | Atenção: {pasta} está no primeiro nível da Área de Trabalho ou de Documentos. |
| Botões | **Começar em {modo}** · Cancelar |
| Antes | "Confirmando no Windows…" no botão Começar |
| Depois | Confirmado: abre o console. Cancelado: toast "Nada foi iniciado." |

### C3 — Elevar o modo de uma sessão (`setSessionPermissionMode` para um modo mais permissivo)

| Campo | Texto |
|---|---|
| Momento | Menu **Mudar modo** do console, escolhendo um modo mais permissivo que o atual |
| Tipo | `question` |
| Mensagem | Mudar a sessão para o modo {modo}? |
| Detalhe | {efeito do modo}. A sessão de "{projeto}" está em andamento: a mudança vale a partir da próxima ação. |
| Botões | **Mudar para {modo}** · Cancelar |
| Antes | O menu fecha; o indicador de modo mostra "Confirmando no Windows…" |
| Depois | Confirmado: indicador atualizado + toast "Modo mudado para {modo}." Cancelado: "O modo continua {modo}." |

Baixar para um modo mais restrito não pede confirmação.

### C4 — Carregar settings e MCP do projeto (`createHostedSession` com `loadProjectSettings: true`)

| Campo | Texto |
|---|---|
| Momento | **Começar com o TechLead** com "Carregar as configurações do projeto" marcado (e de novo sempre que esses arquivos mudarem) |
| Tipo | `question` |
| Mensagem | Carregar as configurações do projeto "{projeto}"? |
| Detalhe | Encontramos em {pasta}:<br>• Hooks (rodam comandos): {comandos}<br>• Servidores MCP: {servidores}<br>• Regras que liberam ferramentas: {regras}<br>• Variáveis de ambiente (só os nomes): {nomes}<br>• Modo padrão do projeto: {modo}<br>• Agentes, comandos e skills: {nomes}<br>Essas configurações podem rodar comandos assim que a sessão começa e liberar ferramentas sem perguntar. Se esses arquivos mudarem, o {app} pergunta de novo. |
| Botões | **Carregar e começar** · Cancelar |
| Antes/Depois | Como C2. Cancelar não inicia nada (você pode escolher "Não carregar" e começar) |

**C2 + C4 juntos** (modo permissivo e settings): um diálogo só. Mensagem: "Começar no modo {modo} e com as
configurações do projeto?" Detalhe: o efeito do modo, uma linha em branco e a lista do C4. Botões: **Começar assim** ·
Cancelar.

### C5 — Instalar, atualizar ou reparar os hooks (`installHooks`)

| Campo | Texto |
|---|---|
| Momento | **Instalar hooks** / **Atualizar hooks** / **Reparar hooks** em Configurações > Hooks (ou nas faixas G2/G4/G5, que levam até lá) |
| Tipo | `question` |
| Mensagem | Instalar os hooks do {app} no Claude Code? · Atualizar os hooks do {app}? · Reparar os hooks do {app}? |
| Detalhe | Arquivo: {caminho do settings.json}<br>Vão ser acrescentadas (os seus hooks continuam):<br>+ {evento} → {executável} ({papel})<br>…<br>Um backup com a data é criado antes da mudança.<br>Os transcripts do próprio Claude Code continuam guardando o conteúdo bruto das sessões. |
| Detalhe (reparo/atualização) | Igual, com "Vão ser trocadas" e linhas "−" (antes) e "+" (depois) |
| Botões | **Instalar hooks** · **Atualizar hooks** · **Reparar hooks** (conforme o caso) · Cancelar |
| Antes | Botão com "Confirmando no Windows…" |
| Depois | Confirmado: toast "Hooks instalados. Backup do `settings.json` criado." e o status atualiza. Cancelado: "Nada mudou no `settings.json`." |

### C6 — Desinstalar os hooks (`uninstallHooks`)

| Campo | Texto |
|---|---|
| Momento | **Desinstalar hooks** em Configurações > Hooks (e no desinstalador do app, O4) |
| Tipo | `warning` |
| Mensagem | Remover os hooks do {app} do Claude Code? |
| Detalhe | Arquivo: {caminho do settings.json}<br>Vão ser removidas só as entradas do {app}:<br>− {evento} → {executável}<br>…<br>Os seus outros hooks continuam. Um backup com a data é criado antes.<br>Depois disso, as sessões externas param de aparecer no {app} e não podem ser controladas por ele. |
| Botões | **Remover hooks** · Cancelar |
| Depois | Confirmado: "Hooks removidos. As sessões externas param de aparecer aqui. Backup do `settings.json` criado." |

### C7 — Parar um agente (`stopAgent`)

| Campo | Texto |
|---|---|
| Momento | **Parar** no painel do agente, ou **Parar agente** no aviso de pausa expirando |
| Tipo | `warning` |
| Mensagem | Parar o {nome}? |
| Detalhe (externa) | Os próximos passos dele vão ser negados. Ele não retoma sozinho.<br>Sessão: {projeto} · {sessão} |
| Detalhe (hospedada) | Ele é interrompido agora e não retoma sozinho.<br>Sessão: {projeto} · {sessão} |
| Botões | **Parar agente** · Cancelar |
| Antes | Botão "Confirmando no Windows…" |
| Depois | `stopping` → "Parando…"; `stopped` → "Parado. Ele não retoma sozinho." Cancelado: nada muda |

### C8 — Parar a sessão (`stopSession`)

| Campo | Texto |
|---|---|
| Momento | **Parar sessão** (menu da sessão, console, menu do cartão no prédio) |
| Tipo | `warning` |
| Mensagem | Parar a sessão de "{projeto}"? |
| Detalhe (externa) | Todos os agentes desta sessão vão ter os próximos passos negados. A sessão continua aberta no Claude Code, mas sem conseguir usar ferramentas. |
| Detalhe (hospedada) | O TechLead e todos os agentes são interrompidos, o que estava na fila é cancelado e a sessão é encerrada. |
| Botões | **Parar sessão** · Cancelar |
| Depois | `stopping` → "Parando a sessão…"; `stopped` → a sessão vai para "Parada" no prédio |

### C9 — Apagar o histórico do projeto (`deleteProject`)

| Campo | Texto |
|---|---|
| Momento | **Apagar histórico do projeto** (métricas do projeto ou menu do cartão), só sem sessão ativa no projeto |
| Tipo | `warning` |
| Mensagem | Apagar o histórico do projeto "{projeto}"? |
| Detalhe | {sessões} sessões e {eventos} eventos ({tamanho}) serão apagados deste computador. Não dá para desfazer.<br>Os transcripts do próprio Claude Code, na pasta de configuração dele, não são apagados e continuam com o conteúdo bruto. |
| Botões | **Apagar histórico** · Cancelar |
| Antes | "Confirmando no Windows…"; depois de confirmar, "Apagando…" |
| Depois | O projeto some do prédio e das métricas; toast "Histórico de "{projeto}" apagado deste computador." |

### C10 — Salvar a chave da API (`setApiKey`, sem chave antes)

| Campo | Texto |
|---|---|
| Momento | **Salvar chave** em Configurações > Acesso (ou no `Sheet` do Novo projeto) |
| Tipo | `question` |
| Mensagem | Salvar a chave da API no {app}? |
| Detalhe | A chave fica guardada com a criptografia do Windows nesta conta e só é usada nos projetos que você iniciar com "Chave da API". Ela não é mostrada de novo. |
| Botões | **Salvar chave** · Cancelar |
| Depois | "Chave salva." O campo é limpo |

### C11 — Trocar a chave da API (`setApiKey`, com chave antes)

| Campo | Texto |
|---|---|
| Mensagem | Trocar a chave da API? |
| Detalhe | A chave atual é apagada e a nova passa a valer para os próximos projetos. Sessões em andamento continuam com a chave anterior até terminar. |
| Botões | **Trocar chave** · Cancelar |
| Depois | "Chave trocada. As próximas sessões usam a nova." |

### C12 — Remover a chave da API (`removeApiKey`)

| Campo | Texto |
|---|---|
| Tipo | `warning` |
| Mensagem | Remover a chave da API? |
| Detalhe | A chave é apagada deste computador. Os próximos projetos com "Chave da API" vão pedir uma chave nova. Sessões em andamento continuam com a chave anterior até terminar. |
| Botões | **Remover chave** · Cancelar |
| Depois | "Chave removida." ou, com sessões usando a anterior: "Chave removida. N sessões em andamento continuam com a chave anterior até terminar." |

## 4. Confirmações dentro do app (não nativas)

| Situação | Forma | Texto |
|---|---|---|
| Descartar o rascunho de mensagem | Linha no composer | "Descartar o rascunho?" [Descartar] [Continuar escrevendo] |
| Aprovar uma vez / negar / responder / aprovar o plano | O próprio cartão (com trava de 700 ms) | `console-sessao.md` |
| Sair do Novo projeto com descrição escrita | Linha no rodapé | "Sair sem começar? A descrição vai se perder." [Sair] [Continuar aqui] |

## 5. Microcopy

| Chave | Texto |
|---|---|
| `confirm.confirming` | Confirmando no Windows… |
| `confirm.cancel` | Cancelar |
| `confirm.c1.message` | Aprovar {ferramenta} para o resto da sessão? |
| `confirm.c1.detail` | Regra: {regra}. Enquanto a sessão de "{projeto}" estiver aberta, chamadas que batem com essa regra rodam sem perguntar. A regra não fica salva no projeto nem nas suas configurações. |
| `confirm.c1.action` | Aprovar para a sessão |
| `confirm.c2.message` | Começar o projeto no modo {modo}? |
| `confirm.c2.detail.acceptEdits` | Neste modo, o Claude edita os arquivos de {pasta} sem pedir sua aprovação. Comandos continuam pedindo permissão. Você pode voltar ao modo Padrão no console. |
| `confirm.c2.detail.auto` | Neste modo, o Claude decide sozinho o que roda em {pasta}, inclusive comandos. Use só numa pasta que você consiga recuperar. Você pode voltar ao modo Padrão no console. |
| `confirm.c2.detail.root-folder` | Atenção: {pasta} está no primeiro nível da Área de Trabalho ou de Documentos. |
| `confirm.c2.action` | Começar em {modo} |
| `confirm.c3.message` | Mudar a sessão para o modo {modo}? |
| `confirm.c3.detail` | {efeito}. A sessão de "{projeto}" está em andamento: a mudança vale a partir da próxima ação. |
| `confirm.c3.action` | Mudar para {modo} |
| `confirm.c4.message` | Carregar as configurações do projeto "{projeto}"? |
| `confirm.c4.detail` | Encontramos em {pasta}: {lista}. Essas configurações podem rodar comandos assim que a sessão começa e liberar ferramentas sem perguntar. Se esses arquivos mudarem, o {app} pergunta de novo. |
| `confirm.c4.action` | Carregar e começar |
| `confirm.c2c4.message` | Começar no modo {modo} e com as configurações do projeto? |
| `confirm.c2c4.action` | Começar assim |
| `confirm.c5.message.install` | Instalar os hooks do {app} no Claude Code? |
| `confirm.c5.message.update` | Atualizar os hooks do {app}? |
| `confirm.c5.message.repair` | Reparar os hooks do {app}? |
| `confirm.c5.detail` | Arquivo: {arquivo}. Vão ser acrescentadas (os seus hooks continuam): {entradas}. Um backup com a data é criado antes da mudança. Os transcripts do próprio Claude Code continuam guardando o conteúdo bruto das sessões. |
| `confirm.c5.action.install` | Instalar hooks |
| `confirm.c5.action.update` | Atualizar hooks |
| `confirm.c5.action.repair` | Reparar hooks |
| `confirm.c6.message` | Remover os hooks do {app} do Claude Code? |
| `confirm.c6.detail` | Arquivo: {arquivo}. Vão ser removidas só as entradas do {app}: {entradas}. Os seus outros hooks continuam. Um backup com a data é criado antes. Depois disso, as sessões externas param de aparecer no {app} e não podem ser controladas por ele. |
| `confirm.c6.action` | Remover hooks |
| `confirm.c7.message` | Parar o {nome}? |
| `confirm.c7.detail.external` | Os próximos passos dele vão ser negados. Ele não retoma sozinho. Sessão: {projeto} · {sessao} |
| `confirm.c7.detail.hosted` | Ele é interrompido agora e não retoma sozinho. Sessão: {projeto} · {sessao} |
| `confirm.c7.action` | Parar agente |
| `confirm.c8.message` | Parar a sessão de "{projeto}"? |
| `confirm.c8.detail.external` | Todos os agentes desta sessão vão ter os próximos passos negados. A sessão continua aberta no Claude Code, mas sem conseguir usar ferramentas. |
| `confirm.c8.detail.hosted` | O TechLead e todos os agentes são interrompidos, o que estava na fila é cancelado e a sessão é encerrada. |
| `confirm.c8.action` | Parar sessão |
| `confirm.c9.message` | Apagar o histórico do projeto "{projeto}"? |
| `confirm.c9.detail` | {sessoes} sessões e {eventos} eventos ({tamanho}) serão apagados deste computador. Não dá para desfazer. Os transcripts do próprio Claude Code, na pasta de configuração dele, não são apagados e continuam com o conteúdo bruto. |
| `confirm.c9.action` | Apagar histórico |
| `confirm.c10.message` | Salvar a chave da API no {app}? |
| `confirm.c10.detail` | A chave fica guardada com a criptografia do Windows nesta conta e só é usada nos projetos que você iniciar com "Chave da API". Ela não é mostrada de novo. |
| `confirm.c10.action` | Salvar chave |
| `confirm.c11.message` | Trocar a chave da API? |
| `confirm.c11.detail` | A chave atual é apagada e a nova passa a valer para os próximos projetos. Sessões em andamento continuam com a chave anterior até terminar. |
| `confirm.c11.action` | Trocar chave |
| `confirm.c12.message` | Remover a chave da API? |
| `confirm.c12.detail` | A chave é apagada deste computador. Os próximos projetos com "Chave da API" vão pedir uma chave nova. Sessões em andamento continuam com a chave anterior até terminar. |
| `confirm.c12.action` | Remover chave |
| `confirm.in-app.leave-new` | Sair sem começar? A descrição vai se perder. |
| `confirm.in-app.leave` | Sair |
| `confirm.in-app.stay` | Continuar aqui |

Os textos `confirm.*` ficam no **main** (são modelos dele); o renderer usa só `confirm.confirming` e os textos de
resultado. Estão aqui para revisão e para o QA comparar.

## 6. Acessibilidade

O diálogo nativo é lido pelo leitor de tela do Windows (título, mensagem, detalhe, botões). O foco começa em
**Cancelar**. Ao fechar, o main devolve o foco à janela do app e o renderer devolve o foco ao botão que disparou.

## 7. Tokens

O diálogo nativo não usa tokens (é do Windows). Os estados de "Confirmando no Windows…" usam `button.disabled.bg`,
`button.disabled.text` e `color.fg.secondary`.
