'use client';

import { ClipboardList } from 'lucide-react';
import type { ReactNode } from 'react';

import { InlineError } from '@/components/feedback/inline-error';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import type { QueryResult } from '@/lib/ipc';
import type { IpcOutput } from '@escritorio/contracts';

import type { Wave } from './board-model';

// BoardPopover (docs/design/ux/componentes.md section 4; escritorio.md section 9): the full wall board as Markdown, in an
// <UntrustedContent origin="board"/>, scrollable, titled "Onda 2 de 4" when the wave could be read. States: loading
// (skeleton), error (retry), unavailable (`escritorio.board.empty`), available (with a note when truncated at 64 KiB).
export type BoardResult = QueryResult<IpcOutput<'getSessionBoard'>>;

export interface BoardPopoverProps {
  readonly board: BoardResult;
  readonly wave: Wave | null;
  /** Controlled open state (the wall board of the scene opens it too). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** The trigger; defaults to an icon button "Ver o quadro". */
  readonly trigger?: ReactNode;
}

export function BoardPopover({ board, wave, open, onOpenChange, trigger }: BoardPopoverProps) {
  const title = wave
    ? t('escritorio.board.title', { atual: wave.current, total: wave.total })
    : t('escritorio.board.source');
  return (
    <Popover {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={tp('escritorio.board.open')}
            title={tp('escritorio.board.open')}
          >
            <ClipboardList aria-hidden="true" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-[70vh] w-[min(36rem,90vw)] flex-col gap-3 overflow-y-auto"
      >
        <h2 className="text-body-strong text-fg-strong">{title}</h2>
        {board.status === 'loading' ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            <p className="sr-only">{t('common.loading')}</p>
            <Skeleton className="h-4" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4" />
          </div>
        ) : board.status === 'error' ? (
          <InlineError
            message={tp('escritorio.board.unavailable')}
            onRetry={board.refetch}
            role="status"
          />
        ) : board.data.outcome === 'unavailable' ? (
          <p className="text-small text-fg-secondary">{t('escritorio.board.empty')}</p>
        ) : (
          <UntrustedContent origin={{ kind: 'board' }}>
            <MarkdownView source={board.data.markdown} onOpenExternal={openExternal} />
            {board.data.truncated ? (
              <p className="text-caption text-untrusted-meta-text">
                {tp('escritorio.board.truncated')}
              </p>
            ) : null}
          </UntrustedContent>
        )}
      </PopoverContent>
    </Popover>
  );
}
