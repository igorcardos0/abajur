// Errors of @escritorio/hooks as RFC 9457 problems (SR-021, SR-102): the code of the installer goes in `errors[]`, the
// text is fixed per group; the message, the path and the backup path of `HooksInstallError` never leave the main.
import { isHooksInstallError, type HooksErrorCode } from '@escritorio/hooks';
import { problem, type Problem, type ProblemCode } from '@escritorio/contracts';

import { APP_DISPLAY_NAME } from '../ipc/texts.ts';

interface Mapping {
  readonly code: ProblemCode;
  readonly detail: string;
}

const SETTINGS_FORMAT: Mapping = {
  code: 'CONFLICT',
  detail:
    'O settings.json do Claude Code tem um formato que não pode ser alterado com segurança. Corrija o arquivo e tente de novo.',
};
const IO: Mapping = {
  code: 'INTERNAL_ERROR',
  detail: 'Não foi possível ler ou gravar os arquivos dos hooks. Nada foi alterado.',
};
const INTEGRITY: Mapping = {
  code: 'CONFLICT',
  detail: `Os executáveis dos hooks não conferem com o manifesto de integridade. Reinstale o ${APP_DISPLAY_NAME}.`,
};

/**
 * Why a tampered executable could not be repaired (QA-210, `HOOKS_BINARIES_TAMPERED`, contract v1.3), in `errors[0].code`:
 *  - `EXECUTABLE_TAMPERED`: there is no other copy to restore from (the app's own copy is the one that changed);
 *  - `SOURCE_TAMPERED`: the copy shipped with the app does not match its manifest either;
 *  - `REPAIR_VERIFICATION_FAILED`: after the copy, the executables still do not match (verification after writing).
 */
export type TamperedReason =
  'EXECUTABLE_TAMPERED' | 'SOURCE_TAMPERED' | 'REPAIR_VERIFICATION_FAILED';

const TAMPERED_MESSAGE: Readonly<Record<TamperedReason, string>> = {
  EXECUTABLE_TAMPERED: 'programa dos hooks alterado, sem cópia íntegra para restaurar',
  SOURCE_TAMPERED: 'a cópia dos programas que acompanha o app também foi alterada',
  REPAIR_VERIFICATION_FAILED: 'os programas restaurados não conferem com o manifesto',
};

/** Text of `HOOKS_BINARIES_TAMPERED`: the program of the hooks was changed; reinstalling the app brings it back. */
export function binariesTamperedDetail(packaged: boolean): string {
  const base =
    `Um programa dos hooks foi alterado depois de instalado e a cópia que acompanha o ${APP_DISPLAY_NAME} não serve ` +
    `para restaurá-lo com segurança. Reinstale o ${APP_DISPLAY_NAME} para recuperar os programas originais.`;
  if (packaged) return base;
  return (
    `${base} Em desenvolvimento, gere de novo os programas e o manifesto: pnpm --filter @escritorio/hooks build:native; ` +
    'node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release <versão>.'
  );
}

export function binariesTamperedProblem(reason: TamperedReason, packaged: boolean): Problem {
  return problem('HOOKS_BINARIES_TAMPERED', {
    detail: binariesTamperedDetail(packaged),
    errors: [{ path: 'hooks', code: reason, message: TAMPERED_MESSAGE[reason] }],
  });
}
/** Text of `HOOKS_BINARIES_MISSING`: the user can only reinstall when packaged; in development the build commands. */
export function binariesMissingDetail(packaged: boolean): string {
  if (packaged) {
    return `Os programas dos hooks não foram encontrados nesta instalação. Reinstale o ${APP_DISPLAY_NAME}.`;
  }
  return (
    'Os programas dos hooks (escritorio-hook.exe e escritorio-hook-ctl.exe) ou o manifest.json não foram encontrados. ' +
    'Na raiz do repositório rode: (1) pnpm --filter @escritorio/hooks build:native; ' +
    '(2) node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release <versão>; ' +
    '(3) opcional, pnpm --filter @escritorio/desktop stage:hooks. ' +
    'Ou aponte a variável ESCRITORIO_HOOKS_BIN_DIR para uma pasta que tenha os programas e o manifest.json.'
  );
}

const GENERIC: Mapping = {
  code: 'INTERNAL_ERROR',
  detail: 'Não foi possível concluir a operação com os hooks.',
};

const BY_CODE: Readonly<Record<HooksErrorCode, Mapping>> = {
  INVALID_ARGUMENT: GENERIC,
  HOME_NOT_RESOLVED: {
    code: 'INTERNAL_ERROR',
    detail:
      'Não foi possível localizar a pasta do usuário para achar o settings.json do Claude Code.',
  },
  SETTINGS_TOO_LARGE: SETTINGS_FORMAT,
  SETTINGS_NOT_UTF8: SETTINGS_FORMAT,
  SETTINGS_INVALID_JSON: SETTINGS_FORMAT,
  SETTINGS_COMMENTS_NOT_ALLOWED: SETTINGS_FORMAT,
  SETTINGS_TRAILING_COMMA: SETTINGS_FORMAT,
  SETTINGS_ROOT_NOT_OBJECT: SETTINGS_FORMAT,
  SETTINGS_DUPLICATE_KEY: SETTINGS_FORMAT,
  SETTINGS_HOOKS_SHAPE_INVALID: SETTINGS_FORMAT,
  SETTINGS_READ_FAILED: IO,
  WRITE_FAILED: IO,
  BACKUP_FAILED: IO,
  BACKUP_VERIFY_FAILED: IO,
  BACKUP_NOT_FOUND: IO,
  RESTORE_FAILED: IO,
  CONCURRENT_MODIFICATION: {
    code: 'CONFLICT',
    detail: 'O settings.json mudou durante a operação. Nada foi alterado; tente de novo.',
  },
  POST_WRITE_VERIFICATION_FAILED: {
    code: 'INTERNAL_ERROR',
    detail: 'A conferência depois de gravar falhou e o arquivo anterior foi restaurado.',
  },
  ROLLBACK_FAILED: {
    code: 'INTERNAL_ERROR',
    detail: `A conferência depois de gravar falhou e o arquivo anterior não pôde ser restaurado. Há um backup na pasta de backups do ${APP_DISPLAY_NAME}.`,
  },
  // Rewritten by `hooksProblem` to HOOKS_BINARIES_MISSING (the text depends on `packaged`).
  MANIFEST_MISSING: INTEGRITY,
  MANIFEST_INVALID: INTEGRITY,
  MANIFEST_VERIFICATION_FAILED: INTEGRITY,
  MANIFEST_CREATE_FAILED: INTEGRITY,
  MANIFEST_UPDATE_FAILED: INTEGRITY,
  DATA_DIRS_FAILED: IO,
  // USO-01: `%USERPROFILE%\.abajur` (or a folder in it) is a junction / symbolic link; nothing was written there.
  HOOKS_DIR_UNSAFE: {
    code: 'CONFLICT',
    detail: `A pasta .abajur da sua pasta de usuário (onde os hooks gravam) é um atalho para outro lugar (junção ou link simbólico). Por segurança o ${APP_DISPLAY_NAME} não a usa. Apague esse atalho e tente de novo.`,
  },
  HOOK_CONFIG_INVALID: GENERIC,
  HOOK_CONFIG_WRITE_FAILED: IO,
};

/** Stable code of a thrown value (`HooksInstallError.code` or `UNKNOWN`), for logs and exit codes. */
export function hooksErrorCode(error: unknown): string {
  return isHooksInstallError(error) ? error.code : 'UNKNOWN';
}

export function hooksProblem(
  error: unknown,
  options: { readonly packaged?: boolean } = {},
): Problem {
  if (!isHooksInstallError(error)) return problem(GENERIC.code, { detail: GENERIC.detail });
  if (error.code === 'MANIFEST_MISSING') {
    return problem('HOOKS_BINARIES_MISSING', {
      detail: binariesMissingDetail(options.packaged ?? false),
      errors: [{ path: 'hooks', code: error.code, message: 'manifesto dos hooks ausente' }],
    });
  }
  // QA-210: a binary that does not match its manifest is never `CONFLICT` ("algo mudou enquanto você agia"): it is the
  // program that was changed. `install` repairs from the app's copy first; this is what is left when it cannot.
  if (error.code === 'MANIFEST_VERIFICATION_FAILED') {
    return problem('HOOKS_BINARIES_TAMPERED', {
      detail: binariesTamperedDetail(options.packaged ?? false),
      errors: [{ path: 'hooks', code: error.code, message: 'código do instalador de hooks' }],
    });
  }
  const mapping = BY_CODE[error.code];
  return problem(mapping.code, {
    detail: mapping.detail,
    errors: [{ path: 'hooks', code: error.code, message: 'código do instalador de hooks' }],
  });
}
