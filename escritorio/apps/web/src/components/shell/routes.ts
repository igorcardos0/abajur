// Route table of the app (static export: the session travels in the query string, never in a path segment).
// docs/design/ux/README.md section 2. Every href ends with a slash (`trailingSlash: true`).
export type SessionTab = 'escritorio' | 'console' | 'metricas';

export const ROUTES = {
  building: '/',
  history: '/historico/',
  metrics: '/metricas/',
  newProject: '/novo-projeto/',
  settings: '/configuracoes/',
} as const;

/**
 * `focusPending` (C-13) is for the links that say "Responder pergunta" / "Abrir permissão": the console opens with the focus on
 * the first request waiting for the user. Only with `aba=console`; changing the tab drops it.
 */
export function sessionHref(
  sessionId: string,
  tab?: SessionTab,
  options: { readonly focusPending?: boolean } = {},
): string {
  const params = new URLSearchParams({ id: sessionId });
  if (tab && tab !== 'escritorio') params.set('aba', tab);
  if (tab === 'console' && options.focusPending === true) params.set('foco', 'pedido');
  return `/sessao/?${params.toString()}`;
}

export function replayHref(sessionId: string, atIso?: string): string {
  const params = new URLSearchParams({ id: sessionId });
  if (atIso) params.set('t', atIso);
  return `/replay/?${params.toString()}`;
}

export function projectMetricsHref(projectId: string): string {
  return `/metricas/?${new URLSearchParams({ projeto: projectId }).toString()}`;
}

export function parseSessionTab(value: string | null): SessionTab {
  return value === 'console' || value === 'metricas' ? value : 'escritorio';
}
