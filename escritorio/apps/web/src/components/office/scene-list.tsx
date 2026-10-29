'use client';

import { ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from 'cn';

import { AgentPortrait } from '@/components/agent/agent-portrait';
import { AreaChip } from '@/components/agent/area-chip';
import { StatusChip } from '@/components/agent/status-chip';
import { STATUS_ORDER, areaLabel, statusLabel } from '@/components/agent/status-meta';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { Button } from '@/components/ui/button';
import { LabeledSelect } from '@/components/ui/labeled-select';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatSince } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { UiPrefs } from '@/lib/prefs';
import { repeatsLabel, sceneText } from '@/lib/scene/texts.scene';
import type { AgentUiStatus, AgentView } from '@/lib/scene/types';

// SceneList (RF-22; docs/design/ux/escritorio.md section 10, acessibilidade.md): the text alternative of the scene.
//  - role="grid": one row per agent with its portrait, label (+ technical name in mono), area chip, state chip, current
//    action (60 chars, app dictionary text) and time in the state. ↑/↓ move the selection (shared with the scene and the
//    panel), Home/End jump, Enter opens the panel, Esc returns to the filter.
//  - Filter: "Só ativos" (default: nobody who left), "Todos" or "Só {estado}" (the HUD chips set it too).
//  - Who left the session is folded into "Saíram (N)".
//  - Live region (polite): at most 1 announcement per 5 s, grouped; preference "Só importantes" (default) | "Todas" | "Nenhuma".
//    `announcements=false` silences it (replay while playing).
export type ListFilter = 'active' | 'all' | AgentUiStatus;

export interface SceneListProps {
  readonly agents: readonly AgentView[];
  readonly selectedKey: string | null;
  readonly onSelect: (key: string) => void;
  /** Enter or click on a row: select the agent and open its panel. */
  readonly onOpen: (key: string) => void;
  readonly filter: ListFilter;
  readonly onFilter: (filter: ListFilter) => void;
  readonly announce: UiPrefs['listAnnounce'];
  readonly onAnnounce: (value: UiPrefs['listAnnounce']) => void;
  readonly announcements: boolean;
  readonly now: number;
  /** Narrow columns/drawer: no portrait, the area chip alone. */
  readonly dense: boolean;
  readonly onClose?: () => void;
  readonly className?: string;
}

const IMPORTANT: ReadonlySet<AgentUiStatus> = new Set([
  'needs-you',
  'error',
  'delivered',
  'paused',
  'stopped',
]);

/**
 * Name shown for an agent: its label, except for a visitor, who is "Visitante" with the technical name beside it. The main
 * thread without /techlead is the exception (FA-4): the core already calls it "Claude Códigos".
 */
function displayName(agent: AgentView, label: string): string {
  return agent.isVisitor && agent.agentId !== null ? t('escritorio.visitor.label') : label;
}

function agentName(agent: AgentView): string {
  return agent.catalog?.name ?? agent.agentType ?? 'visitor';
}

function visible(agents: readonly AgentView[], filter: ListFilter): AgentView[] {
  if (filter === 'all') return [...agents];
  const present = agents.filter((a) => a.present);
  return filter === 'active' ? present : present.filter((a) => a.status === filter);
}

function RowContent({
  agent,
  now,
  dense,
}: {
  readonly agent: AgentView;
  readonly now: number;
  readonly dense: boolean;
}) {
  const label = toSafeLabel(agent.label, 40);
  const technical = agent.agentType ? toSafeLabel(agent.agentType, 60) : null;
  return (
    <>
      <div role="gridcell" className="flex min-w-0 items-center gap-2">
        {!dense ? <AgentPortrait agentName={agentName(agent)} label={label} decorative /> : null}
        <span className="min-w-0 truncate">
          <span className="font-medium text-scene-list-row-text">{displayName(agent, label)}</span>
          {technical && (agent.isVisitor || technical !== label) ? (
            <>
              {' · '}
              <code className="font-mono text-mono text-scene-list-row-meta">{technical}</code>
            </>
          ) : null}
        </span>
      </div>
      <div role="gridcell" className="flex items-center">
        {agent.area ? (
          <AreaChip area={agent.area} size="sm" />
        ) : (
          <span className="inline-flex h-chip-height-sm items-center rounded-chip border border-chip-neutral-border bg-chip-neutral-bg px-chip-padding-x-md text-caption text-chip-neutral-text">
            {t('escritorio.visitor.label')}
          </span>
        )}
      </div>
      <div role="gridcell" className="flex items-center">
        <StatusChip status={agent.status} size="sm" variant="dot" />
      </div>
      <div
        role="gridcell"
        className="col-span-2 min-w-0 truncate text-small text-scene-list-row-meta"
      >
        {agent.actionText ? toSafeLabel(agent.actionText, 80) : null}
      </div>
      <div role="gridcell" className="text-right text-caption text-scene-list-row-meta">
        {formatSince(Math.max(0, now - agent.statusSinceMs))}
      </div>
    </>
  );
}

export function SceneList({
  agents,
  selectedKey,
  onSelect,
  onOpen,
  filter,
  onFilter,
  announce,
  onAnnounce,
  announcements,
  now,
  dense,
  onClose,
  className,
}: SceneListProps) {
  const [leftOpen, setLeftOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const shown = visible(agents, filter);
  const left = filter === 'all' ? [] : agents.filter((a) => !a.present);
  const presentCount = agents.filter((a) => a.present).length;
  const rows = [...shown, ...(leftOpen ? left : [])];
  const selectedIndex = rows.findIndex((a) => a.key === selectedKey);
  const tabIndexRow = selectedIndex >= 0 ? selectedIndex : 0;

  // ---- live announcements
  const announcer = useAnnouncer(5000, (messages) =>
    t('escritorio.list.live.many', {
      n: messages.length,
      primeiro: messages[0] ?? '',
      resto: messages.length - 1,
    }),
  );
  const previous = useRef<Map<
    string,
    { status: AgentUiStatus; present: boolean; action: string | null }
  > | null>(null);
  const { announce: push } = announcer;
  useEffect(() => {
    const next = new Map(
      agents.map((a) => [a.key, { status: a.status, present: a.present, action: a.actionText }]),
    );
    const before = previous.current;
    previous.current = next;
    if (before === null || announce === 'none' || !announcements) return;
    for (const agent of agents) {
      const old = before.get(agent.key);
      const label = toSafeLabel(agent.label, 40);
      const area = agent.area ? areaLabel(agent.area) : t('escritorio.visitor.label');
      if (old?.present !== agent.present) {
        push(
          t(agent.present ? 'escritorio.list.arrived' : 'escritorio.list.left-announce', {
            rotulo: label,
          }),
        );
        continue;
      }
      const statusChanged = old.status !== agent.status;
      const actionChanged = old.action !== agent.actionText;
      const important = statusChanged && IMPORTANT.has(agent.status);
      if (important || (announce === 'all' && (statusChanged || actionChanged))) {
        const estado = statusLabel(agent.status);
        const acao = agent.actionText ? toSafeLabel(agent.actionText, 80) : estado;
        // FA-3: "TechLead (TechLead) trabalhando" repeats the name; the area is left out when it repeats the label.
        push(
          repeatsLabel(label, area, agent.area)
            ? sceneText('escritorio.list.live.one.no-area', { rotulo: label, estado, acao })
            : t('escritorio.list.live.one', { rotulo: label, area, estado, acao }),
        );
      }
    }
  }, [agents, announce, announcements, push]);

  // ---- keyboard
  const focusRow = (index: number) => {
    const row = rows[index];
    if (!row) return;
    onSelect(row.key);
    gridRef.current?.querySelectorAll<HTMLElement>('[role="row"][data-agent]')[index]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = rows.findIndex(
      (a) =>
        a.key === (event.target as HTMLElement).closest<HTMLElement>('[data-agent]')?.dataset.agent,
    );
    if (index === -1) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusRow(Math.min(rows.length - 1, index + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusRow(Math.max(0, index - 1));
        break;
      case 'Home':
        event.preventDefault();
        focusRow(0);
        break;
      case 'End':
        event.preventDefault();
        focusRow(rows.length - 1);
        break;
      case 'Enter': {
        event.preventDefault();
        const row = rows[index];
        if (row) onOpen(row.key);
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        filterRef.current?.querySelector<HTMLElement>('select')?.focus();
        break;
    }
  };

  const filterOptions: { value: ListFilter; label: string }[] = [
    { value: 'active', label: t('escritorio.list.filter.active') },
    { value: 'all', label: t('escritorio.list.filter.all') },
    ...STATUS_ORDER.map((status) => ({
      value: status,
      label: t('escritorio.list.filter.state', { estado: statusLabel(status) }),
    })),
  ];

  return (
    <section
      aria-labelledby="scene-list-title"
      className={cn('flex min-h-0 flex-col bg-panel-bg text-scene-list-row-text', className)}
    >
      <header className="flex items-center justify-between gap-2 border-b border-panel-border p-panel-padding">
        <h2 id="scene-list-title" className="text-body-strong text-fg-strong">
          {t('escritorio.list.title', { n: presentCount })}
        </h2>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('escritorio.list.close')}
            title={t('escritorio.list.close')}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </header>

      <div
        ref={filterRef}
        className="flex flex-wrap items-end gap-3 border-b border-panel-border p-panel-padding"
      >
        <LabeledSelect
          label={t('escritorio.list.filter.label')}
          value={filter}
          options={filterOptions}
          onValueChange={onFilter}
        />
        <LabeledSelect
          label={t('escritorio.list.announce')}
          value={announce}
          options={[
            { value: 'important', label: t('escritorio.list.announce.important') },
            { value: 'all', label: t('escritorio.list.announce.all') },
            { value: 'none', label: t('escritorio.list.announce.none') },
          ]}
          onValueChange={onAnnounce}
        />
      </div>

      <LiveRegion announcer={announcer} />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={gridRef}
          role="grid"
          aria-label={t('escritorio.list.grid-label')}
          aria-rowcount={rows.length + 1}
          onKeyDown={onKeyDown}
        >
          <div role="rowgroup" className="sr-only">
            <div role="row">
              <span role="columnheader">{t('escritorio.list.col.agent')}</span>
              <span role="columnheader">{t('escritorio.list.col.area')}</span>
              <span role="columnheader">{t('escritorio.list.col.state')}</span>
              <span role="columnheader">{t('escritorio.list.col.action')}</span>
              <span role="columnheader">{t('escritorio.list.col.time')}</span>
            </div>
          </div>
          <div role="rowgroup">
            {rows.map((agent, index) => {
              const selected = agent.key === selectedKey;
              return (
                <div
                  key={agent.key}
                  role="row"
                  data-agent={agent.key}
                  aria-selected={selected}
                  aria-rowindex={index + 2}
                  tabIndex={index === tabIndexRow ? 0 : -1}
                  onClick={() => {
                    onOpen(agent.key);
                  }}
                  className={cn(
                    'relative grid min-h-scene-list-row-height cursor-default grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 border-b border-line-subtle px-panel-padding py-2 text-small hover:bg-scene-list-row-hover',
                    !agent.present && 'opacity-70',
                    selected && 'bg-scene-list-row-selected',
                  )}
                >
                  {selected ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-(--esc-scene-list-indicator-width) bg-scene-list-row-indicator"
                    />
                  ) : null}
                  <RowContent agent={agent} now={now} dense={dense} />
                </div>
              );
            })}
          </div>
        </div>

        {shown.length === 0 && !(leftOpen && left.length > 0) ? (
          <p className="p-panel-padding text-small text-fg-secondary">
            {t('escritorio.list.empty')}
          </p>
        ) : null}

        {left.length > 0 ? (
          <div className="border-t border-panel-border p-panel-padding">
            <button
              type="button"
              aria-expanded={leftOpen}
              onClick={() => {
                setLeftOpen((open) => !open);
              }}
              className="flex min-h-target-default w-full items-center gap-1 rounded-control text-small text-fg-secondary hover:text-fg-strong"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn('size-icon-sm transition-transform', leftOpen && 'rotate-90')}
              />
              {t('escritorio.list.left', { n: left.length })}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
