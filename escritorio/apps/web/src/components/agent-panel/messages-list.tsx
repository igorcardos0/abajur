'use client';

import { useState } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import type { MessageEntry } from './control-store';
import { MessageStatus } from './message-status';
import type { TrailRow } from './model';

// "Mensagens" (painel-agente.md section 5.1): what the user sent to this agent, newest first, with the delivery status of
// each. The text is the user's own (not untrusted content) and comes from memory; messages whose text is gone (an earlier run
// of the app) come from the audit trail with only their size, since the trail never stores the text (L-07).
export interface MessageRow {
  readonly id: string;
  /** `null` when only the size is known. */
  readonly text: string | null;
  readonly chars: number | null;
  readonly sentAtMs: number;
  readonly status: MessageEntry['status'];
  readonly reason: MessageEntry['reason'] | undefined;
  readonly updatedAtMs: number;
}

/** A message is shown as resendable when it did not arrive and the agent is still there to receive it. */
export function canResend(row: MessageRow, agentGone: boolean): boolean {
  if (agentGone || row.text === null) return false;
  if (row.status === 'unconfirmed' || row.status === 'cancelled') return true;
  return (
    row.status === 'failed' && (row.reason === 'block_too_large' || row.reason === 'cancelled')
  );
}

function statusOfOutcome(outcome: TrailRow['outcome']): MessageEntry['status'] | null {
  switch (outcome) {
    case 'queued':
    case 'delivered':
    case 'unconfirmed':
    case 'failed':
    case 'cancelled':
      return outcome;
    default:
      return null;
  }
}

/**
 * The local messages plus the ones only the trail remembers (a message withdrawn by an interrupt or a stop is `cancelled` in
 * the trail too). Messages still queued for an agent that ended failed.
 */
export function mergeMessages(
  local: readonly MessageEntry[],
  trail: readonly TrailRow[],
  agentGone: boolean,
): MessageRow[] {
  const known = new Set(local.map((m) => m.messageId));
  const rows: MessageRow[] = local.map((m) => ({
    id: m.messageId,
    text: m.text,
    chars: null,
    sentAtMs: m.sentAtMs,
    status: agentGone && m.status === 'queued' ? 'failed' : m.status,
    reason: agentGone && m.status === 'queued' ? 'agent_ended' : m.reason,
    updatedAtMs: m.updatedAtMs,
  }));
  // `trail` is newest first; the last event of a message wins, which is the first one met going newest to oldest.
  const seen = new Set<string>();
  for (const row of trail) {
    if (row.action !== 'message' || row.messageRef === null) continue;
    if (known.has(row.messageRef) || seen.has(row.messageRef)) continue;
    seen.add(row.messageRef);
    const status = statusOfOutcome(row.outcome);
    if (status === null) continue;
    rows.push({
      id: row.messageRef,
      text: null,
      chars: row.chars,
      sentAtMs: row.tsMs,
      status: agentGone && status === 'queued' ? 'failed' : status,
      reason: status === 'failed' || (agentGone && status === 'queued') ? 'agent_ended' : undefined,
      updatedAtMs: row.tsMs,
    });
  }
  return rows.sort((a, b) => b.sentAtMs - a.sentAtMs);
}

const LONG_TEXT = 240;

export interface MessagesListProps {
  readonly rows: readonly MessageRow[];
  readonly agentGone: boolean;
  readonly onResend: (text: string) => void;
}

export function MessagesList({ rows, agentGone, onResend }: MessagesListProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="painel-mensagens" className="flex flex-col gap-2">
      <h3 id="painel-mensagens" className="text-body-strong text-panel-section-title">
        {t('painel.message.list')}
      </h3>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => (
          <MessageItem key={row.id} row={row} agentGone={agentGone} onResend={onResend} />
        ))}
      </ul>
    </section>
  );
}

function MessageItem({
  row,
  agentGone,
  onResend,
}: {
  readonly row: MessageRow;
  readonly agentGone: boolean;
  readonly onResend: (text: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const long = row.text !== null && row.text.length > LONG_TEXT;
  return (
    <li className="flex flex-col gap-1 text-small">
      <div className="flex gap-2">
        <span className="shrink-0 font-mono text-caption text-fg-tertiary tabular-nums">
          {formatClock(row.sentAtMs)}
        </span>
        {row.text === null ? (
          <p className="min-w-0 flex-1 text-fg-secondary">
            {t('painel.message.text-unavailable', { n: row.chars ?? 0 })}
          </p>
        ) : (
          <p
            className={cn(
              'min-w-0 flex-1 whitespace-pre-wrap break-words text-fg-primary',
              long && !expanded && 'line-clamp-3',
            )}
          >
            {row.text}
          </p>
        )}
      </div>
      {long ? (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="w-fit self-start"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded((value) => !value);
          }}
        >
          {expanded ? t('common.show-less') : t('painel.message.show-all')}
        </Button>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <MessageStatus status={row.status} reason={row.reason} updatedAtMs={row.updatedAtMs} />
        {canResend(row, agentGone) && row.text !== null ? (
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={() => {
              if (row.text !== null) onResend(row.text);
            }}
          >
            {t('painel.message.resend')}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
