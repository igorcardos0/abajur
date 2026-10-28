'use client';

// What the current screen tells the shell: the breadcrumb for the title bar and the base of `document.title`.
// Screens call `usePageMeta({...})`; the shell reads it. Crumb labels are app text or project/session names, which
// are shown as plain text (never as markup) and cut with an ellipsis.
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface Crumb {
  readonly label: string;
  /** Link target; the last crumb has none (it is `aria-current="page"`). */
  readonly href?: string;
}

export interface PageMeta {
  readonly crumbs: readonly Crumb[];
  /** Name used in `document.title`: the project for a session ("loja · {app}"), the section name elsewhere. */
  readonly titleName: string | null;
}

const EMPTY: PageMeta = { crumbs: [], titleName: null };

interface PageMetaApi {
  readonly meta: PageMeta;
  readonly setMeta: (meta: PageMeta) => void;
}

const PageMetaContext = createContext<PageMetaApi | null>(null);

export function PageMetaProvider({ children }: { readonly children: ReactNode }) {
  const [meta, setMeta] = useState<PageMeta>(EMPTY);
  const api = useMemo(() => ({ meta, setMeta }), [meta]);
  return <PageMetaContext.Provider value={api}>{children}</PageMetaContext.Provider>;
}

export function usePageMetaValue(): PageMeta {
  return useContext(PageMetaContext)?.meta ?? EMPTY;
}

/** Registers the breadcrumb and title of the screen while it is mounted. */
export function usePageMeta(meta: PageMeta): void {
  const api = useContext(PageMetaContext);
  const setMeta = api?.setMeta;
  const key = JSON.stringify(meta);
  useEffect(() => {
    setMeta?.(JSON.parse(key) as PageMeta);
    return () => {
      setMeta?.(EMPTY);
    };
  }, [key, setMeta]);
}
