// Pure parts of the console cards: which card a pending request is, the fixed title of a permission card (built by the app from
// the STRUCTURAL tool name, never from content), the pieces of a tool input to show, and the answers of a question form.
import {
  codePointLength,
  type IpcOutput,
  type JsonObject,
  type JsonValue,
} from '@escritorio/contracts';

import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';

export type PendingInteraction = IpcOutput<'listPendingInteractions'>['items'][number];
export type Question = NonNullable<PendingInteraction['questions']>[number];

/** ExitPlanMode reaches the app as a permission request of that tool (gap L-11, confirmed by the adapter). */
export const PLAN_TOOL = 'ExitPlanMode';

export type CardKind = 'question' | 'plan' | 'permission';

export function cardKindOf(interaction: PendingInteraction): CardKind {
  if (interaction.kind === 'question') return 'question';
  return interaction.toolName === PLAN_TOOL ? 'plan' : 'permission';
}

export type Resolution =
  | { readonly kind: 'answered'; readonly atMs: number; readonly summary: readonly string[] }
  | { readonly kind: 'allow-once'; readonly atMs: number }
  | { readonly kind: 'allow-session'; readonly atMs: number; readonly rule: string | null }
  | { readonly kind: 'deny'; readonly atMs: number }
  | { readonly kind: 'plan-approved'; readonly atMs: number }
  | { readonly kind: 'plan-changes'; readonly atMs: number }
  | { readonly kind: 'expired'; readonly atMs: number }
  | { readonly kind: 'aborted'; readonly atMs: number }
  | { readonly kind: 'session-closed'; readonly atMs: number }
  | { readonly kind: 'already-answered'; readonly atMs: number };

export interface ThreadInteraction {
  readonly interaction: PendingInteraction;
  readonly resolution: Resolution | null;
  /** Epoch ms the request showed up in this window (order in the conversation). */
  readonly arrivedAtMs: number;
  /** Restarts the approval guard of the card (`INPUT_HASH_MISMATCH`, `CARD_TOO_RECENT`). */
  readonly epoch: number;
  /** The input changed after the card appeared: the card says so (`console.permission.changed`). */
  readonly changed: boolean;
  /**
   * USO-13: rebuilt from the timeline after the app was reopened (history-model.ts). Never offered for an answer: without a
   * resolution it ends as expired (or as "a sessão terminou" when the session is over); a real request replaces it.
   */
  readonly historic?: boolean;
}

// ------------------------------------------------------------------------------------------ permission title

/** "O Bash quer rodar um comando", "O conector github quer usar create_issue"... Fixed texts, structural names only. */
export function permissionTitle(toolName: string): string {
  const tool = toSafeLabel(toolName, 40);
  switch (toolName) {
    case 'Bash':
    case 'PowerShell':
      return t('console.permission.title.command', { ferramenta: tool });
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return t('console.permission.title.edit', { ferramenta: tool });
    case 'Write':
      return t('console.permission.title.write');
    case 'WebFetch':
      return t('console.permission.title.fetch');
    case 'WebSearch':
      return t('console.permission.title.search');
    default: {
      const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(toolName);
      if (mcp?.[1] !== undefined && mcp[2] !== undefined) {
        return t('console.permission.title.mcp', {
          servidor: toSafeLabel(mcp[1], 40),
          ferramenta: toSafeLabel(mcp[2], 40),
        });
      }
      return t('console.permission.title.other', { ferramenta: tool });
    }
  }
}

// ----------------------------------------------------------------------------------------- tool input pieces

function text(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

export type PermissionBody =
  | { readonly kind: 'command'; readonly command: string }
  | { readonly kind: 'edit'; readonly path: string | null; readonly diff: string }
  | { readonly kind: 'write'; readonly path: string | null; readonly content: string }
  | { readonly kind: 'url'; readonly url: string; readonly domain: string | null }
  | { readonly kind: 'search'; readonly query: string }
  | { readonly kind: 'json'; readonly json: string };

/** Lines prefixed with the sign, so a removal or an addition reads without colour (docs/design/ux/console-sessao.md section 9.1). */
export function diffText(removed: string, added: string): string {
  const lines = (value: string, sign: '-' | '+') =>
    value === '' ? [] : value.split('\n').map((line) => `${sign} ${line}`);
  return [...lines(removed, '-'), ...lines(added, '+')].join('\n');
}

function domainOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

export function permissionBody(toolName: string, input: JsonObject): PermissionBody {
  switch (toolName) {
    case 'Bash':
    case 'PowerShell': {
      const command = text(input.command);
      if (command !== null) return { kind: 'command', command };
      break;
    }
    case 'Edit':
    case 'NotebookEdit': {
      const removed = text(input.old_string) ?? text(input.old_source) ?? '';
      const added = text(input.new_string) ?? text(input.new_source) ?? '';
      return {
        kind: 'edit',
        path: text(input.file_path) ?? text(input.notebook_path),
        diff: diffText(removed, added),
      };
    }
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? input.edits : [];
      const parts = edits.map((edit) =>
        typeof edit === 'object' && edit !== null && !Array.isArray(edit)
          ? diffText(text(edit.old_string) ?? '', text(edit.new_string) ?? '')
          : '',
      );
      return { kind: 'edit', path: text(input.file_path), diff: parts.join('\n\n') };
    }
    case 'Write': {
      const content = text(input.content);
      if (content !== null) return { kind: 'write', path: text(input.file_path), content };
      break;
    }
    case 'WebFetch': {
      const url = text(input.url);
      if (url !== null) return { kind: 'url', url, domain: domainOf(url) };
      break;
    }
    case 'WebSearch': {
      const query = text(input.query);
      if (query !== null) return { kind: 'search', query };
      break;
    }
    default:
      break;
  }
  return { kind: 'json', json: JSON.stringify(input, null, 2) };
}

export function planOf(input: JsonObject): string {
  return text(input.plan) ?? '';
}

// ------------------------------------------------------------------------------------------ question answers

export interface QuestionDraft {
  /** Labels of the options chosen (one for a single choice, several for a multiple one). */
  readonly selected: readonly string[];
  /** "Outro" chosen. */
  readonly other: boolean;
  readonly otherText: string;
  readonly notes: string;
}

export const EMPTY_DRAFT: QuestionDraft = { selected: [], other: false, otherText: '', notes: '' };

export const MAX_ANSWER_CHARS = 4_096;
export const MAX_NOTES_CHARS = 4_096;

/** The answer the SDK expects for one question: the label, or the labels separated by commas (the "Outro" text last). */
export function answerOf(draft: QuestionDraft): string {
  const parts = [...draft.selected, ...(draft.other ? [draft.otherText.trim()] : [])];
  return parts.join(', ');
}

/** R29: an option marked as the recommendation by the agent ("(Recommended)", "(Recomendado)", "(Recomendada)"). */
const RECOMMENDED = /\((recommended|recomendad[oa])\)/i;

/**
 * R29 ("Aceitar recomendadas"): each question answered with its recommended option(s), the first option when none is
 * marked (the AskUserQuestion rule: the first is the recommendation). Same text format as an answer chosen by hand.
 */
export function recommendedAnswers(questions: readonly Question[]): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const question of questions) {
    const marked = question.options.filter((o) => RECOMMENDED.test(o.label)).map((o) => o.label);
    const first = question.options[0]?.label;
    const chosen =
      marked.length > 0
        ? question.multiSelect
          ? marked
          : marked.slice(0, 1)
        : first === undefined
          ? []
          : [first];
    answers[question.question] = chosen.join(', ');
  }
  return answers;
}

/** R29 ("Deixar o agente decidir"): the same free text for every question. */
export function delegatedAnswers(
  questions: readonly Question[],
  text: string,
): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const question of questions) answers[question.question] = text;
  return answers;
}

export type DraftProblem = 'empty' | 'other-empty' | 'too-long' | null;

export function draftProblem(draft: QuestionDraft): DraftProblem {
  if (draft.other && draft.otherText.trim() === '') return 'other-empty';
  if (draft.selected.length === 0 && !draft.other) return 'empty';
  return codePointLength(answerOf(draft)) > MAX_ANSWER_CHARS ? 'too-long' : null;
}

export function formComplete(
  questions: readonly Question[],
  drafts: readonly QuestionDraft[],
): boolean {
  return (
    questions.length > 0 &&
    questions.every((_, index) => draftProblem(drafts[index] ?? EMPTY_DRAFT) === null) &&
    drafts.every((draft) => codePointLength(draft.notes) <= MAX_NOTES_CHARS)
  );
}

export function buildAnswers(
  questions: readonly Question[],
  drafts: readonly QuestionDraft[],
): {
  readonly answers: Record<string, string>;
  readonly annotations: Record<string, { notes: string }>;
} {
  const answers: Record<string, string> = {};
  const annotations: Record<string, { notes: string }> = {};
  questions.forEach((question, index) => {
    const draft = drafts[index] ?? EMPTY_DRAFT;
    answers[question.question] = answerOf(draft);
    if (draft.notes.trim() !== '') annotations[question.question] = { notes: draft.notes.trim() };
  });
  return { answers, annotations };
}
