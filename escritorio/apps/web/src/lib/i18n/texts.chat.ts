// App microcopy of the "Conversa do time" (2026-10-29): the floating chat where the agents of a session talk in plain words.
// Same voice and same ICU subset as the generated file; `app-messages.ts` merges it. The `{tarefa}`, `{resumo}`, `{texto}`
// and `{pergunta}` values are agent content and the view shows the whole sentence as text only (PlainText). The numbered
// keys are phrasings of the same line, picked per message so the chat does not repeat itself.
export const CHAT_TEXTS = {
  'chat.title': 'Conversa do time',
  'chat.open': 'Abrir a conversa do time',
  'chat.minimize': 'Minimizar a conversa do time',
  'chat.unread': '{n, plural, one {# nova} other {# novas}}',
  'chat.caption':
    'Resumo automático do que os agentes dizem entre si, tirado dos eventos da sessão.',
  'chat.empty.none':
    'Nenhuma sessão ainda. Quando o time começar a trabalhar, a conversa aparece aqui.',
  'chat.empty.quiet':
    'Ninguém conversou ainda nesta sessão. Quando alguém chamar um agente, aparece aqui.',
  'chat.loading': 'Carregando a conversa…',
  'chat.error': 'Não deu para ler a conversa desta sessão.',
  'chat.retry': 'Tentar de novo',
  'chat.you': 'Você',
  'chat.team': 'equipe',
  'chat.header': '{de} → {para}',
  'chat.call.0': '{nome}, preciso de você: {tarefa}',
  'chat.call.1': '{nome}, sua vez: {tarefa}',
  'chat.call.2': '{nome}, pega essa pra mim: {tarefa}',
  'chat.call.notask': '{nome}, preciso de você numa tarefa.',
  'chat.ack.0': 'Ok, chefe! Deixa comigo.',
  'chat.ack.1': 'Fechado, chefe! Já estou nisso.',
  'chat.ack.2': 'Beleza, chefe! Começando agora.',
  'chat.plan': 'Vou pedir {lista}.',
  'chat.plan.item': 'pro {nome} ({tarefa})',
  'chat.plan.item.notask': 'pro {nome}',
  'chat.list.and': ' e ',
  'chat.done.ok.0': 'Pronto, chefe! {resumo}',
  'chat.done.ok.1': 'Feito, chefe! {resumo}',
  'chat.done.ok.2': 'Terminei, chefe! {resumo}',
  'chat.done.ok.task': 'Pronto, chefe! Terminei: {tarefa}',
  'chat.done.ok.bare': 'Pronto, chefe! Terminei.',
  'chat.done.caveat': 'Pronto, chefe, mas com ressalvas: {resumo}',
  'chat.done.caveat.bare': 'Terminei, chefe, mas com ressalvas. Está no relatório.',
  'chat.done.blocked': 'Chefe, travei aqui: {resumo}',
  'chat.done.blocked.bare': 'Chefe, travei e preciso de ajuda.',
  'chat.done.failed': 'Chefe, deu problema: {resumo}',
  'chat.done.failed.bare': 'Chefe, deu problema e eu parei.',
  'chat.done.stopped': 'Parei aqui, chefe.',
  'chat.question': 'Tenho uma pergunta pra você: {pergunta}',
} as const;
