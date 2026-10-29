// Official app microcopy that is not in docs/design/ux/microcopy.md yet (O2-FE-02). Same voice and same ICU subset as
// the generated file; `t()` reads the generated texts first and then these. Owner: frontend-cro-analytics (agent panel, console, new project, settings, native confirm). Each front edits only its
// own file; `app-messages.ts` merges them. When the design brings a key into microcopy.md, delete it here: the test in
// `app-messages.test.ts` fails while a key exists in both places (or in two of these files).
// Never put agent content here.
export const CONTROL_TEXTS = {
  // Errors of the contract that the microcopy "Erros do IPC" does not cover yet. `problemText()` builds the key from the code.
  'errors.queue-full':
    'O agente ainda não leu as mensagens que já estão na fila. Espere um pouco e mande de novo.',
  'errors.session-limit-reached':
    'O {app} já está com o máximo de sessões abertas ao mesmo tempo. Pare uma delas e tente de novo.',
  // O2-BE-03e (P-6): the main answers this BEFORE the Windows dialog and leaves the settings.json of Claude Code untouched. The
  // main's own `detail` is never shown (problemText), so the text has to serve the installed app and the source checkout.
  'errors.hooks-binaries-missing':
    'O {app} não achou os programas dos hooks nesta instalação, e o settings.json do Claude Code não foi mexido. Instale o {app} de novo. Quem roda o código-fonte precisa gerar os programas antes: veja a seção 12.8 do runbook de infraestrutura.',

  // The window lost contact with the app: the screens only read (O2-FE-02, global strip G8)
  'ipc.readonly.reconnecting':
    'Sem contato com o {app} agora. Esta tela fica só para leitura até voltar.',
  'ipc.readonly.unavailable':
    'Sem contato com o {app}. Feche e abra o {app} para voltar a mexer nesta tela.',

  // Simulated native dialog (the real one is opened by the main process, docs/design/ux/confirmacoes.md)
  'confirm.sim.badge': 'Simulação do diálogo do Windows',
  'confirm.sim.note': 'Este diálogo é uma simulação. No {app} instalado, é o Windows que o abre.',
  'confirm.sim.queue':
    'Mais {n, plural, one {# confirmação espera} other {# confirmações esperam}} depois desta.',
  'confirm.generic.agent': 'agente',
  'confirm.generic.project': 'o projeto',
  'confirm.generic.session': 'a sessão',
  'confirm.generic.folder': 'a pasta escolhida',
  'confirm.generic.tool': 'ferramenta',
  'confirm.generic.rule': 'regra da sessão',
  'confirm.c4.item.settings': 'configurações do projeto (settings, hooks e regras)',
  'confirm.c4.item.mcp': 'servidores MCP',
  'confirm.c9.detail.no-count':
    '{sessoes, plural, one {# sessão será apagada} other {# sessões serão apagadas}} deste computador. Não dá para desfazer. Os transcripts do próprio Claude Code, na pasta de configuração dele, não são apagados e continuam com o conteúdo bruto.',
  'confirm.hooks.entry': '{sinal} {evento} → {executavel} ({papel})',
  'confirm.hooks.role.observe': 'observar',
  'confirm.hooks.role.control': 'controlar',
  // C13: open a link in the browser (`openExternal`, SR-081). Not in confirmacoes.md yet.
  'confirm.c13.message': 'Abrir este link no navegador?',
  'confirm.c13.detail':
    'O {app} vai abrir {endereco} no seu navegador padrão. O link veio de um texto de fora do app: confira o domínio antes de abrir.',
  'confirm.c13.action': 'Abrir link',

  // Agent panel
  'painel.action.message.label': 'Mandar mensagem para {rotulo}',
  'painel.action.pause.label': 'Pausar {rotulo}',
  'painel.action.resume.label': 'Retomar {rotulo}',
  'painel.action.stop.label': 'Parar {rotulo}',
  'painel.control.unavailable.session-ended':
    'A sessão terminou. Não dá mais para mandar nada aos agentes.',
  'painel.section.timeline.category': 'Categoria',
  'painel.section.timeline.all': 'Todas',
  'painel.timeline.no-detail': 'Esta ferramenta não guardou entrada nem saída.',
  'painel.message.sent': 'Enviada · ele lê assim que terminar o passo atual',

  // Console
  'console.region': 'Console da sessão',
  'console.chat.label': 'Conversa com o TechLead',
  'console.pending.region': 'Pendências e sessão',
  'console.pending.kind.permission': '{ferramenta} · {agente}',
  'console.mode.menu-label': 'Escolha o modo de permissão',
  'console.mode.unknown': 'Não deu para ler o modo de permissão desta sessão.',
  'console.mode.unchanged': 'O modo não mudou.',
  'console.mode.current': 'em uso',
  'console.stop.stopped': 'Sessão parada.',
  'console.session.agents': '{n, plural, one {# agente ativo} other {# agentes ativos}}',
  'console.interrupting': 'Interrompendo…',
  'console.project-settings.loaded': 'Settings do projeto: carregados',
  'console.speech.announce': 'Nova fala do TechLead.',
  // USO-07: between one card and the next the TechLead (or the agents it delegated to) may work for minutes. `{acao}` is the
  // phrase of the balloon dictionary ("Lendo arquivos"), never agent content.
  'console.working': 'O TechLead está trabalhando…',
  'console.working.action': 'O TechLead está trabalhando · {acao}',
  // USO-08: the host ends the session with `AUTH_REQUIRED` when the Claude Code has no login. The notice is in Portuguese; the
  // CLI's English text never shows as the TechLead's speech. `console.auth-required.*` are the pieces of one sentence: before
  // `claude` (shown as code), between it and the link, and the link to Configurações > Acesso. The spaces are put by the view.
  'console.auth-required.before': 'Você não está conectado ao Claude Code. Abra um terminal, rode',
  'console.auth-required.middle': 'e use /login, ou use uma chave de API em',
  'console.auth-required.link': 'Configurações',
  // USO-13: after the app was reopened the console is rebuilt from the timeline. What the user typed or chose is not stored
  // there (only ids and the SHA-256), so the question says it was answered and a message is a line without its words.
  'console.question.done.no-summary': 'Respondido às {hora}',
  'console.history.message': 'Você mandou uma mensagem às {hora}.',
  'console.question.other.label': 'Outro: sua resposta',
  'console.question.too-long': 'A resposta passou do tamanho aceito. Encurte para enviar.',
  'console.plan.changes.required': 'Escreva o que mudar para pedir mudanças.',
  'console.permission.path': 'Arquivo',
  'console.permission.domain': 'Domínio',
  'console.permission.diff-heading': 'Mudança',
  'console.permission.content': 'Conteúdo',
  // The three answers of a permission card and the session rule in words (hosted-perms, 2026-10-28: the user found
  // "Aprovar uma vez" / "Aprovar para a sessão" and the "Conflito com o estado atual" toast confusing). They replace
  // `console.permission.allow-once` / `.allow-session` of the microcopy until the design adopts them.
  'console.permission.approve-once': 'Aprovar só desta vez',
  'console.permission.approve-session': 'Aprovar para esta sessão',
  'console.permission.session-rule':
    'Aprovar para esta sessão permite {regra} sem perguntar de novo, até a sessão terminar.',
  'console.permission.no-rule.title': 'Não deu para aprovar para esta sessão',
  'console.permission.no-rule':
    'Este pedido não pode valer para a sessão inteira. Aprove só desta vez ou negue.',
  // The rule in words: what "Aprovar para esta sessão" lets the agents do (session-rule.ts). Verb in the infinitive, to fit
  // `console.permission.session-rule` and the line of the answered card.
  'console.permission.rule.command': 'rodar o comando {comando}',
  'console.permission.rule.command-prefix': 'rodar comandos que começam com {comando}',
  'console.permission.rule.command-any': 'rodar qualquer comando',
  // Reads say "só leitura" (docs/techlead/pedidos/hosted-session-approve.md: a read rule never lets the agents write).
  'console.permission.rule.read-folder': 'ler arquivos em {caminho} e nas subpastas (só leitura)',
  'console.permission.rule.read-file': 'ler o arquivo {caminho} (só leitura)',
  'console.permission.rule.read': 'ler {caminho} (só leitura)',
  'console.permission.rule.read-any': 'ler qualquer arquivo (só leitura)',
  'console.permission.rule.search-folder': 'procurar arquivos em {caminho} e nas subpastas',
  'console.permission.rule.search': 'procurar em {caminho}',
  'console.permission.rule.search-any': 'procurar em qualquer pasta',
  'console.permission.rule.edit-folder': 'editar arquivos em {caminho} e nas subpastas',
  'console.permission.rule.edit': 'editar {caminho}',
  'console.permission.rule.edit-any': 'editar qualquer arquivo',
  'console.permission.rule.write-folder':
    'criar ou substituir arquivos em {caminho} e nas subpastas',
  'console.permission.rule.write': 'criar ou substituir {caminho}',
  'console.permission.rule.write-any': 'criar ou substituir qualquer arquivo',
  'console.permission.rule.fetch-domain': 'abrir páginas de {dominio}',
  'console.permission.rule.fetch-any': 'abrir qualquer página',
  'console.permission.rule.web-search': 'pesquisar na web',
  'console.permission.rule.mcp': 'usar {ferramenta} do conector {servidor}',
  'console.permission.rule.mcp-server': 'usar o conector {servidor}',
  'console.permission.rule.tool': 'usar o {ferramenta}',
  'console.permission.rule.other': 'usar {regra}',
  'console.announce.question': 'Nova pergunta do TechLead.',
  'console.announce.plan': 'O TechLead propôs um plano.',
  'console.announce.permission': 'Nova permissão: {titulo}',

  // New project
  'novo.region': 'Formulário de novo projeto',
  'novo.folder.picked.warnings': '{n, plural, one {# aviso} other {# avisos}}',
  'novo.folder.announce': 'Pasta escolhida: {caminho}. {avisos}',
  'novo.folder.cancelled': 'Nenhuma pasta foi escolhida.',
  'novo.access.key.sheet.body': 'Salve a chave para começar este projeto com a chave da API.',
  'novo.mode.table.title': 'O que cada modo faz',
  'novo.mode.table.mode': 'Modo',
  'novo.mode.table.effect': 'O que faz',
  'novo.preflight.choice': 'O que fazer com essas configurações',
  'novo.preflight.truncated': 'A lista foi cortada: a pasta tem mais itens do que os mostrados.',
  'novo.start.starting': 'Começando…',
  'novo.start.pending':
    'A sessão ainda está começando. Ela aparece no prédio assim que ficar pronta.',
  'novo.footer.region': 'Ações do formulário',

  // Settings
  'config.nav.label': 'Seções das configurações',
  'config.hooks.status.label': 'Status dos hooks',
  'config.hooks.issues.title': 'Problemas encontrados',
  'config.hooks.dry-run.body':
    'A confirmação no Windows mostra as entradas que serão acrescentadas ou trocadas antes de qualquer mudança.',
  'config.hooks.backup-name': 'Arquivo do backup: {arquivo}',
  'config.access.field.hide': 'Esconder o que estou digitando',
  'config.access.new-key.hint': 'Cole a chave. Ela não aparece de novo depois de salva.',
  'config.sound.volume.value': '{n} %',
  'config.appearance.zoom.help': 'O zoom em que a cena abre.',
  'config.appearance.size.help': 'Muda o tamanho do texto e dos controles. A cena não muda.',
} as const;
