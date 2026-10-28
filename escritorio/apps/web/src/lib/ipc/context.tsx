'use client';

import type { EscritorioApi } from '@escritorio/contracts';
import { createContext, useContext, useState, type ReactNode } from 'react';

import { createDefaultApi } from './api';

const EscritorioContext = createContext<EscritorioApi | null>(null);

/**
 * Provides the `EscritorioApi` to the tree: the given `api`, or the default one (real preload when it exists, the fixture
 * adapter otherwise). The default is created once per provider, lazily (nothing loads before the first call), and is never
 * disposed: it lives as long as the window.
 */
export function EscritorioProvider({
  api,
  children,
}: {
  api?: EscritorioApi;
  children: ReactNode;
}): ReactNode {
  const [fallback] = useState<EscritorioApi>(createDefaultApi);
  return (
    <EscritorioContext.Provider value={api ?? fallback}>{children}</EscritorioContext.Provider>
  );
}

/** The raw API, for actions (`sendMessage`, `pauseAgent`...). Every call returns a `Result` (never throws). */
export function useEscritorio(): EscritorioApi {
  const api = useContext(EscritorioContext);
  if (api === null) throw new Error('useEscritorio must be used inside <EscritorioProvider>');
  return api;
}
