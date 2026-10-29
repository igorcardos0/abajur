'use client';

import { Ellipsis } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { replayHref, sessionHref } from '@/components/shell/routes';
import { t } from '@/lib/i18n';

// SessionHeader (docs/design/ux/escritorio.md section 2): the 40 px bar above the scene — the tabs Escritório · Console
// (hosted sessions only) · Métricas, the "Rever" button and the ⋯ menu (Parar sessão, Métricas da sessão, Atalhos).
// Must be rendered inside <Tabs/>. "Parar sessão" is offered while the session is active; when it cannot be stopped
// the reason is written under the item (no silent disabled).
export interface SessionHeaderProps {
  readonly sessionId: string;
  readonly hosted: boolean;
  readonly canStop: boolean;
  /** Why "Parar sessão" is blocked (G2/G3/stopping), or `null`. */
  readonly stopBlockedReason: string | null;
  readonly ended: boolean;
  /**
   * R29: the text of "Parar sessão" says which session stops ("Parar a sessão de galetos (Claude Code, iniciada às
   * 00:16)"); the generic text when absent.
   */
  readonly stopLabel?: string;
  readonly onStop: () => void;
  readonly onShortcuts: () => void;
}

export function SessionHeader({
  sessionId,
  hosted,
  canStop,
  stopBlockedReason,
  ended,
  stopLabel,
  onStop,
  onShortcuts,
}: SessionHeaderProps) {
  return (
    <div className="flex h-tabs-height shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-3">
      <TabsList aria-label={t('escritorio.header.tabs')} className="h-full">
        <TabsTrigger value="escritorio">{t('escritorio.tab.office')}</TabsTrigger>
        {hosted ? <TabsTrigger value="console">{t('escritorio.tab.console')}</TabsTrigger> : null}
        <TabsTrigger value="metricas">{t('escritorio.tab.metrics')}</TabsTrigger>
      </TabsList>
      <div className="flex items-center gap-2">
        <Button asChild size="sm" variant={ended ? 'default' : 'secondary'}>
          <Link href={replayHref(sessionId)}>{t('escritorio.replay')}</Link>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('escritorio.menu')}
              title={t('escritorio.menu')}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem asChild>
              <Link href={sessionHref(sessionId, 'metricas')}>{t('escritorio.menu.metrics')}</Link>
            </DropdownMenuItem>
            {canStop ? (
              <DropdownMenuItem
                disabled={stopBlockedReason !== null}
                onSelect={onStop}
                className="flex-col items-start gap-0"
              >
                {stopLabel ?? t('escritorio.menu.stop-session')}
                {stopBlockedReason ? (
                  <span className="text-caption text-menu-item-meta">{stopBlockedReason}</span>
                ) : null}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onShortcuts}>
              {t('escritorio.menu.shortcuts')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
