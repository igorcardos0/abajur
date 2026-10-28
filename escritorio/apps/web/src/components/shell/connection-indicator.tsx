'use client';

import type { IpcOutput } from '@escritorio/contracts';
import { CircleDot, LoaderCircle, ServerOff, Unplug } from 'lucide-react';
import { cn } from 'cn';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatClock } from '@/lib/format';
import { t, type MessageKey } from '@/lib/i18n';
import { useConnectionState, useIpcLink, type IpcLink } from '@/lib/ipc';

// ConnectionIndicator (docs/design/ux/componentes.md section 2; README section 5): dot + short label from the link
// between the window and the app (`useIpcLink`) and from `getConnectionState`; clicking opens a popover with the state
// in text. Colour never alone: each of the five looks has its own icon and word.
//   connected + ingest live        -> "Ao vivo"
//   connected + ingest catching_up -> "Atualizando…" (the number of unread events goes in the detail)
//   connected + ingest stopped     -> "Leitura parada"
//   link reconnecting              -> "Reconectando…"        (what the main said last is stale: the link wins)
//   link unavailable               -> "Sem contato com o {app}"
type Connection = NonNullable<IpcOutput<'getConnectionState'>>;
export type IndicatorLook = Connection['ingest'] | 'reconnecting' | 'unavailable';

interface LookView {
  readonly label: MessageKey;
  readonly icon: typeof CircleDot;
  readonly tone: string;
  readonly dot: string;
  readonly spin?: boolean;
}

const VIEW: Record<IndicatorLook, LookView> = {
  live: {
    label: 'shell.connection.live',
    icon: CircleDot,
    tone: 'text-connection-live-text',
    dot: 'text-connection-live',
  },
  catching_up: {
    label: 'shell.connection.catching-up',
    icon: LoaderCircle,
    tone: 'text-connection-catching-up-text',
    dot: 'text-connection-catching-up',
    spin: true,
  },
  stopped: {
    label: 'shell.connection.stopped',
    icon: Unplug,
    tone: 'text-connection-stopped-text',
    dot: 'text-connection-stopped',
  },
  reconnecting: {
    label: 'shell.connection.reconnecting',
    icon: LoaderCircle,
    tone: 'text-connection-catching-up-text',
    dot: 'text-connection-catching-up',
    spin: true,
  },
  unavailable: {
    label: 'shell.connection.unavailable',
    icon: ServerOff,
    tone: 'text-connection-stopped-text',
    dot: 'text-connection-stopped',
  },
};

/** Which of the five looks applies: the link state first, then what the main reports (neutral "reading" until it answers). */
export function indicatorLook(link: IpcLink, connection: Connection | null): IndicatorLook {
  if (link !== 'connected') return link;
  return connection?.ingest ?? 'catching_up';
}

const LINK_WORD: Record<IpcLink, MessageKey> = {
  connected: 'shell.connection.link.connected',
  reconnecting: 'shell.connection.link.reconnecting',
  unavailable: 'shell.connection.link.unavailable',
};

function ingestWord(state: Connection['ingest']): string {
  return state === 'live'
    ? t('shell.connection.state.live')
    : state === 'catching_up'
      ? t('shell.connection.state.catching-up')
      : t('shell.connection.state.stopped');
}

function hooksWord(state: Connection['hooks']): string {
  switch (state) {
    case 'installed':
      return t('config.hooks.state.installed');
    case 'outdated':
      return t('config.hooks.state.outdated');
    case 'not_installed':
      return t('config.hooks.state.missing');
    case 'broken':
      return t('config.hooks.state.broken');
  }
}

export function ConnectionIndicator({ className }: { readonly className?: string }) {
  const link = useIpcLink();
  const connection = useConnectionState();
  const look = indicatorLook(link, connection);
  const view = VIEW[look];
  const Icon = view.icon;
  const label = t(view.label);
  const stale = link !== 'connected';

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('shell.connection.label', { estado: label })}
          className={cn(
            'app-no-drag inline-flex h-button-height-sm items-center gap-chip-gap rounded-control px-2 text-small hover:bg-surface-hover',
            view.tone,
            className,
          )}
        >
          <Icon
            aria-hidden="true"
            className={cn('size-icon-sm', view.dot, view.spin && 'motion-safe-anim animate-spin')}
          />
          <span>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="mb-2 text-body-strong text-fg-strong">{t('shell.connection.detail.title')}</p>
        <ul className="flex flex-col gap-1 text-small text-fg-secondary">
          <li>{t('shell.connection.detail.link', { estado: t(LINK_WORD[link]) })}</li>
        </ul>
        {stale ? (
          <p className="mt-2 text-small text-fg-secondary">
            {t('shell.connection.detail.link-stale')}
          </p>
        ) : null}
        {connection ? (
          <ul className="mt-1 flex flex-col gap-1 text-small text-fg-secondary">
            <li>
              {t('shell.connection.detail.ingest', { estado: ingestWord(connection.ingest) })}
              {!stale && connection.ingest === 'catching_up' && connection.pendingEvents ? (
                <>
                  {' · '}
                  {t('shell.connection.detail.pending', { n: connection.pendingEvents })}
                </>
              ) : null}
            </li>
            <li>
              {t('shell.connection.detail.control', {
                estado:
                  connection.controlServer === 'up'
                    ? t('shell.connection.state.up')
                    : t('shell.connection.state.down'),
              })}
            </li>
            <li>{t('shell.connection.detail.hooks', { estado: hooksWord(connection.hooks) })}</li>
            <li>
              {connection.lastEventAt
                ? t('shell.connection.detail.last', {
                    quando: formatClock(Date.parse(connection.lastEventAt)),
                  })
                : t('shell.connection.detail.last.none')}
            </li>
          </ul>
        ) : stale ? null : (
          <p className="text-small text-fg-secondary">{t('common.loading')}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
