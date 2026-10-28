'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Banner } from '@/components/feedback/banner';
import { Button } from '@/components/ui/button';
import { formatClock } from '@/lib/format';
import { ingestCodeSeverity, ingestCodeText } from '@/lib/format/ingest-code';
import { t } from '@/lib/i18n';
import { useConnectionState, useIpcLink, useIpcQuery, type IpcLink } from '@/lib/ipc';
import type { IpcOutput } from '@escritorio/contracts';

// Global strips G1-G8 (docs/design/ux/README.md section 5), between the title bar and the content, in priority order.
// At most 2 are visible; the rest hide behind "+N avisos". Danger strips cannot be dismissed; info/warning can, until the
// state changes. G1, G2 and G8 are announced assertively, the others politely.
//  - G8 (`unavailable`): the window has no contact with the app. While the link is not `connected` the other strips would
//    describe stale data, so only the link strip shows (G8, or "reconnecting" = `G8r`, a polite info strip).
//  - G6 carries the number of unread events when the main sends it (`pendingEvents`, L-03).
//  - G7 (`electronSupport: 'eol'`, L-14) is a warning.
//  - `lastErrorCode` (contract v1.3, SR-126/SR-127): with the ingestion stopped, G1 says WHY (the sentence of the code) instead
//    of the generic text; with it still running (the disk warnings, a write being retried) the sentence is its own strip, G9,
//    right after G1/G2: a warning (disk low, backup retried) or danger (disk almost full, a write or the open failing).
//    The code itself never reaches the screen (ingest-code.ts).
type Connection = IpcOutput<'getConnectionState'>;
type HooksState = Connection['hooks'];

export interface GlobalBannerSpec {
  readonly id: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G8r' | 'G9';
  readonly tone: 'info' | 'warning' | 'danger';
  readonly text: string;
  readonly action?: { readonly label: string; readonly to: string };
  readonly busy?: boolean;
  readonly assertive: boolean;
  /** Changes when the underlying state changes, which brings a dismissed strip back. */
  readonly signature: string;
}

export interface BannerInput {
  readonly connection: Connection | null;
  /** `getHooksStatus`, used while `getConnectionState` has not answered yet. */
  readonly hooksState: HooksState | null;
  readonly link: IpcLink;
}

const HOOKS_SETTINGS = '/configuracoes/?secao=hooks';

/** Pure: which strips the current state calls for, most important first. */
export function computeBanners({ connection, hooksState, link }: BannerInput): GlobalBannerSpec[] {
  if (link === 'unavailable') {
    return [
      {
        id: 'G8',
        tone: 'danger',
        text: t('global.ipc-down.text'),
        assertive: true,
        signature: 'ipc-down',
      },
    ];
  }
  if (link === 'reconnecting') {
    return [
      {
        id: 'G8r',
        tone: 'info',
        text: t('global.reconnecting.text'),
        busy: true,
        assertive: false,
        signature: 'reconnecting',
      },
    ];
  }
  const out: GlobalBannerSpec[] = [];
  const hooks = connection?.hooks ?? hooksState;
  const code = connection?.lastErrorCode ?? null;
  const codeText = ingestCodeText(code);
  if (connection?.ingest === 'stopped') {
    out.push({
      id: 'G1',
      tone: 'danger',
      text:
        codeText ??
        t('global.ingest-stopped.text', {
          hora: connection.lastEventAt
            ? formatClock(Date.parse(connection.lastEventAt))
            : t('common.unavailable'),
        }),
      assertive: true,
      signature: `stopped:${code ?? ''}`,
    });
  }
  if (hooks === 'broken') {
    out.push({
      id: 'G2',
      tone: 'danger',
      text: t('global.hooks-broken.text'),
      action: { label: t('global.hooks-broken.action'), to: HOOKS_SETTINGS },
      assertive: true,
      signature: 'broken',
    });
  }
  if (
    connection !== null &&
    connection.ingest !== 'stopped' &&
    code !== null &&
    codeText !== undefined
  ) {
    const severity = ingestCodeSeverity(code);
    const danger = severity === 'danger' || severity === 'strong-warning';
    out.push({
      id: 'G9',
      tone: danger ? 'danger' : 'warning',
      text: codeText,
      assertive: danger,
      signature: `code:${code}`,
    });
  }
  if (connection?.controlServer === 'down') {
    out.push({
      id: 'G3',
      tone: 'warning',
      text: t('global.control-down.text'),
      assertive: false,
      signature: 'down',
    });
  }
  if (hooks === 'not_installed') {
    out.push({
      id: 'G4',
      tone: 'warning',
      text: t('global.hooks-missing.text'),
      action: { label: t('global.hooks-missing.action'), to: HOOKS_SETTINGS },
      assertive: false,
      signature: 'not_installed',
    });
  }
  if (hooks === 'outdated') {
    out.push({
      id: 'G5',
      tone: 'info',
      text: t('global.hooks-outdated.text'),
      action: { label: t('global.hooks-outdated.action'), to: HOOKS_SETTINGS },
      assertive: false,
      signature: 'outdated',
    });
  }
  if (connection?.ingest === 'catching_up') {
    const pending = connection.pendingEvents ?? 0;
    out.push({
      id: 'G6',
      tone: 'info',
      text:
        pending > 0
          ? t('global.catching-up.pending', { n: pending })
          : t('global.catching-up.text'),
      busy: true,
      assertive: false,
      // The number changes all the time: it must not bring a dismissed strip back.
      signature: 'catching_up',
    });
  }
  if (connection?.electronSupport === 'eol') {
    out.push({
      id: 'G7',
      tone: 'warning',
      text: t('global.electron-eol.text'),
      assertive: false,
      signature: 'eol',
    });
  }
  return out;
}

const MAX_VISIBLE = 2;

export function GlobalBanners() {
  const router = useRouter();
  const link = useIpcLink();
  const connection = useConnectionState();
  const hooks = useIpcQuery('getHooksStatus', {});
  const [dismissed, setDismissed] = useState<Readonly<Record<string, string>>>({});
  const [expanded, setExpanded] = useState(false);

  const specs = useMemo(
    () =>
      computeBanners({
        connection,
        hooksState: hooks.status === 'ready' ? hooks.data.state : null,
        link,
      }),
    [connection, hooks, link],
  );

  // Recovery: when the link strip goes away the transition is announced politely (appearing is announced by the strip
  // itself, which is a live region). Adjusted while rendering, like the dismissals below.
  const linkStripped = link !== 'connected';
  const [wasStripped, setWasStripped] = useState(false);
  const [restored, setRestored] = useState(0);
  if (linkStripped !== wasStripped) {
    setWasStripped(linkStripped);
    if (!linkStripped) setRestored((n) => n + 1);
  }

  // A strip whose condition went away forgets its dismissal, so it shows again next time (adjusted while rendering).
  const liveIds = new Set(specs.map((spec) => spec.id));
  if (Object.keys(dismissed).some((id) => !liveIds.has(id as GlobalBannerSpec['id']))) {
    setDismissed(
      Object.fromEntries(
        Object.entries(dismissed).filter(([id]) => liveIds.has(id as GlobalBannerSpec['id'])),
      ),
    );
  }

  if (specs.length === 0 && restored === 0) return null;

  const open = specs.filter((s) => dismissed[s.id] !== s.signature);
  const visible = expanded ? open : open.slice(0, MAX_VISIBLE);
  const hidden = open.length - visible.length;

  return (
    <section aria-label={t('shell.banners.label')} data-region="banners" className="shrink-0">
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {restored > 0 && !linkStripped ? (
          <span key={restored}>{t('global.ipc-restored')}</span>
        ) : null}
      </div>
      {visible.map((spec) => (
        <div key={spec.id} role={spec.assertive ? 'alert' : 'status'}>
          <Banner
            tone={spec.tone}
            busy={spec.busy ?? false}
            {...(spec.action
              ? {
                  action: {
                    label: spec.action.label,
                    onClick: () => {
                      router.push(spec.action?.to ?? '/');
                    },
                  },
                }
              : {})}
            {...(spec.tone !== 'danger'
              ? {
                  onDismiss: () => {
                    setDismissed((current) => ({ ...current, [spec.id]: spec.signature }));
                  },
                }
              : {})}
          >
            {spec.text}
          </Banner>
        </div>
      ))}
      {hidden > 0 || (expanded && open.length > MAX_VISIBLE) ? (
        <div className="flex justify-end border-b border-line-subtle bg-surface-base px-3 py-1">
          <Button
            type="button"
            variant="link"
            size="xs"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((v) => !v);
            }}
          >
            {expanded ? t('common.show-less') : t('global.more', { n: hidden })}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
