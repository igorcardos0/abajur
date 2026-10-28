'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

import { BoundedFooter } from './bounded-footer';
import { PlainText } from './plain-text';
import { displayText, stripAnsi } from './sanitize';
import { useBoundedText } from './use-bounded-text';

// CommandBlock (docs/design/ux/componentes.md section 6; SR-107): a command, path, output, diff or JSON from a tool.
// Props:
//  - text: the raw untrusted text. ANSI sequences are removed; C0/C1, bidi and zero-width characters become visible
//    escapes ⟨U+202E⟩; `[REDACTED:tipo]` becomes a SecretChip. It is always rendered as text nodes.
//  - kind: 'command' | 'output' | 'diff' | 'json' (diff colours the +/- lines; the sign stays, colour is reinforcement).
//  - label: accessible name of the block (app text such as "Comando do Bash"; never agent content).
//  - collapsedChars: when set and the text is longer, only that many characters show with "+N caracteres".
//  - copyable (default true): "Copiar" copies the displayed text (escapes and markers included, SR-115).
// Longer than 64 KB: "Mostrando 64 KB de 1,2 MB" + "Mostrar mais" (paged).
export interface CommandBlockProps {
  readonly text: string;
  readonly kind?: 'command' | 'output' | 'diff' | 'json';
  readonly label?: string;
  readonly collapsedChars?: number;
  readonly copyable?: boolean;
  readonly className?: string;
}

function DiffLine({ line }: { readonly line: string }) {
  const tone = line.startsWith('+')
    ? 'text-feedback-success-text'
    : line.startsWith('-')
      ? 'text-feedback-danger-text'
      : '';
  return (
    <span className={cn('block', tone)}>
      <PlainText text={line} />
    </span>
  );
}

function CommandBlock({
  text,
  kind = 'output',
  label,
  collapsedChars,
  copyable = true,
  className,
}: CommandBlockProps) {
  const clean = useMemo(() => stripAnsi(text), [text]);
  const bounded = useBoundedText(clean);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => {
      setCopied(false);
    }, 2000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copied]);

  const collapsible = collapsedChars !== undefined && bounded.shown.length > collapsedChars;
  const hidden = collapsible && !expanded ? bounded.shown.length - collapsedChars : 0;
  const visible = hidden > 0 ? bounded.shown.slice(0, collapsedChars) : bounded.shown;

  const copy = () => {
    void navigator.clipboard
      .writeText(displayText(clean))
      .then(() => {
        setCopied(true);
      })
      .catch(() => {
        // Clipboard blocked: nothing to do, the text stays selectable.
      });
  };

  return (
    <div
      data-kind={kind}
      className={cn(
        'rounded-card border border-command-block-border bg-command-block-bg text-command-block-text',
        className,
      )}
    >
      <pre
        role={label ? 'group' : undefined}
        aria-label={label}
        tabIndex={0}
        className="max-h-command-block-max-height overflow-auto p-command-block-padding font-mono text-mono whitespace-pre-wrap break-words"
      >
        <code>
          {kind === 'diff' ? (
            visible.split('\n').map((line, index) => <DiffLine key={index} line={line} />)
          ) : (
            <PlainText text={visible} />
          )}
        </code>
      </pre>
      <div className="flex flex-wrap items-center gap-2 px-command-block-padding pb-2">
        {hidden > 0 ? (
          <Button
            type="button"
            variant="link"
            size="xs"
            className="text-command-block-more-text"
            onClick={() => {
              setExpanded(true);
            }}
          >
            {t('console.permission.more-chars', { n: hidden })}
          </Button>
        ) : null}
        <BoundedFooter bounded={bounded} />
        {copyable ? (
          <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={copy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? t('common.copied') : t('common.copy')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export { CommandBlock };
