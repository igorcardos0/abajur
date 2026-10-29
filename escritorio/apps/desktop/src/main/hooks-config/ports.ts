// Integration port of the hooks configuration in the main (O2-BE-03c, RF-01, SR-007 to SR-023). Written by
// lead-backend #6 as the seam between the fronts; implemented by `backend-async-integracoes` (hooks-config/**) on top of
// `@escritorio/hooks`, consumed by the IPC layer. Add optional members only.
//
// The native confirmation (REC-13) is done by the IPC layer: it calls `preview` first, shows the diff in the dialog
// and only then calls `install` / `uninstall`.
import type { HookFailureReason, Result } from '@escritorio/contracts';

export type HooksState = 'installed' | 'not_installed' | 'outdated' | 'broken';
export type HooksIssue =
  | 'disable_all_hooks'
  | 'allow_managed_hooks_only'
  | 'executable_missing'
  | 'executable_hash_mismatch'
  | 'settings_unreadable'
  /** USO-01: `%USERPROFILE%\.abajur` (or one of its folders) is a junction / symbolic link: not used. */
  | 'hooks_dir_unsafe';

export type { HookFailureReason };

/**
 * USO-01: a hook that failed since its last success, from the diagnostic files of the native hooks
 * (`<hooksDir>\diag\<hook>.jsonl`, `readHookFailures` of @escritorio/hooks). Field for field the contract's
 * `HookFailureSchema` (packages/contracts `ipc.ts`).
 */
export interface HookFailureView {
  readonly hook: 'observe' | 'ctl';
  readonly reason: HookFailureReason;
  /** ISO UTC of the first failure since the last success. */
  readonly since: string;
  /** ISO UTC of the last failure. */
  readonly lastAt: string;
  readonly count: number;
}

export interface HooksStatusView {
  readonly state: HooksState;
  readonly version: string | null;
  readonly issues: readonly HooksIssue[];
  /** USO-01: at most one item per hook; absent or empty = nothing failing. */
  readonly failures?: readonly HookFailureView[];
}

/**
 * USO-01: what `reconcile` did at start-up.
 * - `not_installed`: no entry of ours in `settings.json` (nothing is written);
 * - `up_to_date`: `escritorio-hook.json` already points at the folders of `<hooksDir>`;
 * - `rewritten`: it was missing (an update of the app removes it), invalid, or pointed at the old folders, and was
 *   written again (with its manifest entry); `settings.json` is never touched;
 * - `binaries_unverified`: the executables do not match their manifest: nothing written (status shows it);
 * - `hooks_dir_unsafe`: `<hooksDir>` is a reparse point: nothing written;
 * - `settings_unreadable`: `settings.json` cannot be parsed: nothing written.
 */
export type HooksReconcileOutcome =
  | 'not_installed'
  | 'up_to_date'
  | 'rewritten'
  | 'binaries_unverified'
  | 'hooks_dir_unsafe'
  | 'settings_unreadable';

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
  /**
   * USO-01, called once by the runtime at start-up (before the IPC answers): when our hooks are in `settings.json`,
   * makes `escritorio-hook.json` point at `<hooksDir>` again (see {@link HooksReconcileOutcome}). Never asks, never
   * touches `settings.json`, never rejects. Optional member (added after the first version of the port).
   */
  reconcile?(): Promise<Result<{ readonly outcome: HooksReconcileOutcome }>>;
}
