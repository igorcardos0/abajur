'use client';

import { ChevronDown, LoaderCircle, ShieldAlert, Square } from 'lucide-react';
import { cn } from 'cn';

import { tpc } from '@/components/confirm/pending-texts';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toSafeLabel } from '@/components/untrusted/sanitize';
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
// actions that act on the whole session ("Mudar modo", "Parar sessão"). The text is complete (the icon only reinforces the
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
  readonly info: HostedSessionInfo | null;
  /** The session cannot be changed (stopping, ended). */
  readonly closed: boolean;
  /** "Confirmando no Windows…" while the native dialog of the mode change is open. */
  readonly changing: boolean;
  readonly stopping: boolean;
  readonly onChangeMode: (mode: HostedPermissionMode) => void;
  readonly onStop: () => void;
  /** Right slot: the "Pendências" button in the compact band. */
  readonly trailing?: React.ReactNode;
}

export function ModeIndicator({
  info,
  closed,
  changing,
  stopping,
  onChangeMode,
  onStop,
  trailing,
}: ModeIndicatorProps) {
  const mode = info?.permissionMode ?? null;
  const style = mode === null ? 'default' : modeStyle(mode);
  const settingsOn = info?.loadProjectSettings === true;
  const items = info?.projectItems ?? [];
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
                ? tpc('console.mode.unknown')
                : t('console.mode.label', { modo: modeLabel(mode), efeito: modeEffect(mode) })}
          </span>
        </p>
        <p className="text-caption">
          {info?.loadProjectSettings == null
            ? null
            : settingsOn
              ? t('console.project-settings.on', {
                  itens:
                    items.length === 0
                      ? tpc('console.step.unknown')
                      : items.map((item) => toSafeLabel(item, 40)).join(', '),
                })
              : t('console.project-settings.off')}
          {info?.loadProjectSettings != null && info.access !== null ? ' · ' : null}
          {info?.access == null
            ? null
            : info.access === 'api-key'
              ? t('console.access.key')
              : t('console.access.login')}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {trailing}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-disabled={closed || changing ? true : undefined}
            >
              {changing ? (
                <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
              ) : null}
              {t('console.mode.change')}
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel>{tpc('console.mode.menu-label')}</DropdownMenuLabel>
            {MODE_ORDER.map((option) => (
              <DropdownMenuItem
                key={option}
                disabled={closed || changing || option === mode}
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
                  {option === mode ? ` · ${tpc('console.mode.current')}` : ''}
                </span>
                <span className="text-caption text-menu-item-meta">{modeEffect(option)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          aria-disabled={closed || stopping ? true : undefined}
          onClick={() => {
            if (!closed && !stopping) onStop();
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
