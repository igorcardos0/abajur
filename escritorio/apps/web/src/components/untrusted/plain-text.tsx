import { Fragment } from 'react';
import { cn } from 'cn';

import { SecretChip } from './secret-chip';
import { segmentText } from './sanitize';

// PlainText: untrusted text as text nodes only. Secret markers become SecretChip and control, bidi and zero-width
// characters become visible escapes (SR-107, SR-115). `ansi` text must have been through `stripAnsi` by the caller
// when it comes from a terminal. The output is inline; newlines are kept by the parent's `whitespace-pre-wrap`.
export interface PlainTextProps {
  readonly text: string;
  readonly className?: string;
}

function PlainText({ text, className }: PlainTextProps) {
  const segments = segmentText(text);
  return (
    <span className={className}>
      {segments.map((segment, index) => {
        switch (segment.kind) {
          case 'text':
            return <Fragment key={index}>{segment.value}</Fragment>;
          case 'escape':
            return (
              <span
                key={index}
                data-escape={segment.codePoint.toString(16)}
                className={cn(
                  'mx-px rounded-chip border border-command-block-escape-border bg-command-block-escape-bg px-0.5 font-mono text-command-block-escape-text',
                )}
              >
                {segment.value}
              </span>
            );
          case 'secret':
            return <SecretChip key={index} type={segment.type} />;
        }
      })}
    </span>
  );
}

export { PlainText };
