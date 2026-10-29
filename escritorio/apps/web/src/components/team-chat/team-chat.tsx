'use client';

import { cn } from 'cn';
import { MessagesSquare, Minus } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

import { AgentPortrait } from '@/components/agent/agent-portrait';
import type { Overview } from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { PlainText } from '@/components/untrusted/plain-text';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { usePrefs } from '@/lib/prefs';

import type { ChatMessage, ChatTone } from './chat-model';
import { headerText, messageText, partyLabel } from './chat-text';
import { useTeamChat, type TeamChatData } from './use-team-chat';

// "Conversa do time" (2026-10-29): a floating chat at the bottom right of the app where the agents of the session talk in
// plain words: the TechLead calls a lead by name, the lead answers "Ok, chefe!", says who of its team does what, and each
// one reports back when done. Built from the events (chat-model.ts), never from a model call. Open or minimized is a UI
// preference; minimized it is one button with the count of new lines. The placement (and stepping left of the agent
// panel) is in globals.css (`[data-team-chat]`).

const TONE_BORDER: Record<ChatTone, string> = {
  ok: 'border-l-feedback-success-base',
  caveat: 'border-l-feedback-warning-base',
  blocked: 'border-l-feedback-danger-base',
  failed: 'border-l-feedback-danger-base',
  stopped: 'border-l-card-border',
};

/** Pixels from the bottom that still count as "reading the latest" (new lines keep the list scrolled down). */
const STICK_PX = 48;

export interface TeamChatProps {
  readonly overview: Overview;
}

export function TeamChat({ overview }: TeamChatProps) {
  const [prefs, setPrefs] = usePrefs();
  const open = prefs.teamChatOpen;
  const chat = useTeamChat(overview);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const minimizeRef = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<'launcher' | 'panel' | null>(null);
  // Lines newer than the moment the chat was minimized are "new" (history of another session never is).
  const [closedAt, setClosedAt] = useState(() => Date.now());
  const unread = open ? 0 : chat.messages.filter((m) => m.atMs > closedAt).length;

  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === 'launcher') launcherRef.current?.focus();
    if (target === 'panel') minimizeRef.current?.focus();
  }, [open]);

  const minimize = () => {
    setClosedAt(Date.now());
    focusAfter.current = 'launcher';
    setPrefs({ teamChatOpen: false });
  };
  const expand = () => {
    focusAfter.current = 'panel';
    setPrefs({ teamChatOpen: true });
  };

  return (
    <div data-team-chat className="fixed z-(--esc-z-popover) flex flex-col items-end gap-2">
      {open ? (
        <ChatPanel chat={chat} onMinimize={minimize} minimizeRef={minimizeRef} />
      ) : (
        <Button
          ref={launcherRef}
          variant="secondary"
          aria-expanded={false}
          aria-label={
            unread > 0 ? `${t('chat.open')} (${t('chat.unread', { n: unread })})` : t('chat.open')
          }
          onClick={expand}
          className="shadow-overlay"
        >
          <MessagesSquare aria-hidden="true" />
          <span>{t('chat.title')}</span>
          {unread > 0 ? (
            <span
              aria-hidden="true"
              className="rounded-chip bg-feedback-info-solid-bg px-1.5 text-caption text-feedback-info-solid-text"
            >
              {t('chat.unread', { n: unread })}
            </span>
          ) : null}
        </Button>
      )}
    </div>
  );
}

function ChatPanel({
  chat,
  onMinimize,
  minimizeRef,
}: {
  readonly chat: TeamChatData;
  readonly onMinimize: () => void;
  readonly minimizeRef: RefObject<HTMLButtonElement | null>;
}) {
  const [prefs] = usePrefs();
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const count = chat.messages.length;
  const lastId = chat.messages[count - 1]?.id ?? null;

  // A new line keeps the list at the bottom while the user is reading the latest; scrolled up, it stays put.
  useEffect(() => {
    const list = listRef.current;
    if (list !== null && stick.current) list.scrollTop = list.scrollHeight;
  }, [lastId, chat.sessionId]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onMinimize();
    }
  };

  const project = chat.projectName === null ? null : toSafeLabel(chat.projectName, 40);

  return (
    <section
      aria-label={t('chat.title')}
      onKeyDown={onKeyDown}
      className="flex h-[min(28rem,60vh)] w-toast-width max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-card border border-panel-border bg-panel-bg shadow-overlay"
    >
      <div className="flex items-center gap-2 border-b border-panel-border px-3 py-2">
        <MessagesSquare aria-hidden="true" className="size-icon-sm shrink-0 text-fg-secondary" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="text-small font-medium text-fg-strong">{t('chat.title')}</h2>
          {project === null ? null : (
            <p className="truncate text-caption text-fg-secondary">{project}</p>
          )}
        </div>
        <Button
          ref={minimizeRef}
          variant="ghost"
          size="icon-sm"
          aria-label={t('chat.minimize')}
          aria-expanded={true}
          onClick={onMinimize}
        >
          <Minus aria-hidden="true" />
        </Button>
      </div>

      <ChatBody
        chat={chat}
        listRef={listRef}
        announce={prefs.listAnnounce === 'all'}
        onScroll={() => {
          const list = listRef.current;
          if (list === null) return;
          stick.current = list.scrollHeight - list.scrollTop - list.clientHeight <= STICK_PX;
        }}
      />

      <p className="border-t border-panel-border px-3 py-1.5 text-caption text-fg-secondary">
        {t('chat.caption')}
      </p>
    </section>
  );
}

function ChatBody({
  chat,
  listRef,
  announce,
  onScroll,
}: {
  readonly chat: TeamChatData;
  readonly listRef: RefObject<HTMLOListElement | null>;
  readonly announce: boolean;
  readonly onScroll: () => void;
}) {
  if (chat.status === 'error') {
    return (
      <div className="flex flex-1 flex-col items-start gap-2 p-3 text-small text-fg-secondary">
        <p>{t('chat.error')}</p>
        <Button variant="secondary" size="sm" onClick={chat.retry}>
          {t('chat.retry')}
        </Button>
      </div>
    );
  }
  if (chat.status === 'loading') {
    return (
      <p aria-busy="true" className="flex-1 p-3 text-small text-fg-secondary">
        {t('chat.loading')}
      </p>
    );
  }
  if (chat.messages.length === 0) {
    return (
      <p className="flex-1 p-3 text-small text-fg-secondary">
        {chat.sessionId === null ? t('chat.empty.none') : t('chat.empty.quiet')}
      </p>
    );
  }
  return (
    <ol
      ref={listRef}
      role="log"
      aria-live={announce ? 'polite' : 'off'}
      aria-label={t('chat.title')}
      onScroll={onScroll}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-2"
    >
      {chat.messages.map((message) => (
        <ChatBubble key={message.id} message={message} />
      ))}
    </ol>
  );
}

function ChatBubble({ message }: { readonly message: ChatMessage }) {
  const fromUser = message.from.role === 'user';
  const tone = message.line.kind === 'done' ? message.line.tone : null;
  const header = `${headerText(message)} · ${formatClock(message.atMs)}`;
  return (
    <li className={cn('flex gap-2', fromUser ? 'flex-row-reverse' : 'flex-row')}>
      {fromUser || message.from.portrait === null ? null : (
        <AgentPortrait
          agentName={message.from.portrait}
          label={partyLabel(message.from)}
          decorative
          className="mt-0.5"
        />
      )}
      <div
        className={cn(
          'flex min-w-0 max-w-[85%] flex-col gap-0.5 rounded-card border px-2.5 py-1.5',
          fromUser
            ? 'border-feedback-info-soft-border bg-feedback-info-soft-bg text-feedback-info-soft-text'
            : 'border-card-border bg-card-bg text-fg-primary',
          tone === null ? null : cn('border-l-2', TONE_BORDER[tone]),
        )}
      >
        <p className="truncate text-caption text-fg-secondary">
          <PlainText text={header} />
        </p>
        <p className="text-small break-words whitespace-pre-wrap">
          <PlainText text={messageText(message)} />
        </p>
      </div>
    </li>
  );
}
