// Texts the screens need that are NOT in docs/design/ux/microcopy.md yet. Registered in apps/web/SEAMS.md ("Pedidos
// entre frentes") for the lead to confirm with the design; until then they live here, in one place, formatted like
// `t()`. When a key lands in the microcopy, move the call to `t()` and delete the entry. Never put agent content here.
import { APP_NAME, format, type MessageParams } from '@/lib/i18n';

export const PENDING_TEXTS = {
  // Landmarks and live regions
  'shell.toasts.label': 'Notificações do app',
  'shell.banners.label': 'Avisos',
  'shell.connection.detail.title': 'Detalhes da conexão',
  'shell.connection.state.live': 'ao vivo',
  'shell.connection.state.catching-up': 'atualizando',
  'shell.connection.state.stopped': 'parada',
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
  'shortcuts.action.escape': 'Fecha menu, popover, gaveta ou painel',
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
  'predio.live.grouped': '{n} sessões mudaram de estado',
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
  'replay.marker.group-label': '{n} eventos perto de {hora}',
  'replay.menu': 'Mais opções do replay',
} as const;

export type PendingKey = keyof typeof PENDING_TEXTS;

/** Like `t()` for texts pending in the microcopy. `{app}` and plurals work the same way. */
export function tp(key: PendingKey, params: MessageParams = {}): string {
  return format(PENDING_TEXTS[key], { app: APP_NAME, ...params });
}
