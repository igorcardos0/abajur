'use client';

import { LoaderCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { formatExpiry } from '@/components/agent-panel/countdown';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { CommandBlock } from '@/components/untrusted/command-block';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { t } from '@/lib/i18n';

import { useApproveGuard } from './approve-guard';
import { CardFrame, resolutionText } from './card-frame';
import {
  permissionBody,
  permissionTitle,
  type PermissionBody,
  type Resolution,
  type ThreadInteraction,
} from './interaction-model';
import { sessionRuleOf } from './session-rule';
import type { AnswerResult, PermissionAnswer } from './use-interactions';

// PermissionCard (docs/design/ux/console-sessao.md section 9; SR-077, SR-107, SR-110; REC-13). The title is fixed text built
// from the structural tool name; the command, diff, path or URL is the untrusted body, inside `UntrustedContent`. Three
// answers: "Negar" (always available), "Aprovar só desta vez" and "Aprovar para esta sessão"; the approvals unlock with the
// guard (card or button row half visible for 700 ms, window focused). "Aprovar para esta sessão" exists only when the host
// built a rule for the request, and the card says the rule in words ("ler arquivos em ~/.claude/time-dev"); the main then
// opens its Windows dialog with the exact rule. No keyboard shortcut approves anything: `Enter` only activates the button
// that has the focus, and the initial focus is the title.
export interface PermissionCardProps {
  readonly item: ThreadInteraction;
  /** The effective end of the card (the answer, an expiry, a closed session...), or `null` while it is pending. */
  readonly resolution: Resolution | null;
  /** "Pedido de UI · frontend-ui". */
  readonly from: string | null;
  /** Catalog label of the agent that asked, for the origin of the untrusted frames. */
  readonly agentLabel: string;
  readonly nowMs: number;
  /** The session stopped or is stopping: nothing can be answered. */
  readonly closedReason: string | null;
  readonly onAnswer: (answer: PermissionAnswer) => Promise<AnswerResult>;
}

type Choice = 'deny' | 'once' | 'session';
const MAX_REASON = 1_000;

function Body({ body, tool, agent }: { body: PermissionBody; tool: string; agent: string }) {
  const origin = { kind: 'tool-input', tool: toSafeLabel(tool, 40), agent } as const;
  switch (body.kind) {
    case 'command':
      return (
        <UntrustedContent origin={origin}>
          <CommandBlock kind="command" text={body.command} collapsedChars={2_000} />
        </UntrustedContent>
      );
    case 'edit':
      return (
        <UntrustedContent origin={origin}>
          {body.path === null ? null : (
            <>
              <p className="text-caption text-untrusted-meta-text">
                {t('console.permission.path')}
              </p>
              <CommandBlock kind="command" text={body.path} copyable={false} />
            </>
          )}
          <p className="text-caption text-untrusted-meta-text">
            {t('console.permission.diff-heading')}
          </p>
          <CommandBlock kind="diff" text={body.diff} />
        </UntrustedContent>
      );
    case 'write':
      return (
        <UntrustedContent origin={origin}>
          {body.path === null ? null : (
            <>
              <p className="text-caption text-untrusted-meta-text">
                {t('console.permission.path')}
              </p>
              <CommandBlock kind="command" text={body.path} copyable={false} />
            </>
          )}
          <p className="text-caption text-untrusted-meta-text">{t('console.permission.content')}</p>
          <CommandBlock kind="output" text={body.content} />
        </UntrustedContent>
      );
    case 'url':
      return (
        <UntrustedContent origin={origin}>
          {body.domain === null ? null : (
            <p className="text-small text-fg-strong">
              {t('console.permission.domain')}
              {': '}
              <strong>{toSafeLabel(body.domain, 120)}</strong>
            </p>
          )}
          <CommandBlock kind="command" text={body.url} />
        </UntrustedContent>
      );
    case 'search':
      return (
        <UntrustedContent origin={origin}>
          <CommandBlock kind="command" text={body.query} />
        </UntrustedContent>
      );
    case 'json':
      return (
        <UntrustedContent origin={origin}>
          <CommandBlock kind="json" text={body.json} />
        </UntrustedContent>
      );
  }
}

export function PermissionCard({
  item,
  resolution,
  from,
  agentLabel,
  nowMs,
  closedReason,
  onAnswer,
}: PermissionCardProps) {
  const { interaction } = item;
  const wrapper = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const sessionButton = useRef<HTMLButtonElement>(null);
  const answeredHere = useRef(false);
  const guardId = useId();
  const reasonId = useId();
  const ruleId = useId();
  const [busy, setBusy] = useState<Choice | null>(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reasonText, setReasonText] = useState('');

  const pending = resolution === null;
  const frozen = closedReason !== null;
  const guard = useApproveGuard({ card: wrapper, actions }, pending && !frozen, item.epoch);
  const locked = !pending || frozen || busy !== null || guard !== 'ready';
  // No rule from the host (or the main refused it): only "Aprovar só desta vez" and "Negar".
  const rule = sessionRuleOf(interaction);

  // After this card is answered here, the focus goes to its summary line (not to the end of the page).
  useEffect(() => {
    if (resolution !== null && answeredHere.current) {
      answeredHere.current = false;
      summaryRef.current?.focus();
    }
  }, [resolution]);

  const send = async (choice: Choice): Promise<void> => {
    if (choice !== 'deny' && locked) return;
    if (choice === 'session' && rule === null) return;
    if (busy !== null || frozen || !pending) return;
    setBusy(choice);
    answeredHere.current = true;
    const message = reasonText.trim();
    const result = await onAnswer({
      decision: choice === 'deny' ? 'deny' : choice === 'once' ? 'allow_once' : 'allow_session',
      ...(choice === 'deny' && message !== '' ? { message } : {}),
      report: choice === 'deny' ? 'deny' : choice === 'once' ? 'allow-once' : 'allow-session',
      rule: choice === 'session' ? (rule?.readable ?? null) : null,
    });
    setBusy(null);
    if (result !== 'done') answeredHere.current = false;
    if (result === 'cancelled') sessionButton.current?.focus();
    // The session button is gone: the focus goes back to the title, never to the other approval.
    if (result === 'no-session-rule') titleRef.current?.focus();
  };

  const quiet = guard === 'ready' && !frozen;
  const guardText = frozen
    ? closedReason
    : guard === 'unfocused'
      ? t('console.permission.unfocused')
      : t('console.permission.guard');
  const described = (...ids: readonly (string | null)[]): string | undefined => {
    const joined = ids.filter((id) => id !== null).join(' ');
    return joined === '' ? undefined : joined;
  };

  return (
    <div ref={wrapper}>
      <CardFrame
        domId={`pedido-${interaction.requestId}`}
        title={permissionTitle(interaction.toolName)}
        from={from}
        expiry={t('console.permission.expires', {
          tempo: formatExpiry(Date.parse(interaction.expiresAt) - nowMs),
        })}
        resolved={resolution === null ? null : resolutionText(resolution)}
        changed={item.changed}
        titleRef={titleRef}
        summaryRef={summaryRef}
        footer={
          <div className="flex flex-col gap-2">
            {rule !== null ? (
              <p
                id={ruleId}
                className="w-fit rounded-chip border border-permission-card-rule-border bg-permission-card-rule-bg px-2 py-1 text-small text-permission-card-rule-text"
              >
                {t('console.permission.session-rule', { regra: rule.readable })}
              </p>
            ) : null}
            {reasonOpen ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={reasonId} className="text-caption text-fg-secondary">
                  {t('console.permission.deny.reason.label')}
                </label>
                <Textarea
                  id={reasonId}
                  rows={2}
                  value={reasonText}
                  maxLength={MAX_REASON}
                  onChange={(event) => {
                    setReasonText(event.target.value);
                  }}
                />
              </div>
            ) : null}
            {quiet ? null : (
              <p id={guardId} className="text-small text-fg-secondary">
                {guardText}
              </p>
            )}
            {busy === 'session' ? (
              <p role="status" className="text-small text-fg-secondary">
                {t('console.permission.confirming')}
              </p>
            ) : null}
            <div ref={actions} className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={busy !== null || frozen ? true : undefined}
                onClick={() => {
                  void send('deny');
                }}
              >
                {busy === 'deny' ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {t('console.permission.deny')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="link"
                aria-expanded={reasonOpen}
                onClick={() => {
                  setReasonOpen((open) => !open);
                }}
              >
                {t('console.permission.deny.reason')}
              </Button>
              <span className="grow" />
              {rule === null ? null : (
                <Button
                  ref={sessionButton}
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-disabled={locked ? true : undefined}
                  aria-describedby={described(quiet ? null : guardId, ruleId)}
                  onClick={() => {
                    void send('session');
                  }}
                >
                  {busy === 'session' ? (
                    <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                  ) : null}
                  {t('console.permission.approve-session')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                aria-disabled={locked ? true : undefined}
                aria-describedby={quiet ? undefined : guardId}
                onClick={() => {
                  void send('once');
                }}
              >
                {busy === 'once' ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {t('console.permission.approve-once')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          <Body
            body={permissionBody(interaction.toolName, interaction.input)}
            tool={interaction.toolName}
            agent={agentLabel}
          />
          {interaction.decisionReason === undefined ? null : (
            <div className="flex flex-col gap-1">
              <p className="text-caption text-fg-secondary">{t('console.permission.reason')}</p>
              <UntrustedContent
                origin={{ kind: 'agent-text', agent: agentLabel }}
                text={interaction.decisionReason}
              />
            </div>
          )}
        </div>
      </CardFrame>
    </div>
  );
}
