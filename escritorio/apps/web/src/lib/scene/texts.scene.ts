// Texts of the scene added in the R29 round by the front R29-FE-A.3 (cena no web). They live here, next to the scene, because
// `lib/i18n` belongs to R29-FE-B in this round; the keys follow the app pattern so R29-FE-B can spread `SCENE_TEXTS` into
// `app-messages.ts` later and switch `sceneText` to `t`. Same voice and ICU subset as the generated microcopy. App text only:
// labels of visitors are escaped by the caller (`toSafeLabel`) before they reach the parameters.
import { format, type MessageParams } from '@/lib/i18n';

import type { SceneRoster } from './types';

export const SCENE_TEXTS = {
  /** Tooltip of an agent asleep at its desk: the name only, no action. */
  'escritorio.scene.tooltip.asleep': '{rotulo} · dormindo',
  /** `escritorio.scene.tooltip` without the technical name (TechLead, Claude Códigos: it would repeat the label). */
  'escritorio.scene.tooltip.short': '{rotulo} · {estado} · {acao}',
  /** `escritorio.scene.selected` without the area (FA-3: "Selecionado: TechLead, TechLead…"). */
  'escritorio.scene.selected.no-area': 'Selecionado: {rotulo}, {estado}. {acao}.',
  /** `escritorio.list.live.one` without the area (FA-3: "TechLead (TechLead) trabalhando…"). */
  'escritorio.list.live.one.no-area': '{rotulo} {estado}: {acao}.',
  /** Accessible description of the scene: who is awake and how many sleep. */
  'escritorio.scene.roster.awake': '{n, plural, one {# acordado} other {# acordados}}: {nomes}.',
  'escritorio.scene.roster.awake-more':
    '{n, plural, one {# acordado} other {# acordados}}: {nomes} e mais {resto}.',
  'escritorio.scene.roster.nobody': 'Ninguém acordado.',
  'escritorio.scene.roster.asleep': '{n, plural, =0 {Ninguém dormindo.} other {# dormindo.}}',
} as const;

export type SceneTextKey = keyof typeof SCENE_TEXTS;

export function sceneText(key: SceneTextKey, params: MessageParams = {}): string {
  return format(SCENE_TEXTS[key], params);
}

/** Awake agents named in the description; the rest becomes "e mais N". */
export const ROSTER_NAMED = 10;

/**
 * "3 acordados: TechLead, Lead de Frontend, UI. 34 dormindo." The labels are used as given: the caller escapes untrusted
 * ones first (`label` maps each entry).
 */
export function describeRoster(
  roster: SceneRoster,
  label: (entry: SceneRoster['awake'][number]) => string = (entry) => entry.label,
): string {
  const n = roster.awake.length;
  const named = roster.awake.slice(0, ROSTER_NAMED).map(label).join(', ');
  const awake =
    n === 0
      ? sceneText('escritorio.scene.roster.nobody')
      : n > ROSTER_NAMED
        ? sceneText('escritorio.scene.roster.awake-more', {
            n,
            nomes: named,
            resto: n - ROSTER_NAMED,
          })
        : sceneText('escritorio.scene.roster.awake', { n, nomes: named });
  return `${awake} ${sceneText('escritorio.scene.roster.asleep', { n: roster.asleepCount })}`;
}

/**
 * FA-3: the area (or the technical name) repeats the label for the TechLead ("TechLead, TechLead"). True when the extra
 * part should be left out: the TechLead's area, or a text equal to the label (ignoring case).
 */
export function repeatsLabel(label: string, extra: string | null, area?: string | null): boolean {
  if (area === 'techlead') return true;
  if (extra === null) return true;
  return extra.trim().toLocaleLowerCase('pt-BR') === label.trim().toLocaleLowerCase('pt-BR');
}
