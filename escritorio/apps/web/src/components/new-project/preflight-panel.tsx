'use client';

import { RadioGroup } from '@/components/ui/radio-group';
import { CommandBlock } from '@/components/untrusted/command-block';
import { PlainText } from '@/components/untrusted/plain-text';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';

import type { ProjectInspection } from './model';
import { RadioCard } from './radio-card';

// PreflightPanel (docs/design/ux/novo-projeto.md section 4.5; SR-090, REC-08): shown only when the picked folder has project
// settings or MCP servers. It says what is there and asks, with "Não carregar" as the recommended and default choice.
// `inspection` is the answer of `inspectProjectFolder` (contract v1.2, L-19): hooks with their commands, MCP servers, allow
// rules, the NAMES of the `env` variables, the default mode, agents, commands and skills. When the API cannot inspect, or is
// still doing it, the panel says it in general terms. The content of the project files is not ours: it is shown inside an
// untrusted frame, commands in a `CommandBlock`. A list the main cut at 100 items says so (`truncated`).
export type InspectionState =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'ready'; readonly inspection: ProjectInspection };

export interface PreflightPanelProps {
  readonly state: InspectionState;
  readonly load: boolean;
  readonly disabled: boolean;
  readonly onLoadChange: (load: boolean) => void;
}

function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-small font-medium text-fg-strong">{title}</h4>
      {children}
    </section>
  );
}

function Detail({ inspection }: { readonly inspection: ProjectInspection }) {
  const lists: { key: string; title: string; items: readonly string[] }[] = [
    {
      key: 'mcp',
      title: t('novo.preflight.mcp', { n: inspection.mcpServers.length }),
      items: inspection.mcpServers.map((server) => `${server.name} (${server.type})`),
    },
    {
      key: 'allow',
      title: t('novo.preflight.allow', { n: inspection.allowRules.length }),
      items: inspection.allowRules.map((rule) => rule.rule),
    },
    {
      key: 'env',
      title: t('novo.preflight.env', { n: inspection.envNames.length }),
      items: inspection.envNames.map((env) => env.name),
    },
    {
      key: 'agents',
      title: t('novo.preflight.agents', { n: inspection.agents.length }),
      items: inspection.agents,
    },
    {
      key: 'commands',
      title: t('novo.preflight.commands', { n: inspection.commands.length }),
      items: inspection.commands,
    },
    {
      key: 'skills',
      title: t('novo.preflight.skills', { n: inspection.skills.length }),
      items: inspection.skills,
    },
    // USO-06 (R29): the other keys of the settings (`model`, `outputStyle`...) showed an empty box.
    {
      key: 'other',
      title: t('novo.preflight.other', { n: inspection.otherSettings?.length ?? 0 }),
      items: (inspection.otherSettings ?? []).map((item) => `${item.name} → ${item.value}`),
    },
  ].filter((list) => list.items.length > 0);
  return (
    <UntrustedContent origin={{ kind: 'agent-text', agent: t('novo.preflight') }}>
      <div className="flex flex-col gap-3">
        {inspection.hooks.length > 0 ? (
          <Group title={t('novo.preflight.hooks', { n: inspection.hooks.length })}>
            <ul className="flex flex-col gap-2">
              {inspection.hooks.map((hook, index) => (
                <li
                  key={`${hook.file}-${hook.event}-${String(index)}`}
                  className="flex flex-col gap-1"
                >
                  <span className="text-caption text-untrusted-meta-text">
                    <PlainText
                      text={hook.matcher === null ? hook.event : `${hook.event} · ${hook.matcher}`}
                    />
                  </span>
                  <CommandBlock kind="command" text={hook.command} collapsedChars={300} />
                </li>
              ))}
            </ul>
          </Group>
        ) : null}
        {lists.map((list) => (
          <Group key={list.key} title={list.title}>
            <ul className="flex flex-col gap-0.5 font-mono text-mono">
              {list.items.map((item, index) => (
                <li key={`${item}-${String(index)}`}>
                  <PlainText text={item} />
                </li>
              ))}
            </ul>
          </Group>
        ))}
        {inspection.defaultModes.map((entry) => (
          <p key={entry.file} className="text-small">
            <PlainText text={t('novo.preflight.default-mode', { modo: entry.mode })} />
          </p>
        ))}
        {inspection.truncated ? (
          <p className="text-caption text-untrusted-meta-text">{t('novo.preflight.truncated')}</p>
        ) : null}
      </div>
    </UntrustedContent>
  );
}

export function PreflightPanel({ state, load, disabled, onLoadChange }: PreflightPanelProps) {
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3 border-0 p-0">
      <legend className="text-body-strong text-fg-strong">{`5 · ${t('novo.preflight')}`}</legend>
      {state.status === 'loading' ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : state.status === 'ready' ? (
        <>
          <p className="text-small text-fg-primary">{t('novo.preflight.found')}</p>
          <Detail inspection={state.inspection} />
        </>
      ) : (
        <p className="text-small text-fg-primary">{t('novo.preflight.generic')}</p>
      )}
      <p className="text-small text-fg-secondary">{t('novo.preflight.why')}</p>
      <RadioGroup
        value={load ? 'load' : 'skip'}
        onValueChange={(value) => {
          onLoadChange(value === 'load');
        }}
        aria-label={t('novo.preflight.choice')}
        className="gap-2"
      >
        <RadioCard value="skip" checked={!load} title={t('novo.preflight.skip')} />
        <RadioCard
          value="load"
          checked={load}
          title={t('novo.preflight.load')}
          help={t('novo.preflight.load.note')}
          tag={t('novo.mode.native-note')}
        />
      </RadioGroup>
    </fieldset>
  );
}
