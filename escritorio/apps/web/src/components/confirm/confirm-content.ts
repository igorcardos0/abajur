// The texts of the simulated Windows dialog: one function per row of docs/design/ux/confirmacoes.md section 3 (C1 to C12) and
// C13 (open a link in the browser, `openExternal`), whose text is ours until the design adds it.
// The wording is `confirm.*` of the microcopy, untouched; only structural fields are put into it (names of the project,
// agent and tool, the rule, a path, counts), cleaned like the balloons (controls, bidi and zero-width as visible escapes)
// and bounded (names 60 characters, paths 80 with the middle cut, section 2 of the spec).
import {
  HOSTED_PERMISSION_MODES,
  PERMISSIVE_PERMISSION_MODES,
  type HostedPermissionMode,
  type InvokeMethodName,
} from '@escritorio/contracts';

import { modeEffect, modeLabel } from '@/components/console/mode-meta';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';

import { inputField, inputValue, type ConfirmContext } from './confirm-context';

export interface ConfirmContent {
  /** `warning` = destructive actions (C6 to C9, C12); `question` = the rest. */
  readonly kind: 'warning' | 'question';
  readonly message: string;
  readonly detail: string;
  readonly action: string;
}

const NAME_MAX = 60;
const PATH_MAX = 80;
/** A link is longer than a path (the contract allows 2,048 characters); the dialog cuts it in the middle. */
const LINK_MAX = 160;
const HOOKS_FILE = 'C:\\Users\\voce\\.claude\\settings.json';
const HOOKS_EXECUTABLE = 'escritorio-hook-ctl.exe';

/** Observation hooks and the one control hook the app registers (docs/contratos/controle-pipe.md). */
const HOOK_EVENTS: readonly { readonly event: string; readonly control: boolean }[] = [
  { event: 'SessionStart', control: false },
  { event: 'UserPromptSubmit', control: false },
  { event: 'PreToolUse', control: true },
  { event: 'PostToolUse', control: false },
  { event: 'PostToolUseFailure', control: false },
  { event: 'PermissionRequest', control: false },
  { event: 'SubagentStart', control: false },
  { event: 'SubagentStop', control: false },
  { event: 'Notification', control: false },
  { event: 'Stop', control: false },
  { event: 'SessionEnd', control: false },
];

/** A path cut in the middle with "…" above `max` characters. */
export function shortenPath(path: string, max = PATH_MAX): string {
  const clean = toSafeLabel(path, Number.MAX_SAFE_INTEGER);
  if (clean.length <= max) return clean;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${clean.slice(0, head)}…${clean.slice(clean.length - (keep - head))}`;
}

/**
 * The link as the main shows it (`URL.href`, host in punycode), or `null` when it is not an `https:` link: the main would
 * refuse it (SR-081) and so the simulation asks nothing.
 */
export function normalizedLink(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function hookEntries(sign: '+' | '−'): string {
  return HOOK_EVENTS.map(({ event, control }) =>
    t('confirm.hooks.entry', {
      sinal: sign,
      evento: event,
      executavel: HOOKS_EXECUTABLE,
      papel: control ? t('confirm.hooks.role.control') : t('confirm.hooks.role.observe'),
    }),
  ).join('\n');
}

function project(context: ConfirmContext): string {
  return context.projectName ?? t('confirm.generic.project');
}

function startDetail(mode: HostedPermissionMode, folder: string): string {
  return mode === 'auto'
    ? t('confirm.c2.detail.auto', { pasta: folder })
    : t('confirm.c2.detail.acceptEdits', { pasta: folder });
}

function createSession(input: unknown, context: ConfirmContext): ConfirmContent | null {
  const mode = inputField(input, 'permissionMode');
  const permissive = PERMISSIVE_PERMISSION_MODES.find((m) => m === mode);
  const load = inputValue(input, 'loadProjectSettings') === true;
  const displayPath = context.folder?.displayPath ?? null;
  const folder = displayPath === null ? t('confirm.generic.folder') : shortenPath(displayPath);
  const rootFolder = context.folder?.warnings.includes('desktop_or_documents_root') === true;
  const items = [
    ...(context.folder?.warnings.includes('has_project_settings') === true
      ? [t('confirm.c4.item.settings')]
      : []),
    ...(context.folder?.warnings.includes('has_project_mcp') === true
      ? [t('confirm.c4.item.mcp')]
      : []),
  ];
  const found = items.length > 0 ? items.map((item) => `• ${item}`).join('\n') : '';
  const folderName = toSafeLabel(displayPath === null ? '' : lastSegment(displayPath), NAME_MAX);
  const loadDetail = t('confirm.c4.detail', { pasta: folder, lista: found });
  const rootNote = rootFolder ? t('confirm.c2.detail.root-folder', { pasta: folder }) : '';
  const join = (...parts: readonly string[]) => parts.filter((p) => p !== '').join('\n\n');

  if (permissive !== undefined && load) {
    return {
      kind: 'question',
      message: t('confirm.c2c4.message', { modo: modeLabel(permissive) }),
      detail: join(startDetail(permissive, folder), loadDetail, rootNote),
      action: t('confirm.c2c4.action'),
    };
  }
  if (permissive !== undefined) {
    return {
      kind: 'question',
      message: t('confirm.c2.message', { modo: modeLabel(permissive) }),
      detail: join(startDetail(permissive, folder), rootNote),
      action: t('confirm.c2.action', { modo: modeLabel(permissive) }),
    };
  }
  if (load) {
    return {
      kind: 'question',
      message: t('confirm.c4.message', {
        projeto: folderName === '' ? t('confirm.generic.project') : folderName,
      }),
      detail: join(loadDetail, rootNote),
      action: t('confirm.c4.action'),
    };
  }
  return null;
}

/**
 * The dialog for `method`, or `null` when the app does not ask for a confirmation for it (the host then answers
 * "cancelled", which is also the default button of the real dialog).
 */
export function buildConfirmContent(
  method: InvokeMethodName,
  input: unknown,
  context: ConfirmContext,
): ConfirmContent | null {
  switch (method) {
    case 'answerPermission': {
      if (inputField(input, 'decision') !== 'allow_session') return null;
      const tool = context.toolName ?? t('confirm.generic.tool');
      return {
        kind: 'question',
        message: t('confirm.c1.message', { ferramenta: tool }),
        detail: t('confirm.c1.detail', {
          regra: context.sessionRule ?? t('confirm.generic.rule'),
          projeto: project(context),
        }),
        action: t('confirm.c1.action'),
      };
    }
    case 'createHostedSession':
      return createSession(input, context);
    case 'setSessionPermissionMode': {
      const mode = HOSTED_PERMISSION_MODES.find((m) => m === inputField(input, 'mode'));
      if (mode === undefined) return null;
      return {
        kind: 'question',
        message: t('confirm.c3.message', { modo: modeLabel(mode) }),
        detail: t('confirm.c3.detail', {
          efeito: upperFirst(modeEffect(mode)),
          projeto: project(context),
        }),
        action: t('confirm.c3.action', { modo: modeLabel(mode) }),
      };
    }
    case 'installHooks': {
      const state = context.hooksState;
      const variant = state === 'outdated' ? 'update' : state === 'broken' ? 'repair' : 'install';
      const entries =
        variant === 'install' ? hookEntries('+') : `${hookEntries('−')}\n${hookEntries('+')}`;
      const detail = t('confirm.c5.detail', {
        arquivo: shortenPath(HOOKS_FILE),
        entradas: `\n${entries}\n`,
      });
      return {
        kind: 'question',
        message:
          variant === 'update'
            ? t('confirm.c5.message.update')
            : variant === 'repair'
              ? t('confirm.c5.message.repair')
              : t('confirm.c5.message.install'),
        detail,
        action:
          variant === 'update'
            ? t('confirm.c5.action.update')
            : variant === 'repair'
              ? t('confirm.c5.action.repair')
              : t('confirm.c5.action.install'),
      };
    }
    case 'uninstallHooks':
      return {
        kind: 'warning',
        message: t('confirm.c6.message'),
        detail: t('confirm.c6.detail', {
          arquivo: shortenPath(HOOKS_FILE),
          entradas: `\n${hookEntries('−')}\n`,
        }),
        action: t('confirm.c6.action'),
      };
    case 'stopAgent': {
      const session = context.sessionLabel ?? t('confirm.generic.session');
      return {
        kind: 'warning',
        message: t('confirm.c7.message', {
          nome: context.agentName ?? t('confirm.generic.agent'),
        }),
        detail: context.hosted
          ? t('confirm.c7.detail.hosted', { projeto: project(context), sessao: session })
          : t('confirm.c7.detail.external', { projeto: project(context), sessao: session }),
        action: t('confirm.c7.action'),
      };
    }
    case 'stopSession':
      return {
        kind: 'warning',
        message: t('confirm.c8.message', { projeto: project(context) }),
        detail: context.hosted ? t('confirm.c8.detail.hosted') : t('confirm.c8.detail.external'),
        action: t('confirm.c8.action'),
      };
    case 'deleteProject':
      return {
        kind: 'warning',
        message: t('confirm.c9.message', { projeto: project(context) }),
        detail: t('confirm.c9.detail.no-count', { sessoes: context.sessionCount ?? 0 }),
        action: t('confirm.c9.action'),
      };
    case 'setApiKey': {
      const replace = context.apiKeyConfigured === true;
      return {
        kind: 'question',
        message: replace ? t('confirm.c11.message') : t('confirm.c10.message'),
        detail: replace ? t('confirm.c11.detail') : t('confirm.c10.detail'),
        action: replace ? t('confirm.c11.action') : t('confirm.c10.action'),
      };
    }
    case 'openExternal': {
      const link = normalizedLink(inputField(input, 'url'));
      if (link === null) return null;
      return {
        kind: 'question',
        message: t('confirm.c13.message'),
        detail: t('confirm.c13.detail', { endereco: shortenPath(link, LINK_MAX) }),
        action: t('confirm.c13.action'),
      };
    }
    case 'removeApiKey':
      return {
        kind: 'warning',
        message: t('confirm.c12.message'),
        detail: t('confirm.c12.detail'),
        action: t('confirm.c12.action'),
      };
    default:
      return null;
  }
}
