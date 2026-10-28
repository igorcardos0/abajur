// Labels and effects of the five permission modes of hosted sessions (docs/design/ux/console-sessao.md section 5) and
// their order of permissiveness. The mode that skips every permission does not exist in the app (REC-10): the mode list is the contract's.
import { HOSTED_PERMISSION_MODES, type HostedPermissionMode } from '@escritorio/contracts';

import { t } from '@/lib/i18n';

/**
 * The five modes in the order the screens list them: from the default to the most permissive, as the new-project form and
 * the mode menu show them (`plan` < `dontAsk` < `default` < `acceptEdits` < `auto` is the order of permissiveness, below).
 */
export const MODE_ORDER: readonly HostedPermissionMode[] = [
  'default',
  'plan',
  'dontAsk',
  'acceptEdits',
  'auto',
];
export { HOSTED_PERMISSION_MODES };

/** From the most restrictive to the most permissive (`plan` < `dontAsk` < `default` < `acceptEdits` < `auto`). */
export const MODE_RANK: Readonly<Record<HostedPermissionMode, number>> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  acceptEdits: 3,
  auto: 4,
};

/** Modes that widen what runs without asking (`PERMISSIVE_PERMISSION_MODES` of the contract). */
export function isPermissive(mode: HostedPermissionMode): boolean {
  return mode === 'acceptEdits' || mode === 'auto';
}

export type ModeStyle = 'default' | 'restricted' | 'permissive';

export function modeStyle(mode: HostedPermissionMode): ModeStyle {
  if (isPermissive(mode)) return 'permissive';
  return mode === 'default' ? 'default' : 'restricted';
}

export function modeLabel(mode: HostedPermissionMode): string {
  switch (mode) {
    case 'default':
      return t('console.mode.default');
    case 'plan':
      return t('console.mode.plan');
    case 'dontAsk':
      return t('console.mode.dontAsk');
    case 'acceptEdits':
      return t('console.mode.acceptEdits');
    case 'auto':
      return t('console.mode.auto');
  }
}

export function modeEffect(mode: HostedPermissionMode): string {
  switch (mode) {
    case 'default':
      return t('console.mode.default.effect');
    case 'plan':
      return t('console.mode.plan.effect');
    case 'dontAsk':
      return t('console.mode.dontAsk.effect');
    case 'acceptEdits':
      return t('console.mode.acceptEdits.effect');
    case 'auto':
      return t('console.mode.auto.effect');
  }
}

/** "Padrão (recomendado)", "Planejar"... as written in the new-project form. */
export function newProjectModeLabel(mode: HostedPermissionMode): string {
  switch (mode) {
    case 'default':
      return t('novo.mode.default');
    case 'plan':
      return t('novo.mode.plan');
    case 'dontAsk':
      return t('novo.mode.dontAsk');
    case 'acceptEdits':
      return t('novo.mode.acceptEdits');
    case 'auto':
      return t('novo.mode.auto');
  }
}

export function newProjectModeHelp(mode: HostedPermissionMode): string {
  switch (mode) {
    case 'default':
      return t('novo.mode.default.help');
    case 'plan':
      return t('novo.mode.plan.help');
    case 'dontAsk':
      return t('novo.mode.dontAsk.help');
    case 'acceptEdits':
      return t('novo.mode.acceptEdits.help');
    case 'auto':
      return t('novo.mode.auto.help');
  }
}
