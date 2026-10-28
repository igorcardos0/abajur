// Pure rules of the New project form (docs/design/ux/novo-projeto.md section 4): what is valid, what blocks "Começar", and
// where each server-side refusal goes in the form. No React here.
import {
  MAX_MESSAGE_CHARS,
  PERMISSIVE_PERMISSION_MODES,
  codePointLength,
  type EscritorioApi,
  type HostedPermissionMode,
  type IpcOutput,
  type Problem,
  type Result,
} from '@escritorio/contracts';

export type AccessMode = 'claude-login' | 'api-key';
export type FolderPick = Extract<IpcOutput<'pickProjectFolder'>, { outcome: 'picked' }>;
export type ProjectInspection = IpcOutput<'inspectProjectFolder'>;

export interface FormValues {
  readonly folder: FolderPick | null;
  readonly access: AccessMode;
  readonly apiKeyConfigured: boolean | null;
  readonly mode: HostedPermissionMode;
  readonly description: string;
  readonly loadProjectSettings: boolean;
}

export type FieldId = 'folder' | 'access' | 'description';
export type FieldError =
  'folder-missing' | 'key-missing' | 'description-required' | 'description-too-long';

/** Everything that stops the form from being sent, in the order of the form (the first one gets the focus). */
export function validate(
  values: FormValues,
): readonly { readonly field: FieldId; readonly error: FieldError }[] {
  const errors: { field: FieldId; error: FieldError }[] = [];
  if (values.folder === null) errors.push({ field: 'folder', error: 'folder-missing' });
  if (values.access === 'api-key' && values.apiKeyConfigured === false) {
    errors.push({ field: 'access', error: 'key-missing' });
  }
  const length = codePointLength(values.description);
  if (values.description.trim() === '') {
    errors.push({ field: 'description', error: 'description-required' });
  } else if (length > MAX_MESSAGE_CHARS) {
    errors.push({ field: 'description', error: 'description-too-long' });
  }
  return errors;
}

/** The folder has project settings or MCP: the pre-flight section opens (SR-090). */
export function needsPreflight(folder: FolderPick | null): boolean {
  return (
    folder !== null &&
    (folder.warnings.includes('has_project_settings') ||
      folder.warnings.includes('has_project_mcp'))
  );
}

/** The Windows dialog (C2 and/or C4) will be asked for this start: a permissive mode or loading the project settings. */
export function willAskWindows(mode: HostedPermissionMode, loadProjectSettings: boolean): boolean {
  return PERMISSIVE_PERMISSION_MODES.includes(mode) || loadProjectSettings;
}

export interface ServerRefusal {
  readonly field: FieldId | null;
  /** `folder-expired`: the token is gone, the folder must be picked again. */
  readonly kind:
    'folder-not-allowed' | 'folder-expired' | 'key-missing' | 'busy' | 'field' | 'other';
}

/** Where a refusal of `createHostedSession` shows: on the field it is about, or as a toast. */
export function placeRefusal(problem: Problem): ServerRefusal {
  switch (problem.code) {
    case 'FOLDER_NOT_ALLOWED':
      return { field: 'folder', kind: 'folder-not-allowed' };
    case 'NOT_FOUND':
      return { field: 'folder', kind: 'folder-expired' };
    case 'API_KEY_NOT_CONFIGURED':
      return { field: 'access', kind: 'key-missing' };
    case 'OPERATION_IN_PROGRESS':
    case 'RATE_LIMITED':
      return { field: null, kind: 'busy' };
    case 'VALIDATION_FAILED': {
      const path = problem.errors?.[0]?.path ?? '';
      if (path.startsWith('description')) return { field: 'description', kind: 'field' };
      if (path.startsWith('folderToken')) return { field: 'folder', kind: 'folder-expired' };
      if (path.startsWith('access')) return { field: 'access', kind: 'field' };
      return { field: null, kind: 'other' };
    }
    default:
      return { field: null, kind: 'other' };
  }
}

/** `inspectProjectFolder` when the API has it (contract v1.2, L-19), else `null` and the form says it in general terms. */
export function inspectorOf(
  api: EscritorioApi,
): ((folderToken: string) => Promise<Result<ProjectInspection>>) | null {
  const candidate: unknown = Reflect.get(api, 'inspectProjectFolder');
  if (typeof candidate !== 'function') return null;
  return async (folderToken) =>
    (await Reflect.apply(candidate, api, [{ folderToken }])) as Result<ProjectInspection>;
}
