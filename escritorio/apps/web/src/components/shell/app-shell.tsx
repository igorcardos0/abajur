'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  type ReactNode,
} from 'react';

import { ToastDock } from '@/components/feedback/toast';
import { TeamChat } from '@/components/team-chat/team-chat';
import { t } from '@/lib/i18n';
import { usePrefs } from '@/lib/prefs';
import { cycleRegion, useShortcut } from '@/lib/shortcuts';

import { GlobalBanners } from './global-banners';
import { NavRail } from './nav-rail';
import { needsYouSessions } from './needs-you-counter';
import { PageMetaProvider, usePageMetaValue } from './page-meta';
import { useReadOnly } from './read-only';
import { ROUTES } from './routes';
import { ShortcutsDialog } from './shortcuts-dialog';
import { TitleBar } from './title-bar';
import { useOverview } from './use-overview';

// AppShell (docs/design/ux/README.md section 3): title bar, navigation rail, global strips and the `main` landmark.
// It also owns the global shortcuts (Ctrl+1/2/3, Ctrl+, Ctrl+N, Ctrl+/, F6), `document.title` and the focus move to the
// screen heading after a navigation (acessibilidade.md section 2).
interface ShellActions {
  readonly openShortcuts: () => void;
}

const ShellActionsContext = createContext<ShellActions | null>(null);

/** Lets a screen open the shortcuts dialog (HUD "⋯" menu, session menu). */
export function useShellActions(): ShellActions {
  const actions = useContext(ShellActionsContext);
  if (!actions) throw new Error('useShellActions must be used inside <AppShell>');
  return actions;
}

/** `document.title` (README section 3): "{app}", "{projeto} · {app}" and "(2) {projeto} · {app}" with pending sessions. */
export function windowTitle(
  titleName: string | null,
  pending: number,
  onBuilding: boolean,
): string {
  if (onBuilding && pending === 0) return t('shell.window-title');
  const projeto = titleName ?? t('shell.breadcrumb.home');
  return pending > 0
    ? t('shell.window-title.pending', { n: pending, projeto })
    : t('shell.window-title.session', { projeto });
}

function ShellFrame({ children }: { readonly children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const overview = useOverview();
  const { titleName } = usePageMetaValue();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const previousPath = useRef(pathname);
  usePrefs(); // loads the stored preferences and applies the root font-size and data-motion

  const { readOnly } = useReadOnly();

  const pending = needsYouSessions(overview).length;

  useShortcut({ key: '1', ctrl: true }, () => {
    router.push(ROUTES.building);
  });
  useShortcut({ key: '2', ctrl: true }, () => {
    router.push(ROUTES.history);
  });
  useShortcut({ key: '3', ctrl: true }, () => {
    router.push(ROUTES.metrics);
  });
  useShortcut({ key: ',', ctrl: true }, () => {
    router.push(ROUTES.settings);
  });
  useShortcut({ key: 'n', ctrl: true }, () => {
    // Novo projeto calls the main: out of reach while the window is not connected to the app.
    if (!readOnly) router.push(ROUTES.newProject);
  });
  useShortcut({ key: '/', ctrl: true }, () => {
    setShortcutsOpen((open) => !open);
  });
  useShortcut({ key: 'F6' }, () => {
    cycleRegion(1);
  });
  useShortcut({ key: 'F6', shift: true }, () => {
    cycleRegion(-1);
  });

  useEffect(() => {
    document.title = windowTitle(titleName, pending, pathname === '/');
  }, [titleName, pending, pathname]);

  // After a navigation the focus goes to the heading of the new screen.
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    const frame = window.requestAnimationFrame(() => {
      const heading = mainRef.current?.querySelector<HTMLElement>('h1');
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus();
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [pathname]);

  const openShortcuts = useCallback(() => {
    setShortcutsOpen(true);
  }, []);
  const actions = useMemo<ShellActions>(() => ({ openShortcuts }), [openShortcuts]);

  return (
    <ShellActionsContext.Provider value={actions}>
      {/* C-11: the minimum width of the layout never exceeds the window. At 1024 px of window the content area is a few px
          narrower (the frame), and a fixed 64rem made the page scroll sideways and cut the buttons of the top bar. */}
      <div className="flex h-screen min-w-[min(var(--esc-layout-window-min-width),100vw)] flex-col bg-surface-app text-fg-primary">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-(--esc-z-tooltip) focus:rounded-control focus:bg-surface-raised focus:px-3 focus:py-2"
        >
          {t('shell.skip-link')}
        </a>
        <TitleBar overview={overview} />
        <div className="flex min-h-0 flex-1">
          <NavRail />
          <div className="flex min-w-0 flex-1 flex-col">
            <GlobalBanners />
            {/* The toasts live in the layout, not over the screen: they never cover an action button (USO-02). */}
            <ToastDock />
            <main
              id="main"
              ref={mainRef}
              data-region="content"
              className="relative min-h-0 flex-1 overflow-auto bg-surface-app"
            >
              {children}
            </main>
          </div>
        </div>
      </div>
      {/* "Conversa do time": floats at the bottom right on every screen (it reads the route's session id). */}
      <Suspense fallback={null}>
        <TeamChat overview={overview} />
      </Suspense>
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </ShellActionsContext.Provider>
  );
}

export function AppShell({ children }: { readonly children: ReactNode }) {
  return (
    <PageMetaProvider>
      <ShellFrame>{children}</ShellFrame>
    </PageMetaProvider>
  );
}
