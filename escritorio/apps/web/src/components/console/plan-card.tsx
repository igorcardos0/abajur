'use client';

import { LoaderCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { formatExpiry } from '@/components/agent-panel/countdown';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { t } from '@/lib/i18n';

import { useApproveGuard } from './approve-guard';
import { CardFrame, resolutionText } from './card-frame';
import { planOf, type Resolution, type ThreadInteraction } from './interaction-model';
import type { AnswerResult, PermissionAnswer } from './use-interactions';

// PlanCard (console-sessao.md section 8): the approval of the plan (`ExitPlanMode`, a permission request of that tool). The
// title is fixed; the plan is Markdown in `UntrustedContent` with its own scroll. "Pedir mudanças" sends a `deny` with the
// user's own words as the message; "Aprovar o plano" sends `allow_once`. Both wait for the same guard as a permission card.
export interface PlanCardProps {
  readonly item: ThreadInteraction;
  readonly resolution: Resolution | null;
  readonly agentLabel: string;
  readonly nowMs: number;
  readonly closedReason: string | null;
  readonly onAnswer: (answer: PermissionAnswer) => Promise<AnswerResult>;
}

const MAX_CHANGES = 1_000;

export function PlanCard({
  item,
  resolution,
  agentLabel,
  nowMs,
  closedReason,
  onAnswer,
}: PlanCardProps) {
  const { interaction } = item;
  const wrapper = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const answeredHere = useRef(false);
  const guardId = useId();
  const changesId = useId();
  const [busy, setBusy] = useState<'approve' | 'changes' | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changes, setChanges] = useState('');

  const pending = resolution === null;
  const frozen = closedReason !== null;
  // A long plan (plus the field of the changes) can be taller than the console: the button row counts too.
  const guard = useApproveGuard({ card: wrapper, actions }, pending && !frozen, item.epoch);
  const locked = !pending || frozen || busy !== null || guard !== 'ready';
  const changesBlank = changes.trim() === '';

  useEffect(() => {
    if (resolution !== null && answeredHere.current) {
      answeredHere.current = false;
      summaryRef.current?.focus();
    }
  }, [resolution]);

  const send = async (kind: 'approve' | 'changes'): Promise<void> => {
    if (locked || (kind === 'changes' && changesBlank)) return;
    setBusy(kind);
    answeredHere.current = true;
    const result = await onAnswer(
      kind === 'approve'
        ? { decision: 'allow_once', report: 'plan-approved', rule: null }
        : { decision: 'deny', message: changes.trim(), report: 'plan-changes', rule: null },
    );
    setBusy(null);
    if (result !== 'done') answeredHere.current = false;
  };

  const guardText = frozen
    ? closedReason
    : guard === 'unfocused'
      ? t('console.permission.unfocused')
      : t('console.permission.guard');

  return (
    <div ref={wrapper}>
      <CardFrame
        domId={`pedido-${interaction.requestId}`}
        title={t('console.plan.title')}
        expiry={t('console.permission.expires', {
          tempo: formatExpiry(Date.parse(interaction.expiresAt) - nowMs),
        })}
        resolved={resolution === null ? null : resolutionText(resolution)}
        changed={item.changed}
        titleRef={titleRef}
        summaryRef={summaryRef}
        footer={
          <div className="flex flex-col gap-2">
            {changesOpen ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={changesId} className="text-caption text-fg-secondary">
                  {t('console.plan.changes.label')}
                </label>
                <Textarea
                  id={changesId}
                  rows={3}
                  value={changes}
                  maxLength={MAX_CHANGES}
                  aria-describedby={changesBlank ? guardId : undefined}
                  onChange={(event) => {
                    setChanges(event.target.value);
                  }}
                />
                {changesBlank ? (
                  <p id={guardId} className="text-caption text-fg-secondary">
                    {t('console.plan.changes.required')}
                  </p>
                ) : null}
              </div>
            ) : null}
            {guard === 'ready' && !frozen ? null : (
              <p role="status" className="text-small text-fg-secondary">
                {guardText}
              </p>
            )}
            <div ref={actions} className="flex flex-wrap items-center justify-end gap-2">
              {changesOpen ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-disabled={locked || changesBlank ? true : undefined}
                  onClick={() => {
                    void send('changes');
                  }}
                >
                  {busy === 'changes' ? (
                    <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                  ) : null}
                  {t('console.plan.changes.send')}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-expanded={false}
                  onClick={() => {
                    setChangesOpen(true);
                  }}
                >
                  {t('console.plan.changes')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                aria-disabled={locked ? true : undefined}
                onClick={() => {
                  void send('approve');
                }}
              >
                {busy === 'approve' ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {t('console.plan.approve')}
              </Button>
            </div>
          </div>
        }
      >
        <UntrustedContent origin={{ kind: 'agent-text', agent: agentLabel }}>
          <div
            tabIndex={0}
            role="region"
            aria-label={t('console.plan.title')}
            className="max-h-96 overflow-y-auto"
          >
            <MarkdownView source={planOf(interaction.input)} onOpenExternal={openExternal} />
          </div>
        </UntrustedContent>
      </CardFrame>
    </div>
  );
}
