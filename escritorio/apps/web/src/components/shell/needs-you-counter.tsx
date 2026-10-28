'use client';

import Link from 'next/link';
import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import { toSafeLabel } from '@/components/untrusted/sanitize';

import { sessionHref } from './routes';
import { reasonFor, type Overview, type PendingItem, type SessionItem } from './use-overview';

// NeedsYouCounter (docs/design/ux/componentes.md section 2): `status-needs-you` icon + number of sessions with
// `needsAttention`; hidden at 0. Clicking opens a menu with those sessions (project name, reason) that leads straight
// to each one. The accessible name is "2 sessões precisam de você".
export function needsYouSessions(overview: Overview): readonly SessionItem[] {
  return overview.sessions.status === 'ready'
    ? overview.sessions.data.items.filter((s) => s.needsAttention)
    : [];
}

function reasonText(session: SessionItem, pending: readonly PendingItem[]): string {
  const reason = reasonFor(session, pending);
  switch (reason.kind) {
    case 'permission':
      return tp('shell.needs-you.reason.permission', { n: reason.n });
    case 'question':
      return tp('shell.needs-you.reason.question', { n: reason.n });
    case 'plan':
      return tp('shell.needs-you.reason.plan');
    case 'attention':
      return tp('shell.needs-you.reason.attention');
  }
}

export function NeedsYouCounter({
  overview,
  className,
}: {
  readonly overview: Overview;
  readonly className?: string;
}) {
  const waiting = needsYouSessions(overview);
  if (waiting.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('shell.needs-you.label', { n: waiting.length })}
          className={cn(
            'app-no-drag inline-flex h-button-height-sm items-center gap-chip-gap rounded-chip border border-status-needs-you-soft-border bg-status-needs-you-soft-bg px-2 text-small font-medium text-status-needs-you-soft-text',
            className,
          )}
        >
          <BrandIcon name="status-needs-you" size={16} />
          <span aria-hidden="true">{waiting.length}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>{t('shell.needs-you.menu-title')}</DropdownMenuLabel>
        {waiting.map((session) => {
          const project = toSafeLabel(
            overview.projectName(session.projectId) || session.sessionId,
            40,
          );
          return (
            <DropdownMenuItem key={session.sessionId} asChild>
              <Link
                href={sessionHref(session.sessionId)}
                aria-label={tp('shell.needs-you.open', { projeto: project })}
              >
                <span className="truncate font-medium">{project}</span>
                <span className="ml-auto shrink-0 text-caption text-menu-item-meta">
                  {reasonText(session, overview.pending)}
                </span>
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
