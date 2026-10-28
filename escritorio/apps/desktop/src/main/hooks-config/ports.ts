// Integration port of the hooks configuration in the main (O2-BE-03c, RF-01, SR-007 to SR-023). Written by
// lead-backend #6 as the seam between the fronts; implemented by `backend-async-integracoes` (hooks-config/**) on top of
// `@escritorio/hooks`, consumed by the IPC layer. Add optional members only.
//
// The native confirmation (REC-13) is done by the IPC layer: it calls `preview` first, shows the diff in the dialog
// and only then calls `install` / `uninstall`.
import type { Result } from '@escritorio/contracts';

export type HooksState = 'installed' | 'not_installed' | 'outdated' | 'broken';
export type HooksIssue =
  | 'disable_all_hooks'
  | 'allow_managed_hooks_only'
  | 'executable_missing'
  | 'executable_hash_mismatch'
  | 'settings_unreadable';

export interface HooksStatusView {
  readonly state: HooksState;
  readonly version: string | null;
  readonly issues: readonly HooksIssue[];
}

/** What the confirmation dialog shows: masked, without absolute paths other than the settings file the user owns. */
export interface HooksPreview {
  /** The `settings.json` that will be changed (SR-022: shown before the confirmation). */
  readonly settingsPath: string;
  /** One line per entry added/removed, e.g. `+ PreToolUse  escritorio-hook-ctl.exe ctl`. */
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export interface HooksConfig {
  /** Re-runs the integrity verification (manifest hashes, settings entries) every time (L-05). */
  status(): Promise<Result<HooksStatusView>>;
  preview(action: 'install' | 'uninstall'): Promise<Result<HooksPreview>>;
  /** Also repairs a `broken`/`outdated` install. Writes `escritorio-hook.json` with `allowed_server_images` = app exe. */
  install(): Promise<
    Result<{ readonly backupCreated: boolean; readonly backupFileName: string | null }>
  >;
  uninstall(): Promise<
    Result<{ readonly backupCreated: boolean; readonly backupFileName: string | null }>
  >;
}
