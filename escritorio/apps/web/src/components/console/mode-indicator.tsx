'use client';

import { ChevronDown, Hand, LoaderCircle, ShieldAlert, Square } from 'lucide-react';
import { useId } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/lib/i18n';
import type { HostedPermissionMode } from '@escritorio/contracts';

import type { HostedSessionInfo } from './hosted-info';
import {
  MODE_ORDER,
  isPermissive,
  modeEffect,
  modeLabel,
  modeStyle,
  type ModeStyle,
} from './mode-meta';

// ModeIndicator (docs/design/ux/console-sessao.md section 5; SR-114): the strip at the top of the console that always says
// in which permission mode the session runs, whether the project settings were loaded and how it is accessed, next to the
// actions that act on the whole session ("Mudar modo", "Interromper", "Parar sessão"). Without contact with the app the three
// stay reachable but disabled, and the reason is written in the strip and tied to them. The text is complete (the icon only reinforces the
// permissive modes). The mode that skips every permission (REC-10) is not offered anywhere: the menu lists the five modes of the contract.
const STYLE: Record<ModeStyle, string> = {
  default:
    'border-mode-indicator-default-border bg-mode-indicator-default-bg text-mode-indicator-default-text',
  restricted:
    'border-mode-indicator-restricted-border bg-mode-indicator-restricted-bg text-mode-indicator-restricted-text',
  permissive:
    'border-mode-indicator-permissive-border bg-mode-indicator-permissive-bg text-mode-indicator-permissive-text',
};

export interface ModeIndicatorProps {
  /** `null` while it is being read or when the main could not say (then `loading` tells which). */
  readonly info: HostedSessionInfo | null;
  /** `getHostedSessionInfo` has not answered yet: "Carregando…" instead of "não deu para ler". */
  readonly loading?: boolean;
  /** The session cannot be changed (stopping, ended). */
  readonly closed: boolean;
  /** "Confirmando no Windows…" while the native dialog of the mode change is open. */
  readonly changing: boolean;
  readonly stopping: boolean;
  /** "Interrompendo…" while `interruptSession` runs. */
  readonly interrupting: boolean;
  /** Why nothing here can be used (no contact with the app), or `null`. */
  readonly readOnlyReason: string | null;
  readonly onChangeMode: (mode: HostedPermissionMode) => void;
  readonly onInterrupt: () => void;
  readonly onStop: () => void;
  /** Right slot: the "Pendências" button in the compact band. */
  readonly trailing?: React.ReactNode;
}

export function ModeIndicator({
  info,
  loading = false,
  closed,
  changing,
  stopping,
  interrupting,
  readOnlyReason,
  onChangeMode,
  onInterrupt,
  onStop,
  trailing,
}: ModeIndicatorProps) {
  const reasonId = useId();
  const mode = info?.permissionMode ?? null;
  const style = mode === null ? 'default' : modeStyle(mode);
  const settingsOn = info?.loadProjectSettings === true;
  const readOnly = readOnlyReason !== null;
  const menuBlocked = closed || changing || readOnly;
  const describedBy = readOnly ? reasonId : undefined;
  return (
    <div
      data-mode={mode ?? 'unknown'}
      data-style={style}
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2', STYLE[style])}
    >
      <div role="status" className="flex min-w-0 flex-1 flex-col gap-0.5 text-small">
        <p className="flex items-center gap-2 font-medium">
          {mode !== null && isPermissive(mode) ? (
            <ShieldAlert aria-hidden="true" className="size-icon-sm shrink-0" />
          ) : null}
          <span>
            {changing
              ? t('confirm.confirming')
              : mode === null
                ? loading
                  ? t('common.loading')
                  : t('console.mode.unknown')
                : t('console.mode.label', { modo: modeLabel(mode), efeito: modeEffect(mode) })}
          </span>
        </p>
        <p className="text-caption">
          {info === null
            ? null
            : settingsOn
              ? t('console.project-settings.loaded')
              : t('console.project-settings.off')}
          {info === null ? null : ' · '}
          {info === null
            ? null
            : info.access === 'api-key'
              ? t('console.access.key')
              : t('console.access.login')}
        </p>
        {readOnlyReason === null ? null : (
          <p id={reasonId} className="text-caption">
            {readOnlyReason}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {trailing}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-disabled={menuBlocked ? true : undefined}
              aria-describedby={describedBy}
              // The trigger stays reachable (aria-disabled), but while it is blocked it does not open the menu: Radix skips its
              // own handler when the event was already prevented.
              onPointerDown={(event) => {
                if (menuBlocked) event.preventDefault();
              }}
              onKeyDown={(event) => {
                if (menuBlocked && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
                  event.preventDefault();
                }
              }}
            >
              {changing ? (
                <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
              ) : null}
              {t('console.mode.change')}
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel>{t('console.mode.menu-label')}</DropdownMenuLabel>
            {MODE_ORDER.map((option) => (
              <DropdownMenuItem
                key={option}
                disabled={menuBlocked || option === mode}
                onSelect={() => {
                  onChangeMode(option);
                }}
                className="h-auto flex-col items-start gap-0 py-1.5"
              >
                <span className="flex items-center gap-2">
                  {isPermissive(option) ? (
                    <ShieldAlert aria-hidden="true" className="size-icon-sm" />
                  ) : null}
                  {modeLabel(option)}
                  {option === mode ? ` · ${t('console.mode.current')}` : ''}
                </span>
                <span className="text-caption text-menu-item-meta">{modeEffect(option)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-disabled={closed || interrupting || readOnly ? true : undefined}
          aria-describedby={describedBy}
          onClick={() => {
            if (!closed && !interrupting && !readOnly) onInterrupt();
          }}
        >
          {interrupting ? (
            <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
          ) : (
            <Hand aria-hidden="true" />
          )}
          {interrupting ? t('console.interrupting') : t('console.interrupt')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          aria-disabled={closed || stopping || readOnly ? true : undefined}
          aria-describedby={describedBy}
          onClick={() => {
            if (!closed && !stopping && !readOnly) onStop();
          }}
        >
          {stopping ? (
            <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
          ) : (
            <Square aria-hidden="true" />
          )}
          {stopping ? t('confirm.confirming') : t('console.stop')}
        </Button>
      </div>
    </div>
  );
}
