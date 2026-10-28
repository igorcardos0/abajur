// Texts of the C front (agent panel, console, new project, settings, simulated native dialog) that are NOT in
// docs/design/ux/microcopy.md yet. Same idea as `src/lib/format/pending-texts.ts` (owned by sub A, which C may not edit):
// one place, formatted like `t()`, registered in docs/techlead/pedidos/O1-FE-01b.md ("frontend-cro-analytics") for the
// lead to confirm with the design. When a key lands in the microcopy, move the call to `t()` and delete the entry.
// Never put agent content here.
import { APP_NAME, format, type MessageParams } from '@/lib/i18n';

export const PENDING_TEXTS = {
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

  // Agent panel
  'painel.action.message.label': 'Mandar mensagem para {rotulo}',
  'painel.action.pause.label': 'Pausar {rotulo}',
  'painel.action.resume.label': 'Retomar {rotulo}',
  'painel.action.stop.label': 'Parar {rotulo}',
  'painel.control.unavailable.session-ended':
    'A sessão terminou: não dá para agir sobre os agentes.',
  'painel.section.timeline.category': 'Categoria',
  'painel.section.timeline.all': 'Todas',
  'painel.timeline.no-detail': 'Esta ferramenta não guardou entrada nem saída.',

  // Console
  'console.region': 'Console da sessão',
  'console.chat.label': 'Conversa com o TechLead',
  'console.pending.region': 'Pendências e sessão',
  'console.pending.kind.permission': '{ferramenta} · {agente}',
  'console.mode.menu-label': 'Escolha o modo de permissão',
  'console.mode.unknown': 'Modo de permissão não informado pelo serviço.',
  'console.mode.unchanged': 'O modo não mudou.',
  'console.mode.current': 'em uso',
  'console.stop.stopped': 'Sessão parada.',
  'console.session.agents': '{n, plural, one {# agente ativo} other {# agentes ativos}}',
  'console.question.other.label': 'Outro: sua resposta',
  'console.question.too-long': 'A resposta passou do tamanho aceito. Encurte para enviar.',
  'console.plan.changes.required': 'Escreva o que mudar para pedir mudanças.',
  'console.permission.path': 'Arquivo',
  'console.permission.domain': 'Domínio',
  'console.permission.diff-heading': 'Mudança',
  'console.permission.content': 'Conteúdo',
  'console.announce.question': 'Nova pergunta do TechLead.',
  'console.announce.plan': 'O TechLead propôs um plano.',
  'console.announce.permission': 'Nova permissão: {titulo}',
  'console.step.unknown': 'sem informação',

  // New project
  'novo.region': 'Formulário de novo projeto',
  'novo.folder.picked.warnings': '{n, plural, one {# aviso} other {# avisos}}',
  'novo.folder.announce': 'Pasta escolhida: {caminho}. {avisos}',
  'novo.folder.cancelled': 'Nenhuma pasta foi escolhida.',
  'novo.access.key.sheet.body': 'Salve a chave para usar o acesso por chave da API neste projeto.',
  'novo.mode.table.title': 'O que cada modo faz',
  'novo.mode.table.mode': 'Modo',
  'novo.mode.table.effect': 'O que faz',
  'novo.preflight.choice': 'O que fazer com elas',
  'novo.preflight.list-unavailable':
    'A lista detalhada do que há na pasta ainda não está disponível.',
  'novo.start.starting': 'Começando…',
  'novo.footer.region': 'Ações do formulário',

  // Settings
  'config.nav.label': 'Seções das configurações',
  'config.hooks.status.label': 'Status dos hooks',
  'config.hooks.issues.title': 'Problemas encontrados',
  'config.hooks.dry-run.body':
    'A confirmação no Windows mostra as entradas que serão acrescentadas ou trocadas antes de qualquer mudança.',
  'config.access.field.hide': 'Esconder o que estou digitando',
  'config.access.new-key.hint': 'Cole a chave. Ela não aparece de novo depois de salva.',
  'config.access.cancel-edit': 'Cancelar',
  'config.sound.volume.value': '{n} %',
  'config.appearance.zoom.help': 'O zoom em que a cena abre.',
  'config.appearance.size.help': 'Muda o tamanho do texto e dos controles. A cena não muda.',
} as const;

export type PendingKey = keyof typeof PENDING_TEXTS;

/** Like `t()` for texts pending in the microcopy. `{app}` and plurals work the same way. */
export function tpc(key: PendingKey, params: MessageParams = {}): string {
  return format(PENDING_TEXTS[key], { app: APP_NAME, ...params });
}
