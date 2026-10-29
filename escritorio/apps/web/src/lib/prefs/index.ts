// SEAM: owner sub A. UI preferences kept in localStorage (docs/design/ux/README.md section 8 item 10: never event
// content). Subs C (Configuracoes > Aparencia/Sons) and B read and write through this hook only.
//
// - Every storage access is wrapped in try/catch (private mode, blocked storage, SSR): the defaults apply.
// - Values read from storage are validated field by field; anything unexpected falls back to the default.
// - Other tabs/windows stay in sync through the `storage` event.
// - `uiScale` sets `html { font-size }` and `motion` sets `data-motion` on <html> (see applyPrefsToDocument).
import { useCallback, useSyncExternalStore } from 'react';

export interface UiPrefs {
  readonly navExpanded: boolean;
  readonly sceneListOpen: boolean;
  readonly listAnnounce: 'important' | 'all' | 'none';
  /** Interface size in percent of the root font-size. */
  readonly uiScale: 100 | 112.5 | 125 | 150;
  readonly motion: 'system' | 'reduce' | 'full';
  /** Day/night of the scene: follows the local time unless forced. */
  readonly dayNight: 'auto' | 'day' | 'night';
  /** Integer 1..4, or 0 for the automatic zoom (docs/design/ux/escritorio.md section 4.2). */
  readonly defaultZoom: number;
  readonly buildingSort: 'recent' | 'status' | 'project';
  readonly buildingFilter: 'all' | 'active' | 'needs-you' | 'ended';
  /** Building "Origem" filter (added by sub A; see SEAMS.md). */
  readonly buildingOrigin: 'all' | 'external' | 'hosted';
  /** Building "Projeto" filter: a project id or `'all'` (added by sub A). */
  readonly buildingProject: string;
  /** History "Periodo" filter in days, `'all'` for no limit (added by sub A). */
  readonly historyPeriod: 7 | 30 | 'all';
  /**
   * R29 (F12): the "Como usar" section of the agent panel was already shown open once. Until then it opens expanded; after
   * that it starts collapsed (the user can still open it).
   */
  readonly agentGuideSeen: boolean;
  /** "Conversa do time" (2026-10-29): the floating chat of the agents is open (otherwise only its button shows). */
  readonly teamChatOpen: boolean;
}

export const DEFAULT_PREFS: UiPrefs = {
  navExpanded: false,
  sceneListOpen: true,
  listAnnounce: 'important',
  uiScale: 100,
  motion: 'system',
  dayNight: 'auto',
  defaultZoom: 0,
  buildingSort: 'status',
  buildingFilter: 'all',
  buildingOrigin: 'all',
  buildingProject: 'all',
  historyPeriod: 30,
  agentGuideSeen: false,
  teamChatOpen: true,
};

export const PREFS_STORAGE_KEY = 'escritorio.ui-prefs.v1';

type Validators = { readonly [K in keyof UiPrefs]: (value: unknown) => value is UiPrefs[K] };

const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
function oneOf<T extends string | number>(...allowed: readonly T[]) {
  return (v: unknown): v is T => allowed.some((a) => a === v);
}

const VALIDATORS: Validators = {
  navExpanded: isBool,
  sceneListOpen: isBool,
  listAnnounce: oneOf('important', 'all', 'none'),
  uiScale: oneOf(100, 112.5, 125, 150),
  motion: oneOf('system', 'reduce', 'full'),
  dayNight: oneOf('auto', 'day', 'night'),
  defaultZoom: (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 4,
  buildingSort: oneOf('recent', 'status', 'project'),
  buildingFilter: oneOf('all', 'active', 'needs-you', 'ended'),
  buildingOrigin: oneOf('all', 'external', 'hosted'),
  buildingProject: (v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64,
  historyPeriod: oneOf<7 | 30 | 'all'>(7, 30, 'all'),
  agentGuideSeen: isBool,
  teamChatOpen: isBool,
};

function merge(base: UiPrefs, source: Readonly<Record<string, unknown>>): UiPrefs {
  const next: Record<string, unknown> = { ...base };
  for (const key of Object.keys(VALIDATORS) as (keyof UiPrefs)[]) {
    const value = source[key];
    if (value !== undefined && VALIDATORS[key](value)) next[key] = value;
  }
  return next as unknown as UiPrefs;
}

function parseExplicit(raw: string | null): Partial<UiPrefs> {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const source = parsed as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(VALIDATORS) as (keyof UiPrefs)[]) {
    const value = source[key];
    if (value !== undefined && VALIDATORS[key](value)) out[key] = value;
  }
  return out;
}

/** Merges untrusted stored JSON over the defaults, keeping only valid fields. */
export function parsePrefs(raw: string | null): UiPrefs {
  return merge(DEFAULT_PREFS, parseExplicit(raw));
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(PREFS_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(explicit: Partial<UiPrefs>): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(explicit));
  } catch {
    // Storage unavailable: the preference lives only until the window closes.
  }
}

/** Applies the document-level preferences: root font-size and `data-motion`. */
export function applyPrefsToDocument(
  prefs: UiPrefs,
  root: HTMLElement = document.documentElement,
): void {
  root.style.fontSize = prefs.uiScale === 100 ? '' : `${String(prefs.uiScale)}%`;
  if (prefs.motion === 'system') root.removeAttribute('data-motion');
  else root.setAttribute('data-motion', prefs.motion);
}

// Only what the user actually changed is stored (`explicit`), so a default that changes later is not frozen in an old
// profile, and a screen can tell "the user chose this" from "this is the default" (e.g. the navigation rail follows
// the width band until the user toggles it).
let explicit: Partial<UiPrefs> = {};
let current: UiPrefs = DEFAULT_PREFS;
let loaded = false;
let storageListener: ((event: StorageEvent) => void) | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function reload(): void {
  explicit = parseExplicit(readStorage());
  current = merge(DEFAULT_PREFS, explicit);
  applyPrefsToDocument(current);
}

function ensureLoaded(): void {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  reload();
  storageListener = (event) => {
    if (event.key !== null && event.key !== PREFS_STORAGE_KEY) return;
    reload();
    emit();
  };
  window.addEventListener('storage', storageListener);
}

function subscribe(listener: () => void): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): UiPrefs {
  ensureLoaded();
  return current;
}

function getExplicitSnapshot(): Partial<UiPrefs> {
  ensureLoaded();
  return explicit;
}

function getServerSnapshot(): UiPrefs {
  return DEFAULT_PREFS;
}

const NO_EXPLICIT: Partial<UiPrefs> = {};
function getServerExplicit(): Partial<UiPrefs> {
  return NO_EXPLICIT;
}

/** Merges a patch (invalid values are ignored), persists, applies and notifies every subscriber. */
export function updatePrefs(patch: Partial<UiPrefs>): void {
  ensureLoaded();
  explicit = { ...explicit, ...parseExplicit(JSON.stringify(patch)) };
  current = merge(DEFAULT_PREFS, explicit);
  writeStorage(explicit);
  applyPrefsToDocument(current);
  emit();
}

/** Test hook: forget everything and reload from storage on next use. */
export function resetPrefsForTests(): void {
  if (storageListener && typeof window !== 'undefined') {
    window.removeEventListener('storage', storageListener);
  }
  storageListener = null;
  explicit = {};
  current = DEFAULT_PREFS;
  loaded = false;
  listeners.clear();
}

export function usePrefs(): readonly [UiPrefs, (patch: Partial<UiPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const set = useCallback((patch: Partial<UiPrefs>) => {
    updatePrefs(patch);
  }, []);
  return [prefs, set];
}

/** The preferences the user has set explicitly (everything else is a default). */
export function useExplicitPrefs(): Partial<UiPrefs> {
  return useSyncExternalStore(subscribe, getExplicitSnapshot, getServerExplicit);
}
