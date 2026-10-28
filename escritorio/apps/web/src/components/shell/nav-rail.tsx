'use client';

import {
  Building2,
  ChartColumn,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from 'cn';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { t, type MessageKey } from '@/lib/i18n';
import { useExplicitPrefs, usePrefs } from '@/lib/prefs';

import { useReadOnly } from './read-only';
import { ROUTES } from './routes';
import { useBand } from './use-band';

// NavRail (docs/design/ux/README.md sections 2-3, componentes.md section 2): `navigation` "Principal". Order is
// fixed: Novo projeto (primary action, top), Prédio, Histórico, Métricas, and Configurações at the bottom. The rail
// follows the width band (collapsed in compact/standard, expanded in wide) until the user toggles it; that choice is
// then kept as a local preference. The active item has `aria-current="page"` and the indicator bar.
interface NavItem {
  readonly id: 'new' | 'building' | 'history' | 'metrics' | 'settings';
  readonly href: string;
  readonly icon: LucideIcon;
  readonly label: MessageKey;
}

const TOP: readonly NavItem[] = [
  { id: 'new', href: ROUTES.newProject, icon: Plus, label: 'nav.new-project' },
  { id: 'building', href: ROUTES.building, icon: Building2, label: 'nav.building' },
  { id: 'history', href: ROUTES.history, icon: History, label: 'nav.history' },
  { id: 'metrics', href: ROUTES.metrics, icon: ChartColumn, label: 'nav.metrics' },
];
const BOTTOM: readonly NavItem[] = [
  { id: 'settings', href: ROUTES.settings, icon: Settings, label: 'nav.settings' },
];

/** Which item a pathname belongs to (a session lives under "Prédio", a replay under "Histórico"). */
export function activeNavItem(pathname: string): NavItem['id'] | null {
  if (pathname === '/' || pathname.startsWith('/sessao')) return 'building';
  if (pathname.startsWith('/historico') || pathname.startsWith('/replay')) return 'history';
  if (pathname.startsWith('/metricas')) return 'metrics';
  if (pathname.startsWith('/novo-projeto')) return 'new';
  if (pathname.startsWith('/configuracoes')) return 'settings';
  return null;
}

function NavLink({
  item,
  active,
  expanded,
}: {
  readonly item: NavItem;
  readonly active: boolean;
  readonly expanded: boolean;
}) {
  const Icon = item.icon;
  const primary = item.id === 'new';
  const { reason } = useReadOnly();
  const itemClass = cn(
    'relative flex h-nav-rail-item-height items-center gap-3 rounded-control px-3.5 text-small font-medium transition-colors duration-(--esc-motion-duration-fast)',
    primary
      ? 'bg-button-primary-bg text-button-primary-text hover:bg-button-primary-bg-hover'
      : active
        ? 'bg-nav-rail-item-active text-nav-rail-item-text-active'
        : 'text-nav-rail-item-text hover:bg-nav-rail-item-hover',
  );
  // "Novo projeto" calls the main: while the window is not connected it stays on screen, focusable, and says why.
  if (primary && reason !== null) {
    return (
      <>
        <button
          type="button"
          aria-disabled="true"
          aria-describedby="nav-new-reason"
          aria-label={expanded ? undefined : t(item.label)}
          title={reason}
          className={cn(
            itemClass,
            'w-full cursor-not-allowed bg-button-disabled-bg text-button-disabled-text hover:bg-button-disabled-bg',
          )}
        >
          <Icon aria-hidden="true" className="size-icon-md shrink-0" />
          {expanded ? <span className="truncate">{t(item.label)}</span> : null}
        </button>
        <span id="nav-new-reason" className="sr-only">
          {reason}
        </span>
      </>
    );
  }
  const link = (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      aria-label={expanded ? undefined : t(item.label)}
      className={itemClass}
    >
      {active && !primary ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-1 left-0 w-(--esc-nav-rail-indicator-width) rounded-pill bg-nav-rail-indicator"
        />
      ) : null}
      <Icon aria-hidden="true" className="size-icon-md shrink-0" />
      {expanded ? <span className="truncate">{t(item.label)}</span> : null}
    </Link>
  );
  if (expanded) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{t(item.label)}</TooltipContent>
    </Tooltip>
  );
}

export function NavRail() {
  const pathname = usePathname();
  const band = useBand();
  const [, setPrefs] = usePrefs();
  const explicit = useExplicitPrefs();
  const canExpand = band !== 'compact';
  const expanded = canExpand && (explicit.navExpanded ?? band === 'wide');
  const active = activeNavItem(pathname);
  return (
    <nav
      aria-label={t('nav.label')}
      data-region="nav"
      className={cn(
        'z-(--esc-z-rail) flex shrink-0 flex-col justify-between border-r border-nav-rail-border bg-nav-rail-bg p-2',
        expanded ? 'w-nav-rail-width-expanded' : 'w-nav-rail-width-collapsed',
      )}
    >
      <ul className="flex flex-col gap-1">
        {TOP.map((item) => (
          <li key={item.id} className={item.id === 'new' ? 'mb-2' : undefined}>
            <NavLink item={item} active={active === item.id} expanded={expanded} />
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-1">
        {BOTTOM.map((item) => (
          <li key={item.id}>
            <NavLink item={item} active={active === item.id} expanded={expanded} />
          </li>
        ))}
        {canExpand ? (
          <li>
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? t('nav.collapse') : t('nav.expand')}
              title={expanded ? t('nav.collapse') : t('nav.expand')}
              onClick={() => {
                setPrefs({ navExpanded: !expanded });
              }}
              className="flex h-nav-rail-item-height w-full items-center gap-3 rounded-control px-3.5 text-small text-nav-rail-item-text hover:bg-nav-rail-item-hover"
            >
              {expanded ? (
                <PanelLeftClose aria-hidden="true" className="size-icon-md shrink-0" />
              ) : (
                <PanelLeftOpen aria-hidden="true" className="size-icon-md shrink-0" />
              )}
              {expanded ? <span className="truncate">{t('nav.collapse')}</span> : null}
            </button>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
