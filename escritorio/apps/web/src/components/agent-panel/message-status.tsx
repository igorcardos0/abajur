import { Ban, Check, CheckCheck, CircleHelp, CircleX, Clock } from 'lucide-react';
import { cn } from 'cn';

import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import type { MessageEntry } from './control-store';

// MessageStatus (docs/design/ux/componentes.md section 5): the delivery status of one message, always icon + text.
// Props: the status and, for `delivered`, the time it changed. `failed` carries the reason of the contract.
// Contract v1.2: `sent` (handed to the hosted session's streaming input, not read yet) and `cancelled` (withdrawn before
// delivery, by an interrupt or a stop). The switch is exhaustive: a new status in the contract breaks the typecheck here.
export interface MessageStatusProps {
  readonly status: MessageEntry['status'];
  readonly reason: MessageEntry['reason'] | undefined;
  readonly updatedAtMs: number;
  readonly className?: string;
}

export function messageStatusText(
  status: MessageEntry['status'],
  reason: MessageEntry['reason'] | undefined,
  updatedAtMs: number,
): string {
  switch (status) {
    case 'queued':
      return t('painel.message.queued');
    case 'sent':
      return t('painel.message.sent');
    case 'cancelled':
      return t('painel.message.failed.cancelled');
    case 'delivered':
      return t('painel.message.delivered', { hora: formatClock(updatedAtMs) });
    case 'unconfirmed':
      return t('painel.message.unconfirmed');
    case 'failed':
      switch (reason) {
        case 'session_ended':
          return t('painel.message.failed.session_ended');
        case 'block_too_large':
          return t('painel.message.failed.block_too_large');
        case 'cancelled':
          return t('painel.message.failed.cancelled');
        default:
          return t('painel.message.failed.agent_ended');
      }
  }
}

const TONE: Record<MessageEntry['status'], string> = {
  queued: 'text-message-status-queued',
  sent: 'text-message-status-queued',
  cancelled: 'text-message-status-failed',
  delivered: 'text-message-status-delivered',
  unconfirmed: 'text-message-status-unconfirmed',
  failed: 'text-message-status-failed',
};

const ICON: Record<MessageEntry['status'], typeof Clock> = {
  queued: Clock,
  sent: Check,
  delivered: CheckCheck,
  unconfirmed: CircleHelp,
  failed: CircleX,
  cancelled: Ban,
};

export function MessageStatus({ status, reason, updatedAtMs, className }: MessageStatusProps) {
  const Icon = ICON[status];
  return (
    <span
      data-status={status}
      className={cn('inline-flex items-center gap-1 text-caption', TONE[status], className)}
    >
      <Icon aria-hidden="true" className="size-icon-sm shrink-0" />
      <span>{messageStatusText(status, reason, updatedAtMs)}</span>
    </span>
  );
}
