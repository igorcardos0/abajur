// Pure rules of the building screen (docs/design/ux/predio.md sections 4-6): grouping into "Ativas" and "Recentes",
// filters, ordering and the facade windows. No React, no I/O, so every rule is unit-tested.
import type { UiPrefs } from '@/lib/prefs';
import type { SessionItem } from '@/components/shell/use-overview';

export const ACTIVE_STATUSES = ['active', 'idle', 'waiting_user', 'stopping'] as const;
export const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RECENT_PAGE = 12;
export const FACADE_COLUMNS = 6;
export const FACADE_MAX_FLOORS = 4;

export function isActive(session: SessionItem): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(session.status);
}

export interface BuildingFilters {
  readonly origin: UiPrefs['buildingOrigin'];
  readonly status: UiPrefs['buildingFilter'];
  readonly project: string;
}

export function activeFilterCount(filters: BuildingFilters): number {
  return (
    (filters.origin === 'all' ? 0 : 1) +
    (filters.status === 'all' ? 0 : 1) +
    (filters.project === 'all' ? 0 : 1)
  );
}

export function applyFilters(
  sessions: readonly SessionItem[],
  filters: BuildingFilters,
): SessionItem[] {
  return sessions.filter((session) => {
    if (filters.origin !== 'all' && session.origin !== filters.origin) return false;
    if (filters.project !== 'all' && session.projectId !== filters.project) return false;
    switch (filters.status) {
      case 'all':
        return true;
      case 'active':
        return isActive(session);
      case 'needs-you':
        return session.needsAttention;
      case 'ended':
        return !isActive(session);
    }
  });
}

export type SortKey = UiPrefs['buildingSort'];

/** Stable ordering: needs-you first (default), most recent first, or project A-Z (then most recent). */
export function sortSessions(
  sessions: readonly SessionItem[],
  sort: SortKey,
  projectName: (projectId: string) => string,
): SessionItem[] {
  const recent = (a: SessionItem, b: SessionItem) =>
    Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt);
  const copy = [...sessions];
  switch (sort) {
    case 'status':
      return copy.sort(
        (a, b) => Number(b.needsAttention) - Number(a.needsAttention) || recent(a, b),
      );
    case 'recent':
      return copy.sort(recent);
    case 'project':
      return copy.sort(
        (a, b) =>
          projectName(a.projectId).localeCompare(projectName(b.projectId), 'pt-BR', {
            sensitivity: 'base',
          }) || recent(a, b),
      );
  }
}

export interface Grouped {
  readonly active: SessionItem[];
  /** Stopped/ended with activity in the last 7 days (all of them; the screen shows 12 at a time). */
  readonly recent: SessionItem[];
}

export function groupSessions(sessions: readonly SessionItem[], now: number): Grouped {
  const active: SessionItem[] = [];
  const recent: SessionItem[] = [];
  for (const session of sessions) {
    if (isActive(session)) active.push(session);
    else if (now - Date.parse(session.lastEventAt) <= RECENT_WINDOW_MS) recent.push(session);
  }
  return { active, recent };
}

export type FacadeWindowState = 'off' | 'active' | 'needs-you' | 'ended';

export function windowState(session: SessionItem): FacadeWindowState {
  if (session.needsAttention || session.status === 'waiting_user') return 'needs-you';
  return isActive(session) ? 'active' : 'ended';
}

export interface FacadeModel {
  /** One entry per window slot, top floor first; `null` = an `off` slot without a session. */
  readonly slots: readonly (SessionItem | null)[];
  readonly floors: number;
  /** Sessions that did not fit in 4 floors of 6 windows ("+N"). */
  readonly overflow: number;
}

export function facadeModel(sessions: readonly SessionItem[]): FacadeModel {
  const capacity = FACADE_COLUMNS * FACADE_MAX_FLOORS;
  const shown = sessions.slice(0, capacity);
  const floors = Math.max(1, Math.ceil(shown.length / FACADE_COLUMNS));
  const slots: (SessionItem | null)[] = [...shown];
  while (slots.length < floors * FACADE_COLUMNS) slots.push(null);
  return { slots, floors, overflow: Math.max(0, sessions.length - capacity) };
}

/** Counts used by the summary line: the whole list, whatever the filters. */
export function summarize(sessions: readonly SessionItem[], now: number) {
  const grouped = groupSessions(sessions, now);
  return {
    ativas: grouped.active.length,
    precisam: sessions.filter((s) => isActive(s) && s.needsAttention).length,
    recentes: grouped.recent.length,
  };
}
