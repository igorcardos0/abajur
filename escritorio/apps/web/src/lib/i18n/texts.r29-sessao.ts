// App microcopy of the R29 round (2026-10-29): stop and resume of a session, sounds and the session notices. Same voice
// and same ICU subset as the generated file; `t()` reads the generated texts first and then these. `app-messages.ts`
// merges the parts, and the test in `app-messages.test.ts` fails while a key exists in two places. Never put agent
// content here.
export const R29_SESSION_TEXTS = {
  'escritorio.menu.stop-session.which':
    'Parar a sessão de {projeto} ({origem}, iniciada às {hora})',
  'escritorio.origin.external': 'Claude Code',
  'escritorio.origin.hosted': 'hospedada pelo Abajur',
  'escritorio.stopped.title': 'Sessão parada pelo Abajur às {hora}',
  'escritorio.stopped.body':
    'Os agentes desta sessão não usam ferramentas até você retomar. Mandar uma nova mensagem nessa sessão do Claude Code também retoma.',
  'escritorio.stopped.resume': 'Retomar',
  'escritorio.stopped.resumed': 'Sessão retomada. Os agentes voltam a trabalhar no próximo passo.',
  'escritorio.stopped.not-stopped': 'Esta sessão já não estava parada.',
  'console.permission.closed.expired':
    'Encerrado sem resposta: o tempo acabou ou o agente foi parado. O agente recebeu uma negação.',
  'console.permission.closed.aborted':
    'Este pedido foi cancelado porque a sessão foi interrompida.',
} as const;
