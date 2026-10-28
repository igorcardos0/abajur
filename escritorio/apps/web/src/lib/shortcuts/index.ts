// Keyboard shortcuts of the app (docs/design/ux/README.md section 6, acessibilidade.md section 3).
// Rules: global shortcuts use Ctrl (Cmd on macOS dev machines); one-key shortcuts only work while the focus is on the
// scene, the HUD or the timeline (WCAG 2.1.4), so they are handled by those components' own key handlers. Nothing here
// approves a permission, stops an agent or deletes anything.
import { useEffect, useRef } from 'react';

import type { PendingKey } from '@/lib/format/pending-texts';

export interface KeySpec {
  /** `KeyboardEvent.key` (case-insensitive for letters). */
  readonly key: string;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

/** True when the event is exactly this chord (Ctrl also accepts Meta; Shift/Alt must match; extra modifiers fail). */
export function matchesKey(event: KeyboardEvent, spec: KeySpec): boolean {
  const ctrl = event.ctrlKey || event.metaKey;
  if (Boolean(spec.ctrl) !== ctrl) return false;
  if (Boolean(spec.shift) !== event.shiftKey) return false;
  if (Boolean(spec.alt) !== event.altKey) return false;
  return event.key.toLowerCase() === spec.key.toLowerCase();
}

/** Runs `handler` on the chord anywhere in the window while `enabled`. The handler may be re-created every render. */
export function useShortcut(
  spec: KeySpec,
  handler: (event: KeyboardEvent) => void,
  enabled = true,
): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  }, [handler]);
  const { key, ctrl, shift, alt } = spec;
  useEffect(() => {
    if (!enabled) return;
    const chord: KeySpec = {
      key,
      ...(ctrl ? { ctrl } : {}),
      ...(shift ? { shift } : {}),
      ...(alt ? { alt } : {}),
    };
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!matchesKey(event, chord)) return;
      event.preventDefault();
      latest.current(event);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
    };
  }, [key, ctrl, shift, alt, enabled]);
}

export type ShortcutContext = 'global' | 'session' | 'scene' | 'panel' | 'replay' | 'console';

export interface ShortcutDef {
  readonly id: string;
  readonly context: ShortcutContext;
  /** Visible key caps. */
  readonly keys: readonly string[];
  readonly action: PendingKey;
}

/** The list shown by `Ctrl+/` (README section 6), grouped by context in this order. */
export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'building', context: 'global', keys: ['Ctrl', '1'], action: 'shortcuts.action.building' },
  { id: 'history', context: 'global', keys: ['Ctrl', '2'], action: 'shortcuts.action.history' },
  { id: 'metrics', context: 'global', keys: ['Ctrl', '3'], action: 'shortcuts.action.metrics' },
  { id: 'settings', context: 'global', keys: ['Ctrl', ','], action: 'shortcuts.action.settings' },
  {
    id: 'new-project',
    context: 'global',
    keys: ['Ctrl', 'N'],
    action: 'shortcuts.action.new-project',
  },
  { id: 'shortcuts', context: 'global', keys: ['Ctrl', '/'], action: 'shortcuts.action.shortcuts' },
  { id: 'region-next', context: 'global', keys: ['F6'], action: 'shortcuts.action.region-next' },
  {
    id: 'region-prev',
    context: 'global',
    keys: ['Shift', 'F6'],
    action: 'shortcuts.action.region-prev',
  },
  { id: 'escape', context: 'global', keys: ['Esc'], action: 'shortcuts.action.escape' },
  { id: 'list', context: 'session', keys: ['Ctrl', 'Shift', 'L'], action: 'shortcuts.action.list' },
  { id: 'mute', context: 'session', keys: ['Ctrl', 'Shift', 'M'], action: 'shortcuts.action.mute' },
  { id: 'next-agent', context: 'scene', keys: ['Tab'], action: 'shortcuts.action.next-agent' },
  {
    id: 'prev-agent',
    context: 'scene',
    keys: ['Shift', 'Tab'],
    action: 'shortcuts.action.prev-agent',
  },
  {
    id: 'nearest',
    context: 'scene',
    keys: ['←', '→', '↑', '↓'],
    action: 'shortcuts.action.nearest',
  },
  { id: 'open-panel', context: 'scene', keys: ['Enter'], action: 'shortcuts.action.open-panel' },
  { id: 'zoom', context: 'scene', keys: ['+', '-', '0'], action: 'shortcuts.action.zoom' },
  { id: 'camera', context: 'scene', keys: ['Shift', '←↑→↓'], action: 'shortcuts.action.camera' },
  { id: 'follow', context: 'scene', keys: ['F'], action: 'shortcuts.action.follow' },
  { id: 'center', context: 'scene', keys: ['Home'], action: 'shortcuts.action.center' },
  { id: 'scene-mute', context: 'scene', keys: ['M'], action: 'shortcuts.action.mute' },
  { id: 'scene-list', context: 'scene', keys: ['L'], action: 'shortcuts.action.list' },
  { id: 'panel-send', context: 'panel', keys: ['Ctrl', 'Enter'], action: 'shortcuts.action.send' },
  { id: 'replay-play', context: 'replay', keys: ['Espaço'], action: 'shortcuts.action.play' },
  { id: 'replay-seek', context: 'replay', keys: ['←', '→'], action: 'shortcuts.action.seek' },
  { id: 'replay-marker', context: 'replay', keys: ['[', ']'], action: 'shortcuts.action.marker' },
  { id: 'replay-speed', context: 'replay', keys: [',', '.'], action: 'shortcuts.action.speed' },
  {
    id: 'replay-ends',
    context: 'replay',
    keys: ['Home', 'End'],
    action: 'shortcuts.action.start-end',
  },
  {
    id: 'console-send',
    context: 'console',
    keys: ['Ctrl', 'Enter'],
    action: 'shortcuts.action.send',
  },
];

/** Names read by a screen reader for key caps ("Control mais Shift mais L"). */
const SPOKEN: Readonly<Record<string, string>> = {
  Ctrl: 'Control',
  Shift: 'Shift',
  Esc: 'Escape',
  Enter: 'Enter',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  Espaço: 'Espaço',
  ',': 'vírgula',
  '.': 'ponto',
  '/': 'barra',
  '[': 'colchete esquerdo',
  ']': 'colchete direito',
  '+': 'mais',
  '-': 'menos',
  '←': 'seta para a esquerda',
  '→': 'seta para a direita',
  '↑': 'seta para cima',
  '↓': 'seta para baixo',
  '←↑→↓': 'setas',
};

export function spokenKeys(keys: readonly string[]): string {
  return keys.map((key) => SPOKEN[key] ?? key).join(' mais ');
}

// ------------------------------------------------------------------------------------- region cycling

const REGION_ORDER = ['titlebar', 'nav', 'content', 'panel'] as const;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isVisible(element: HTMLElement): boolean {
  return !element.hidden && element.getAttribute('aria-hidden') !== 'true';
}

/** F6 / Shift+F6: moves the focus to the next/previous region (title bar, navigation, content, panel). */
export function cycleRegion(direction: 1 | -1, root: ParentNode = document): boolean {
  const regions = REGION_ORDER.flatMap((name) =>
    Array.from(root.querySelectorAll<HTMLElement>(`[data-region="${name}"]`)).filter(isVisible),
  );
  if (regions.length === 0) return false;
  const active = document.activeElement;
  const current = regions.findIndex((region) => active !== null && region.contains(active));
  const next = regions[(current + direction + regions.length) % regions.length];
  if (!next) return false;
  const target = next.querySelector<HTMLElement>(FOCUSABLE) ?? next;
  if (target === next && !next.hasAttribute('tabindex')) next.setAttribute('tabindex', '-1');
  target.focus();
  return true;
}
