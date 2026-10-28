// Official app microcopy that is not in docs/design/ux/microcopy.md yet (O2-FE-02). Same voice and same ICU subset as
// the generated file; `t()` reads the generated texts first and then these. Owner: frontend-performance-seo (data layer, metrics). Each front edits only its
// own file; `app-messages.ts` merges them. When the design brings a key into microcopy.md, delete it here: the test in
// `app-messages.test.ts` fails while a key exists in both places (or in two of these files).
// Never put agent content here.
export const DATA_TEXTS = {
  // Metrics v1 (getMetricsV1, docs/design/ux/metricas.md): tool categories of M-07 (docs/dados/metricas.md)
  'metricas.category.leitura': 'Leitura',
  'metricas.category.escrita': 'Escrita',
  'metricas.category.comando': 'Comando',
  'metricas.category.web': 'Web',
  'metricas.category.delegacao': 'Delegação',
  'metricas.category.interacao': 'Interação',
  'metricas.category.planejamento': 'Planejamento',
  'metricas.category.mcp': 'Conector (MCP)',
  'metricas.category.outras': 'Outras',
  // Project scope: what the project aggregate has instead of per-agent figures
  'metricas.chart.duration.by-type': 'Duração por tipo de agente',
  'metricas.chart.tokens.by-area': 'Tokens por área',
  'metricas.chart.pick-session': 'Escolha uma sessão em "Sessões" para ver este gráfico.',
  // Task timeline
  'metricas.chart.tasks.col.task': 'Tarefa',
  'metricas.chart.tasks.col.wave': 'Onda',
  // Stale aggregate (QA-204): the figure is being derived, not missing
  'metricas.unavailable.tokens.stale':
    'Calculando: os tokens aparecem assim que a leitura terminar.',
  // Bottlenecks
  'metricas.bottlenecks.slowest.average': 'média de {tempo}',
  'metricas.bottlenecks.stuck.waiting': 'Esperando você por {tempo}',
  'metricas.bottlenecks.errors': 'Mais erros',
  'metricas.bottlenecks.errors.item': '{nome} · {n, plural, one {# erro} other {# erros}}',
  'metricas.bottlenecks.none': 'Nada a destacar aqui.',
  // Duration of something that has not ended (metricas.md M-01 v1.1, P-8): the figure is partial, "up to now", not an estimate
  'metricas.duration.in-progress': 'em andamento',
  'metricas.duration.partial': '{tempo} · em andamento',
  // Sessions of the project (`sessionsList`)
  'metricas.sessions.title': 'Sessões do projeto',
  'metricas.sessions.col.start': 'Início',
  'metricas.sessions.col.agents': 'Agentes',
  'metricas.sessions.col.waves': 'Ondas',
  'metricas.sessions.active': 'em andamento',
} as const;
