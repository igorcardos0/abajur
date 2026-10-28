'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Fragment } from 'react';

import { t } from '@/lib/i18n';
import { toSafeLabel } from '@/components/untrusted/sanitize';

import { ConnectionIndicator } from './connection-indicator';
import { NeedsYouCounter } from './needs-you-counter';
import { usePageMetaValue } from './page-meta';
import { ROUTES } from './routes';
import type { Overview } from './use-overview';

// TitleBar (docs/design/ux/README.md section 3): `banner` landmark, 40 px. The empty area drags the window; the
// breadcrumb, the indicators and the buttons are `no-drag`. The right edge is reserved for the native window buttons
// (`titleBarOverlay`, title-bar.caption-reserve). Project and session names are user/agent data: plain text, cut with
// an ellipsis, full text in the `title` attribute.
export function TitleBar({ overview }: { readonly overview: Overview }) {
  const { crumbs } = usePageMetaValue();
  const trail = [
    { label: t('shell.breadcrumb.home'), href: ROUTES.building },
    ...crumbs.filter(Boolean),
  ];
  const last = trail.length - 1;
  return (
    <header
      data-region="titlebar"
      tabIndex={-1}
      className="app-drag flex h-title-bar-height shrink-0 items-center gap-3 bg-title-bar-bg pl-3 text-small text-title-bar-text pr-title-bar-caption-reserve"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- static export, 24 px pixel-art symbol */}
      <img
        src="/brand/app-icon-24.png"
        alt=""
        width={24}
        height={24}
        className="app-no-drag size-6 shrink-0 [image-rendering:pixelated]"
      />
      <nav aria-label={t('shell.breadcrumb.label')} className="app-no-drag min-w-0">
        <ol className="flex min-w-0 items-center gap-1">
          {trail.map((crumb, index) => {
            const text = toSafeLabel(crumb.label, 60);
            return (
              <Fragment key={`${String(index)}-${crumb.label}`}>
                {index > 0 ? (
                  <li aria-hidden="true" className="shrink-0 text-title-bar-text">
                    <ChevronRight className="size-icon-sm" />
                  </li>
                ) : null}
                <li className="min-w-0 truncate">
                  {index === last || !crumb.href ? (
                    <span
                      aria-current={index === last ? 'page' : undefined}
                      title={crumb.label}
                      className="truncate text-title-bar-text-strong"
                    >
                      {text}
                    </span>
                  ) : (
                    <Link
                      href={crumb.href}
                      title={crumb.label}
                      className="truncate rounded-control hover:text-title-bar-text-strong hover:underline"
                    >
                      {text}
                    </Link>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ConnectionIndicator />
        <NeedsYouCounter overview={overview} />
      </div>
    </header>
  );
}
