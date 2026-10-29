/**
 * Typed errors of the hooks installer.
 *
 * Messages never carry the content of `settings.json` (HI-14 / SR-021): only the error code, the
 * path of the file involved and, for parse errors, a line/column position.
 */

export type HooksErrorCode =
  | 'INVALID_ARGUMENT'
  | 'HOME_NOT_RESOLVED'
  | 'SETTINGS_TOO_LARGE'
  | 'SETTINGS_NOT_UTF8'
  | 'SETTINGS_INVALID_JSON'
  | 'SETTINGS_COMMENTS_NOT_ALLOWED'
  | 'SETTINGS_TRAILING_COMMA'
  | 'SETTINGS_ROOT_NOT_OBJECT'
  | 'SETTINGS_DUPLICATE_KEY'
  | 'SETTINGS_HOOKS_SHAPE_INVALID'
  | 'SETTINGS_READ_FAILED'
  | 'WRITE_FAILED'
  | 'BACKUP_FAILED'
  | 'BACKUP_VERIFY_FAILED'
  | 'BACKUP_NOT_FOUND'
  | 'RESTORE_FAILED'
  | 'CONCURRENT_MODIFICATION'
  | 'POST_WRITE_VERIFICATION_FAILED'
  | 'ROLLBACK_FAILED'
  | 'MANIFEST_MISSING'
  | 'MANIFEST_INVALID'
  | 'MANIFEST_VERIFICATION_FAILED'
  | 'MANIFEST_CREATE_FAILED'
  | 'MANIFEST_UPDATE_FAILED'
  | 'DATA_DIRS_FAILED'
  /** USO-01: `%USERPROFILE%\.abajur` or one of its folders is a junction / symbolic link: nothing is written there. */
  | 'HOOKS_DIR_UNSAFE'
  | 'HOOK_CONFIG_INVALID'
  | 'HOOK_CONFIG_WRITE_FAILED';

export interface HooksInstallErrorOptions {
  /** Path of the file or folder the error is about. */
  readonly path?: string | undefined;
  /** Path of the backup that holds the previous content (rollback and verification errors). */
  readonly backupPath?: string | undefined;
  readonly cause?: unknown;
}

export class HooksInstallError extends Error {
  readonly code: HooksErrorCode;
  readonly path: string | undefined;
  readonly backupPath: string | undefined;

  constructor(code: HooksErrorCode, message: string, options: HooksInstallErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'HooksInstallError';
    this.code = code;
    this.path = options.path;
    this.backupPath = options.backupPath;
  }
}

export function isHooksInstallError(value: unknown): value is HooksInstallError {
  return value instanceof HooksInstallError;
}

/** Node errno code of a thrown value, when it has one. */
export function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}
