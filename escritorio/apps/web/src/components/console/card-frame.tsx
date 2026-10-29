import type { ReactNode, Ref } from 'react';
import { useId } from 'react';
import { cn } from 'cn';

import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import type { Resolution } from './interaction-model';

// The frame shared by the three cards of the console (permission, plan, question): an `article` named by its fixed title
// (app text, never agent content), the origin line, the validity, the body and the actions. Pending cards have the strong
// border (`permission-card.border`, 2 px); answered, expired and closed ones collapse to one line with the resolved border
// and the focus goes to that summary line, not to the end of the page (console-sessao.md section 12).
export interface CardFrameProps {
  readonly domId: string;
  readonly title: string;
  /** "Pedido de UI · frontend-ui" (structural fields only). */
  readonly from?: string | null;
  /** "expira em 29 min". */
  readonly expiry?: string | null;
  /** The sentence of the resolved state; `null` while the card is pending. */
  readonly resolved: string | null;
  /** The input changed after the card showed up (`console.permission.changed`). */
  readonly changed?: boolean;
  readonly titleRef: Ref<HTMLHeadingElement>;
  readonly summaryRef: Ref<HTMLParagraphElement>;
  /** Shown under the sentence of a resolved card (inside an untrusted frame when it holds agent text). */
  readonly resolvedExtra?: ReactNode;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
}

export function CardFrame({
  domId,
  title,
  from,
  expiry,
  resolved,
  changed = false,
  titleRef,
  summaryRef,
  resolvedExtra,
  children,
  footer,
}: CardFrameProps) {
  const titleId = useId();
  const pending = resolved === null;
  return (
    <article
      id={domId}
      aria-labelledby={titleId}
      data-state={pending ? 'pending' : 'resolved'}
      className={cn(
        'flex flex-col gap-3 rounded-card bg-permission-card-bg p-permission-card-padding',
        pending
          ? 'border-2 border-permission-card-border'
          : 'border border-permission-card-border-resolved',
      )}
    >
      <header className="flex flex-col gap-1 rounded-control bg-permission-card-header-bg px-2 py-1">
        <h3
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className="text-body-strong text-fg-strong outline-none focus-visible:underline"
        >
          {title}
        </h3>
        {from ? <p className="text-caption text-fg-secondary">{from}</p> : null}
      </header>
      {pending && changed ? (
        <p role="status" className="text-small text-feedback-warning-text">
          {t('console.permission.changed')}
        </p>
      ) : null}
      {pending ? (
        <>
          {children}
          {expiry ? <p className="text-caption text-fg-secondary">{expiry}</p> : null}
          {footer}
        </>
      ) : (
        <>
          <p
            ref={summaryRef}
            tabIndex={-1}
            className="text-small text-fg-primary outline-none focus-visible:underline"
          >
            {resolved}
          </p>
          {resolvedExtra}
        </>
      )}
    </article>
  );
}

/** The sentence a resolved card shows. */
export function resolutionText(resolution: Resolution): string {
  const hora = formatClock(resolution.atMs);
  switch (resolution.kind) {
    case 'allow-once':
      return t('console.permission.done.allow-once', { hora });
    case 'allow-session':
      return t('console.permission.done.allow-session', {
        hora,
        regra: resolution.rule ?? '',
      }).replace(/\s·\s$/, '');
    case 'deny':
      return t('console.permission.done.deny', { hora });
    case 'plan-approved':
      return t('console.plan.done.approved', { hora });
    case 'plan-changes':
      return t('console.plan.done.changes', { hora });
    case 'answered':
      // Rebuilt from the timeline (USO-13) the chosen words are not kept: no colon with nothing after it.
      return resolution.summary.length === 0
        ? t('console.question.done.no-summary', { hora })
        : t('console.question.done', { hora, resumo: '' }).replace(/:\s*$/, ':');
    // C-21 / C-16 (R29): the request also closes this way when the user stops the agent or interrupts the session, so
    // the text no longer blames the clock or the agent.
    case 'expired':
      return t('console.permission.closed.expired');
    case 'aborted':
      return t('console.permission.closed.aborted');
    case 'session-closed':
      return t('console.permission.session-closed');
    case 'already-answered':
      return t('console.permission.already-answered');
  }
}
