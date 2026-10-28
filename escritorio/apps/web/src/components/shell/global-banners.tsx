'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Banner } from '@/components/feedback/banner';
import { Button } from '@/components/ui/button';
import { formatClock } from '@/lib/format';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import { useConnectionState, useIpcQuery } from '@/lib/ipc';
import type { IpcOutput } from '@escritorio/contracts';

// Global strips G1-G8 (docs/design/ux/README.md section 5), between the title bar and the content, in priority order.
// At most 2 are visible; the rest hide behind "+N avisos". Danger strips cannot be dismissed; info/warning can, until the
// state changes. G1, G2 and G8 are announced assertively, the others politely.
// G7 (Electron end of life) has no contract field yet (lacuna L-14) and is not shown.
type Connection = IpcOutput<'getConnectionState'>;
type HooksState = Connection['hooks'];

export interface GlobalBannerSpec {
  readonly id: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G8';
  readonly tone: 'info' | 'warning' | 'danger';
  readonly text: string;
  readonly action?: { readonly label: string; readonly to: string };
  readonly busy?: boolean;
  readonly assertive: boolean;
  /** Changes when the underlying state changes, which brings a dismissed strip back. */
  readonly signature: string;
}

const HOOKS_SETTINGS = '/configuracoes/?secao=hooks';

/** Pure: which strips the current state calls for, most important first. */
export function computeBanners(
  connection: Connection | null,
  hooksState: HooksState | null,
  ipcDown: boolean,
): GlobalBannerSpec[] {
  const out: GlobalBannerSpec[] = [];
  const hooks = connection?.hooks ?? hooksState;
  if (connection?.ingest === 'stopped') {
    out.push({
      id: 'G1',
      tone: 'danger',
      text: t('global.ingest-stopped.text', {
        hora: connection.lastEventAt
          ? formatClock(Date.parse(connection.lastEventAt))
          : t('common.unavailable'),
      }),
      assertive: true,
      signature: 'stopped',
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
    out.push({
      id: 'G6',
      tone: 'info',
      text: t('global.catching-up.text'),
      busy: true,
      assertive: false,
      signature: 'catching_up',
    });
  }
  if (ipcDown) {
    out.push({
      id: 'G8',
      tone: 'danger',
      text: t('global.ipc-down.text'),
      assertive: true,
      signature: 'ipc-down',
    });
  }
  return out;
}

const MAX_VISIBLE = 2;

export function GlobalBanners() {
  const router = useRouter();
  const connection = useConnectionState();
  const hooks = useIpcQuery('getHooksStatus', {});
  const [dismissed, setDismissed] = useState<Readonly<Record<string, string>>>({});
  const [expanded, setExpanded] = useState(false);

  const specs = useMemo(
    () =>
      computeBanners(
        connection,
        hooks.status === 'ready' ? hooks.data.state : null,
        // The preload not answering shows as the hooks read failing (G8).
        hooks.status === 'error',
      ),
    [connection, hooks],
  );

  // A strip whose condition went away forgets its dismissal, so it shows again next time (adjusted while rendering).
  const liveIds = new Set(specs.map((spec) => spec.id));
  if (Object.keys(dismissed).some((id) => !liveIds.has(id as GlobalBannerSpec['id']))) {
    setDismissed(
      Object.fromEntries(
        Object.entries(dismissed).filter(([id]) => liveIds.has(id as GlobalBannerSpec['id'])),
      ),
    );
  }

  if (specs.length === 0) return null;

  const open = specs.filter((s) => dismissed[s.id] !== s.signature);
  const visible = expanded ? open : open.slice(0, MAX_VISIBLE);
  const hidden = open.length - visible.length;

  return (
    <section aria-label={tp('shell.banners.label')} data-region="banners" className="shrink-0">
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
