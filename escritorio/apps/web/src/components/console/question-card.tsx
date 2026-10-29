'use client';

import { LoaderCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { formatExpiry } from '@/components/agent-panel/countdown';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { PlainText } from '@/components/untrusted/plain-text';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { t } from '@/lib/i18n';

import { useApproveGuard } from './approve-guard';
import { CardFrame, resolutionText } from './card-frame';
import {
  EMPTY_DRAFT,
  MAX_ANSWER_CHARS,
  MAX_NOTES_CHARS,
  buildAnswers,
  delegatedAnswers,
  draftProblem,
  recommendedAnswers,
  formComplete,
  type PendingInteraction,
  type QuestionDraft,
  type Resolution,
  type ThreadInteraction,
} from './interaction-model';
import type { AnswerResult } from './use-interactions';

// QuestionCard (console-sessao.md section 7): the `AskUserQuestion` call as a form. The title of the card is fixed text; every
// question, header, option, description and preview is agent text and sits inside one `UntrustedContent` frame, as plain
// text (the preview as safe Markdown). One answer per question: one option, several (multiple choice) and/or the user's own
// "Outro" text; an optional comment per question. "Enviar respostas" waits for the guard and for every question to be answered.
export interface QuestionCardProps {
  readonly item: ThreadInteraction;
  readonly resolution: Resolution | null;
  /** Catalog label of the agent that asked ("TechLead"). */
  readonly agentLabel: string;
  readonly title: string;
  readonly nowMs: number;
  readonly closedReason: string | null;
  readonly onSubmit: (
    answers: Record<string, string>,
    annotations: Record<string, { notes: string }>,
  ) => Promise<AnswerResult>;
}

const OTHER = 'other';

type Questions = NonNullable<PendingInteraction['questions']>;

function QuestionFieldset({
  question,
  draft,
  disabled,
  onChange,
}: {
  readonly question: Questions[number];
  readonly draft: QuestionDraft;
  readonly disabled: boolean;
  readonly onChange: (draft: QuestionDraft) => void;
}) {
  const baseId = useId();
  const [preview, setPreview] = useState<number | null>(null);
  const otherField = useRef<HTMLInputElement>(null);
  const problem = draftProblem(draft);
  const errorId = `${baseId}-error`;

  // Choosing "Outro" puts the focus in its text field.
  useEffect(() => {
    if (draft.other) otherField.current?.focus();
  }, [draft.other]);

  const previewOption = preview === null ? undefined : question.options[preview];
  const chosen = question.options.findIndex((o) => draft.selected[0] === o.label);

  const optionBody = (option: Questions[number]['options'][number]) => (
    <span className="flex min-w-0 flex-col">
      <span className="text-small font-medium text-fg-strong">
        <PlainText text={option.label} />
      </span>
      <span className="text-caption text-fg-secondary">
        <PlainText text={option.description} />
      </span>
    </span>
  );

  return (
    <fieldset
      disabled={disabled}
      aria-describedby={problem === null ? undefined : errorId}
      className="flex min-w-0 flex-col gap-2 border-0 p-0"
    >
      <legend className="flex flex-col gap-1 text-small text-fg-strong">
        <span className="w-fit rounded-chip border border-chip-neutral-border bg-chip-neutral-bg px-chip-padding-x-md text-caption text-chip-neutral-text">
          <PlainText text={question.header} />
        </span>
        <span>
          <PlainText text={question.question} />
        </span>
      </legend>

      {question.multiSelect ? (
        <div className="flex flex-col gap-2">
          {question.options.map((option, optionIndex) => {
            const id = `${baseId}-o${String(optionIndex)}`;
            return (
              <div
                key={id}
                className="flex items-start gap-2"
                onMouseEnter={() => {
                  setPreview(option.preview === undefined ? null : optionIndex);
                }}
              >
                <Checkbox
                  id={id}
                  checked={draft.selected.includes(option.label)}
                  onFocus={() => {
                    setPreview(option.preview === undefined ? null : optionIndex);
                  }}
                  onCheckedChange={(checked) => {
                    onChange({
                      ...draft,
                      selected:
                        checked === true
                          ? [...draft.selected, option.label]
                          : draft.selected.filter((label) => label !== option.label),
                    });
                  }}
                />
                <label htmlFor={id} className="min-w-0 cursor-pointer">
                  {optionBody(option)}
                </label>
              </div>
            );
          })}
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${baseId}-other`}
              checked={draft.other}
              onCheckedChange={(checked) => {
                onChange({ ...draft, other: checked === true });
              }}
            />
            <label htmlFor={`${baseId}-other`} className="text-small text-fg-strong">
              {t('console.question.other')}
            </label>
          </div>
        </div>
      ) : (
        <RadioGroup
          value={draft.other ? OTHER : chosen >= 0 ? String(chosen) : ''}
          onValueChange={(value) => {
            if (value === OTHER) {
              onChange({ ...draft, selected: [], other: true });
              return;
            }
            const option = question.options[Number(value)];
            if (option) onChange({ ...draft, selected: [option.label], other: false });
          }}
          className="gap-2"
        >
          {question.options.map((option, optionIndex) => {
            const id = `${baseId}-o${String(optionIndex)}`;
            return (
              <div
                key={id}
                className="flex items-start gap-2"
                onMouseEnter={() => {
                  setPreview(option.preview === undefined ? null : optionIndex);
                }}
              >
                <RadioGroupItem
                  id={id}
                  value={String(optionIndex)}
                  onFocus={() => {
                    setPreview(option.preview === undefined ? null : optionIndex);
                  }}
                />
                <label htmlFor={id} className="min-w-0 cursor-pointer">
                  {optionBody(option)}
                </label>
              </div>
            );
          })}
          <div className="flex items-start gap-2">
            <RadioGroupItem id={`${baseId}-other`} value={OTHER} />
            <label htmlFor={`${baseId}-other`} className="text-small text-fg-strong">
              {t('console.question.other')}
            </label>
          </div>
        </RadioGroup>
      )}

      {draft.other ? (
        <div className="flex flex-col gap-1 pl-7">
          <label htmlFor={`${baseId}-other-text`} className="sr-only">
            {t('console.question.other.label')}
          </label>
          <Input
            id={`${baseId}-other-text`}
            ref={otherField}
            value={draft.otherText}
            maxLength={MAX_ANSWER_CHARS}
            placeholder={t('console.question.other.placeholder')}
            aria-invalid={problem === 'other-empty' ? true : undefined}
            onChange={(event) => {
              onChange({ ...draft, otherText: event.target.value });
            }}
          />
        </div>
      ) : null}

      {previewOption?.preview === undefined ? null : (
        <div className="flex flex-col gap-1">
          <p className="text-caption text-fg-secondary">{t('console.question.preview')}</p>
          <div
            tabIndex={0}
            role="region"
            aria-label={t('console.question.preview')}
            className="max-h-60 overflow-y-auto"
          >
            <MarkdownView source={previewOption.preview} onOpenExternal={openExternal} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={`${baseId}-notes`} className="text-caption text-fg-secondary">
          {t('console.question.notes')}
        </label>
        <Textarea
          id={`${baseId}-notes`}
          rows={2}
          value={draft.notes}
          maxLength={MAX_NOTES_CHARS}
          onChange={(event) => {
            onChange({ ...draft, notes: event.target.value });
          }}
        />
      </div>
      {problem === 'too-long' ? (
        <p id={errorId} className="text-small text-input-error-text">
          {t('console.question.too-long')}
        </p>
      ) : null}
    </fieldset>
  );
}

export function QuestionCard({
  item,
  resolution,
  agentLabel,
  title,
  nowMs,
  closedReason,
  onSubmit,
}: QuestionCardProps) {
  const { interaction } = item;
  const questions = interaction.questions ?? [];
  const wrapper = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const answeredHere = useRef(false);
  const incompleteId = useId();
  const [drafts, setDrafts] = useState<readonly QuestionDraft[]>(() =>
    questions.map(() => EMPTY_DRAFT),
  );
  const [busy, setBusy] = useState(false);

  const pending = resolution === null;
  const frozen = closedReason !== null;
  // Four questions rarely fit on screen: the guard also counts the row of "Enviar respostas" (approve-guard.ts).
  const guard = useApproveGuard({ card: wrapper, actions }, pending && !frozen, item.epoch);
  const complete = formComplete(questions, drafts);
  const locked = !pending || frozen || busy || guard !== 'ready' || !complete;
  // R29: the two shortcuts answer every question at once, so they do not wait for the form to be complete.
  const shortcutLocked = !pending || frozen || busy || guard !== 'ready';
  const shortcutHelpId = useId();

  useEffect(() => {
    if (resolution !== null && answeredHere.current) {
      answeredHere.current = false;
      summaryRef.current?.focus();
    }
  }, [resolution]);

  const submit = async (): Promise<void> => {
    if (locked) return;
    setBusy(true);
    answeredHere.current = true;
    const { answers, annotations } = buildAnswers(questions, drafts);
    const result = await onSubmit(answers, annotations);
    setBusy(false);
    if (result !== 'done') answeredHere.current = false;
  };

  const answerAll = async (answers: Record<string, string>): Promise<void> => {
    if (shortcutLocked || questions.length === 0) return;
    setBusy(true);
    answeredHere.current = true;
    const result = await onSubmit(answers, {});
    setBusy(false);
    if (result !== 'done') answeredHere.current = false;
  };

  const reasonText = frozen
    ? closedReason
    : !complete
      ? t('console.question.incomplete')
      : guard === 'unfocused'
        ? t('console.permission.unfocused')
        : guard === 'locked'
          ? t('console.permission.guard')
          : null;

  return (
    <div ref={wrapper}>
      <CardFrame
        domId={`pedido-${interaction.requestId}`}
        title={title}
        expiry={t('console.permission.expires', {
          tempo: formatExpiry(Date.parse(interaction.expiresAt) - nowMs),
        })}
        resolved={resolution === null ? null : resolutionText(resolution)}
        changed={item.changed}
        titleRef={titleRef}
        summaryRef={summaryRef}
        resolvedExtra={
          resolution?.kind === 'answered' && resolution.summary.length > 0 ? (
            <UntrustedContent
              origin={{ kind: 'question', agent: agentLabel }}
              variant="line"
              text={resolution.summary.join(' · ')}
            />
          ) : null
        }
        footer={
          <div ref={actions} className="flex flex-col items-end gap-2">
            {reasonText === null ? null : (
              <p id={incompleteId} className="self-start text-small text-fg-secondary">
                {reasonText}
              </p>
            )}
            <p id={shortcutHelpId} className="sr-only">
              {t('console.question.accept-recommended.help')}{' '}
              {t('console.question.let-agent-decide.help')}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={shortcutLocked ? true : undefined}
                aria-describedby={shortcutHelpId}
                title={t('console.question.let-agent-decide.help')}
                onClick={() => {
                  void answerAll(
                    delegatedAnswers(questions, t('console.question.let-agent-decide.answer')),
                  );
                }}
              >
                {t('console.question.let-agent-decide')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={shortcutLocked ? true : undefined}
                aria-describedby={shortcutHelpId}
                title={t('console.question.accept-recommended.help')}
                onClick={() => {
                  void answerAll(recommendedAnswers(questions));
                }}
              >
                {t('console.question.accept-recommended')}
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              aria-disabled={locked ? true : undefined}
              aria-describedby={reasonText === null ? undefined : incompleteId}
              onClick={() => {
                void submit();
              }}
            >
              {busy ? (
                <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
              ) : null}
              {t('console.question.submit')}
            </Button>
          </div>
        }
      >
        <UntrustedContent origin={{ kind: 'question', agent: agentLabel }}>
          <div className="flex flex-col gap-4">
            {questions.map((question, index) => (
              <QuestionFieldset
                key={question.question}
                question={question}
                draft={drafts[index] ?? EMPTY_DRAFT}
                disabled={busy}
                onChange={(draft) => {
                  setDrafts((current) => current.map((d, i) => (i === index ? draft : d)));
                }}
              />
            ))}
          </div>
        </UntrustedContent>
      </CardFrame>
    </div>
  );
}
