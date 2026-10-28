// Official app microcopy that is not in docs/design/ux/microcopy.md yet (O2-FE-02). Same voice and same ICU subset as
// the generated file; `t()` reads the generated texts first and then these. Owner: frontend-ui (shell, building, office, replay, feedback, untrusted). Each front edits only its
// own file; `app-messages.ts` merges them. When the design brings a key into microcopy.md, delete it here: the test in
// `app-messages.test.ts` fails while a key exists in both places (or in two of these files).
// Never put agent content here.
export const SHELL_TEXTS = {
  // Landmarks and live regions
  'shell.toasts.label': 'Notificações do app',
  'shell.banners.label': 'Avisos',
  'shell.connection.detail.title': 'Detalhes da conexão',
  'shell.connection.state.live': 'ao vivo',
  'shell.connection.state.catching-up': 'atualizando',
  'shell.connection.state.stopped': 'parada',
  // Link between the window and the app (O2-FE-02; docs/design/ux/README.md section 5, G6 and G8)
  'shell.connection.reconnecting': 'Reconectando…',
  'shell.connection.unavailable': 'Sem contato com o {app}',
  'shell.connection.detail.link': 'Contato com o {app}: {estado}',
  'shell.connection.link.connected': 'funcionando',
  'shell.connection.link.reconnecting': 'tentando de novo',
  'shell.connection.link.unavailable': 'sem contato',
  'shell.connection.detail.link-stale': 'O que aparece abaixo pode estar desatualizado.',
  'shell.connection.detail.pending':
    '{n, plural, one {# evento ainda não lido} other {# eventos ainda não lidos}}',
  'global.reconnecting.text':
    'Reconectando ao {app}… O que está na tela fica só para leitura até voltar.',
  'global.catching-up.pending':
    'Lendo os eventos guardados enquanto o {app} estava fechado… {n, plural, one {Falta # evento.} other {Faltam # eventos.}}',
  'global.ipc-restored': 'A janela voltou a falar com o {app}.',
  // Ingestion codes (`IngestStateView.lastErrorCode`, SR-126/SR-127). Key = `ingest-code.` + code with `_` as `-`.
  'ingest-code.disk-low':
    'O disco está com pouco espaço livre (menos de 2 GB). O {app} continua lendo os eventos, mas libere espaço antes que acabe.',
  'ingest-code.disk-critical':
    'O disco quase não tem mais espaço (menos de 500 MB). O {app} está guardando só o essencial de cada evento, sem o conteúdo. Libere espaço no disco agora.',
  'ingest-code.db-integrity-failed':
    'O arquivo do histórico do {app} está com defeito e não foi mexido. A leitura de eventos parou e não volta sozinha: feche e abra o {app}. Os eventos novos ficam guardados e não se perdem.',
  'ingest-code.db-backup-failed':
    'O {app} não conseguiu fazer a cópia de segurança antes de atualizar o histórico, então nada foi atualizado. Ele tenta de novo sozinho em alguns instantes.',
  'ingest-code.disk-full':
    'O disco ficou sem espaço e o {app} não consegue gravar os eventos. Libere espaço no disco: ele tenta de novo sozinho e os eventos guardados não se perdem.',
  'ingest-code.io-error':
    'O {app} não conseguiu gravar no disco. Ele tenta de novo sozinho; se continuar, feche e abra o {app}. Os eventos guardados não se perdem.',
  'ingest-code.db-open-failed':
    'O {app} não conseguiu abrir o arquivo do histórico. Ele tenta de novo sozinho; se continuar, feche e abra o {app}. Os eventos novos ficam guardados e não se perdem.',
  'ingest-code.worker-crashed':
    'A leitura de eventos falhou várias vezes seguidas e foi parada. Feche e abra o {app}. Os eventos novos ficam guardados e não se perdem.',
  // Links opened from agent text (SR-081, L-21): the main asks in a native dialog
  'link.copy': 'Copiar link',
  'link.copied': 'Link copiado.',
  'link.copy-failed': 'Não deu para copiar o link.',
  'link.host-blocked.title': 'O {app} não abre links desse site.',
  'link.host-blocked.body': 'Copie o link e abra onde preferir.',
  'shell.needs-you.open': 'Abrir a sessão {projeto}',
  'shell.needs-you.reason.attention': 'precisa de você',
  'shell.needs-you.reason.permission': '{n, plural, one {# permissão} other {# permissões}}',
  'shell.needs-you.reason.question': '{n, plural, one {# pergunta} other {# perguntas}}',
  'shell.needs-you.reason.plan': 'aprovar o plano',
  'shell.skip-link': 'Ir para o conteúdo',
  // Shortcuts dialog (docs/design/ux/README.md section 6)
  'shortcuts.action.building': 'Prédio',
  'shortcuts.action.history': 'Histórico',
  'shortcuts.action.metrics': 'Métricas',
  'shortcuts.action.settings': 'Configurações',
  'shortcuts.action.new-project': 'Novo projeto',
  'shortcuts.action.shortcuts': 'Atalhos',
  'shortcuts.action.region-next': 'Próxima região',
  'shortcuts.action.region-prev': 'Região anterior',
  'shortcuts.action.escape':
    'Fecha o menu, a caixa de detalhes, a gaveta ou o painel (nessa ordem)',
  'shortcuts.action.list': 'Abre ou fecha a lista de agentes',
  'shortcuts.action.mute': 'Silencia ou liga o som',
  'shortcuts.action.next-agent': 'Próximo agente',
  'shortcuts.action.prev-agent': 'Agente anterior',
  'shortcuts.action.nearest': 'Agente mais próximo na direção',
  'shortcuts.action.open-panel': 'Abre o painel do agente selecionado',
  'shortcuts.action.zoom': 'Aproxima, afasta e volta ao zoom padrão',
  'shortcuts.action.camera': 'Move a câmera',
  'shortcuts.action.follow': 'Segue o agente selecionado',
  'shortcuts.action.center': 'Mostra o escritório inteiro',
  'shortcuts.action.send': 'Manda a mensagem',
  'shortcuts.action.play': 'Toca ou pausa',
  'shortcuts.action.seek': 'Volta ou avança 5 s (com Shift, 30 s)',
  'shortcuts.action.marker': 'Marcador anterior ou próximo',
  'shortcuts.action.speed': 'Velocidade menor ou maior',
  'shortcuts.action.start-end': 'Início ou fim',
  // Building
  'predio.live.grouped':
    '{n, plural, one {# sessão mudou de estado.} other {# sessões mudaram de estado.}}',
  'predio.card.link-label': '{projeto}, {titulo}, {origem}, {status}{extra}, {agentes}',
  'predio.card.needs-you-extra': ', precisa de você',
  'predio.facade.window-needs-you': 'precisa de você',
  'predio.facade.prev': 'Andar anterior',
  'predio.facade.next': 'Próximo andar',
  'predio.facade.floor': 'Andar {n} de {total}',
  // History
  'replay.history.caption': 'Execuções',
  'replay.history.rever-label': 'Rever {projeto}, {sessao}',
  'replay.history.filters': 'Filtros',
  'replay.history.filters.count': 'Filtros ({n})',
  'replay.history.filter.project': 'Projeto',
  'replay.history.filter.origin': 'Origem',
  'replay.history.filter.all': 'Todos',
  'replay.history.filter.clear': 'Limpar filtros',
  'replay.history.error.retry': 'Tentar de novo',
  'replay.history.error-more': 'Não deu para carregar mais execuções.',
  // Scene / office
  'escritorio.hud.volume': 'Volume',
  'escritorio.header.tabs': 'Abas da sessão',
  'escritorio.list.filter.label': 'Filtrar agentes',
  'escritorio.list.grid-label': 'Agentes da sessão',
  'escritorio.list.arrived': '{rotulo} chegou ao escritório.',
  'escritorio.list.left-announce': '{rotulo} saiu do escritório.',
  'escritorio.board.open': 'Ver o quadro',
  'escritorio.board.unavailable': 'Quadro indisponível',
  'escritorio.board.truncated': 'Mostrando o começo do quadro.',
  // Replay
  'replay.timeline.label': 'Linha do tempo da execução',
  'replay.timeline.legend': 'Legenda dos marcadores',
  'replay.timeline.jump': 'Ir para…',
  'replay.timeline.zoom-in': 'Aproximar a linha do tempo',
  'replay.timeline.zoom-out': 'Afastar a linha do tempo',
  'replay.timeline.zoom-reset': 'Linha do tempo inteira',
  'replay.transport.label': 'Controles do replay',
  'replay.go-live-hint': 'Abre o escritório ao vivo desta sessão',
  'replay.metrics': 'Métricas',
  'replay.marker.group-label': '{n, plural, one {# evento} other {# eventos}} perto de {hora}',
  'replay.menu': 'Mais opções do replay',
} as const;
