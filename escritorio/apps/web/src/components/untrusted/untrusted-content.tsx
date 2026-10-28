'use client';

import type { ReactNode } from 'react';
import { cn } from 'cn';

import { t } from '@/lib/i18n';

import { BoundedFooter } from './bounded-footer';
import { PlainText } from './plain-text';
import { stripAnsi, toSafeLabel } from './sanitize';
import { useBoundedText } from './use-bounded-text';

// UntrustedContent (docs/design/ux/componentes.md section 6; README section 8 items 1-2; SR-110): the dashed frame
// around everything an agent or a tool wrote, with the ORIGIN label on top.
//
// Props:
//  - origin: STRUCTURAL fields only. The label is built here from them ("Saída do Bash · backend-api"); the content
//    never reaches a title, button or menu. `tool` is a tool name and `agent` the catalog label (or "Visitante");
//    both are still passed through `toSafeLabel` (escapes, bounded length). `{ kind: 'board' }` = status.md.
//  - variant: 'block' (default, dashed frame), 'bubble' (chat) or 'line' (short, inline frame).
//  - text: plain untrusted text, shown as text nodes with the 64 KB limit and "Mostrar mais". Or pass `children`
//    (e.g. <MarkdownView/> or <CommandBlock/>), which are responsible for their own safety.
//  - The figure's accessible name is "<origin>, conteúdo de fora do app".
export type UntrustedOrigin =
  | { readonly kind: 'tool-output' | 'tool-input'; readonly tool: string; readonly agent: string }
  | {
      readonly kind: 'report' | 'briefing' | 'question' | 'agent-text';
      readonly agent: string;
    }
  | { readonly kind: 'board' };

export function originLabel(origin: UntrustedOrigin): string {
  switch (origin.kind) {
    case 'tool-output':
      return t('common.untrusted.origin.tool-output', {
        ferramenta: toSafeLabel(origin.tool, 40),
        agente: toSafeLabel(origin.agent, 40),
      });
    case 'tool-input':
      return t('common.untrusted.origin.tool-input', {
        ferramenta: toSafeLabel(origin.tool, 40),
        agente: toSafeLabel(origin.agent, 40),
      });
    case 'report':
      return t('common.untrusted.origin.report', { agente: toSafeLabel(origin.agent, 40) });
    case 'briefing':
      return t('common.untrusted.origin.briefing', { agente: toSafeLabel(origin.agent, 40) });
    case 'question':
      return t('common.untrusted.origin.question', { agente: toSafeLabel(origin.agent, 40) });
    case 'agent-text':
      return t('common.untrusted.origin.agent-text', { agente: toSafeLabel(origin.agent, 40) });
    case 'board':
      return t('escritorio.board.source');
  }
}

export interface UntrustedContentProps {
  readonly origin: UntrustedOrigin;
  readonly variant?: 'block' | 'bubble' | 'line';
  readonly text?: string;
  readonly children?: ReactNode;
  readonly className?: string;
}

function PlainBody({ text }: { readonly text: string }) {
  const bounded = useBoundedText(stripAnsi(text));
  return (
    <>
      <p className="text-small whitespace-pre-wrap break-words">
        <PlainText text={bounded.shown} />
      </p>
      <BoundedFooter bounded={bounded} />
    </>
  );
}

const VARIANT = {
  block:
    'rounded-card border border-dashed border-untrusted-border bg-untrusted-bg p-untrusted-padding',
  bubble:
    'rounded-card border border-chat-agent-border bg-chat-agent-bg p-untrusted-padding',
  line: 'inline-flex flex-col rounded-chip border border-dashed border-untrusted-border bg-untrusted-bg px-2 py-1',
} as const;

function UntrustedContent({
  origin,
  variant = 'block',
  text,
  children,
  className,
}: UntrustedContentProps) {
  const label = originLabel(origin);
  return (
    <figure
      aria-label={t('common.untrusted.label', { origem: label })}
      data-untrusted=""
      data-variant={variant}
      className={cn('flex flex-col gap-2 text-untrusted-text', VARIANT[variant], className)}
    >
      <figcaption className="w-fit rounded-chip bg-untrusted-label-bg px-1.5 py-0.5 text-caption text-untrusted-label-text">
        {label}
      </figcaption>
      {text !== undefined ? <PlainBody text={text} /> : null}
      {children}
    </figure>
  );
}

export { UntrustedContent };
