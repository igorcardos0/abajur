// `canUseTool` of a hosted session (SR-077, SR-093, SR-095, REC-10, REC-13). Every permission request and every
// `AskUserQuestion` becomes an `interaction` card with a correlation id; the answer comes back through the port and
// must name the pending `requestId` with the same `toolUseId` and `inputSha256`. The original input never leaves
// this module: the card carries a masked copy, and what goes back to the SDK is always the original (plus the
// answers, for a question), never anything the renderer sent.
//
// Outcomes: answered (allow / question answered), denied (user said no), expired (timeout, default 30 min),
// aborted (the SDK aborted the request: interrupt, turn ended), session_closed (stop / end of the session). Every
// non-answer is a `deny` with a fixed message. Timers and abort listeners are always released.
//
// Errors of `answer_*` (codes of the contract catalog):
//   REQUEST_NOT_FOUND        unknown requestId
//   REQUEST_ALREADY_ANSWERED the request was answered/denied already (single use)
//   REQUEST_EXPIRED          the request expired, was aborted or closed with the session
//   INPUT_HASH_MISMATCH      toolUseId or inputSha256 differ (the request stays pending)
//   CONFLICT                 wrong kind of answer, or allow_session without a session rule
//   VALIDATION_FAILED        answers that name a question the card does not have
import type {
  CanUseTool,
  PermissionResult,
  PermissionRuleValue,
  PermissionUpdate,
} from '@anthropic-ai/claude-agent-sdk';
import {
  AGENT_ID_PATTERN,
  InteractionRequestIdSchema,
  isJsonObject,
  problem,
  TOOL_USE_ID_PATTERN,
  toSafeJson,
  type JsonObject,
  type JsonValue,
  type Problem,
  type Result,
  type SessionRuleScope,
} from '@escritorio/contracts';
import { redactEvent, redactText } from '@escritorio/core/redact';

import { buildCommandSessionRule } from '../command-rules.ts';
import { buildEditSessionRule, type EditRuleContext } from '../edit-rules.ts';
import type { Logger } from '../logger.ts';
import type {
  AnswerPermissionCommand,
  AnswerQuestionCommand,
  InteractionMessage,
  InteractionResolvedMessage,
} from '../protocol.ts';
import { buildReadSessionRule, type ReadRuleContext } from '../read-rules.ts';
import { canonicalJson, sha256Hex } from './canonical.ts';
import { ptBrDecisionReason, ptBrTitle } from './reason-ptbr.ts';

export const DEFAULT_INTERACTION_TIMEOUT_MS = 30 * 60 * 1000;
export const ASK_USER_QUESTION = 'AskUserQuestion';

/** Fixed texts the model sees on a deny: never content, never ids. */
export const DENY_MESSAGES = {
  user: 'O usuário negou esta ação.',
  expired: 'Sem resposta do usuário a tempo; a ação foi negada.',
  aborted: 'O pedido foi cancelado; a ação foi negada.',
  sessionClosed: 'A sessão foi encerrada; a ação foi negada.',
  invalid: 'Pedido de permissão inválido; a ação foi negada.',
} as const;

export type InteractionOutcome = InteractionResolvedMessage['resolved']['outcome'];
type PendingInteraction = InteractionMessage['interaction'];
type Kind = PendingInteraction['kind'];
type ShownQuestion = NonNullable<PendingInteraction['questions']>[number];
type ShownOption = ShownQuestion['options'][number];

export interface PermissionRequestInfo {
  readonly session_id: string;
  readonly toolName: string;
  readonly input: JsonObject;
  readonly toolUseID: string;
  readonly requestId: string;
  readonly agentID: string | null;
}

export interface InteractionBrokerDeps {
  readonly now: () => number;
  /** Fallback `requestId` when the SDK gives none (or one that is not a UUID / already pending). */
  readonly randomUUID: () => string;
  readonly timeoutMs: number;
  /** Claude Code session id, `null` before `system/init`. */
  readonly sessionId: () => string | null;
  /** Waits (bounded) for the session id; resolves `null` if it never comes or `signal` aborts. */
  readonly waitForSessionId: (signal: AbortSignal) => Promise<string | null>;
  /** Sends a card / resolution; `false` when the message could not be sent (it failed the protocol schema). */
  readonly emit: (message: InteractionMessage | InteractionResolvedMessage) => boolean;
  /** A request became a card (the host turns it into a normalized `permission_request` / `question` event). */
  readonly onRequest?: (request: PermissionRequestInfo) => void;
  /** Number of pending cards changed. */
  readonly onPendingChange?: (count: number) => void;
  /**
   * Context of the read rules of "aprovar para a sessão" (environment of the host, path probe). Without it, a read
   * (`Read`/`Glob`/`Grep`) gets no session rule.
   */
  readonly readRules?: ReadRuleContext;
  /**
   * Context of the folder rule of a file edit (USO-05: environment of the host and the session folder). Without it, a
   * `Write`/`Edit` gets no session rule.
   */
  readonly editRules?: EditRuleContext;
  /**
   * USO-09: the tool gate of the session (pause / stop of an agent). Awaited before a card is built: a paused agent's
   * request waits for the resume, a stopped agent's request is denied with the fixed stop text.
   */
  readonly gate?: (agentId: string | null, signal: AbortSignal) => Promise<'continue' | 'deny'>;
  readonly log: Logger;
}

export interface InteractionBroker {
  readonly canUseTool: CanUseTool;
  answerQuestion(cmd: AnswerQuestionCommand): Result<{ outcome: 'answered' }>;
  answerPermission(cmd: AnswerPermissionCommand): Result<{ outcome: 'applied' }>;
  /** Denies every pending request with `outcome` and refuses new ones. Returns how many were pending. */
  close(outcome: Extract<InteractionOutcome, 'session_closed'>): number;
  /**
   * USO-09: denies the pending requests of ONE agent (`null` = the main thread) with the fixed stop text; the others
   * stay. Returns how many were denied.
   */
  denyAgent(agentId: string | null): number;
  readonly pendingCount: number;
}

interface Pending {
  readonly requestId: string;
  readonly toolUseId: string;
  readonly sessionId: string;
  readonly agentId: string | null;
  readonly kind: Kind;
  readonly inputSha256: string;
  /** Safe copy of the SDK input; returned as `updatedInput`. Never sent anywhere. */
  readonly original: JsonObject;
  /** Displayed question text -> original question text (keys of `answers`). */
  readonly questionKeys: ReadonlyMap<string, string>;
  /** Rule applied by `allow_session` (unmasked); `undefined` when the card offers none. */
  readonly rule: PermissionRuleValue | undefined;
  readonly createdAt: number;
  settle(result: PermissionResult, outcome: InteractionOutcome): void;
}

/** Remembered outcomes of finished requests (single use, FIFO). */
const MAX_FINISHED = 2_000;
const MAX_TOOL_NAME = 256;
const MAX_TITLE = 500;
const MAX_REASON = 1_000;
const MAX_RULE_CONTENT = 4_096;
const QUESTION_LIMITS = {
  question: 2_000,
  header: 100,
  label: 200,
  description: 2_000,
  preview: 65_536,
};
/** Fixed deny text of a stopped agent (SR-038 wording, the same the control channel gives external sessions). */
export const STOPPED_BY_USER =
  'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.';

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}

function maskedText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  return cut(redactText(cut(value, max * 4)), max);
}

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) < 0x20) return true;
  return false;
}

/** "Aprovar para a sessão" offered by a card: the rule and what it covers (`sessionRule.scope`, contract v1.4). */
export interface SessionRuleOffer {
  /** The rule `allow_session` applies (unmasked). */
  readonly rule: PermissionRuleValue;
  readonly scope: SessionRuleScope;
  /** What it covers, for the card: the command, the domain or the Windows path (masked before it is shown). */
  readonly target: string;
}

/**
 * Rule for "aprovar para a sessão", built by the host from the request itself (never from `suggestions`, SR-093),
 * whether or not the SDK sent any:
 * - Bash / PowerShell (USO-05, USO-05-CORR, USO-05-CORR-2): the EXACT command (command-rules.ts), and only for a reader
 *   on a closed allowlist whose every option is on that program's own option allowlist (default-deny: no prefix rules,
 *   and nothing for `git`, a runner, an interpreter, an unknown option, a compound command or a shell metacharacter);
 * - WebFetch: `domain:<host>` of an http(s) URL;
 * - Read / Glob / Grep (with `read`): reading only, the exact file or the folder asked (read-rules.ts);
 * - Write / Edit / MultiEdit / NotebookEdit (with `edit`, USO-05): `Edit(<session folder>/**)` when the call writes
 *   inside the session folder and not in a place the CLI protects (edit-rules.ts); never outside the folder;
 * - anything else: no rule (the card offers only "allow once" / "deny").
 */
export function buildSessionRule(
  toolName: string,
  input: JsonObject,
  read?: ReadRuleContext,
  edit?: EditRuleContext,
): SessionRuleOffer | undefined {
  if (toolName === 'Bash' || toolName === 'PowerShell') {
    const offer = buildCommandSessionRule(toolName, input.command);
    if (offer === undefined || hasControl(offer.target)) return undefined;
    if ((offer.rule.ruleContent ?? '').length > MAX_RULE_CONTENT) return undefined;
    return offer;
  }
  if (edit !== undefined) {
    const offer = buildEditSessionRule(toolName, input, edit);
    if (offer !== undefined) return offer;
  }
  if (toolName === 'WebFetch') {
    const url = input.url;
    if (typeof url !== 'string') return undefined;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
      if (parsed.hostname.length === 0 || parsed.hostname.includes('*')) return undefined;
      return {
        rule: { toolName, ruleContent: `domain:${parsed.hostname}` },
        scope: 'domain',
        target: parsed.hostname,
      };
    } catch {
      return undefined;
    }
  }
  return read === undefined ? undefined : buildReadSessionRule(toolName, input, read);
}

interface ParsedQuestions {
  readonly questions: ShownQuestion[];
  readonly keys: Map<string, string>;
}

/** `AskUserQuestion` questions for display (masked, within the contract limits) and the key map for answers. */
function parseQuestions(raw: JsonValue | undefined): ParsedQuestions | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) return undefined;
  const questions: ShownQuestion[] = [];
  const keys = new Map<string, string>();
  for (const q of raw) {
    if (!isJsonObject(q)) return undefined;
    const { question, header, multiSelect, options } = q;
    if (typeof question !== 'string' || question.length === 0) return undefined;
    if (typeof header !== 'string' || typeof multiSelect !== 'boolean') return undefined;
    if (!Array.isArray(options) || options.length > 4) return undefined;
    const shownQuestion = maskedText(question, QUESTION_LIMITS.question) ?? '';
    if (shownQuestion.length === 0 || keys.has(shownQuestion)) return undefined;
    keys.set(shownQuestion, question);
    const shownOptions: ShownOption[] = [];
    for (const option of options) {
      if (!isJsonObject(option)) return undefined;
      const { label, description, preview } = option;
      if (typeof label !== 'string' || typeof description !== 'string') return undefined;
      const shown: ShownOption = {
        label: maskedText(label, QUESTION_LIMITS.label) ?? '',
        description: maskedText(description, QUESTION_LIMITS.description) ?? '',
      };
      if (typeof preview === 'string') {
        shown.preview = maskedText(preview, QUESTION_LIMITS.preview) ?? '';
      }
      shownOptions.push(shown);
    }
    questions.push({
      question: shownQuestion,
      header: maskedText(header, QUESTION_LIMITS.header) ?? '',
      multiSelect,
      options: shownOptions,
    });
  }
  return { questions, keys };
}

/** Masked copy of the input for the card (SR-077: its hash binds the answer to the ORIGINAL, not to this copy). */
function displayInput(original: JsonObject): JsonObject {
  const masked = redactEvent(original);
  const safe = toSafeJson(masked);
  return safe.ok && isJsonObject(safe.value) ? safe.value : { redacted: true };
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function deny(message: string): PermissionResult {
  return { behavior: 'deny', message };
}

export function createInteractionBroker(deps: InteractionBrokerDeps): InteractionBroker {
  const pending = new Map<string, Pending>();
  const finished = new Map<string, InteractionOutcome>();
  let closed = false;
  const isClosed = (): boolean => closed;

  const remember = (requestId: string, outcome: InteractionOutcome): void => {
    finished.set(requestId, outcome);
    while (finished.size > MAX_FINISHED) {
      const oldest = finished.keys().next();
      if (oldest.done === true) break;
      finished.delete(oldest.value);
    }
  };

  const pendingChanged = (): void => {
    try {
      deps.onPendingChange?.(pending.size);
    } catch {
      // A failing listener must not break the broker.
    }
  };

  const pickRequestId = (raw: unknown): string => {
    if (
      typeof raw === 'string' &&
      InteractionRequestIdSchema.safeParse(raw).success &&
      !pending.has(raw) &&
      !finished.has(raw)
    ) {
      return raw;
    }
    let id = deps.randomUUID();
    while (pending.has(id) || finished.has(id)) id = deps.randomUUID();
    return id;
  };

  const canUseTool: CanUseTool = async (toolName, input, options) => {
    const signal = options.signal;
    if (closed) return deny(DENY_MESSAGES.sessionClosed);
    if (signal.aborted) return deny(DENY_MESSAGES.aborted);

    const toolUseId = options.toolUseID;
    if (
      typeof toolUseId !== 'string' ||
      !TOOL_USE_ID_PATTERN.test(toolUseId) ||
      typeof toolName !== 'string' ||
      toolName.length === 0 ||
      toolName.length > MAX_TOOL_NAME
    ) {
      deps.log.warn('interaction_invalid', { code: 'BAD_IDS' });
      return deny(DENY_MESSAGES.invalid);
    }
    const safe = toSafeJson(input);
    if (!safe.ok || !isJsonObject(safe.value)) {
      deps.log.warn('interaction_invalid', { toolUseId, code: 'INPUT_NOT_JSON' });
      return deny(DENY_MESSAGES.invalid);
    }
    const original = safe.value;
    const canonical = canonicalJson(original);
    if (canonical === undefined) {
      deps.log.warn('interaction_invalid', { toolUseId, code: 'INPUT_NOT_JSON' });
      return deny(DENY_MESSAGES.invalid);
    }
    const inputSha256 = sha256Hex(canonical);

    const sessionId = deps.sessionId() ?? (await deps.waitForSessionId(signal));
    // Re-read after the await (the session may have closed or the SDK aborted meanwhile).
    if (isClosed()) return deny(DENY_MESSAGES.sessionClosed);
    if (isAborted(signal)) return deny(DENY_MESSAGES.aborted);
    if (sessionId === null) {
      deps.log.warn('interaction_invalid', { toolUseId, code: 'NO_SESSION_ID' });
      return deny(DENY_MESSAGES.invalid);
    }

    const kind: Kind = toolName === ASK_USER_QUESTION ? 'question' : 'permission';
    let questions: ParsedQuestions | undefined;
    if (kind === 'question') {
      questions = parseQuestions(original.questions);
      if (questions === undefined) {
        deps.log.warn('interaction_invalid', { toolUseId, kind, code: 'BAD_QUESTIONS' });
        return deny(DENY_MESSAGES.invalid);
      }
    }
    const agentId =
      typeof options.agentID === 'string' && AGENT_ID_PATTERN.test(options.agentID)
        ? options.agentID
        : null;
    // USO-09: a paused agent waits here (the SDK PreToolUse hook holds it first; this covers a call that skipped it),
    // a stopped one is denied with the fixed stop text.
    if (deps.gate !== undefined) {
      const verdict = await deps.gate(agentId, signal);
      if (isClosed()) return deny(DENY_MESSAGES.sessionClosed);
      if (isAborted(signal)) return deny(DENY_MESSAGES.aborted);
      if (verdict === 'deny') return deny(STOPPED_BY_USER);
    }
    const requestId = pickRequestId(options.requestId);
    const offer =
      kind === 'permission' && options.suppressAlwaysAllowRule !== true
        ? buildSessionRule(toolName, original, deps.readRules, deps.editRules)
        : undefined;
    const rule = offer?.rule;
    const createdAt = deps.now();
    const timeoutMs = Math.max(1, Math.min(deps.timeoutMs, 2_147_483_647));

    const card: PendingInteraction = {
      requestId,
      toolUseId,
      sessionId,
      agentId,
      kind,
      toolName,
      input: displayInput(original),
      inputSha256,
      createdAt: iso(createdAt),
      expiresAt: iso(createdAt + timeoutMs),
    };
    if (questions !== undefined) card.questions = questions.questions;
    // R29: the CLI writes the title and the reason in English; the card shows them in PT-BR.
    const title = ptBrTitle(maskedText(options.title, MAX_TITLE), toolName);
    if (title !== undefined) card.title = title;
    const reason = ptBrDecisionReason(maskedText(options.decisionReason, MAX_REASON), toolName);
    if (reason !== undefined) card.decisionReason = reason;
    if (offer !== undefined) {
      // Present = the card offers "aprovar para a sessão" (the renderer shows the button only then, v1.4).
      const shownContent =
        offer.rule.ruleContent === undefined
          ? undefined
          : maskedText(offer.rule.ruleContent, MAX_RULE_CONTENT);
      const shownTarget = maskedText(offer.target, MAX_RULE_CONTENT);
      card.sessionRule = {
        toolName: offer.rule.toolName,
        ...(shownContent === undefined ? {} : { ruleContent: shownContent }),
        scope: offer.scope,
        ...(shownTarget === undefined ? {} : { target: shownTarget }),
      };
    }

    return new Promise<PermissionResult>((resolve) => {
      let done = false;
      const onAbort = (): void => {
        entry.settle(deny(DENY_MESSAGES.aborted), 'aborted');
      };
      const timer = setTimeout(() => {
        entry.settle(deny(DENY_MESSAGES.expired), 'expired');
      }, timeoutMs);
      const entry: Pending = {
        requestId,
        toolUseId,
        sessionId,
        agentId,
        kind,
        inputSha256,
        original,
        questionKeys: questions?.keys ?? new Map(),
        rule,
        createdAt,
        settle(result, outcome) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          pending.delete(requestId);
          remember(requestId, outcome);
          deps.emit({
            v: 1,
            type: 'interaction_resolved',
            resolved: { requestId, sessionId, outcome },
          });
          deps.log.info('interaction_resolved', {
            requestId,
            toolUseId,
            kind,
            state: outcome,
            durationMs: Math.max(0, deps.now() - createdAt),
          });
          pendingChanged();
          resolve(result);
        },
      };
      pending.set(requestId, entry);
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        deps.onRequest?.({
          session_id: sessionId,
          toolName,
          input: original,
          toolUseID: toolUseId,
          requestId,
          agentID: agentId,
        });
      } catch {
        // The event is best effort; the card is what matters.
      }
      if (!deps.emit({ v: 1, type: 'interaction', interaction: card })) {
        // The card could not be shown: nobody can answer it.
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        pending.delete(requestId);
        remember(requestId, 'denied');
        deps.log.warn('interaction_invalid', { requestId, toolUseId, kind, code: 'CARD_REJECTED' });
        resolve(deny(DENY_MESSAGES.invalid));
        return;
      }
      deps.log.info('interaction_requested', { requestId, toolUseId, kind });
      pendingChanged();
    });
  };

  /** The pending request an answer names, or why it cannot be answered. */
  const lookup = (
    cmd: { requestId: string; toolUseId: string; inputSha256: string },
    kind: Kind,
  ): Pending | Problem => {
    const entry = pending.get(cmd.requestId);
    if (entry === undefined) {
      const outcome = finished.get(cmd.requestId);
      if (outcome === 'answered' || outcome === 'denied')
        return problem('REQUEST_ALREADY_ANSWERED');
      if (outcome !== undefined) return problem('REQUEST_EXPIRED');
      return problem('REQUEST_NOT_FOUND');
    }
    if (entry.toolUseId !== cmd.toolUseId || entry.inputSha256 !== cmd.inputSha256) {
      deps.log.warn('interaction_answer_mismatch', { requestId: cmd.requestId, kind });
      return problem('INPUT_HASH_MISMATCH');
    }
    if (entry.kind !== kind) {
      return problem('CONFLICT', {
        detail:
          kind === 'question'
            ? 'Este pedido é de permissão, não uma pergunta.'
            : 'Este pedido é uma pergunta, não um pedido de permissão.',
      });
    }
    return entry;
  };

  const answerQuestion = (cmd: AnswerQuestionCommand): Result<{ outcome: 'answered' }> => {
    const entry = lookup(cmd, 'question');
    if ('code' in entry) return { ok: false, error: entry };
    const answers: Record<string, string> = {};
    for (const [shown, value] of Object.entries(cmd.answers)) {
      const key = entry.questionKeys.get(shown);
      if (key === undefined) {
        return {
          ok: false,
          error: problem('VALIDATION_FAILED', {
            detail: 'A resposta cita uma pergunta que não está no cartão.',
            errors: [
              { path: 'answers', code: 'UNKNOWN_QUESTION', message: 'Pergunta desconhecida.' },
            ],
          }),
        };
      }
      answers[key] = value;
    }
    const updatedInput: Record<string, unknown> = { ...entry.original, answers };
    if (cmd.annotations !== undefined) {
      const annotations: Record<string, unknown> = {};
      for (const [shown, note] of Object.entries(cmd.annotations)) {
        const key = entry.questionKeys.get(shown);
        if (key !== undefined) annotations[key] = { ...note };
      }
      if (Object.keys(annotations).length > 0) updatedInput.annotations = annotations;
    }
    entry.settle({ behavior: 'allow', updatedInput }, 'answered');
    return { ok: true, data: { outcome: 'answered' } };
  };

  const answerPermission = (cmd: AnswerPermissionCommand): Result<{ outcome: 'applied' }> => {
    const entry = lookup(cmd, 'permission');
    if ('code' in entry) return { ok: false, error: entry };
    switch (cmd.decision) {
      case 'deny':
        entry.settle(deny(cmd.message ?? DENY_MESSAGES.user), 'denied');
        break;
      case 'allow_once':
        entry.settle({ behavior: 'allow', updatedInput: { ...entry.original } }, 'answered');
        break;
      case 'allow_session': {
        // The schema already demands the main's confirmation; repeat it here (defence in depth, REC-13).
        if (cmd.sessionRuleConfirmedByMain !== true) {
          return {
            ok: false,
            error: problem('VALIDATION_FAILED', {
              errors: [
                {
                  path: 'sessionRuleConfirmedByMain',
                  code: 'REQUIRED',
                  message: 'Exige a confirmação nativa do aplicativo.',
                },
              ],
            }),
          };
        }
        if (entry.rule === undefined) {
          return {
            ok: false,
            error: problem('CONFLICT', {
              detail: 'Este pedido não oferece aprovação para a sessão.',
            }),
          };
        }
        // Only this update, only for this session: never `suggestions`, never a settings file (SR-093).
        const update: PermissionUpdate = {
          type: 'addRules',
          rules: [{ ...entry.rule }],
          behavior: 'allow',
          destination: 'session',
        };
        entry.settle(
          { behavior: 'allow', updatedInput: { ...entry.original }, updatedPermissions: [update] },
          'answered',
        );
        break;
      }
    }
    return { ok: true, data: { outcome: 'applied' } };
  };

  return {
    canUseTool,
    answerQuestion,
    answerPermission,
    close(outcome) {
      closed = true;
      const all = [...pending.values()];
      for (const entry of all) entry.settle(deny(DENY_MESSAGES.sessionClosed), outcome);
      return all.length;
    },
    denyAgent(agentId) {
      const mine = [...pending.values()].filter((entry) => entry.agentId === agentId);
      for (const entry of mine) entry.settle(deny(STOPPED_BY_USER), 'denied');
      return mine.length;
    },
    get pendingCount() {
      return pending.size;
    },
  };
}
