// Pure rules of the history list (docs/design/ux/replay.md section 2).
import type { SessionItem } from '@/components/shell/use-overview';
import type { UiPrefs } from '@/lib/prefs';

export interface HistoryFilters {
  readonly project: string;
  readonly origin: 'all' | 'external' | 'hosted';
  readonly period: UiPrefs['historyPeriod'];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Filters narrowing the list: project, origin, and the 7-day period (30 days is the default, "Tudo" widens). */
export function historyFilterCount(filters: HistoryFilters): number {
  return (
    (filters.project === 'all' ? 0 : 1) +
    (filters.origin === 'all' ? 0 : 1) +
    (filters.period === 7 ? 1 : 0)
  );
}

export function filterHistory(
  sessions: readonly SessionItem[],
  filters: HistoryFilters,
  now: number,
): SessionItem[] {
  return sessions.filter((session) => {
    if (filters.project !== 'all' && session.projectId !== filters.project) return false;
    if (filters.origin !== 'all' && session.origin !== filters.origin) return false;
    if (
      filters.period !== 'all' &&
      now - Date.parse(session.lastEventAt) > filters.period * DAY_MS
    ) {
      return false;
    }
    return true;
  });
}
