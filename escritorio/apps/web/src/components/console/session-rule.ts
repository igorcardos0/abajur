// The rule of "Aprovar para esta sessão" in words (hosted-perms, 2026-10-28). The host builds the rule (`sessionRule` of the
// pending request, never from the agent's `suggestions`); the card says what it lets the agents do ("ler arquivos em
// C:\Users\voce\.claude\time-dev") and the Windows dialog of the main shows the exact rule. No `sessionRule` means the host
// offers no rule for the request: the card has only "Aprovar só desta vez" and "Negar" (docs/contratos/ipc.md).
//
// Contract v1.4 (hosted-perms) adds two OPTIONAL fields to `sessionRule`: `scope` (`command` = this exact command, `domain`
// = this domain, `read_file` = reading this file only, `read_folder` = reading this folder and what is inside it) and
// `target` (the command, the domain or the Windows path, masked). With them the words come from the host; without them
// (a v1.3 producer, or a scope this app does not know yet) they are worked out from `toolName` and `ruleContent`.
// The rule comes from the tool input (a command, a path, a URL): every piece goes through `toSafeLabel`.
import { sessionRuleText } from '@/components/confirm/confirm-context';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t, type MessageKey } from '@/lib/i18n';

import type { PendingInteraction } from './interaction-model';

export type SessionRule = NonNullable<PendingInteraction['sessionRule']>;

/**
 * `sessionRule` as it may arrive: the v1.4 fields are read as optional and checked here, so this module works with a v1.3
 * producer (and compiles with a v1.3 contract). With v1.4 in the contract this is the same type.
 */
export type OfferedSessionRule = SessionRule & {
  readonly scope?: string;
  readonly target?: string;
};

export interface SessionRuleView {
  /** What the rule lets the agents do, as an infinitive phrase: "ler arquivos em C:\Users\voce\.claude\time-dev". */
  readonly readable: string;
  /** The rule as the main applies it and its dialog shows it: "Read(//c/Users/voce/.claude/time-dev/**)". */
  readonly exact: string;
}

const MAX_PIECE = 100;
const MAX_EXACT = 120;

const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
const READ_TOOLS = new Set(['Read', 'NotebookRead']);
const SEARCH_TOOLS = new Set(['Glob', 'Grep', 'LS']);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit']);

type PathVerb = 'read' | 'search' | 'edit' | 'write';

/** The words of each verb: any path, one path, everything in a folder. */
const PATH_TEXTS = {
  read: {
    any: 'console.permission.rule.read-any',
    one: 'console.permission.rule.read',
    folder: 'console.permission.rule.read-folder',
  },
  search: {
    any: 'console.permission.rule.search-any',
    one: 'console.permission.rule.search',
    folder: 'console.permission.rule.search-folder',
  },
  edit: {
    any: 'console.permission.rule.edit-any',
    one: 'console.permission.rule.edit',
    folder: 'console.permission.rule.edit-folder',
  },
  write: {
    any: 'console.permission.rule.write-any',
    one: 'console.permission.rule.write',
    folder: 'console.permission.rule.write-folder',
  },
} as const satisfies Record<PathVerb, Record<'any' | 'one' | 'folder', MessageKey>>;

function verbOf(toolName: string): PathVerb | null {
  if (READ_TOOLS.has(toolName)) return 'read';
  if (SEARCH_TOOLS.has(toolName)) return 'search';
  if (EDIT_TOOLS.has(toolName)) return 'edit';
  if (toolName === 'Write') return 'write';
  return null;
}

const piece = (text: string): string => toSafeLabel(text, MAX_PIECE);
/** How much of the START of a long path stays (the drive and the first folders); the END (the name) keeps the rest. */
const PATH_HEAD = 30;
/** A path piece: cut in the MIDDLE, so the file name the user is deciding about stays visible (C-03). */
const pathPiece = (text: string): string => {
  const flat = toSafeLabel(text, Number.MAX_SAFE_INTEGER);
  if (flat.length <= MAX_PIECE) return flat;
  return `${flat.slice(0, PATH_HEAD)}…${flat.slice(flat.length - (MAX_PIECE - PATH_HEAD - 1))}`;
};
const filled = (text: string | undefined): text is string => text !== undefined && text !== '';

/**
 * `~/.claude/time-dev/**` -> `~/.claude/time-dev`: the folder and everything below it (`/**`, `/**\/*` or a trailing
 * separator). `null` for anything else, `x/*` included (only the files right inside `x`): those are shown as written.
 */
export function folderOf(pattern: string): string | null {
  const match = /^(.+?)[\\/]+\*\*(?:[\\/]+\*)?$|^(.+?)[\\/]+$/.exec(pattern);
  const folder = match?.[1] ?? match?.[2];
  return folder === undefined || folder.includes('*') ? null : folder;
}

/**
 * A rule path as the user knows it: the CLI writes a Windows path as `//c/Users/voce/notas` (drive letter, forward
 * slashes); the card says `C:\Users\voce\notas`. Any other form (`~/...`, relative) is shown as it is.
 */
export function displayPath(rulePath: string): string {
  const drive = /^\/\/([a-zA-Z])(?:\/(.*))?$/.exec(rulePath);
  if (drive?.[1] === undefined) return rulePath;
  return `${drive[1].toUpperCase()}:\\${(drive[2] ?? '').replaceAll('/', '\\')}`;
}

function pathRule(verb: PathVerb, content: string | undefined): string {
  const texts = PATH_TEXTS[verb];
  if (!filled(content) || content === '**' || content === '*') return t(texts.any);
  const folder = folderOf(content);
  return folder === null
    ? t(texts.one, { caminho: pathPiece(displayPath(content)) })
    : t(texts.folder, { caminho: pathPiece(displayPath(folder)) });
}

function commandRule(toolName: string, content: string | undefined): string {
  if (!filled(content) || content === '*') return t('console.permission.rule.command-any');
  // `npm run:*` (the prefix form of Claude Code) and `npm run *` both mean "commands that start with". The host never turns
  // a command with `*` into an exact rule, so a `*` is always a wildcard here.
  const prefix = /^(.*?)(?::\*|\s\*)$/.exec(content)?.[1]?.trim();
  if (prefix !== undefined && prefix !== '' && !prefix.includes('*')) {
    return t('console.permission.rule.command-prefix', { comando: piece(prefix) });
  }
  return content.includes('*')
    ? t('console.permission.rule.other', {
        regra: toSafeLabel(sessionRuleText(toolName, content), MAX_EXACT),
      })
    : t('console.permission.rule.command', { comando: piece(content) });
}

/** Words from `toolName` and `ruleContent` alone (v1.3, or a scope this app does not know). */
function derivedRule(rule: SessionRule): string {
  const { toolName, ruleContent } = rule;
  if (COMMAND_TOOLS.has(toolName)) return commandRule(toolName, ruleContent);
  const verb = verbOf(toolName);
  if (verb !== null) return pathRule(verb, ruleContent);
  if (toolName === 'WebFetch') {
    if (!filled(ruleContent)) return t('console.permission.rule.fetch-any');
    const domain = /^domain:(.+)$/.exec(ruleContent)?.[1];
    if (domain !== undefined) {
      return t('console.permission.rule.fetch-domain', { dominio: piece(domain) });
    }
  }
  if (toolName === 'WebSearch' && !filled(ruleContent)) {
    return t('console.permission.rule.web-search');
  }
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)(?:__(.+))?$/.exec(toolName);
  if (mcp?.[1] !== undefined && !filled(ruleContent)) {
    return mcp[2] === undefined
      ? t('console.permission.rule.mcp-server', { servidor: piece(mcp[1]) })
      : t('console.permission.rule.mcp', {
          ferramenta: piece(mcp[2]),
          servidor: piece(mcp[1]),
        });
  }
  if (!filled(ruleContent)) {
    return t('console.permission.rule.tool', { ferramenta: piece(toolName) });
  }
  return t('console.permission.rule.other', {
    regra: toSafeLabel(sessionRuleText(toolName, ruleContent), MAX_EXACT),
  });
}

/**
 * Words from the v1.4 `scope`, with `target` (or, when the host left it out, what `ruleContent` says). `null` when the
 * scope is unknown or there is nothing to name: the derived words are used then.
 */
function scopedRule(rule: OfferedSessionRule): string | null {
  const { scope, ruleContent } = rule;
  const target = filled(rule.target) ? rule.target : undefined;
  switch (scope) {
    case 'command': {
      const command = target ?? ruleContent;
      return filled(command)
        ? t('console.permission.rule.command', { comando: piece(command) })
        : null;
    }
    case 'domain': {
      const domain = target ?? /^domain:(.+)$/.exec(ruleContent ?? '')?.[1];
      return filled(domain)
        ? t('console.permission.rule.fetch-domain', { dominio: piece(domain) })
        : null;
    }
    case 'read_file': {
      const file = target ?? (filled(ruleContent) ? displayPath(ruleContent) : undefined);
      return filled(file)
        ? t('console.permission.rule.read-file', { caminho: pathPiece(file) })
        : null;
    }
    case 'read_folder': {
      const folder =
        target ??
        (filled(ruleContent) ? displayPath(folderOf(ruleContent) ?? ruleContent) : undefined);
      return filled(folder)
        ? t('console.permission.rule.read-folder', { caminho: pathPiece(folder) })
        : null;
    }
    default:
      return null;
  }
}

/** "ler arquivos em C:\Users\voce\notas", "rodar o comando npm run build", "abrir páginas de example.com"... */
export function readableRule(rule: OfferedSessionRule): string {
  return scopedRule(rule) ?? derivedRule(rule);
}

/** The rule "Aprovar para esta sessão" would apply, or `null` when the host offers none for this request. */
export function sessionRuleOf(interaction: PendingInteraction): SessionRuleView | null {
  const rule = interaction.sessionRule as OfferedSessionRule | undefined;
  if (rule === undefined) return null;
  return {
    readable: readableRule(rule),
    exact: toSafeLabel(sessionRuleText(rule.toolName, rule.ruleContent), MAX_EXACT),
  };
}
