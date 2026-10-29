'use client';

import {
  Activity,
  BookMarked,
  BookOpen,
  Braces,
  ChevronRight,
  Code,
  Container,
  Database,
  FlaskConical,
  GitBranch,
  GitFork,
  Globe,
  Hammer,
  ListChecks,
  Map as MapIcon,
  MessageCircleQuestionMark,
  Package,
  Pencil,
  Plug,
  Search,
  Send,
  Server,
  SpellCheck,
  Terminal,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';
import { Button } from '@/components/ui/button';
import { LabeledSelect } from '@/components/ui/labeled-select';
import { Switch } from '@/components/ui/switch';
import { CATEGORY_LABELS } from '@/components/metrics/model';
import { replayHref } from '@/components/shell/routes';
import { CommandBlock } from '@/components/untrusted/command-block';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { formatClockSeconds, formatDuration } from '@/lib/format';
import { t } from '@/lib/i18n';

import {
  errorSummaryOf,
  TIMELINE_PAGE_SIZE,
  toolInputOf,
  toolOutputOf,
  type TimelineRow,
} from './model';
import { SectionEmpty } from './section-parts';

// "Linha do tempo" (painel-agente.md section 6.1): one line per tool call, newest first, 50 at a time. Each line expands to
// the input and the output of the tool, always inside `UntrustedContent` (and `CommandBlock` for commands). The filter is
// by category of the balloon dictionary and "Só erros".
const CATEGORY_ICON: Readonly<Record<string, LucideIcon>> = {
  read: BookOpen,
  search: Search,
  edit: Pencil,
  command: Terminal,
  test: FlaskConical,
  build: Hammer,
  install: Package,
  lint: SpellCheck,
  typecheck: Braces,
  git: GitBranch,
  server: Server,
  migration: Database,
  docker: Container,
  web: Globe,
  delegate: Users,
  ask: MessageCircleQuestionMark,
  plan: MapIcon,
  todo: ListChecks,
  message: Send,
  skill: BookMarked,
  code: Code,
  monitor: Activity,
  worktree: GitFork,
  mcp: Plug,
};

const NUMBER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** "320 ms", "1,2 s", "2 min". */
export function formatToolDuration(ms: number): string {
  if (ms < 1000) return `${String(Math.round(ms))} ms`;
  if (ms < 60_000) return `${NUMBER.format(ms / 1000)} s`;
  return formatDuration(ms);
}

function categoryLabel(id: string): string {
  return CATEGORY_LABELS[id] ?? CATEGORY_LABELS.unknown ?? id;
}

export interface TimelineSectionProps {
  readonly sessionId: string;
  readonly agentLabel: string;
  readonly rows: readonly TimelineRow[];
  readonly mode: 'live' | 'replay';
}

export function TimelineSection({ sessionId, agentLabel, rows, mode }: TimelineSectionProps) {
  const [shown, setShown] = useState(TIMELINE_PAGE_SIZE);
  const [category, setCategory] = useState('all');
  const [onlyErrors, setOnlyErrors] = useState(false);

  const categories = useMemo(() => [...new Set(rows.map((row) => row.category))].sort(), [rows]);
  const filtered = useMemo(
    () =>
      rows
        .filter(
          (row) =>
            (category === 'all' || row.category === category) &&
            (!onlyErrors || row.result === 'error'),
        )
        .reverse(),
    [rows, category, onlyErrors],
  );

  if (rows.length === 0) return <SectionEmpty text={t('painel.timeline.empty')} />;
  const visible = filtered.slice(0, shown);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <LabeledSelect
          label={t('painel.section.timeline.category')}
          value={category}
          onValueChange={(next) => {
            setCategory(next);
            setShown(TIMELINE_PAGE_SIZE);
          }}
          options={[
            { value: 'all', label: t('painel.section.timeline.all') },
            ...categories.map((id) => ({ value: id, label: categoryLabel(id) })),
          ]}
        />
        <label className="flex min-h-target-default items-center gap-2 text-small">
          <Switch
            size="sm"
            checked={onlyErrors}
            onCheckedChange={(next) => {
              setOnlyErrors(next);
              setShown(TIMELINE_PAGE_SIZE);
            }}
          />
          {t('painel.timeline.filter.errors')}
        </label>
      </div>
      {visible.length === 0 ? <SectionEmpty text={t('painel.timeline.empty')} /> : null}
      <ul className="flex flex-col">
        {visible.map((row, index) => (
          <TimelineItem
            key={row.id + row.start.event_id}
            row={row}
            sessionId={sessionId}
            agentLabel={agentLabel}
            current={mode === 'replay' && index === 0 && category === 'all' && !onlyErrors}
            showReplayLink={mode === 'live'}
          />
        ))}
      </ul>
      {filtered.length > visible.length ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="w-fit"
          onClick={() => {
            setShown((n) => n + TIMELINE_PAGE_SIZE);
          }}
        >
          {t('painel.timeline.load-older')}
        </Button>
      ) : null}
    </div>
  );
}

function TimelineItem({
  row,
  sessionId,
  agentLabel,
  current,
  showReplayLink,
}: {
  readonly row: TimelineRow;
  readonly sessionId: string;
  readonly agentLabel: string;
  readonly current: boolean;
  readonly showReplayLink: boolean;
}) {
  const [open, setOpen] = useState(false);
  const Icon = CATEGORY_ICON[row.category] ?? Wrench;
  const tool = toSafeLabel(row.tool ?? '', 40);
  const input = open ? toolInputOf(row.start) : null;
  const output = open && row.end !== null ? toolOutputOf(row.end) : null;
  // R29: the reason of an error shows without opening the row ("Erro em Bash: <resumo>").
  const errorSummary = row.result === 'error' && !open ? errorSummaryOf(row.end) : null;
  return (
    <li
      aria-current={current ? 'true' : undefined}
      className={cn(
        'border-b border-line-subtle last:border-b-0',
        current && 'bg-surface-selected',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="flex min-h-target-default w-full items-center gap-2 rounded-control py-1 text-left text-small"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn('size-icon-sm shrink-0 text-fg-secondary', open && 'rotate-90')}
        />
        <span className="shrink-0 font-mono text-caption text-fg-tertiary tabular-nums">
          {formatClockSeconds(row.tsMs)}
        </span>
        {row.category === 'permission' ? (
          <BrandIcon name="status-needs-you" size={16} className="text-status-needs-you-text" />
        ) : (
          <Icon aria-hidden="true" className="size-icon-sm shrink-0 text-fg-secondary" />
        )}
        <span className="min-w-0 flex-1 truncate text-fg-primary">{row.actionText}</span>
        {row.durationMs !== null ? (
          <span className="shrink-0 text-caption text-fg-secondary tabular-nums">
            {formatToolDuration(row.durationMs)}
          </span>
        ) : null}
        {row.result === 'ok' ? (
          <span className="shrink-0 text-caption text-feedback-success-text">
            {t('painel.timeline.ok')}
          </span>
        ) : null}
        {row.result === 'error' ? (
          <span className="shrink-0 text-caption font-medium text-feedback-danger-text">
            {t('painel.timeline.error')}
          </span>
        ) : null}
      </button>
      {errorSummary !== null ? (
        <div className="pb-2 pl-6 text-small text-feedback-danger-text">
          <UntrustedContent origin={{ kind: 'tool-output', tool, agent: agentLabel }}>
            <span className="line-clamp-2 break-words">{errorSummary}</span>
          </UntrustedContent>
        </div>
      ) : null}
      {open ? (
        <div className="flex flex-col gap-2 pb-3 pl-6">
          {input === null && output === null ? (
            <p className="text-small text-fg-secondary">{t('painel.timeline.no-detail')}</p>
          ) : null}
          {input !== null ? (
            <UntrustedContent origin={{ kind: 'tool-input', tool, agent: agentLabel }}>
              <CommandBlock
                kind={typeof input.command === 'string' ? 'command' : 'json'}
                text={
                  typeof input.command === 'string' ? input.command : JSON.stringify(input, null, 2)
                }
              />
            </UntrustedContent>
          ) : null}
          {output !== null ? (
            <UntrustedContent origin={{ kind: 'tool-output', tool, agent: agentLabel }}>
              <CommandBlock kind="output" text={output} />
            </UntrustedContent>
          ) : null}
          {showReplayLink ? (
            <Link
              href={replayHref(sessionId, row.ts)}
              className="w-fit text-small text-fg-link underline underline-offset-2 hover:text-fg-link-hover"
            >
              {t('painel.timeline.replay')}
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
