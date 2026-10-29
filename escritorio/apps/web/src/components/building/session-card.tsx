'use client';

import { Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { cn } from 'cn';

import { resolveAgent } from '@escritorio/contracts';

import { AgentPortrait } from '@/components/agent/agent-portrait';
import { OriginChip } from '@/components/agent/origin-chip';
import { PortraitStack, type PortraitStackItem } from '@/components/agent/portrait-stack';
import { StatusChip } from '@/components/agent/status-chip';
import { BrandIcon } from '@/components/ui/brand-icon';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { useReadOnly } from '@/components/shell/read-only';
import { projectMetricsHref, replayHref, sessionHref } from '@/components/shell/routes';
import type { NeedsReason, SessionItem } from '@/components/shell/use-overview';
import { formatDuration, formatRelative, sessionTitle } from '@/lib/format';
import { t, type MessageKey } from '@/lib/i18n';
import type { AgentUiStatus } from '@/lib/scene/types';

import { isActive } from './building-model';

// SessionCard (docs/design/ux/componentes.md section 4; predio.md sections 3 and 6.2): one session.
//  - `article` with an `h3` whose link (the project name) covers the whole card; buttons come after it in the tab order.
//  - Texts: the project name is the user's own and the session title comes from Claude Code, so both are shown as
//    plain text, escaped and cut with an ellipsis (title attribute with the full text). Never Markdown.
//  - State is never colour alone: chip with icon + text; the needs-you border comes with the "Precisa de você" strip.
//  - Agents: `activeAgentTypes` (contract v1.2, L-01) becomes a stack of portraits (up to 6 + "+N"); a visitor shows a
//    generic portrait and never its raw type. Without the field the card keeps the TechLead portrait and the count.
//    The wave line (lacuna L-02) is not on the card.
export interface SessionCardProps {
  readonly session: SessionItem;
  readonly projectName: string;
  readonly now: number;
  readonly reason: NeedsReason | null;
  /** The window is not `connected` to the app: actions that call the main are disabled with the reason. */
  readonly readOnly?: boolean;
  /** G3: the control server is down (external sessions cannot be stopped). */
  readonly controlDown: boolean;
  /** G2: the hooks are broken (same effect). */
  readonly hooksBroken: boolean;
  /** The project has an active session: its history cannot be deleted now. */
  readonly projectHasActive: boolean;
  /** Border flash after a click on the facade window. */
  readonly highlighted: boolean;
  readonly onStop: (session: SessionItem) => void;
  readonly onDelete: (session: SessionItem) => void;
  readonly cardRef?: (element: HTMLElement | null) => void;
}

interface StatusView {
  readonly status: AgentUiStatus;
  readonly label: MessageKey;
  readonly neutral?: boolean;
}

const STATUS_VIEW: Record<SessionItem['status'], StatusView> = {
  active: { status: 'working', label: 'predio.card.status.active' },
  idle: { status: 'idle', label: 'predio.card.status.idle' },
  waiting_user: { status: 'needs-you', label: 'predio.card.status.waiting-user' },
  stopping: { status: 'stopped', label: 'predio.card.status.stopping' },
  stopped: { status: 'stopped', label: 'predio.card.status.stopped' },
  ended: { status: 'delivered', label: 'predio.card.status.ended', neutral: true },
};

function badgeText(reason: NeedsReason): string {
  switch (reason.kind) {
    case 'permission':
      return t('predio.card.needs-you.permission', { n: reason.n });
    case 'question':
      return t('predio.card.needs-you.question', { n: reason.n });
    case 'plan':
      return t('predio.card.needs-you.plan');
    case 'attention':
      return t('predio.card.needs-you');
  }
}

function alertAction(
  session: SessionItem,
  reason: NeedsReason,
): { readonly label: string; readonly href: string } {
  if (session.origin === 'external' || reason.kind === 'attention') {
    return { label: t('predio.card.action.external'), href: sessionHref(session.sessionId) };
  }
  const label: MessageKey =
    reason.kind === 'permission'
      ? 'predio.card.action.permission'
      : reason.kind === 'question'
        ? 'predio.card.action.question'
        : 'predio.card.action.plan';
  return {
    label: t(label),
    href: sessionHref(session.sessionId, 'console', { focusPending: true }),
  };
}

/** The portraits for `activeAgentTypes`: team agents by their catalog name and label; anything else is a generic visitor. */
export function portraitItems(types: readonly string[] | undefined): PortraitStackItem[] {
  if (!types) return [];
  return types.map((type, index) => {
    const resolved = resolveAgent(type);
    return resolved.kind === 'team'
      ? { key: resolved.name, agentName: resolved.name, label: resolved.label }
      : // The raw type is untrusted text: only the fixed visitor look and label are shown.
        {
          key: `visitor-${String(index)}`,
          agentName: 'general-purpose',
          label: t('predio.card.visitor'),
        };
  });
}

export function SessionCard({
  session,
  projectName,
  now,
  reason,
  controlDown,
  hooksBroken,
  projectHasActive,
  highlighted,
  onStop,
  onDelete,
  cardRef,
  readOnly = false,
}: SessionCardProps) {
  const view = STATUS_VIEW[session.status];
  const active = isActive(session);
  const started = Date.parse(session.startedAt);
  const last = Date.parse(session.lastEventAt);
  const project = toSafeLabel(projectName || session.sessionId, 80);
  const title = toSafeLabel(sessionTitle(session.title, started, now), 120);
  const statusLabel = t(view.label);
  const needsYou = session.needsAttention && reason !== null;
  const action = needsYou ? alertAction(session, reason) : null;
  const agents = t('predio.card.agents', { n: session.activeAgents });
  const portraits = portraitItems(session.activeAgentTypes);

  const link = useReadOnly();
  const readOnlyReason = readOnly ? (link.reason ?? t('ipc.readonly.unavailable')) : null;
  const stopBlocked =
    readOnlyReason ??
    (session.status === 'stopping'
      ? t('painel.control.unavailable.stopping')
      : session.origin === 'external' && hooksBroken
        ? t('painel.control.unavailable.hooks-broken')
        : session.origin === 'external' && controlDown
          ? t('painel.control.unavailable.control-down')
          : null);

  const linkName = t('predio.card.link-label', {
    projeto: project,
    titulo: title,
    origem:
      session.origin === 'hosted'
        ? t('predio.card.origin.hosted')
        : t('predio.card.origin.external'),
    status: statusLabel,
    extra: session.needsAttention ? t('predio.card.needs-you-extra') : '',
    agentes: agents,
  });

  return (
    <article
      ref={cardRef}
      data-session={session.sessionId}
      data-status={session.status}
      className={cn(
        'relative flex flex-col gap-2 rounded-card border bg-session-card-bg p-inset-card transition-colors duration-(--esc-motion-duration-fast) hover:bg-session-card-bg-hover has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-2 has-[h3_a:focus-visible]:outline-focus-ring',
        'animate-in fade-in-0 slide-in-from-bottom-1 duration-(--esc-motion-duration-ui) ease-enter',
        needsYou
          ? 'border-2 border-session-card-border-needs-you'
          : 'border-session-card-border hover:border-session-card-border-hover',
        highlighted && 'outline-2 outline-offset-2 outline-focus-ring',
        !active && 'text-session-card-ended-text',
      )}
    >
      {needsYou ? (
        <p className="flex w-fit items-center gap-chip-gap rounded-chip bg-status-needs-you-soft-bg px-chip-padding-x-md py-0.5 text-caption font-medium text-status-needs-you-soft-text">
          <BrandIcon name="status-needs-you" size={16} />
          {badgeText(reason)}
        </p>
      ) : null}

      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 text-title-3 text-session-card-title-text">
          <Link
            href={sessionHref(session.sessionId)}
            aria-label={linkName}
            title={toSafeLabel(projectName, 200)}
            className="block truncate rounded-chip after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
          >
            {project}
          </Link>
        </h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="relative z-10 shrink-0"
              aria-label={t('predio.card.menu', { projeto: project })}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem asChild>
              <Link href={sessionHref(session.sessionId)}>{t('predio.card.menu.open')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={replayHref(session.sessionId)}>{t('predio.card.menu.replay')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={sessionHref(session.sessionId, 'metricas')}>
                {t('predio.card.menu.metrics-session')}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={projectMetricsHref(session.projectId)}>
                {t('predio.card.menu.metrics-project')}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {active ? (
              <DropdownMenuItem
                disabled={stopBlocked !== null}
                onSelect={() => {
                  onStop(session);
                }}
                className="flex-col items-start gap-0"
              >
                {t('predio.card.menu.stop')}
                {stopBlocked ? (
                  <span className="text-caption text-menu-item-meta">{stopBlocked}</span>
                ) : null}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              variant="destructive"
              disabled={projectHasActive || readOnly}
              onSelect={() => {
                onDelete(session);
              }}
              className="flex-col items-start gap-0"
            >
              {t('predio.card.menu.delete')}
              {projectHasActive || readOnlyReason ? (
                <span className="text-caption text-menu-item-meta">
                  {readOnlyReason ?? t('predio.card.menu.delete-disabled')}
                </span>
              ) : null}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p
        title={session.title ? toSafeLabel(session.title, 200) : undefined}
        className="truncate text-small text-session-card-meta-text"
      >
        {title}
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <OriginChip origin={session.origin} />
        <StatusChip
          status={view.status}
          label={statusLabel}
          {...(view.neutral ? { neutral: true } : {})}
        />
      </div>

      <div className="flex items-center gap-2 text-small text-session-card-meta-text">
        {active ? (
          portraits.length > 0 ? (
            <PortraitStack items={portraits} total={portraits.length} />
          ) : (
            <AgentPortrait agentName="techlead" label={t('painel.role.techlead')} decorative />
          )
        ) : null}
        <span>{agents}</span>
      </div>

      <p className="text-caption text-session-card-meta-text">
        {active
          ? t('predio.card.last-activity', { quando: formatRelative(last, now) })
          : t('predio.card.duration', {
              duracao: last >= started ? formatDuration(last - started) : t('common.unavailable'),
            })}
      </p>

      {action || !active ? (
        <div className="relative z-10 mt-auto flex flex-wrap items-center gap-2 pt-1">
          {action ? (
            <Button asChild size="sm">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          ) : null}
          {!active ? (
            <Button asChild variant="secondary" size="sm">
              <Link
                href={replayHref(session.sessionId)}
                aria-label={t('replay.history.rever-label', { projeto: project, sessao: title })}
              >
                {t('predio.card.replay')}
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
