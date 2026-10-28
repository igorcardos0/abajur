'use client';

import { Fragment, useMemo, type ReactNode } from 'react';
import { cn } from 'cn';

import { t } from '@/lib/i18n';

import { BoundedFooter } from './bounded-footer';
import { CommandBlock } from './command-block';
import { parseMarkdown, type Block, type Inline } from './markdown-parse';
import { useExternalOpener } from './external-link-provider';
import { PlainText } from './plain-text';
import { MAX_MARKDOWN_BYTES, byteLength, stripAnsi } from './sanitize';
import { useBoundedText } from './use-bounded-text';

// MarkdownView (docs/design/ux/componentes.md section 6; README section 8 item 3; SR-105, SR-109): renders untrusted
// Markdown as React elements from an allowlisted AST (see markdown-parse.ts). It never uses innerHTML.
//
// Props:
//  - source: the Markdown text (already masked by the main). Show it inside <UntrustedContent/>.
//  - onOpenExternal: called with an `https:` URL when a link is activated. By default it is the opener of
//    <ExternalLinkProvider/> (`openExternal({ url })` of the preload: the main validates, confirms in a native dialog and
//    opens the system browser). With neither the prop nor a provider links are shown as plain text (nothing can
//    navigate the app window).
//  - className: layout only.
// Rules: no raw HTML (shown as text); links only `https:` and always "texto (domínio)"; remote or data: images become
// a text link "imagem: exemplo.com/…"; headings are lowered two levels (h1 -> h3); 64 KB shown + "Mostrar mais";
// above 1 MiB the document is plain text with a notice; `[REDACTED:tipo]` becomes SecretChip; controls are escaped.
export interface MarkdownViewProps {
  readonly source: string;
  readonly onOpenExternal?: (url: string) => void;
  readonly className?: string;
}

interface Ctx {
  readonly onOpenExternal: ((url: string) => void) | undefined;
}

function inlineText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.t) {
        case 'text':
        case 'code':
          return node.v;
        case 'strong':
        case 'em':
        case 'link':
          return inlineText(node.c);
        case 'image':
          return '';
        case 'br':
          return ' ';
      }
    })
    .join('');
}

function ExternalLink({
  href,
  children,
  ctx,
}: {
  readonly href: string;
  readonly children: ReactNode;
  readonly ctx: Ctx;
}) {
  const open = ctx.onOpenExternal;
  if (!open) return <span className="text-fg-link">{children}</span>;
  return (
    <a
      href={href}
      rel="noopener noreferrer"
      className="text-fg-link underline underline-offset-2 hover:text-fg-link-hover"
      onClick={(event) => {
        event.preventDefault();
        open(href);
      }}
      onAuxClick={(event) => {
        event.preventDefault();
      }}
    >
      {children}
    </a>
  );
}

function Inlines({ nodes, ctx }: { readonly nodes: readonly Inline[]; readonly ctx: Ctx }) {
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.t) {
          case 'text':
            return <PlainText key={index} text={node.v} />;
          case 'code':
            return (
              <code
                key={index}
                className="rounded-chip bg-command-block-bg px-1 font-mono text-mono text-command-block-text"
              >
                <PlainText text={node.v} />
              </code>
            );
          case 'strong':
            return (
              <strong key={index} className="font-semibold text-fg-strong">
                <Inlines nodes={node.c} ctx={ctx} />
              </strong>
            );
          case 'em':
            return (
              <em key={index}>
                <Inlines nodes={node.c} ctx={ctx} />
              </em>
            );
          case 'link':
            return (
              <ExternalLink key={index} href={node.href} ctx={ctx}>
                <PlainText
                  text={t('common.link.external', {
                    texto: inlineText(node.c) || node.host,
                    dominio: node.host,
                  })}
                />
              </ExternalLink>
            );
          case 'image': {
            const label = t('common.image-as-link', { endereco: node.shown });
            return node.href ? (
              <ExternalLink key={index} href={node.href} ctx={ctx}>
                <PlainText text={label} />
              </ExternalLink>
            ) : (
              <span key={index} className="text-fg-secondary">
                <PlainText text={label} />
              </span>
            );
          }
          case 'br':
            return <br key={index} />;
        }
      })}
    </>
  );
}

const HEADING_CLASS = {
  3: 'text-title-3 text-fg-strong',
  4: 'text-body-strong text-fg-strong',
  5: 'text-body-strong text-fg-primary',
  6: 'text-small font-semibold text-fg-secondary',
} as const;

function Blocks({ blocks, ctx }: { readonly blocks: readonly Block[]; readonly ctx: Ctx }) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.t) {
          case 'p':
            return (
              <p key={index} className="text-small break-words">
                <Inlines nodes={block.c} ctx={ctx} />
              </p>
            );
          case 'h': {
            const Tag = `h${String(block.level)}` as 'h3' | 'h4' | 'h5' | 'h6';
            return (
              <Tag key={index} className={HEADING_CLASS[block.level]}>
                <Inlines nodes={block.c} ctx={ctx} />
              </Tag>
            );
          }
          case 'code':
            return <CommandBlock key={index} text={block.v} kind="output" collapsedChars={4000} />;
          case 'quote':
            return (
              <blockquote
                key={index}
                className="flex flex-col gap-2 border-l-2 border-line-component pl-3 text-fg-secondary"
              >
                <Blocks blocks={block.c} ctx={ctx} />
              </blockquote>
            );
          case 'list': {
            const Tag = block.ordered ? 'ol' : 'ul';
            return (
              <Tag
                key={index}
                {...(block.ordered && block.start !== 1 ? { start: block.start } : {})}
                className={cn(
                  'flex flex-col gap-1 pl-5 text-small',
                  block.ordered ? 'list-decimal' : 'list-disc',
                )}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="flex flex-col gap-1">
                    <Blocks blocks={item} ctx={ctx} />
                  </li>
                ))}
              </Tag>
            );
          }
          case 'table':
            return (
              <div key={index} className="overflow-x-auto">
                <table className="w-full border-collapse text-small">
                  <thead>
                    <tr>
                      {block.head.map((cell, col) => (
                        <th
                          key={col}
                          scope="col"
                          className="border-b border-line-component px-2 py-1 text-left font-semibold text-fg-strong"
                        >
                          <Inlines nodes={cell} ctx={ctx} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, col) => (
                          <td key={col} className="border-b border-line-subtle px-2 py-1 align-top">
                            <Inlines nodes={cell} ctx={ctx} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </>
  );
}

function PlainDocument({ source }: { readonly source: string }) {
  const bounded = useBoundedText(stripAnsi(source));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-untrusted-meta-text">{t('common.too-big-markdown')}</p>
      <pre className="text-small whitespace-pre-wrap break-words">
        <PlainText text={bounded.shown} />
      </pre>
      <BoundedFooter bounded={bounded} />
    </div>
  );
}

function ParsedDocument({ source, ctx }: { readonly source: string; readonly ctx: Ctx }) {
  const bounded = useBoundedText(stripAnsi(source));
  const blocks = useMemo(() => parseMarkdown(bounded.shown), [bounded.shown]);
  return (
    <Fragment>
      <Blocks blocks={blocks} ctx={ctx} />
      <BoundedFooter bounded={bounded} />
    </Fragment>
  );
}

function MarkdownView({ source, onOpenExternal, className }: MarkdownViewProps) {
  const tooBig = useMemo(() => byteLength(source) > MAX_MARKDOWN_BYTES, [source]);
  const providedOpener = useExternalOpener();
  const opener = onOpenExternal ?? providedOpener;
  const ctx = useMemo<Ctx>(() => ({ onOpenExternal: opener }), [opener]);
  return (
    <div className={cn('flex flex-col gap-2 text-untrusted-text', className)}>
      {tooBig ? <PlainDocument source={source} /> : <ParsedDocument source={source} ctx={ctx} />}
    </div>
  );
}

export { MarkdownView };
