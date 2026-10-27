# Microcopy (todas as strings por chave)

> Gerado por `pnpm --filter @escritorio/design-tokens microcopy` a partir das tabelas "Microcopy" das specs.
> Não edite aqui: mude a spec e rode o script. O teste `src/ux-docs.test.ts` falha se este arquivo estiver
> desatualizado ou se uma chave aparecer com textos diferentes.

- Idioma: PT-BR, tom do guia de marca §3. `{app}` = nome do app (provisório: "Abajur").
- Placeholders entre chaves; plurais em ICU MessageFormat (`{n, plural, one {…} other {…}}`) com `Intl.PluralRules("pt-BR")`.
- Os textos dos balões da cena ficam em `baloes.json` (dicionário próprio, até 28 caracteres).
- Os textos `confirm.*` são modelos do processo principal (diálogos nativos).
- Total: **793** chaves.

## README.md

| Chave | Texto |
|---|---|
| `shell.window-title` | {app} |
| `shell.window-title.session` | {projeto} · {app} |
| `shell.window-title.pending` | ({n}) {projeto} · {app} |
| `shell.breadcrumb.label` | Você está em |
| `shell.breadcrumb.home` | Prédio |
| `shell.needs-you.label` | {n, plural, one {# sessão precisa de você} other {# sessões precisam de você}} |
| `shell.needs-you.menu-title` | Precisam de você |
| `shell.connection.live` | Ao vivo |
| `shell.connection.catching-up` | Atualizando… |
| `shell.connection.stopped` | Leitura parada |
| `shell.connection.label` | Conexão: {estado} |
| `shell.connection.detail.ingest` | Leitura de eventos: {estado} |
| `shell.connection.detail.control` | Controle das sessões externas: {estado} |
| `shell.connection.detail.hooks` | Hooks: {estado} |
| `shell.connection.detail.last` | Última novidade: {quando} |
| `shell.connection.detail.last.none` | Nenhum evento ainda |
| `shell.connection.state.up` | funcionando |
| `shell.connection.state.down` | fora do ar |
| `nav.label` | Principal |
| `nav.new-project` | Novo projeto |
| `nav.building` | Prédio |
| `nav.history` | Histórico |
| `nav.metrics` | Métricas |
| `nav.settings` | Configurações |
| `nav.expand` | Mostrar os nomes |
| `nav.collapse` | Esconder os nomes |
| `shortcuts.title` | Atalhos |
| `shortcuts.context.global` | Em qualquer tela |
| `shortcuts.context.session` | Na sessão |
| `shortcuts.context.scene` | Com o foco na cena |
| `shortcuts.context.panel` | No painel do agente |
| `shortcuts.context.replay` | No replay |
| `shortcuts.context.console` | No console |
| `shortcuts.close` | Fechar |
| `global.ingest-stopped.text` | A leitura de eventos parou. A tela não recebe novidades desde {hora}. Feche e abra o {app} de novo; os eventos guardados não se perdem. |
| `global.hooks-broken.text` | Os hooks do {app} foram alterados ou estão incompletos. O controle das sessões externas fica desligado até você reparar. |
| `global.hooks-broken.action` | Ver hooks |
| `global.control-down.text` | O controle das sessões externas está fora do ar. Mensagem, pausa e parada não funcionam nelas até ele voltar. Os projetos iniciados pelo {app} seguem normais. |
| `global.hooks-missing.text` | Os hooks não estão instalados. Sem eles, as sessões externas não aparecem aqui. |
| `global.hooks-missing.action` | Instalar hooks |
| `global.hooks-outdated.text` | Há uma versão nova dos hooks. |
| `global.hooks-outdated.action` | Atualizar hooks |
| `global.catching-up.text` | Lendo os eventos guardados enquanto o {app} estava fechado… |
| `global.electron-eol.text` | Esta versão do Electron não recebe mais correções de segurança. Reconstrua o {app} com a versão nova. |
| `global.ipc-down.text` | A janela perdeu contato com o {app}. O que está na tela fica só para leitura até voltar. Se não voltar em alguns segundos, feche e abra o {app}. |
| `global.dismiss` | Dispensar |
| `global.more` | {n, plural, one {+# aviso} other {+# avisos}} |
| `common.loading` | Carregando… |
| `common.retry` | Tentar de novo |
| `common.cancel` | Cancelar |
| `common.close` | Fechar |
| `common.back` | Voltar |
| `common.show-more` | Mostrar mais |
| `common.show-less` | Mostrar menos |
| `common.showing-of` | Mostrando {mostrado} de {total} |
| `common.copy` | Copiar |
| `common.copied` | Copiado. |
| `common.unavailable` | indisponível |
| `common.now` | agora |
| `common.minutes-ago` | há {n} min |
| `common.today-at` | hoje, {hora} |
| `common.yesterday-at` | ontem, {hora} |
| `common.date-at` | {data}, {hora} |
| `common.less-than-minute` | menos de 1 min |
| `common.untrusted.label` | {origem}, conteúdo de fora do app |
| `common.untrusted.origin.tool-output` | Saída do {ferramenta} · {agente} |
| `common.untrusted.origin.tool-input` | Entrada do {ferramenta} · {agente} |
| `common.untrusted.origin.report` | Relatório de {agente} |
| `common.untrusted.origin.briefing` | Briefing do {agente} |
| `common.untrusted.origin.question` | Pergunta do {agente} |
| `common.untrusted.origin.agent-text` | {agente} |
| `common.secret` | segredo mascarado · {tipo} |
| `common.secret.label` | segredo mascarado, tipo {tipo} |
| `common.link.external` | {texto} ({dominio}) |
| `common.image-as-link` | imagem: {endereco} |
| `common.escape` | ⟨U+{codigo}⟩ |
| `common.too-big-markdown` | Este documento é grande demais para formatar. Ele aparece como texto simples. |
| `errors.validation-failed` | Confira os campos destacados e tente de novo. |
| `errors.sender-rejected` | O {app} recusou a chamada por segurança. Feche e abra o {app}. |
| `errors.not-found` | Isto não existe mais. Volte e atualize a tela. |
| `errors.session-not-found` | A sessão não existe mais. Volte ao prédio. |
| `errors.agent-not-found` | Este agente não está mais nesta sessão. |
| `errors.request-not-found` | Este pedido não existe mais. |
| `errors.conflict` | Algo mudou enquanto você agia. Atualize e tente de novo. |
| `errors.agent-ended` | O agente já terminou: não dá para mandar nada a ele. |
| `errors.session-not-active` | A sessão não está mais ativa. |
| `errors.request-already-answered` | Este pedido já foi respondido. |
| `errors.input-hash-mismatch` | O pedido mudou depois que apareceu na tela. Confira de novo antes de responder. |
| `errors.window-not-focused` | Volte à janela do {app} e tente de novo. |
| `errors.card-too-recent` | O cartão acabou de aparecer. Leia o pedido e aprove em seguida. |
| `errors.operation-in-progress` | Já existe uma operação em andamento. Espere ela terminar. |
| `errors.request-expired` | O pedido expirou ou foi cancelado. O agente seguiu sem ele. |
| `errors.api-key-not-configured` | Configure a chave da API em Configurações > Acesso, ou use o login do Claude Code. |
| `errors.payload-too-large` | O conteúdo é grande demais. Encurte e tente de novo. |
| `errors.folder-not-allowed` | Escolha a pasta do projeto (não a raiz do disco, a pasta de usuário, pastas do sistema ou de rede). |
| `errors.permission-mode-not-allowed` | Este modo não está disponível. Escolha outro. |
| `errors.rate-limited` | Muitas ações em pouco tempo. Espere alguns segundos e tente de novo. |
| `errors.internal-error` | Algo falhou dentro do {app}. Tente de novo; se continuar, reinicie o {app}. |
| `errors.encryption-unavailable` | A criptografia do Windows não está disponível agora. Tente de novo depois de reiniciar o computador. |
| `errors.host-unavailable` | O serviço que roda as sessões não respondeu. Tente de novo em alguns segundos. |

## predio.md

| Chave | Texto |
|---|---|
| `predio.title` | Prédio |
| `predio.summary` | {ativas, plural, one {# ativa} other {# ativas}} · {precisam, plural, =0 {ninguém precisa de você} one {# precisa de você} other {# precisam de você}} · {recentes, plural, one {# recente} other {# recentes}} |
| `predio.summary.none-active` | Nenhuma sessão ativa · {recentes, plural, one {# recente} other {# recentes}} |
| `predio.facade.label` | Fachada do prédio: {ativas, plural, one {# sessão ativa} other {# sessões ativas}}, {precisam, plural, =0 {nenhuma precisa de você} one {# precisa de você} other {# precisam de você}} |
| `predio.facade.window-tooltip` | {projeto} · {status} |
| `predio.facade.more-floors` | +{n} |
| `predio.section.active` | Ativas |
| `predio.section.recent` | Recentes |
| `predio.section.recent-all` | Ver tudo no Histórico |
| `predio.no-active` | Nenhuma sessão ativa agora. |
| `predio.new-project` | Novo projeto |
| `predio.filters` | Filtros |
| `predio.filters.count` | Filtros ({n}) |
| `predio.filter.origin` | Origem |
| `predio.filter.origin.all` | Todas |
| `predio.filter.origin.external` | Externas |
| `predio.filter.origin.hosted` | Hospedadas |
| `predio.filter.status` | Status |
| `predio.filter.status.all` | Todos |
| `predio.filter.status.active` | Ativas |
| `predio.filter.status.needs-you` | Precisa de você |
| `predio.filter.status.ended` | Encerradas |
| `predio.filter.project` | Projeto |
| `predio.filter.project.all` | Todos |
| `predio.filter.clear` | Limpar filtros |
| `predio.sort` | Ordenar |
| `predio.sort.needs-you` | Precisa de você primeiro |
| `predio.sort.recent` | Mais recentes |
| `predio.sort.project` | Projeto (A–Z) |
| `predio.card.untitled` | Sessão de {data} |
| `predio.card.origin.external` | Externa |
| `predio.card.origin.hosted` | Hospedada |
| `predio.card.status.active` | Ativa |
| `predio.card.status.idle` | Ociosa |
| `predio.card.status.waiting-user` | Esperando você |
| `predio.card.status.stopping` | Parando… |
| `predio.card.status.stopped` | Parada |
| `predio.card.status.ended` | Encerrada |
| `predio.card.agents` | {n, plural, =0 {Nenhum agente ativo} one {# agente ativo} other {# agentes ativos}} |
| `predio.card.last-activity` | {quando} |
| `predio.card.wave` | Onda {n} |
| `predio.card.duration` | {duracao} |
| `predio.card.needs-you` | Precisa de você |
| `predio.card.needs-you.permission` | Precisa de você · {n, plural, one {# permissão} other {# permissões}} |
| `predio.card.needs-you.question` | Precisa de você · {n, plural, one {# pergunta} other {# perguntas}} |
| `predio.card.needs-you.plan` | Precisa de você · aprovar o plano |
| `predio.card.action.permission` | Abrir permissão |
| `predio.card.action.question` | Responder pergunta |
| `predio.card.action.plan` | Ver plano |
| `predio.card.action.external` | Ver quem precisa |
| `predio.card.replay` | Rever |
| `predio.card.menu` | Mais ações para {projeto} |
| `predio.card.menu.open` | Abrir |
| `predio.card.menu.replay` | Rever |
| `predio.card.menu.metrics-session` | Métricas da sessão |
| `predio.card.menu.metrics-project` | Métricas do projeto |
| `predio.card.menu.stop` | Parar sessão |
| `predio.card.menu.delete` | Apagar histórico do projeto |
| `predio.card.menu.delete-disabled` | Pare as sessões ativas antes de apagar. |
| `predio.card.visitor` | Visitante |
| `predio.card.more-agents` | +{n} |
| `predio.empty.title` | Nenhuma sessão ainda |
| `predio.empty.body` | Rode `/techlead` no Claude ou comece um **Novo projeto**. |
| `predio.empty-no-hooks.title` | Instale os hooks para começar |
| `predio.empty-no-hooks.body` | Para ver aqui as sessões do Claude Code, o {app} precisa dos hooks. Você também pode começar um Novo projeto, que roda dentro do {app}. |
| `predio.empty-no-hooks.install` | Instalar hooks |
| `predio.empty-hooks-broken.title` | Os hooks precisam de reparo |
| `predio.empty-hooks-broken.body` | Os hooks do {app} foram alterados ou estão incompletos. Repare para as sessões externas voltarem a aparecer. |
| `predio.empty-hooks-broken.action` | Ver hooks |
| `predio.empty-filtered.title` | Nenhuma sessão com esses filtros |
| `predio.empty-filtered.body` | Mude ou limpe os filtros para ver as outras sessões. |
| `predio.catching-up` | Atualizando… |
| `predio.stale` | Sem novidades desde {hora} |
| `predio.error.title` | Não deu para carregar as sessões |
| `predio.error.body` | O que já aparecia continua na tela. Tente de novo; se continuar, reinicie o {app}. |
| `predio.error.retry` | Tentar de novo |
| `predio.error-more` | Não deu para carregar mais sessões. |
| `predio.load-more` | Carregar mais |
| `predio.live.needs-you` | Sessão {projeto} precisa de você. |
| `predio.live.new-session` | Nova sessão em {projeto}. |

## escritorio.md

| Chave | Texto |
|---|---|
| `escritorio.tab.office` | Escritório |
| `escritorio.tab.console` | Console |
| `escritorio.tab.metrics` | Métricas |
| `escritorio.replay` | Rever |
| `escritorio.menu` | Mais ações da sessão |
| `escritorio.menu.stop-session` | Parar sessão |
| `escritorio.menu.show-all` | Mostrar o escritório inteiro |
| `escritorio.menu.metrics` | Métricas da sessão |
| `escritorio.menu.freeze` | Pausar as animações da cena |
| `escritorio.menu.unfreeze` | Retomar as animações da cena |
| `escritorio.menu.shortcuts` | Atalhos |
| `escritorio.hud.label` | Painel da sessão |
| `escritorio.hud.untitled` | Sessão de {data} |
| `escritorio.hud.wave` | Onda {atual} de {total} |
| `escritorio.hud.count` | {n} {estado} |
| `escritorio.hud.agents-total` | {n, plural, one {# agente} other {# agentes}} |
| `escritorio.hud.needs-you` | {n, plural, one {# precisa de você} other {# precisam de você}} |
| `escritorio.hud.daynight` | Dia e noite |
| `escritorio.hud.daynight.auto` | Automático pelo horário |
| `escritorio.hud.daynight.night` | Sempre noite |
| `escritorio.hud.daynight.day` | Sempre dia |
| `escritorio.hud.sound` | Som |
| `escritorio.hud.mute` | Silenciar |
| `escritorio.hud.unmute` | Ligar o som |
| `escritorio.hud.zoom-in` | Aproximar |
| `escritorio.hud.zoom-out` | Afastar |
| `escritorio.hud.zoom-level` | Zoom {n}× |
| `escritorio.hud.list` | Lista de agentes |
| `escritorio.hud.more` | Mais opções da cena |
| `escritorio.connection.live` | Ao vivo |
| `escritorio.connection.catching-up` | Atualizando… |
| `escritorio.connection.stopped` | Leitura parada · última novidade {hora} |
| `escritorio.scene.label` | Escritório da sessão {projeto}. Use Tab para percorrer os agentes, setas para ir ao mais próximo e Enter para abrir o painel. |
| `escritorio.scene.selected` | Selecionado: {rotulo}, {area}, {estado}. {acao}. |
| `escritorio.scene.tooltip` | {rotulo} · {nome} · {estado} · {acao} |
| `escritorio.board.title` | Onda {atual} de {total} |
| `escritorio.board.source` | Quadro (status.md) |
| `escritorio.board.empty` | Esta sessão não tem quadro. Ele aparece quando o TechLead escreve o status.md. |
| `escritorio.visitors.more` | +{n} |
| `escritorio.visitor.label` | Visitante |
| `escritorio.visitor.reason.builtin` | agente embutido do Claude Code |
| `escritorio.visitor.reason.plugin` | agente de plugin |
| `escritorio.visitor.reason.unknown` | agente do projeto ou do usuário |
| `escritorio.visitor.reason.internal` | agente interno |
| `escritorio.visitor.reason.main` | agente principal sem /techlead |
| `escritorio.instance` | {rotulo} ({n}ª instância) |
| `escritorio.list.title` | Agentes ({n}) |
| `escritorio.list.close` | Fechar a lista |
| `escritorio.list.filter.all` | Todos |
| `escritorio.list.filter.active` | Só ativos |
| `escritorio.list.filter.state` | Só {estado} |
| `escritorio.list.col.agent` | Agente |
| `escritorio.list.col.area` | Área |
| `escritorio.list.col.state` | Estado |
| `escritorio.list.col.action` | Ação atual |
| `escritorio.list.col.time` | No estado há |
| `escritorio.list.left` | Saíram ({n}) |
| `escritorio.list.announce` | Anunciar mudanças |
| `escritorio.list.announce.important` | Só importantes |
| `escritorio.list.announce.all` | Todas |
| `escritorio.list.announce.none` | Nenhuma |
| `escritorio.list.live.one` | {rotulo} ({area}) {estado}: {acao}. |
| `escritorio.list.live.many` | {n} agentes mudaram: {primeiro}; mais {resto}. |
| `escritorio.list.empty` | Nenhum agente com esse filtro. |
| `escritorio.loading` | Montando o escritório… |
| `escritorio.empty.hint` | Só o TechLead por enquanto. Os leads chegam quando ele delegar. |
| `escritorio.empty.no-techlead` | Esta sessão não usa o /techlead: o agente principal está na área de visitantes. |
| `escritorio.not-found.title` | Esta sessão não existe mais |
| `escritorio.not-found.body` | Ela pode ter sido apagada com o histórico do projeto. |
| `escritorio.not-found.action` | Voltar ao prédio |
| `escritorio.error.title` | Não deu para montar o escritório |
| `escritorio.error.body` | Os eventos desta sessão não carregaram. A lista pode mostrar parte deles. Tente de novo. |
| `escritorio.error.retry` | Tentar de novo |
| `escritorio.error.open-list` | Abrir a lista |
| `escritorio.ended.seal` | Sessão encerrada às {hora} |
| `escritorio.stopping` | Parando… |
| `escritorio.no-webgl.title` | A cena não pôde ser desenhada |
| `escritorio.no-webgl.body` | Este computador não iniciou o desenho da cena. A lista ao lado mostra tudo o que acontece, e o controle continua no painel. |

## painel-agente.md

| Chave | Texto |
|---|---|
| `painel.close` | Fechar o painel |
| `painel.role.sub` | subagente do {lead} |
| `painel.role.lead` | lead · reporta ao TechLead |
| `painel.role.techlead` | TechLead |
| `painel.role.visitor` | Visitante · {motivo} |
| `painel.instance` | {rotulo} ({n}ª instância) |
| `painel.state-since` | {estado} · há {tempo} |
| `painel.action.message` | Mandar mensagem |
| `painel.action.pause` | Pausar |
| `painel.action.pause.tooltip` | Segura o próximo passo dele por até {max}. Depois disso ele segue sozinho. |
| `painel.action.resume` | Retomar |
| `painel.action.stop` | Parar |
| `painel.action.stop.confirming` | Confirmando no Windows… |
| `painel.action.open-console` | Abrir no console |
| `painel.message.placeholder` | Escreva para {rotulo}… |
| `painel.message.label` | Mensagem para {rotulo} |
| `painel.message.hint` | Chega na próxima ação do agente. |
| `painel.message.hint.external` | O {app} entrega a mensagem quando ele for usar a próxima ferramenta. Se ele estiver só pensando, a mensagem espera. |
| `painel.message.counter` | {n} / 8.000 |
| `painel.message.too-long` | Passou de 8.000 caracteres. Encurte para mandar. |
| `painel.message.send` | Mandar |
| `painel.message.cancel` | Cancelar |
| `painel.message.discard.question` | Descartar o rascunho? |
| `painel.message.discard` | Descartar |
| `painel.message.keep` | Continuar escrevendo |
| `painel.message.sending` | Mandando… |
| `painel.message.queued` | Na fila · chega na próxima ação do agente |
| `painel.message.delivered` | Entregue às {hora} |
| `painel.message.unconfirmed` | Entrega não confirmada · o agente pode não ter recebido |
| `painel.message.failed.agent_ended` | Não entregue: o agente já terminou. |
| `painel.message.failed.session_ended` | Não entregue: a sessão terminou. |
| `painel.message.failed.block_too_large` | Não entregue: a mensagem ficou grande demais para o agente. Encurte e mande de novo. |
| `painel.message.failed.cancelled` | Não entregue: cancelada. |
| `painel.message.resend` | Mandar de novo |
| `painel.message.rate-limited` | Você mandou 10 mensagens para este agente no último minuto. Dá para mandar de novo em {s} s. |
| `painel.message.list` | Mensagens |
| `painel.message.text-unavailable` | Mensagem de {n} caracteres (o texto não fica guardado depois que você fecha o {app}) |
| `painel.message.show-all` | Mostrar tudo |
| `painel.pause.counter` | Pausado · libera sozinho em {tempo} |
| `painel.pause.warn` | A pausa libera sozinha em {tempo}. Depois disso o agente segue. Parar agora? |
| `painel.pause.stop` | Parar agente |
| `painel.pause.released` | Pausa liberada automaticamente. O agente seguiu. |
| `painel.pause.resumed` | Retomado. |
| `painel.pause.semantics` | A pausa segura o próximo passo dele. O passo atual termina antes. |
| `painel.stop.stopping` | Parando… |
| `painel.stop.done` | Parado. Ele não retoma sozinho. |
| `painel.control.unavailable.control-down` | O controle das sessões externas está fora do ar. Mensagem, pausa e parada voltam quando ele voltar. |
| `painel.control.unavailable.hooks-broken` | O controle fica desligado até você reparar os hooks. |
| `painel.control.unavailable.stopping` | A sessão está parando. |
| `painel.needs-you.external` | Este agente precisa de você. Responda na própria sessão do Claude (app ou terminal). |
| `painel.needs-you.hosted` | Este agente precisa de você no console. |
| `painel.ended` | Este agente terminou às {hora}. |
| `painel.ended.replay` | Ver no replay |
| `painel.section.task` | Tarefa |
| `painel.section.timeline` | Linha do tempo ({n}) |
| `painel.section.files` | Arquivos ({editados} editados · {lidos} lidos) |
| `painel.section.report` | Relatório |
| `painel.section.metrics` | Métricas |
| `painel.section.trail` | Suas ações ({n}) |
| `painel.task.description` | Descrição |
| `painel.task.description.source` | Descrição do {pai} |
| `painel.task.briefing.source` | Briefing do {pai} |
| `painel.task.empty` | Sem tarefa registrada para este agente. |
| `painel.task.main` | É o agente principal da sessão: ele recebe os seus pedidos direto. |
| `painel.timeline.empty` | Nenhuma ferramenta usada ainda. |
| `painel.timeline.ok` | ok |
| `painel.timeline.error` | Erro |
| `painel.timeline.input.source` | Entrada do {ferramenta} |
| `painel.timeline.output.source` | Saída do {ferramenta} |
| `painel.timeline.filter.errors` | Só erros |
| `painel.timeline.replay` | Ver no replay neste instante |
| `painel.timeline.load-older` | Carregar anteriores |
| `painel.files.edited` | Editados |
| `painel.files.read` | Lidos |
| `painel.files.count` | {n}× |
| `painel.files.copy` | Copiar caminho |
| `painel.files.copied` | Caminho copiado. |
| `painel.files.empty` | Nenhum arquivo tocado ainda. |
| `painel.report.source` | Relatório de {agente} |
| `painel.report.empty` | O relatório aparece quando o agente terminar. |
| `painel.report.none` | O agente terminou sem relatório. |
| `painel.metrics.duration` | Duração |
| `painel.metrics.tools` | Ferramentas |
| `painel.metrics.errors` | Erros |
| `painel.metrics.tokens-in` | Tokens de entrada |
| `painel.metrics.tokens-out` | Tokens de saída |
| `painel.metrics.tokens-cache` | Tokens de cache |
| `painel.metrics.unavailable` | indisponível |
| `painel.trail.empty` | Você ainda não fez nada com este agente. |
| `painel.trail.message` | Mensagem |
| `painel.trail.pause` | Pausa |
| `painel.trail.resume` | Retomada |
| `painel.trail.stop` | Parada |
| `painel.trail.auto-release` | Pausa liberada automaticamente |
| `painel.trail.confirmation.native_dialog` | confirmada no diálogo do Windows |
| `painel.trail.confirmation.card` | confirmada no cartão |
| `painel.trail.confirmation.none` | sem confirmação |
| `painel.trail.outcome.queued` | na fila |
| `painel.trail.outcome.delivered` | entregue |
| `painel.trail.outcome.unconfirmed` | não confirmada |
| `painel.trail.outcome.failed` | falhou |
| `painel.trail.outcome.applied` | aplicada |
| `painel.trail.outcome.cancelled` | cancelada |
| `painel.trail.outcome.rejected` | recusada |
| `painel.error.section` | Não deu para carregar esta parte. As outras seguem. |
| `painel.error.retry` | Tentar de novo |

## replay.md

| Chave | Texto |
|---|---|
| `replay.history.title` | Histórico |
| `replay.history.col.project` | Projeto |
| `replay.history.col.session` | Sessão |
| `replay.history.col.origin` | Origem |
| `replay.history.col.duration` | Duração |
| `replay.history.col.events` | Eventos |
| `replay.history.col.agents` | Agentes |
| `replay.history.live` | ao vivo |
| `replay.history.unavailable` | indisponível |
| `replay.history.action` | Rever |
| `replay.history.filter.period` | Período |
| `replay.history.filter.period.7` | Últimos 7 dias |
| `replay.history.filter.period.30` | Últimos 30 dias |
| `replay.history.filter.period.all` | Tudo |
| `replay.history.load-more` | Carregar mais |
| `replay.history.empty.title` | Nenhuma execução ainda |
| `replay.history.empty.body` | As sessões aparecem aqui assim que começam. Rode `/techlead` no Claude ou comece um Novo projeto. |
| `replay.history.empty-filtered` | Nenhuma execução com esses filtros. |
| `replay.history.error` | Não deu para carregar o histórico. Tente de novo. |
| `replay.back` | Histórico |
| `replay.seal` | Replay · {hora} |
| `replay.play` | Tocar |
| `replay.pause` | Pausar |
| `replay.start` | Voltar ao início |
| `replay.prev-marker` | Marcador anterior |
| `replay.next-marker` | Próximo marcador |
| `replay.speed` | Velocidade |
| `replay.speed.value` | {n}× |
| `replay.time` | {decorrido} / {total} |
| `replay.clock` | {hora} |
| `replay.markers` | Marcadores |
| `replay.markers.spawn` | Entrada de agente |
| `replay.markers.delivered` | Entrega |
| `replay.markers.error` | Erro |
| `replay.markers.permission` | Permissão ou pergunta |
| `replay.markers.user-action` | Ação sua |
| `replay.markers.wave` | Onda |
| `replay.markers.group` | {n} eventos |
| `replay.marker.spawn` | {hora} · {rotulo} chegou ({nome}) |
| `replay.marker.delivered` | {hora} · {rotulo} entregou ao {pai} |
| `replay.marker.error` | {hora} · Erro no {ferramenta} ({nome}) |
| `replay.marker.permission` | {hora} · Pedido de permissão ({ferramenta}) |
| `replay.marker.question` | {hora} · Pergunta do {rotulo} |
| `replay.marker.user-action` | {hora} · Você {acao} o {rotulo} |
| `replay.marker.wave` | {hora} · Onda {n} concluída |
| `replay.skip-idle` | Pular tempos parados |
| `replay.go-live` | Ir para o ao vivo |
| `replay.loading` | Carregando {n} eventos… |
| `replay.loading-count` | Carregando eventos… {n} |
| `replay.loading-rest` | Carregando o resto da execução… |
| `replay.loading-segment` | Carregando este trecho… |
| `replay.end` | Fim da execução. |
| `replay.old-version` | Esta execução foi gravada numa versão antiga do {app}. O replay funciona, mas pular para um ponto pode demorar mais. |
| `replay.empty` | Esta sessão não tem eventos para rever. |
| `replay.large` | Esta execução tem {n} eventos. Ela abre aos poucos; você já pode tocar o começo. |
| `replay.error.title` | Não deu para abrir esta execução |
| `replay.error.body` | Os eventos não carregaram. Tente de novo; se continuar, volte ao histórico e abra outra vez. |
| `replay.error.retry` | Tentar de novo |
| `replay.error.back` | Voltar ao histórico |
| `replay.not-found.title` | Esta execução não existe mais |
| `replay.not-found.body` | Ela pode ter sido apagada com o histórico do projeto. |
| `replay.panel.readonly` | No replay, o painel só mostra. Para agir, vá ao ao vivo. |
| `replay.live.position` | {hora}, {n} de {total} eventos |

## metricas.md

| Chave | Texto |
|---|---|
| `metricas.title` | Métricas |
| `metricas.scope.project` | Projeto |
| `metricas.scope.sessions` | Sessões |
| `metricas.scope.sessions.all` | Todas |
| `metricas.view.chart` | Gráfico |
| `metricas.view.table` | Tabela |
| `metricas.tile.duration` | Duração |
| `metricas.tile.sessions` | Sessões |
| `metricas.tile.tokens` | Tokens |
| `metricas.tile.tokens.in` | {n} entrada |
| `metricas.tile.tokens.out` | {n} saída |
| `metricas.tile.tokens.cache` | {n} cache |
| `metricas.tile.actions` | Ações |
| `metricas.tile.errors` | Erros |
| `metricas.tile.errors.rate` | {p} % das ações |
| `metricas.unavailable` | indisponível |
| `metricas.unavailable.tokens` | O Claude Code não informou tokens deste agente. |
| `metricas.unavailable.duration` | Não há início e fim registrados para calcular a duração. |
| `metricas.chart.duration` | Duração por agente |
| `metricas.chart.tokens` | Tokens por agente |
| `metricas.chart.tokens.by-lead` | Agrupar por lead |
| `metricas.chart.tasks` | Linha do tempo das tarefas |
| `metricas.chart.tasks.wave` | Onda {n} |
| `metricas.chart.tasks.no-wave` | Sem onda |
| `metricas.chart.tasks.open` | ainda em andamento |
| `metricas.chart.actions` | Ações e erros por categoria |
| `metricas.chart.actions.actions` | Ações |
| `metricas.chart.actions.errors` | Erros |
| `metricas.chart.legend` | Áreas |
| `metricas.chart.axis.time` | Tempo |
| `metricas.chart.axis.tokens` | Tokens |
| `metricas.chart.axis.count` | Quantidade |
| `metricas.chart.table-caption` | {grafico} em tabela |
| `metricas.bottlenecks` | Gargalos |
| `metricas.bottlenecks.slowest` | Mais lentos |
| `metricas.bottlenecks.corrections` | Mais correções |
| `metricas.bottlenecks.stuck` | Onde travou |
| `metricas.bottlenecks.corrections.item` | {nome} · {n} correções |
| `metricas.bottlenecks.stuck.permission` | Permissão do {ferramenta} esperando {tempo} |
| `metricas.bottlenecks.stuck.pause` | Pausa de {tempo} |
| `metricas.bottlenecks.stuck.gap` | Sem eventos por {tempo} |
| `metricas.bottlenecks.replay` | Ver no replay |
| `metricas.bottlenecks.unavailable` | Os gargalos aparecem quando as métricas detalhadas estiverem disponíveis. |
| `metricas.empty.title` | Nenhuma métrica ainda |
| `metricas.empty.body` | As métricas aparecem depois da primeira sessão. |
| `metricas.empty-project` | Este projeto ainda não tem sessões. |
| `metricas.no-tools` | Nenhuma ferramenta usada nesta sessão. |
| `metricas.all-unavailable` | As métricas desta sessão estão indisponíveis: o {app} não conseguiu ler o histórico do Claude Code dela. |
| `metricas.live` | Parcial · atualiza a cada 30 s |
| `metricas.error.title` | Não deu para calcular as métricas |
| `metricas.error.body` | Tente de novo. Os outros dados do projeto continuam disponíveis. |
| `metricas.error.retry` | Tentar de novo |
| `metricas.not-found` | Este projeto ou sessão não existe mais. |
| `metricas.delete` | Apagar histórico do projeto |
| `metricas.delete.disabled` | Pare as sessões ativas antes de apagar. |
| `metricas.deleted` | Histórico de "{projeto}" apagado deste computador. |

## console-sessao.md

| Chave | Texto |
|---|---|
| `console.mode.label` | Modo: {modo} · {efeito} |
| `console.mode.default` | Padrão |
| `console.mode.default.effect` | pede permissão para comandos e edições |
| `console.mode.plan` | Planejar |
| `console.mode.plan.effect` | só planeja; não edita nem roda comandos |
| `console.mode.dontAsk` | Não perguntar |
| `console.mode.dontAsk.effect` | nega o que não estiver liberado, sem perguntar |
| `console.mode.acceptEdits` | Aceitar edições |
| `console.mode.acceptEdits.effect` | edita arquivos sem perguntar; comandos ainda pedem |
| `console.mode.auto` | Automático |
| `console.mode.auto.effect` | o Claude decide o que roda sem perguntar |
| `console.mode.change` | Mudar modo |
| `console.mode.applied` | Modo mudado para {modo}. |
| `console.mode.cancelled` | O modo continua {modo}. |
| `console.project-settings.off` | Settings do projeto: não carregados |
| `console.project-settings.on` | Settings do projeto: carregados ({itens}) |
| `console.access.login` | Acesso: login do Claude Code |
| `console.access.key` | Acesso: chave da API |
| `console.interrupt` | Interromper |
| `console.stop` | Parar sessão |
| `console.pending` | Pendências ({n}) |
| `console.pending.expires` | expira em {tempo} |
| `console.pending.empty` | Nada esperando você. |
| `console.session` | Sessão |
| `console.session.started` | Iniciada {quando} |
| `console.session.folder` | Pasta: {caminho} |
| `console.you` | Você · {hora} |
| `console.agent` | {rotulo} · {hora} |
| `console.composer.label` | Mensagem para o TechLead |
| `console.composer.placeholder` | Escreva para o TechLead… |
| `console.composer.hint` | O TechLead recebe na hora. |
| `console.composer.send` | Mandar |
| `console.question.title` | Pergunta do TechLead |
| `console.question.title.other` | Pergunta de {rotulo} |
| `console.question.other` | Outro |
| `console.question.other.placeholder` | Escreva a sua resposta |
| `console.question.notes` | Comentário (opcional) |
| `console.question.preview` | Prévia |
| `console.question.submit` | Enviar respostas |
| `console.question.incomplete` | Responda todas as perguntas para enviar. |
| `console.question.done` | Respondido às {hora}: {resumo} |
| `console.plan.title` | O TechLead propôs um plano |
| `console.plan.approve` | Aprovar o plano |
| `console.plan.changes` | Pedir mudanças |
| `console.plan.changes.label` | O que mudar |
| `console.plan.changes.send` | Mandar pedido de mudança |
| `console.plan.done.approved` | Plano aprovado às {hora} |
| `console.plan.done.changes` | Mudanças pedidas às {hora} |
| `console.permission.title.command` | O {ferramenta} quer rodar um comando |
| `console.permission.title.edit` | O {ferramenta} quer editar um arquivo |
| `console.permission.title.write` | O Write quer criar ou substituir um arquivo |
| `console.permission.title.fetch` | O WebFetch quer abrir uma página |
| `console.permission.title.search` | O WebSearch quer pesquisar na web |
| `console.permission.title.mcp` | O conector {servidor} quer usar {ferramenta} |
| `console.permission.title.other` | O {ferramenta} quer rodar |
| `console.permission.from` | Pedido de {rotulo} · {nome} |
| `console.permission.from.visitor` | Pedido de um visitante · {tipo} |
| `console.permission.reason` | Motivo informado: |
| `console.permission.more-chars` | +{n} caracteres |
| `console.permission.show-all` | Mostrar o comando inteiro |
| `console.permission.expires` | expira em {tempo} |
| `console.permission.deny` | Negar |
| `console.permission.deny.reason` | Dizer o motivo ao agente |
| `console.permission.deny.reason.label` | Motivo (opcional) |
| `console.permission.allow-session` | Aprovar para a sessão |
| `console.permission.allow-session.rule` | Vale para: {regra} nesta sessão |
| `console.permission.allow-once` | Aprovar uma vez |
| `console.permission.guard` | Confira antes de aprovar… |
| `console.permission.unfocused` | Volte à janela do {app} para aprovar. |
| `console.permission.confirming` | Confirmando no Windows… |
| `console.permission.done.allow-once` | Aprovado uma vez às {hora} |
| `console.permission.done.allow-session` | Aprovado para a sessão às {hora} · {regra} |
| `console.permission.done.deny` | Negado às {hora} |
| `console.permission.expired` | Expirou sem resposta. O agente recebeu uma negação. |
| `console.permission.aborted` | O agente cancelou este pedido. |
| `console.permission.session-closed` | A sessão terminou antes da resposta. |
| `console.permission.already-answered` | Este pedido já tinha sido respondido. |
| `console.permission.changed` | O pedido mudou depois que apareceu na tela. Confira de novo antes de responder. |
| `console.permission.diff.removed` | Removido |
| `console.permission.diff.added` | Adicionado |
| `console.starting` | Iniciando o TechLead… |
| `console.empty` | O TechLead está lendo a descrição do projeto. |
| `console.interrupted` | Interrompido. Mande uma mensagem para o TechLead continuar. |
| `console.stopping` | Parando a sessão… |
| `console.ended` | A sessão terminou. Para continuar o projeto, comece um Novo projeto na mesma pasta. |
| `console.host-down.title` | O serviço que roda a sessão não respondeu |
| `console.host-down.body` | A sessão pode ter parado. Tente de novo; se continuar, pare a sessão e comece outra. |
| `console.key-previous` | Esta sessão continua com a chave anterior até terminar. |
| `console.external.title` | Esta sessão é externa |
| `console.external.body` | Perguntas e permissões das sessões externas são respondidas na própria sessão do Claude (app ou terminal). Aqui você acompanha e manda mensagens pelo painel do agente. |

## novo-projeto.md

| Chave | Texto |
|---|---|
| `novo.title` | Novo projeto |
| `novo.intro` | O {app} abre uma sessão do Claude Code na pasta escolhida e chama o /techlead com a sua descrição. As perguntas, o plano e as permissões chegam no console. |
| `novo.folder` | Pasta do projeto |
| `novo.folder.pick` | Escolher pasta… |
| `novo.folder.picking` | Escolhendo… |
| `novo.folder.change` | Trocar pasta |
| `novo.folder.none` | Nenhuma pasta escolhida |
| `novo.folder.warn.root` | Esta pasta está no primeiro nível da Área de Trabalho ou de Documentos. O TechLead vai poder ler e mudar tudo o que estiver nela. Prefira uma pasta só do projeto. |
| `novo.folder.not-allowed` | Esta pasta não pode ser usada. O {app} não abre sessões na raiz de um disco, na sua pasta de usuário, nas pastas do Windows ou de programas, na configuração do Claude Code, nos dados do {app} nem em pastas de rede. Escolha a pasta do projeto. |
| `novo.folder.expired` | A escolha da pasta expirou. Escolha a pasta de novo. |
| `novo.access` | Acesso |
| `novo.access.login` | Login do Claude Code |
| `novo.access.login.help` | Usa a conta em que você entrou no Claude Code neste computador. |
| `novo.access.key` | Chave da API |
| `novo.access.key.help` | Usa a chave guardada no {app}. O uso é cobrado na sua conta da API. |
| `novo.access.key.missing` | Chave não configurada |
| `novo.access.key.configure` | Configurar chave |
| `novo.mode` | Modo de permissão |
| `novo.mode.default` | Padrão (recomendado) |
| `novo.mode.default.help` | Pede permissão para comandos e edições. |
| `novo.mode.plan` | Planejar |
| `novo.mode.plan.help` | Só planeja: não edita arquivos nem roda comandos até você aprovar o plano. |
| `novo.mode.dontAsk` | Não perguntar |
| `novo.mode.dontAsk.help` | Nega na hora o que não estiver liberado, sem perguntar. |
| `novo.mode.acceptEdits` | Aceitar edições |
| `novo.mode.acceptEdits.help` | Edita arquivos sem perguntar. Comandos ainda pedem permissão. |
| `novo.mode.auto` | Automático |
| `novo.mode.auto.help` | O Claude decide sozinho o que roda, inclusive comandos. |
| `novo.mode.permissive.warn` | Os arquivos da pasta vão ser editados sem você aprovar cada mudança. Você confirma isso no Windows ao começar. |
| `novo.mode.auto.warn` | Comandos e edições podem rodar sem você aprovar. Use só numa pasta que você consiga recuperar. Você confirma isso no Windows ao começar. |
| `novo.mode.native-note` | confirmação no Windows |
| `novo.description` | O que o TechLead vai construir |
| `novo.description.placeholder` | Ex.: uma landing page para a loja, com catálogo e formulário de contato |
| `novo.description.required` | Descreva o projeto para começar. |
| `novo.description.too-long` | Passou de 8.000 caracteres. Encurte para começar. |
| `novo.preflight` | Configurações do projeto |
| `novo.preflight.found` | Encontramos nesta pasta: |
| `novo.preflight.hooks` | Hooks ({n}) |
| `novo.preflight.mcp` | Servidores MCP ({n}) |
| `novo.preflight.allow` | Regras que liberam ferramentas ({n}) |
| `novo.preflight.env` | Variáveis de ambiente (só os nomes) ({n}) |
| `novo.preflight.default-mode` | Modo padrão do projeto: {modo} |
| `novo.preflight.agents` | Agentes ({n}) |
| `novo.preflight.commands` | Comandos ({n}) |
| `novo.preflight.skills` | Skills ({n}) |
| `novo.preflight.generic` | Esta pasta tem configurações do Claude Code do próprio projeto (settings, hooks, MCP, agentes, comandos ou skills). |
| `novo.preflight.why` | Configurações de projeto podem rodar comandos assim que a sessão começa e liberar ferramentas sem perguntar. Só carregue se você confia em quem escreveu este projeto. |
| `novo.preflight.skip` | Não carregar (recomendado) |
| `novo.preflight.load` | Carregar as configurações do projeto |
| `novo.preflight.load.note` | Você confirma no Windows ao começar. Se esses arquivos mudarem, o {app} pergunta de novo. |
| `novo.preflight.previous` | Você já decidiu sobre estas configurações em {data}. Elas não mudaram desde então. |
| `novo.preflight.changed` | Estas configurações mudaram desde a última vez. Confira de novo. |
| `novo.cancel` | Cancelar |
| `novo.start` | Começar com o TechLead |
| `novo.start.disabled` | Escolha a pasta e descreva o projeto para começar. |
| `novo.start.confirming` | Confirmando no Windows… |
| `novo.start.cancelled` | Nada foi iniciado. |
| `novo.start.in-progress` | Já existe um projeto começando. Espere ele abrir. |
| `novo.help.title` | O que vai acontecer |

## configuracoes.md

| Chave | Texto |
|---|---|
| `config.title` | Configurações |
| `config.section.hooks` | Hooks |
| `config.section.access` | Acesso |
| `config.section.sound` | Sons |
| `config.section.appearance` | Aparência |
| `config.hooks.state.installed` | Instalado e íntegro |
| `config.hooks.state.outdated` | Desatualizado |
| `config.hooks.state.missing` | Não instalado |
| `config.hooks.state.broken` | Adulterado ou quebrado |
| `config.hooks.version` | Versão {versao} |
| `config.hooks.version.unavailable` | Versão indisponível |
| `config.hooks.checked` | verificado {quando} |
| `config.hooks.check` | Verificar agora |
| `config.hooks.installed.body` | As sessões do Claude Code aparecem no {app} e podem ser controladas por ele. |
| `config.hooks.outdated.body` | Há uma versão nova dos hooks. A atual continua funcionando, mas atualize para ter as correções. |
| `config.hooks.missing.body` | Sem os hooks, as sessões externas não aparecem aqui e não podem ser controladas. Os projetos iniciados pelo {app} funcionam mesmo assim. |
| `config.hooks.broken.body` | Os hooks do {app} foram alterados ou estão incompletos. O {app} não confia neles e deixa o controle das sessões externas desligado até você reparar. |
| `config.hooks.issue.disable_all_hooks` | O Claude Code está com `disableAllHooks` ligado: nenhum hook roda. Desligue essa opção no `settings.json` do Claude Code. |
| `config.hooks.issue.allow_managed_hooks_only` | Uma política do Claude Code só permite hooks gerenciados, então os do {app} não rodam. Fale com quem administra essa política. |
| `config.hooks.issue.executable_missing` | O programa dos hooks não está no lugar esperado. Repare os hooks para reinstalá-lo. |
| `config.hooks.issue.executable_hash_mismatch` | O programa dos hooks foi alterado e não confere com o do {app}. Repare os hooks para restaurá-lo. |
| `config.hooks.issue.settings_unreadable` | O `settings.json` do Claude Code não pôde ser lido. Confira se ele existe e é um JSON válido. |
| `config.hooks.install` | Instalar hooks |
| `config.hooks.update` | Atualizar hooks |
| `config.hooks.repair` | Reparar hooks |
| `config.hooks.uninstall` | Desinstalar hooks |
| `config.hooks.confirming` | Confirmando no Windows… |
| `config.hooks.done.installed` | Hooks instalados. Backup do `settings.json` criado. |
| `config.hooks.done.no-backup` | Hooks instalados. Não havia `settings.json` para copiar, então nenhum backup foi criado. |
| `config.hooks.done.uninstalled` | Hooks removidos. As sessões externas param de aparecer aqui. Backup do `settings.json` criado. |
| `config.hooks.cancelled` | Nada mudou no `settings.json`. |
| `config.hooks.in-progress` | Já existe uma operação nos hooks em andamento. Espere ela terminar. |
| `config.hooks.uninstall.active` | Há sessões externas ativas. Sem os hooks, elas param de aparecer e o controle delas desliga. |
| `config.hooks.what.title` | O que os hooks fazem |
| `config.hooks.what.observe` | Observar: registram cada evento das sessões num arquivo local, já com os segredos mascarados. |
| `config.hooks.what.control` | Controlar: antes de cada ferramenta, perguntam ao {app} se há mensagem, pausa ou parada para aquele agente. |
| `config.hooks.what.closed` | Com o {app} fechado, eles não atrasam nada: a sessão segue normal e os eventos esperam a próxima abertura. |
| `config.hooks.what.backup` | Antes de qualquer mudança no `settings.json`, o {app} faz um backup com a data. Os seus outros hooks são preservados. |
| `config.hooks.raw-transcripts.title` | Os transcripts do Claude Code guardam o conteúdo bruto |
| `config.hooks.raw-transcripts.body` | O {app} mascara segredos em tudo o que ele guarda. Os transcripts do próprio Claude Code, na pasta de configuração dele, guardam o conteúdo das sessões sem máscara. Apagar o histórico no {app} não apaga esses arquivos. |
| `config.access.title` | Chave da API |
| `config.access.none` | Nenhuma chave configurada |
| `config.access.none.body` | Sem chave, os projetos iniciados pelo {app} usam o login do Claude Code. |
| `config.access.saved.title` | Chave configurada |
| `config.access.saved.body` | A chave fica guardada com a criptografia do Windows e não é mostrada de novo. |
| `config.access.field` | Chave da API |
| `config.access.field.new` | Nova chave |
| `config.access.field.show` | Mostrar o que estou digitando |
| `config.access.save` | Salvar chave |
| `config.access.change` | Trocar chave |
| `config.access.remove` | Remover chave |
| `config.access.invalid.spaces` | A chave não pode ter espaços. |
| `config.access.invalid.length` | A chave precisa ter entre 20 e 512 caracteres. |
| `config.access.saved` | Chave salva. |
| `config.access.changed` | Chave trocada. As próximas sessões usam a nova. |
| `config.access.removed` | Chave removida. |
| `config.access.removed.in-use` | Chave removida. {n, plural, one {# sessão em andamento continua} other {# sessões em andamento continuam}} com a chave anterior até terminar. |
| `config.access.cancelled` | A chave não mudou. |
| `config.access.encryption-unavailable` | A criptografia do Windows não está disponível agora, então a chave não foi salva. O {app} nunca guarda a chave sem criptografia. |
| `config.access.login-note` | Login do Claude Code e chave da API são as duas formas de acesso dos projetos iniciados pelo {app}. Você escolhe em cada Novo projeto. |
| `config.sound.mute` | Mudo |
| `config.sound.volume` | Volume geral |
| `config.sound.bus.ui` | Avisos |
| `config.sound.bus.ui.help` | Erro, precisa de você, onda concluída e projeto entregue. |
| `config.sound.bus.scene` | Sons da cena |
| `config.sound.bus.scene.help` | Teclado, passos e entrega de relatório. |
| `config.sound.bus.ambient` | Ambiente noturno |
| `config.sound.bus.ambient.help` | Um fundo calmo de sala à noite. Vem desligado. |
| `config.sound.bus.volume` | Volume de {barramento} |
| `config.sound.preview` | Ouvir |
| `config.sound.note.focus` | Os sons da cena e o ambiente silenciam quando a janela do {app} está fora de foco. Os avisos continuam. |
| `config.sound.note.windows` | Quando a notificação do Windows já toca som, o {app} não toca o dele. |
| `config.sound.note.replay` | No replay acima de 2×, só os avisos tocam. |
| `config.sound.muted-note` | O mudo geral está ligado: nenhum som toca. |
| `config.appearance.daynight` | Dia e noite na cena |
| `config.appearance.daynight.auto` | Automático pelo horário |
| `config.appearance.daynight.night` | Sempre noite |
| `config.appearance.daynight.day` | Sempre dia |
| `config.appearance.zoom` | Zoom padrão da cena |
| `config.appearance.zoom.auto` | Automático |
| `config.appearance.zoom.auto.help` | 2× numa tela 1080p; mais em telas maiores. |
| `config.appearance.zoom.value` | {n}× |
| `config.appearance.motion` | Movimento |
| `config.appearance.motion.system` | Seguir o sistema |
| `config.appearance.motion.reduce` | Reduzido |
| `config.appearance.motion.full` | Completo |
| `config.appearance.motion.help` | Reduzido tira o pulso, faz os personagens andarem com menos quadros e deixa as transições quase instantâneas. O som não muda. |
| `config.appearance.size` | Tamanho da interface |
| `config.appearance.size.100` | 100 % |
| `config.appearance.size.112` | 112,5 % |
| `config.appearance.size.125` | 125 % |
| `config.appearance.size.150` | 150 % |
| `config.appearance.theme` | Tema |
| `config.appearance.theme.only-dark` | Escuro. É o único tema desta versão. |
| `config.error.read` | Não deu para ler esta configuração. Tente de novo. |
| `config.error.retry` | Tentar de novo |

## confirmacoes.md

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

## notificacoes.md

| Chave | Texto |
|---|---|
| `notif.needs-you.permission` | {agente} ({area}) precisa de você: uma permissão. |
| `notif.needs-you.question` | {agente} ({area}) precisa de você: responder uma pergunta. |
| `notif.needs-you.plan` | O TechLead precisa de você: aprovar o plano. |
| `notif.needs-you.external` | {agente} ({area}) precisa de você na sessão do Claude. |
| `notif.wave-done` | Onda concluída. O time segue para a próxima. |
| `notif.error.repeated` | {agente} ({area}) falhou 3 vezes seguidas. Veja o que aconteceu no {app}. |
| `notif.error.session` | A sessão parou por um erro. Veja o que aconteceu no {app}. |
| `notif.error.expired` | Um pedido ficou 30 min sem resposta e foi negado. |
| `notif.delivered` | Projeto entregue! O TechLead mandou o relatório final. |
| `notif.summary` | Mais {n} avisos. Abra o {app} para ver. |
| `notif.visitor` | Um visitante |
| `notif.toast.open` | Abrir |
| `notif.toast.dismiss` | Dispensar |
| `notif.session-gone` | Esta sessão não existe mais. |
