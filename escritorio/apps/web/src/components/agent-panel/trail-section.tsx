import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import type { TrailRow } from './model';
import { SectionEmpty } from './section-parts';

// "Suas ações" (RF-21): the audit trail of what the user did to this agent (`user_action` events): "21:45 · Pausa ·
// liberada automaticamente". Only the four actions that address one agent are listed here.
function actionText(row: TrailRow): string | null {
  switch (row.action) {
    case 'message':
      return t('painel.trail.message');
    case 'pause':
      return t('painel.trail.pause');
    case 'resume':
      return row.automatic ? t('painel.trail.auto-release') : t('painel.trail.resume');
    case 'stop_agent':
      return t('painel.trail.stop');
    default:
      return null;
  }
}

function outcomeText(row: TrailRow): string {
  switch (row.outcome) {
    case 'queued':
      return t('painel.trail.outcome.queued');
    case 'delivered':
      return t('painel.trail.outcome.delivered');
    case 'unconfirmed':
      return t('painel.trail.outcome.unconfirmed');
    case 'failed':
      return t('painel.trail.outcome.failed');
    case 'applied':
      return t('painel.trail.outcome.applied');
    case 'cancelled':
      return t('painel.trail.outcome.cancelled');
    case 'rejected':
      return t('painel.trail.outcome.rejected');
  }
}

function confirmationText(row: TrailRow): string {
  switch (row.confirmation) {
    case 'native_dialog':
      return t('painel.trail.confirmation.native_dialog');
    case 'card':
      return t('painel.trail.confirmation.card');
    case 'none':
      return t('painel.trail.confirmation.none');
  }
}

/** The rows the trail shows (the four agent actions), newest first. */
export function visibleTrail(rows: readonly TrailRow[]): TrailRow[] {
  return rows.filter((row) => actionText(row) !== null);
}

/** The parts after the action: the outcome (unless it is the plain "applied") and how it was confirmed (stop only). */
function detailsOf(row: TrailRow): string[] {
  if (row.action === 'resume' && row.automatic) return [];
  const parts: string[] = [];
  if (row.action === 'message' || row.outcome !== 'applied') parts.push(outcomeText(row));
  if (row.action === 'stop_agent') parts.push(confirmationText(row));
  return parts;
}

export function TrailSection({ rows }: { readonly rows: readonly TrailRow[] }) {
  if (rows.length === 0) return <SectionEmpty text={t('painel.trail.empty')} />;
  return (
    <ul className="flex flex-col gap-1">
      {rows.map((row) => {
        const action = actionText(row);
        if (action === null) return null;
        return (
          <li key={row.id} className="text-small text-fg-primary">
            <span className="font-mono text-caption text-fg-tertiary tabular-nums">
              {formatClock(row.tsMs)}
            </span>
            {` · ${[action, ...detailsOf(row)].join(' · ')}`}
          </li>
        );
      })}
    </ul>
  );
}
