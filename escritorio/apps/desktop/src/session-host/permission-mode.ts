// Permission modes of a hosted session (REC-10, SR-092). Pure, shared by the protocol, the options factory, the
// manager and (O2-BE-03a.2) the host process, so every layer refuses the same things.
import {
  HOSTED_PERMISSION_MODES,
  PERMISSIVE_PERMISSION_MODES,
  problem,
  type HostedPermissionMode,
  type Problem,
  type Result,
} from '@escritorio/contracts';

/** Every `PermissionMode` the Agent SDK 0.3.310 knows (sdk.d.ts). Only the hosted subset is ever accepted. */
export const SDK_PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'dontAsk',
  'auto',
] as const;

/**
 * How much each hosted mode lets run without asking, from the most closed to the most open. Moving to a higher
 * rank is an "elevation" (SR-092): it needs the confirmation the main shows in a native dialog.
 */
const OPENNESS: Readonly<Record<HostedPermissionMode, number>> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  acceptEdits: 3,
  auto: 4,
};

export function isHostedPermissionMode(raw: unknown): raw is HostedPermissionMode {
  return typeof raw === 'string' && (HOSTED_PERMISSION_MODES as readonly string[]).includes(raw);
}

/** A mode that widens what runs unprompted (`acceptEdits`, `auto`): never starts without the main's flag. */
export function isPermissiveMode(mode: HostedPermissionMode): boolean {
  return PERMISSIVE_PERMISSION_MODES.includes(mode);
}

/** True when `to` lets more run unprompted than `from`. */
export function isPermissionElevation(from: HostedPermissionMode, to: HostedPermissionMode): boolean {
  return OPENNESS[to] > OPENNESS[from];
}

export interface PermissionModeCheck {
  /** The main showed its native confirmation (`permissiveConfirmedByMain`). */
  readonly confirmed: boolean;
  /** Mode in force now. When given, any elevation (not only permissive targets) needs `confirmed`. */
  readonly current?: HostedPermissionMode;
}

/**
 * Validates a requested mode:
 * - not an SDK mode at all => `VALIDATION_FAILED`;
 * - `bypassPermissions` (known to the SDK, never offered) => `PERMISSION_MODE_NOT_ALLOWED`, flag or not;
 * - a permissive target, or an elevation over `current`, without the main's confirmation =>
 *   `PERMISSION_MODE_NOT_ALLOWED`.
 */
export function validatePermissionMode(
  raw: unknown,
  check: PermissionModeCheck,
): Result<HostedPermissionMode> {
  if (typeof raw !== 'string' || !(SDK_PERMISSION_MODES as readonly string[]).includes(raw)) {
    return {
      ok: false,
      error: problem('VALIDATION_FAILED', { detail: 'Modo de permissão desconhecido.' }),
    };
  }
  if (!isHostedPermissionMode(raw)) {
    return {
      ok: false,
      error: problem('PERMISSION_MODE_NOT_ALLOWED', {
        detail: 'Este modo não está disponível em sessões hospedadas.',
      }),
    };
  }
  const needsConfirmation =
    isPermissiveMode(raw) ||
    (check.current !== undefined && isPermissionElevation(check.current, raw));
  if (needsConfirmation && !check.confirmed) {
    return {
      ok: false,
      error: problem('PERMISSION_MODE_NOT_ALLOWED', {
        detail: 'Este modo exige a confirmação nativa do aplicativo.',
      }),
    };
  }
  return { ok: true, data: raw };
}

/**
 * Pre-check on a raw (not yet parsed) object: when `field` holds an SDK mode that is not offered
 * (`bypassPermissions`), returns `PERMISSION_MODE_NOT_ALLOWED` instead of the generic validation error.
 */
export function checkForbiddenModeField(raw: unknown, field: string): Problem | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  let value: unknown;
  try {
    value = (raw as Record<string, unknown>)[field];
  } catch {
    return undefined; // a hostile object: the schema parse that follows rejects it
  }
  if (
    typeof value === 'string' &&
    (SDK_PERMISSION_MODES as readonly string[]).includes(value) &&
    !isHostedPermissionMode(value)
  ) {
    return problem('PERMISSION_MODE_NOT_ALLOWED', {
      detail: 'Este modo não está disponível em sessões hospedadas.',
    });
  }
  return undefined;
}
