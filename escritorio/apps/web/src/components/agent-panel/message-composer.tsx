'use client';

import { MAX_MESSAGE_CHARS, codePointLength } from '@escritorio/contracts';
import { LoaderCircle, Send } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

// MessageComposer (docs/design/ux/componentes.md section 5, painel-agente.md section 5.1): the field that sends a message to
// an agent, used by the agent panel and by the console (the TechLead). Rules:
//  - the field only gets what the user types or pastes (SR-111). The single exception is `initialText`, which the caller
//    fills with the user's OWN text when "Mandar de novo" brings back a message that did not arrive;
//  - the counter counts code points like the contract (8,000); it turns to the "near" style from 7,200 and, above 8,000,
//    "Mandar" is disabled and the error is tied to the field with `aria-invalid` + `aria-describedby`;
//  - `Ctrl+Enter` sends; `Esc` with an empty field closes the composer (when it can be closed); with text it asks
//    "Descartar o rascunho?" in a line; the draft lives in memory only;
//  - a message goes out only when the caller says so (`onSend` resolves `true`: the field is cleared; `false`: the draft
//    stays and the caller already showed the error).
export const NEAR_LIMIT_CHARS = 7_200;

export interface MessageComposerProps {
  /** Accessible name of the field (visually hidden label). */
  readonly label: string;
  readonly placeholder: string;
  /** The fixed notice under the field ("Chega na próxima ação do agente."). */
  readonly hint: string;
  /** Longer explanation of the notice, shown in a tooltip. */
  readonly hintDetail?: string;
  /** Sending is blocked; the reason is written under the field and tied to the button. */
  readonly blockedReason?: string | null;
  readonly sending: boolean;
  /** Seconds until the rate limit frees the button; 0 when it is not limited. */
  readonly rateLimitSeconds: number;
  /** The user's own text brought back by "Mandar de novo". */
  readonly initialText?: string;
  readonly autoFocus?: boolean;
  /** Present when the composer can be closed (the panel): `Esc` on an empty field and the "Cancelar" button. */
  readonly onClose?: () => void;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly className?: string;
  readonly footerExtra?: ReactNode;
}

type Tier = 'normal' | 'near' | 'over';

export function MessageComposer({
  label,
  placeholder,
  hint,
  hintDetail,
  blockedReason = null,
  sending,
  rateLimitSeconds,
  initialText = '',
  autoFocus = false,
  onClose,
  onSend,
  className,
  footerExtra,
}: MessageComposerProps) {
  const [text, setText] = useState(initialText);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const ids = { field: useId(), hint: useId(), counter: useId(), error: useId(), blocked: useId() };

  useEffect(() => {
    if (autoFocus) fieldRef.current?.focus();
  }, [autoFocus]);

  const chars = codePointLength(text);
  const tier: Tier =
    chars > MAX_MESSAGE_CHARS ? 'over' : chars >= NEAR_LIMIT_CHARS ? 'near' : 'normal';
  const blank = text.trim().length === 0;
  const limited = rateLimitSeconds > 0;
  const reason =
    blockedReason ?? (limited ? t('painel.message.rate-limited', { s: rateLimitSeconds }) : null);
  const cannotSend = blank || tier === 'over' || sending || reason !== null;

  const send = async (): Promise<void> => {
    if (cannotSend) return;
    const sent = await onSend(text);
    if (sent) setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && event.ctrlKey) {
      event.preventDefault();
      void send();
      return;
    }
    if (event.key === 'Escape' && onClose) {
      // The panel closes on Esc as well (screen A); this one belongs to the composer first.
      event.preventDefault();
      if (blank) onClose();
      else setConfirmDiscard(true);
    }
  };

  const describedBy = [ids.hint, ids.counter, tier === 'over' ? ids.error : null]
    .filter((id): id is string => id !== null)
    .join(' ');

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <label htmlFor={ids.field} className="sr-only">
        {label}
      </label>
      <Textarea
        id={ids.field}
        ref={fieldRef}
        value={text}
        placeholder={placeholder}
        rows={3}
        aria-invalid={tier === 'over' ? true : undefined}
        aria-describedby={describedBy}
        readOnly={sending}
        onChange={(event) => {
          setText(event.target.value);
          setConfirmDiscard(false);
        }}
        onKeyDown={onKeyDown}
        className="resize-y"
      />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-caption">
        {hintDetail ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <p id={ids.hint} tabIndex={0} className="min-w-0 flex-1 text-fg-secondary">
                {hint}
              </p>
            </TooltipTrigger>
            <TooltipContent>{hintDetail}</TooltipContent>
          </Tooltip>
        ) : (
          <p id={ids.hint} className="min-w-0 flex-1 text-fg-secondary">
            {hint}
          </p>
        )}
        <p
          id={ids.counter}
          data-tier={tier}
          className={cn(
            'tabular-nums',
            tier === 'normal' ? 'text-input-counter-text' : 'text-input-counter-limit',
            tier === 'over' && 'font-semibold text-input-error-text',
          )}
        >
          {t('painel.message.counter', { n: chars })}
        </p>
      </div>
      <div aria-live="polite" className="sr-only">
        {tier === 'over'
          ? t('painel.message.too-long')
          : tier === 'near'
            ? t('painel.message.counter', { n: chars })
            : ''}
      </div>
      {tier === 'over' ? (
        <p id={ids.error} className="text-small text-input-error-text">
          {t('painel.message.too-long')}
        </p>
      ) : null}
      {reason ? (
        <p id={ids.blocked} className="text-small text-fg-secondary">
          {reason}
        </p>
      ) : null}
      {confirmDiscard ? (
        <div
          role="group"
          aria-label={t('painel.message.discard.question')}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-small text-fg-primary">{t('painel.message.discard.question')}</span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setText('');
              setConfirmDiscard(false);
              onClose?.();
            }}
          >
            {t('painel.message.discard')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setConfirmDiscard(false);
              fieldRef.current?.focus();
            }}
          >
            {t('painel.message.keep')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {footerExtra}
          {onClose ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                if (blank) onClose();
                else setConfirmDiscard(true);
              }}
            >
              {t('painel.message.cancel')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            aria-disabled={cannotSend ? true : undefined}
            aria-describedby={reason ? ids.blocked : undefined}
            onClick={() => {
              void send();
            }}
          >
            {sending ? (
              <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
            ) : (
              <Send aria-hidden="true" />
            )}
            {sending ? t('painel.message.sending') : t('painel.message.send')}
          </Button>
        </div>
      )}
    </div>
  );
}
