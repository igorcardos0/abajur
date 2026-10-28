'use client';

import { CircleDot, LoaderCircle, Unplug } from 'lucide-react';
import { cn } from 'cn';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatClock } from '@/lib/format';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import { useConnectionState } from '@/lib/ipc';
import type { IpcOutput } from '@escritorio/contracts';

// ConnectionIndicator (docs/design/ux/componentes.md section 2): dot + short label ("Ao vivo", "Atualizando…",
// "Leitura parada") from `getConnectionState`; clicking opens a popover with the state in text. Colour never alone:
// each state has its own icon and word.
type Connection = NonNullable<IpcOutput<'getConnectionState'>>;

const VIEW = {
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
  },
  stopped: {
    label: 'shell.connection.stopped',
    icon: Unplug,
    tone: 'text-connection-stopped-text',
    dot: 'text-connection-stopped',
  },
} as const;

function ingestWord(state: Connection['ingest']): string {
  return state === 'live'
    ? tp('shell.connection.state.live')
    : state === 'catching_up'
      ? tp('shell.connection.state.catching-up')
      : tp('shell.connection.state.stopped');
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
  const connection = useConnectionState();
  // Until the first answer arrives the app is still "reading": show the neutral catching-up form.
  const ingest = connection?.ingest ?? 'catching_up';
  const view = VIEW[ingest];
  const Icon = view.icon;
  const label = t(view.label);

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
            className={cn(
              'size-icon-sm',
              view.dot,
              ingest === 'catching_up' && 'motion-safe-anim animate-spin',
            )}
          />
          <span>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="mb-2 text-body-strong text-fg-strong">
          {tp('shell.connection.detail.title')}
        </p>
        {connection ? (
          <ul className="flex flex-col gap-1 text-small text-fg-secondary">
            <li>
              {t('shell.connection.detail.ingest', { estado: ingestWord(connection.ingest) })}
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
        ) : (
          <p className="text-small text-fg-secondary">{t('common.loading')}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
