// SEAM: data layer. Owner: sub B (frontend-performance-seo). The exported names and signatures below are a contract
// with the screens (subs A and C); B replaces the bodies and may add exports, never rename or change these.
// The screens read through `useIpcQuery` / `useIpcSubscription` and act through `useEscritorio()`; the API behind them is
// the real preload (O2) or the fixture adapter (src/lib/fixtures), chosen in ./api.ts. See apps/web/docs/dados.md.
export { createDefaultApi, createLazyApi } from './api';
export { EscritorioProvider, useEscritorio } from './context';
export { useConnectionState } from './use-connection-state';
export { useIpcQuery, type QueryOptions, type QueryResult, type QueryState } from './use-ipc-query';
export { useIpcPages, type PagedMethod, type PagesOptions, type PagesState } from './use-ipc-pages';
export { useIpcSubscription } from './use-ipc-subscription';
// O2-FE-02 seams (owner B; signatures fixed by the lead).
export { useIpcLink, type IpcLink } from './use-ipc-link';
export { isFixtureAdapter } from './adapter-kind';
