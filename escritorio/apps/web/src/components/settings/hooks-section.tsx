'use client';

import type { IpcOutput } from '@escritorio/contracts';
import {
  LoaderCircle,
  PlugZap,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from 'cn';

import { useLinkReadOnlyReason } from '@/components/agent-panel/link-readonly';
import { isActive } from '@/components/building/building-model';
import { Banner } from '@/components/feedback/banner';
import { useToast } from '@/components/feedback/toast';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { useOverview } from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatDayTime } from '@/lib/format';
import { useNow } from '@/lib/format/use-now';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';

import { ReadOnlyNote } from './readonly-note';
import { SectionCard } from './section-card';

// "Hooks" (configuracoes.md section 4): the state of the hooks of the Claude Code `settings.json` (`getHooksStatus`), what
// they do, and the actions install / update / repair / uninstall. Every action that changes the `settings.json` goes through
// the native Windows dialog (C5, C6), which lists the entries that will be added or replaced (the "dry run") and creates the
// dated backup; the screen only calls the method and reports the answer. The contract has no `repairHooks`: repair is
// `installHooks` over the broken state, and the dialog says which one it is (L-05). The answer carries `backupFileName`
// (the NAME of the backup file, never its path), which the toast shows. Without contact with the app every action is
// disabled with the reason written in the section.
// USO-01: when installed hooks are failing (`failures`, read by the main from the diagnostics of the hooks), one danger
// strip per hook right under the status says what stopped, why, what to do and since when.
type HooksStatus = IpcOutput<'getHooksStatus'>;
type State = HooksStatus['state'];
type Action = 'install' | 'update' | 'repair' | 'uninstall';

const CHIP: Record<State, { readonly icon: LucideIcon; readonly tone: string }> = {
  installed: {
    icon: ShieldCheck,
    tone: 'border-feedback-success-soft-border bg-feedback-success-soft-bg text-feedback-success-soft-text',
  },
  outdated: {
    icon: RefreshCw,
    tone: 'border-feedback-info-soft-border bg-feedback-info-soft-bg text-feedback-info-soft-text',
  },
  not_installed: {
    icon: PlugZap,
    tone: 'border-feedback-warning-soft-border bg-feedback-warning-soft-bg text-feedback-warning-soft-text',
  },
  broken: {
    icon: ShieldAlert,
    tone: 'border-feedback-danger-soft-border bg-feedback-danger-soft-bg text-feedback-danger-soft-text',
  },
};

function stateLabel(state: State): string {
  switch (state) {
    case 'installed':
      return t('config.hooks.state.installed');
    case 'outdated':
      return t('config.hooks.state.outdated');
    case 'not_installed':
      return t('config.hooks.state.missing');
    case 'broken':
      return t('config.hooks.state.broken');
  }
}

function stateBody(state: State): string {
  switch (state) {
    case 'installed':
      return t('config.hooks.installed.body');
    case 'outdated':
      return t('config.hooks.outdated.body');
    case 'not_installed':
      return t('config.hooks.missing.body');
    case 'broken':
      return t('config.hooks.broken.body');
  }
}

function issueText(issue: HooksStatus['issues'][number]): string {
  switch (issue) {
    case 'disable_all_hooks':
      return t('config.hooks.issue.disable_all_hooks');
    case 'allow_managed_hooks_only':
      return t('config.hooks.issue.allow_managed_hooks_only');
    case 'executable_missing':
      return t('config.hooks.issue.executable_missing');
    case 'executable_hash_mismatch':
      return t('config.hooks.issue.executable_hash_mismatch');
    case 'settings_unreadable':
      return t('config.hooks.issue.settings_unreadable');
    case 'hooks_dir_unsafe':
      return t('config.hooks.issue.hooks_dir_unsafe');
  }
}

type HookFailure = NonNullable<HooksStatus['failures']>[number];

function failureTitle(hook: HookFailure['hook']): string {
  return hook === 'observe'
    ? t('config.hooks.failure.title.observe')
    : t('config.hooks.failure.title.ctl');
}

function failureReason(reason: HookFailure['reason']): string {
  switch (reason) {
    case 'config_missing':
      return t('config.hooks.failure.reason.config_missing');
    case 'config_invalid':
      return t('config.hooks.failure.reason.config_invalid');
    case 'spool_redirected':
      return t('config.hooks.failure.reason.spool_redirected');
    case 'spool_unwritable':
      return t('config.hooks.failure.reason.spool_unwritable');
    case 'spool_full':
      return t('config.hooks.failure.reason.spool_full');
    case 'key_mismatch':
      return t('config.hooks.failure.reason.key_mismatch');
    case 'key_unreadable':
      return t('config.hooks.failure.reason.key_unreadable');
    case 'server_refused':
      return t('config.hooks.failure.reason.server_refused');
    case 'internal':
      return t('config.hooks.failure.reason.internal');
  }
}

/**
 * USO-01: one danger strip per hook that is failing (`getHooksStatus().failures`, at most one per hook): what stopped,
 * why and what to do, and since when / how many times / the last one.
 */
function HookFailureBanner({ failure }: { readonly failure: HookFailure }) {
  // "hoje, 21:40" / "ontem, 09:12" stay right on a screen left open.
  const now = useNow();
  const since = Date.parse(failure.since);
  const last = Date.parse(failure.lastAt);
  return (
    <Banner tone="danger" className="rounded-card border">
      <strong className="block">{failureTitle(failure.hook)}</strong>
      <span className="block">{failureReason(failure.reason)}</span>
      <span className="block text-caption">
        {t('config.hooks.failure.when', {
          desde: formatDayTime(since, now),
          n: failure.count,
          ultima: formatDayTime(last, now),
        })}
      </span>
    </Banner>
  );
}

/** The primary action for a state (installed has none). */
function primaryOf(state: State): Exclude<Action, 'uninstall'> | null {
  switch (state) {
    case 'not_installed':
      return 'install';
    case 'outdated':
      return 'update';
    case 'broken':
      return 'repair';
    case 'installed':
      return null;
  }
}

function actionLabel(action: Action): string {
  switch (action) {
    case 'install':
      return t('config.hooks.install');
    case 'update':
      return t('config.hooks.update');
    case 'repair':
      return t('config.hooks.repair');
    case 'uninstall':
      return t('config.hooks.uninstall');
  }
}

export function HooksSection() {
  const api = useEscritorio();
  const toast = useToast();
  const overview = useOverview();
  const status = useIpcQuery('getHooksStatus', {});
  const slow = useDelayedFlag(status.status === 'loading');
  const [busy, setBusy] = useState<Action | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const linkReason = useLinkReadOnlyReason();
  const readOnly = linkReason !== null;
  const reasonId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const uninstall = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<'primary' | 'uninstall' | null>(null);

  const activeExternal = useMemo(
    () =>
      overview.sessions.status === 'ready' &&
      overview.sessions.data.items.some((s) => s.origin === 'external' && isActive(s)),
    [overview.sessions],
  );

  const state = status.status === 'ready' ? status.data.state : null;
  const previous = useRef<State | null>(null);
  // After an action the focus goes to the button that took the place of the one clicked (configuracoes.md section 10).
  useEffect(() => {
    const changed = previous.current !== null && state !== null && previous.current !== state;
    previous.current = state;
    if (!changed || focusAfter.current === null) return;
    const target =
      focusAfter.current === 'primary' ? (primary.current ?? uninstall.current) : uninstall.current;
    focusAfter.current = null;
    target?.focus();
  }, [state]);

  const check = async (): Promise<void> => {
    if (readOnly) return;
    setChecking(true);
    try {
      const result = await api.getHooksStatus();
      if (result.ok) {
        status.refetch();
        setCheckedAt(Date.now());
      }
    } finally {
      setChecking(false);
    }
  };

  const run = async (action: Action): Promise<void> => {
    if (busy !== null || readOnly) return;
    setBusy(action);
    focusAfter.current = action === 'uninstall' ? 'primary' : 'uninstall';
    try {
      const result = action === 'uninstall' ? await api.uninstallHooks() : await api.installHooks();
      if (!result.ok) {
        focusAfter.current = null;
        if (result.error.code === 'OPERATION_IN_PROGRESS') {
          toast.show({ kind: 'info', title: t('config.hooks.in-progress'), id: 'config-hooks' });
          return;
        }
        const text = problemText(result.error);
        toast.show({
          kind: 'error',
          title: text.title,
          ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
        });
        return;
      }
      if (result.data.outcome === 'cancelled') {
        focusAfter.current = null;
        toast.show({ kind: 'info', title: t('config.hooks.cancelled'), id: 'config-hooks' });
        return;
      }
      const backup = result.data.backupFileName;
      toast.show({
        kind: 'success',
        title:
          result.data.outcome === 'uninstalled'
            ? t('config.hooks.done.uninstalled')
            : result.data.backupCreated
              ? t('config.hooks.done.installed')
              : t('config.hooks.done.no-backup'),
        ...(result.data.backupCreated && typeof backup === 'string' && backup !== ''
          ? { description: t('config.hooks.backup-name', { arquivo: toSafeLabel(backup, 120) }) }
          : {}),
        id: 'config-hooks',
      });
      setCheckedAt(Date.now());
      status.refetch();
    } finally {
      setBusy(null);
    }
  };

  const data = status.status === 'ready' ? status.data : null;
  const main = data === null ? null : primaryOf(data.state);
  const Icon = data === null ? null : CHIP[data.state].icon;

  return (
    <SectionCard
      title={t('config.section.hooks')}
      loading={status.status === 'loading' && slow}
      onRetry={status.status === 'error' ? status.refetch : undefined}
    >
      {data === null || Icon === null ? null : (
        <div className="flex flex-col gap-stack-md">
          <div className="flex flex-col gap-2">
            <div
              role="status"
              aria-label={t('config.hooks.status.label')}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <span
                data-state={data.state}
                className={cn(
                  'inline-flex h-chip-height-md w-fit items-center gap-chip-gap rounded-chip border px-chip-padding-x-md text-caption font-medium',
                  CHIP[data.state].tone,
                )}
              >
                <Icon aria-hidden="true" className="size-icon-sm" />
                {stateLabel(data.state)}
              </span>
              <span className="text-small text-fg-secondary">
                {data.version === null
                  ? t('config.hooks.version.unavailable')
                  : t('config.hooks.version', { versao: data.version })}
                {checkedAt === null
                  ? ''
                  : ` · ${t('config.hooks.checked', { quando: formatDayTime(checkedAt, checkedAt) })}`}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={checking || busy !== null || readOnly ? true : undefined}
                aria-describedby={readOnly ? reasonId : undefined}
                onClick={() => {
                  if (!checking && busy === null && !readOnly) void check();
                }}
              >
                {checking ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {t('config.hooks.check')}
              </Button>
            </div>
            {(data.failures ?? []).map((failure) => (
              <HookFailureBanner key={failure.hook} failure={failure} />
            ))}
            <p className="text-small text-fg-primary">{stateBody(data.state)}</p>
            <ReadOnlyNote id={reasonId} reason={linkReason} />
            {data.issues.length > 0 ? (
              <div className="flex flex-col gap-1">
                <p className="text-small font-medium text-feedback-danger-text">
                  {t('config.hooks.issues.title')}
                </p>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-feedback-danger-text">
                  {data.issues.map((issue) => (
                    <li key={issue}>{issueText(issue)}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-1">
            <h3 className="text-body-strong text-fg-strong">{t('config.hooks.what.title')}</h3>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-fg-primary">
              <li>{t('config.hooks.what.observe')}</li>
              <li>{t('config.hooks.what.control')}</li>
              <li>{t('config.hooks.what.closed')}</li>
              <li>{t('config.hooks.what.backup')}</li>
            </ul>
          </div>

          <Banner tone="info" className="rounded-card border">
            <strong>{t('config.hooks.raw-transcripts.title')}</strong>{' '}
            {t('config.hooks.raw-transcripts.body')}
          </Banner>

          <p className="text-caption text-fg-secondary">{t('config.hooks.dry-run.body')}</p>

          {data.state !== 'not_installed' && activeExternal ? (
            <p role="note" className="text-small text-feedback-warning-text">
              {t('config.hooks.uninstall.active')}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {data.state === 'not_installed' ? null : (
              <Button
                ref={uninstall}
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={busy !== null || readOnly ? true : undefined}
                aria-describedby={readOnly ? reasonId : undefined}
                onClick={() => {
                  void run('uninstall');
                }}
              >
                {busy === 'uninstall' ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {busy === 'uninstall' ? t('config.hooks.confirming') : actionLabel('uninstall')}
              </Button>
            )}
            {main === null ? null : (
              <Button
                ref={primary}
                type="button"
                size="sm"
                aria-disabled={busy !== null || readOnly ? true : undefined}
                aria-describedby={readOnly ? reasonId : undefined}
                onClick={() => {
                  void run(main);
                }}
              >
                {busy === main ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : null}
                {busy === main ? t('config.hooks.confirming') : actionLabel(main)}
              </Button>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}
