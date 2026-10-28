import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import { MessageStatus } from '@/components/agent-panel/message-status';
import type { MessageEntry } from '@/components/agent-panel/control-store';

// The user's own words in the conversation (docs/design/ux/console-sessao.md section 6): a bubble on the right with the
// time. The text is the user's (their first request and the messages they sent), so it is plain text and not a framed
// untrusted block. A sent message also says where its delivery stands.
export interface UserBubbleProps {
  readonly text: string;
  readonly atMs: number;
  readonly status?: Pick<MessageEntry, 'status' | 'reason' | 'updatedAtMs'>;
}

export function UserBubble({ text, atMs, status }: UserBubbleProps) {
  return (
    <div className="flex flex-col items-end gap-1">
      <p className="text-caption text-fg-secondary">
        {t('console.you', { hora: formatClock(atMs) })}
      </p>
      <div className="max-w-full rounded-card border border-chat-user-border bg-chat-user-bg px-3 py-2 text-small whitespace-pre-wrap break-words text-chat-user-text">
        {text}
      </div>
      {status === undefined ? null : (
        <MessageStatus
          status={status.status}
          reason={status.reason}
          updatedAtMs={status.updatedAtMs}
        />
      )}
    </div>
  );
}
