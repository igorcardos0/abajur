// Scripted Agent SDK for the E2E (QA-211, P-311). Bundled with the host, but reachable ONLY when the main approved it
// for this process: the `attach` message carries `testSdk.scriptPath`, which the main sends only when the app is not
// packaged and the test window is hidden (`resolveTestSessionHost`, src/main/env.ts). See entry.ts and README.md.
//
// It reproduces the slice of the SDK 0.3.310 the host depends on (the same as worker/test-fakes.ts, which is test-only
// and not bundled): it pulls the streaming input eagerly, emits `system/init`, assistant messages (text and
// `tool_use`), `user` tool results and `result`; calls `canUseTool` for `AskUserQuestion`, `ExitPlanMode` and any
// other tool, and waits for the decision; applies a session rule returned by "aprovar para a sessão" (rule C1: the
// same call is not asked again: an exact command, a command prefix `x:*`, a `Read` rule, an `Edit(<pasta>/**)` rule
// except for the places the CLI keeps protected) and the `Read(...)` rules of `options.allowedTools` (the team folders:
// a covered Read/Glob/Grep is not asked); calls the `PreToolUse` hooks of `options.hooks` before every tool (USO-09:
// the host's tool gate holds or denies a paused/stopped agent there); answers `interrupt()` with a receipt (with
// `cancel_queued` it drops what it had not started); applies `setPermissionMode` (the next `system/init` reports it);
// ends its stream when the input ends (the CLI exits on stdin EOF), on `close()` and on the abort signal.
//
// It NEVER runs a tool: an approved `Bash` only produces a tool result saying so. The script file is read by the host
// process, read-only, at most 256 KiB, UTF-8 JSON, validated with a strict schema; any problem makes `query()` throw a
// generic error (no path, no content), which the host turns into its generic "could not start" problem.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { randomUUID as nodeRandomUUID } from 'node:crypto';

import type {
  CanUseTool,
  Options,
  PermissionResult,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { SESSION_ID_PATTERN, TOOL_NAME_PATTERN } from '@escritorio/contracts';
import { z } from 'zod';

import { commandRuleCovers } from '../command-rules.ts';
import { EDIT_RULE_TOOL, editPathOf, editRuleCovers } from '../edit-rules.ts';
import { TestSdkAttachSchema } from '../protocol.ts';
import { READ_RULE_TOOL, readPathOf, readRuleContentOf, readRuleCovers } from '../read-rules.ts';
import { CANCEL_QUEUED_CAPABILITY, type QueryFn, type QueryLike } from './sdk-adapter.ts';

// ------------------------------------------------------------------------------------------ format

export const TEST_SDK_SCRIPT_VERSION = 1;
export const MAX_SCRIPT_BYTES = 256 * 1024;
export const MAX_SCRIPT_STEPS = 200;
/** How many times a denied plan with `ifDenied: "repeat"` is proposed again. */
export const MAX_PLAN_REPEATS = 5;
export const MAX_PAUSE_STEP_MS = 10_000;
/** Version string the scripted CLI reports in `system/init` (shows up as `cliVersion`). */
export const SCRIPTED_CLI_VERSION = 'roteiro-1';
export const SCRIPTED_DEFAULT_MODEL = 'claude-roteiro-de-teste';

const ScriptText = z.string().min(1).max(8_000);
/** Room for the `_r<n>` suffix of a repeated plan within the 128 characters of TOOL_USE_ID_PATTERN. */
const ScriptToolUseId = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const ModelSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,127}$/);
const ToolNameSchema = z.string().regex(TOOL_NAME_PATTERN);
/** Flat tool input (Bash `command`/`description`, Write `file_path`/`content`, WebFetch `url`...). */
const InputKey = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)
  .refine((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype');
const InputValue = z.union([z.string().max(8_000), z.number(), z.boolean(), z.null()]);
const ToolInputSchema = z
  .record(InputKey, InputValue)
  .refine((o) => Object.keys(o).length <= 32, { message: 'too many fields' });

const after = {
  /** Assistant text after an approval / answer. */
  afterAllow: ScriptText.optional(),
  /** Assistant text after a deny (user, expiry, interrupt or end of the session). */
  afterDeny: ScriptText.optional(),
};

const QuestionSchema = z.strictObject({
  question: z.string().min(1).max(2_000),
  header: z.string().min(1).max(100),
  multiSelect: z.boolean().default(false),
  options: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(200),
        description: z.string().max(2_000),
        preview: z.string().max(65_536).optional(),
      }),
    )
    .min(2)
    .max(4),
});

export const ScriptStepSchema = z.discriminatedUnion('type', [
  /** `system/init` (the session id becomes known; `started` goes to the main). */
  z.strictObject({
    type: z.literal('init'),
    model: ModelSchema.optional(),
    tools: z.array(ToolNameSchema).max(64).optional(),
  }),
  /** Waits for the next user message of the streaming input (the first one is the initial prompt). */
  z.strictObject({ type: z.literal('wait_input') }),
  /** An assistant message with text (the TechLead speaking). */
  z.strictObject({ type: z.literal('text'), text: ScriptText }),
  /** `AskUserQuestion` through `canUseTool`; waits for the answer. */
  z.strictObject({
    type: z.literal('question'),
    toolUseId: ScriptToolUseId,
    questions: z.array(QuestionSchema).min(1).max(4),
    ...after,
  }),
  /** `ExitPlanMode` through `canUseTool`; `ifDenied: "repeat"` proposes it again (up to MAX_PLAN_REPEATS). */
  z.strictObject({
    type: z.literal('plan'),
    toolUseId: ScriptToolUseId,
    plan: z.string().min(1).max(20_000),
    ifDenied: z.enum(['continue', 'repeat']).default('continue'),
    ...after,
  }),
  /** Any other tool through `canUseTool` (a `Bash` card); never executed. */
  z.strictObject({
    type: z.literal('permission'),
    toolUseId: ScriptToolUseId,
    toolName: ToolNameSchema,
    input: ToolInputSchema,
    title: z.string().min(1).max(500).optional(),
    decisionReason: z.string().min(1).max(1_000).optional(),
    ...after,
  }),
  /** `result` (the turn ends: the session goes idle). */
  z.strictObject({ type: z.literal('result'), text: ScriptText.optional() }),
  /** Real delay (interruptible), at most 10 s. */
  z.strictObject({ type: z.literal('pause'), ms: z.int().min(1).max(MAX_PAUSE_STEP_MS) }),
  /** The CLI ends its stream (the host reports an unexpected end). */
  z.strictObject({ type: z.literal('end') }),
]);
export type ScriptStep = z.output<typeof ScriptStepSchema>;

export const TestSdkScriptSchema = z
  .strictObject({
    version: z.literal(TEST_SDK_SCRIPT_VERSION),
    /** Claude session id to report; default a fresh UUID per session. */
    sessionId: z.string().regex(SESSION_ID_PATTERN).optional(),
    model: ModelSchema.optional(),
    /** After the last step: `idle` (default) answers each new user message with a short turn; `end` ends. */
    afterSteps: z.enum(['idle', 'end']).default('idle'),
    steps: z.array(ScriptStepSchema).min(1).max(MAX_SCRIPT_STEPS),
  })
  .refine(
    (s) => {
      const ids = s.steps.flatMap((step) => ('toolUseId' in step ? [step.toolUseId] : []));
      return new Set(ids).size === ids.length;
    },
    { message: 'toolUseId must be unique', path: ['steps'] },
  );
export type TestSdkScript = z.output<typeof TestSdkScriptSchema>;

/** Generic failure (never the path or the content): the host reports only that the session could not start. */
export class ScriptedSdkError extends Error {
  readonly code: 'script_path' | 'script_unreadable' | 'script_too_large' | 'script_invalid';
  constructor(code: ScriptedSdkError['code']) {
    super('Roteiro de teste do SDK inválido.');
    this.name = 'ScriptedSdkError';
    this.code = code;
  }
}

/** Validates a parsed script. */
export function parseTestSdkScript(raw: unknown): TestSdkScript {
  const parsed = TestSdkScriptSchema.safeParse(raw);
  if (!parsed.success) throw new ScriptedSdkError('script_invalid');
  return parsed.data;
}

/** Reads the script: read-only, a regular file of at most MAX_SCRIPT_BYTES, strict UTF-8 JSON, then the schema. */
export function readTestSdkScriptFile(scriptPath: string): TestSdkScript {
  if (!TestSdkAttachSchema.safeParse({ scriptPath }).success) {
    throw new ScriptedSdkError('script_path');
  }
  let fd: number | undefined;
  let bytes: Buffer;
  try {
    fd = openSync(scriptPath, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new ScriptedSdkError('script_unreadable');
    if (stat.size > MAX_SCRIPT_BYTES) throw new ScriptedSdkError('script_too_large');
    // One byte more than the cap: a file that grew after the stat is still refused.
    const buffer = Buffer.alloc(MAX_SCRIPT_BYTES + 1);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buffer, total, buffer.length - total, total);
      if (n === 0) break;
      total += n;
      if (total > MAX_SCRIPT_BYTES) throw new ScriptedSdkError('script_too_large');
    }
    bytes = buffer.subarray(0, total);
  } catch (err) {
    if (err instanceof ScriptedSdkError) throw err;
    throw new ScriptedSdkError('script_unreadable');
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
  let raw: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    throw new ScriptedSdkError('script_invalid');
  }
  return parseTestSdkScript(raw);
}

// ------------------------------------------------------------------------------------------ runtime

export interface ScriptedSdkDeps {
  /** UUIDs of the messages and of the default session id. Default `crypto.randomUUID`. */
  readonly randomUUID?: () => string;
  /** The `pause` step. Default: a real, unref'd, abortable timer. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    (timer as { unref?: () => void }).unref?.();
    signal.addEventListener('abort', done, { once: true });
  });
}

type Next = { kind: 'message'; value: unknown } | { kind: 'end' } | { kind: 'error' };
type StepOutcome = 'ok' | 'interrupted' | 'input_closed' | 'end';

interface SessionRule {
  readonly toolName: string;
  readonly ruleContent: string | undefined;
}

const DENIED = 'O pedido foi negado.';
const ZERO_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
};

/** What a session rule of the host would hold for this call (see `buildSessionRule` in interactions.ts). */
function ruleContentOf(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  if (toolName === 'WebFetch' && typeof input.url === 'string') {
    try {
      return `domain:${new URL(input.url).hostname}`;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function answersText(updatedInput: unknown): string {
  const answers =
    typeof updatedInput === 'object' && updatedInput !== null
      ? (updatedInput as { answers?: unknown }).answers
      : undefined;
  if (typeof answers !== 'object' || answers === null) return 'O usuário respondeu.';
  const parts = Object.entries(answers as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([q, a]) => `"${q}"="${a}"`);
  return parts.length === 0 ? 'O usuário respondeu.' : `O usuário respondeu: ${parts.join('; ')}`;
}

export class ScriptedQuery implements QueryLike {
  readonly sessionId: string;
  /** Observability for tests: user messages taken from the input, interrupt and close calls. */
  readonly received: SDKUserMessage[] = [];
  readonly interruptCalls: ({ readonly cancelQueued?: boolean } | undefined)[] = [];
  closeCalls = 0;
  /** The stream has ended (end, error, close, input end or abort). */
  finished = false;

  private readonly script: TestSdkScript;
  private readonly options: Options;
  private readonly uuid: () => string;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly model: string;
  private mode: string;
  private readonly queue: Next[] = [];
  private wake: (() => void) | undefined;
  /** Resolved once the consumer took every queued message (see `drained`). */
  private drainWaiters: (() => void)[] = [];
  private terminal = false;
  private readonly inbox: SDKUserMessage[] = [];
  private inputEnded = false;
  private inputWake: (() => void) | undefined;
  private waitingInput = false;
  private interruptRequested = false;
  private current: AbortController | undefined;
  private readonly rules: SessionRule[] = [];
  private turns = 0;
  private messageSeq = 0;

  constructor(
    script: TestSdkScript,
    prompt: AsyncIterable<SDKUserMessage>,
    options: Options,
    deps: ScriptedSdkDeps = {},
  ) {
    this.script = script;
    this.options = options;
    this.uuid = deps.randomUUID ?? nodeRandomUUID;
    this.sleep = deps.sleep ?? defaultSleep;
    this.sessionId = script.sessionId ?? this.uuid();
    this.model = script.model ?? SCRIPTED_DEFAULT_MODEL;
    this.mode = options.permissionMode ?? 'default';
    const signal = options.abortController?.signal;
    if (signal !== undefined) {
      if (signal.aborted) this.finish();
      else
        signal.addEventListener(
          'abort',
          () => {
            this.finish();
          },
          { once: true },
        );
    }
    void this.pump(prompt);
    void this.run();
  }

  // ---------------------------------------------------------------------------------- input / output

  private async pump(prompt: AsyncIterable<SDKUserMessage>): Promise<void> {
    try {
      for await (const message of prompt) {
        if (this.terminal) break;
        this.inbox.push(message);
        this.wakeInput();
      }
    } catch {
      // A failing input is an ended input.
    }
    this.inputEnded = true;
    this.wakeInput();
    // The CLI exits once its stdin closes.
    this.finish();
  }

  private wakeInput(): void {
    const w = this.inputWake;
    this.inputWake = undefined;
    w?.();
  }

  private async nextInput(): Promise<SDKUserMessage | null> {
    this.waitingInput = true;
    try {
      for (;;) {
        const message = this.inbox.shift();
        if (message !== undefined) {
          this.received.push(message);
          return message;
        }
        if (this.inputEnded || this.terminal) return null;
        await new Promise<void>((resolve) => {
          this.inputWake = resolve;
        });
      }
    } finally {
      this.waitingInput = false;
    }
  }

  private push(item: Next): void {
    if (this.terminal) return;
    if (item.kind !== 'message') this.terminal = true;
    this.queue.push(item);
    const w = this.wake;
    this.wake = undefined;
    w?.();
  }

  private emit(message: Record<string, unknown>): void {
    this.push({ kind: 'message', value: message });
  }

  /**
   * Resolves once the consumer has read every message emitted so far. The CLI writes the `tool_use` message to its
   * stdout before it sends the permission request, so the host sees the call before its card (the panel shows the
   * TechLead's text first). Also resolves when the stream ends.
   */
  private drained(): Promise<void> {
    if (this.queue.length === 0 || this.terminal) return Promise.resolve();
    return new Promise((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  private releaseDrainWaiters(): void {
    const waiters = this.drainWaiters;
    this.drainWaiters = [];
    for (const w of waiters) w();
  }

  private finish(): void {
    if (this.terminal) return;
    this.current?.abort();
    this.push({ kind: 'end' });
    this.wakeInput();
    this.releaseDrainWaiters();
  }

  // ---------------------------------------------------------------------------------- messages

  private nextMessageId(): string {
    this.messageSeq += 1;
    return `msg_roteiro_${String(this.messageSeq)}`;
  }

  private emitAssistant(content: readonly Record<string, unknown>[]): void {
    this.emit({
      type: 'assistant',
      session_id: this.sessionId,
      parent_tool_use_id: null,
      uuid: this.uuid(),
      message: {
        id: this.nextMessageId(),
        type: 'message',
        role: 'assistant',
        model: this.model,
        content,
        stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
        usage: ZERO_USAGE,
      },
    });
  }

  private emitText(text: string | undefined): void {
    if (text !== undefined) this.emitAssistant([{ type: 'text', text }]);
  }

  private emitToolResult(toolUseId: string, content: string, isError: boolean): void {
    this.emit({
      type: 'user',
      session_id: this.sessionId,
      parent_tool_use_id: null,
      uuid: this.uuid(),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }],
      },
    });
  }

  private emitResult(interrupted: boolean, text?: string): void {
    this.emit({
      type: 'result',
      subtype: interrupted ? 'error_during_execution' : 'success',
      session_id: this.sessionId,
      is_error: interrupted,
      num_turns: Math.max(1, this.turns),
      duration_ms: 0,
      duration_api_ms: 0,
      total_cost_usd: 0,
      usage: ZERO_USAGE,
      uuid: this.uuid(),
      ...(interrupted ? {} : { result: text ?? '' }),
    });
  }

  // ---------------------------------------------------------------------------------- the script

  private async run(): Promise<void> {
    try {
      await this.execute();
    } catch {
      // A bug here must look like a CLI that died, never hang the session.
      this.push({ kind: 'error' });
    }
  }

  private async execute(): Promise<void> {
    const steps = this.script.steps;
    let i = 0;
    while (i < steps.length) {
      const step = steps[i];
      if (step === undefined || this.terminal) return;
      const outcome = await this.step(step);
      if (this.ended()) return;
      if (outcome === 'end') {
        this.finish();
        return;
      }
      if (outcome === 'input_closed') return;
      if (outcome === 'interrupted') {
        // The turn ends with an error result; the script resumes at the next turn boundary.
        this.emitResult(true);
        const next = steps.findIndex((s, k) => k > i && s.type === 'wait_input');
        i = next === -1 ? steps.length : next;
        continue;
      }
      i += 1;
    }
    if (this.script.afterSteps === 'end') {
      this.finish();
      return;
    }
    for (;;) {
      const message = await this.nextInput();
      if (message === null || this.terminal) return;
      this.turns += 1;
      this.emitText('Mensagem recebida (roteiro de teste).');
      this.emitResult(false, 'Mensagem recebida (roteiro de teste).');
    }
  }

  /** The stream has ended (read through a method: it changes while the script awaits). */
  private ended(): boolean {
    return this.terminal;
  }

  /** Clears and reports an interrupt that arrived while the step was running. */
  private takeInterrupt(): boolean {
    if (!this.interruptRequested) return false;
    this.interruptRequested = false;
    return true;
  }

  private async step(step: ScriptStep): Promise<StepOutcome> {
    switch (step.type) {
      case 'init':
        this.emit({
          type: 'system',
          subtype: 'init',
          session_id: this.sessionId,
          apiKeySource: 'none',
          model: step.model ?? this.model,
          claude_code_version: SCRIPTED_CLI_VERSION,
          permissionMode: this.mode,
          cwd: this.options.cwd ?? '',
          tools: step.tools ?? ['AskUserQuestion', 'ExitPlanMode', 'Bash'],
          mcp_servers: [],
          capabilities: ['interrupt_receipt_v1', CANCEL_QUEUED_CAPABILITY],
          uuid: this.uuid(),
        });
        return 'ok';
      case 'wait_input': {
        this.interruptRequested = false; // an interrupt between turns has nothing to stop
        const message = await this.nextInput();
        if (message === null) return 'input_closed';
        this.turns += 1;
        return 'ok';
      }
      case 'text':
        this.emitText(step.text);
        return this.takeInterrupt() ? 'interrupted' : 'ok';
      case 'result':
        this.emitResult(false, step.text);
        return 'ok';
      case 'end':
        return 'end';
      case 'pause': {
        const controller = new AbortController();
        this.current = controller;
        try {
          await this.sleep(step.ms, controller.signal);
        } finally {
          if (this.current === controller) this.current = undefined;
        }
        return this.takeInterrupt() ? 'interrupted' : 'ok';
      }
      case 'question': {
        const questionInput = {
          questions: step.questions.map((q) => ({
            ...q,
            options: q.options.map((o) => ({ ...o })),
          })),
        };
        const hooked = await this.preToolUse('AskUserQuestion', step.toolUseId, questionInput);
        if (this.ended()) return 'end';
        if (hooked !== null) {
          this.emitAssistant([
            { type: 'tool_use', id: step.toolUseId, name: 'AskUserQuestion', input: questionInput },
          ]);
          this.emitToolResult(step.toolUseId, hooked, true);
          if (this.takeInterrupt()) return 'interrupted';
          this.emitText(step.afterDeny);
          return 'ok';
        }
        const result = await this.ask('AskUserQuestion', step.toolUseId, questionInput);
        const allowed = result.behavior === 'allow';
        this.emitToolResult(
          step.toolUseId,
          allowed ? answersText(result.updatedInput) : result.message,
          !allowed,
        );
        if (this.takeInterrupt()) return 'interrupted';
        this.emitText(allowed ? step.afterAllow : step.afterDeny);
        return 'ok';
      }
      case 'plan': {
        for (let round = 0; round <= MAX_PLAN_REPEATS; round += 1) {
          const toolUseId = round === 0 ? step.toolUseId : `${step.toolUseId}_r${String(round)}`;
          const hooked = await this.preToolUse('ExitPlanMode', toolUseId, { plan: step.plan });
          if (this.ended()) return 'end';
          if (hooked !== null) {
            this.emitAssistant([
              { type: 'tool_use', id: toolUseId, name: 'ExitPlanMode', input: { plan: step.plan } },
            ]);
            this.emitToolResult(toolUseId, hooked, true);
            if (this.takeInterrupt()) return 'interrupted';
            this.emitText(step.afterDeny);
            return 'ok';
          }
          const result = await this.ask('ExitPlanMode', toolUseId, { plan: step.plan });
          const allowed = result.behavior === 'allow';
          this.emitToolResult(
            toolUseId,
            allowed ? 'O usuário aprovou o plano.' : result.message,
            !allowed,
          );
          if (this.takeInterrupt()) return 'interrupted';
          this.emitText(allowed ? step.afterAllow : step.afterDeny);
          if (allowed || step.ifDenied !== 'repeat' || this.terminal) return 'ok';
        }
        return 'ok';
      }
      case 'permission': {
        const input = { ...step.input };
        // USO-09: the PreToolUse hooks run before the permission check, for every tool (the CLI's order).
        const hooked = await this.preToolUse(step.toolName, step.toolUseId, input);
        if (this.ended()) return 'end';
        if (hooked !== null) {
          this.emitAssistant([
            { type: 'tool_use', id: step.toolUseId, name: step.toolName, input },
          ]);
          this.emitToolResult(step.toolUseId, hooked, true);
          if (this.takeInterrupt()) return 'interrupted';
          this.emitText(step.afterDeny);
          return 'ok';
        }
        if (this.allowedBySessionRule(step.toolName, input)) {
          // Rule C1: the CLI does not ask again for a call the session rule covers.
          this.emitAssistant([
            { type: 'tool_use', id: step.toolUseId, name: step.toolName, input },
          ]);
          this.emitToolResult(step.toolUseId, 'Permitido pela regra da sessão (roteiro).', false);
          this.emitText(step.afterAllow);
          return this.takeInterrupt() ? 'interrupted' : 'ok';
        }
        const result = await this.ask(step.toolName, step.toolUseId, input, {
          ...(step.title === undefined ? {} : { title: step.title }),
          ...(step.decisionReason === undefined ? {} : { decisionReason: step.decisionReason }),
        });
        const allowed = result.behavior === 'allow';
        this.emitToolResult(
          step.toolUseId,
          allowed ? 'Aprovado; o roteiro de teste não executa comandos.' : result.message,
          !allowed,
        );
        if (this.takeInterrupt()) return 'interrupted';
        this.emitText(allowed ? step.afterAllow : step.afterDeny);
        return 'ok';
      }
    }
  }

  private allowedBySessionRule(
    toolName: string,
    input: Readonly<Record<string, unknown>>,
  ): boolean {
    // A whole-tool rule of the session covers every call of that tool.
    if (this.rules.some((rule) => rule.toolName === toolName && rule.ruleContent === undefined)) {
      return true;
    }
    const readPath = readPathOf(toolName, input);
    if (readPath !== undefined) {
      // Read / Glob / Grep: `Read` rules of the session and the `Read(<path>)` entries of `allowedTools` (the team
      // folders), matched like the CLI matches an allow rule (the path or anything below it).
      const reads = this.rules.filter((rule) => rule.toolName === READ_RULE_TOOL);
      if (reads.some((rule) => rule.ruleContent === undefined)) return true;
      const contents = [
        ...reads.map((rule) => rule.ruleContent),
        ...(this.options.allowedTools ?? []).map(readRuleContentOf),
      ];
      return contents.some((c) => c !== undefined && readRuleCovers(c, readPath));
    }
    const editPath = editPathOf(toolName, input);
    if (editPath !== undefined) {
      // Write / Edit / MultiEdit / NotebookEdit: an `Edit(<pasta>/**)` rule, except where the CLI asks anyway.
      return this.rules.some(
        (rule) =>
          rule.toolName === EDIT_RULE_TOOL &&
          rule.ruleContent !== undefined &&
          editRuleCovers(rule.ruleContent, editPath),
      );
    }
    if (toolName === 'Bash' || toolName === 'PowerShell') {
      return this.rules.some(
        (rule) =>
          rule.toolName === toolName &&
          rule.ruleContent !== undefined &&
          commandRuleCovers(toolName, rule.ruleContent, input.command),
      );
    }
    const content = ruleContentOf(toolName, input);
    return this.rules.some(
      (rule) =>
        rule.toolName === toolName &&
        (rule.ruleContent === undefined || rule.ruleContent === content),
    );
  }

  private keepSessionRules(result: PermissionResult): void {
    if (result.behavior !== 'allow') return;
    for (const update of result.updatedPermissions ?? []) {
      if (update.type !== 'addRules' || update.behavior !== 'allow') continue;
      if (update.destination !== 'session') continue;
      for (const rule of update.rules) {
        this.rules.push({ toolName: rule.toolName, ruleContent: rule.ruleContent });
      }
    }
  }

  /**
   * Runs the `PreToolUse` hooks of `options.hooks` like the CLI (USO-09). Returns the reason of a `deny`, or `null` when
   * the call goes on. Never throws (a failing hook is ignored, as the CLI does with a non-blocking error).
   */
  private async preToolUse(
    toolName: string,
    toolUseId: string,
    input: Record<string, unknown>,
  ): Promise<string | null> {
    const matchers = this.options.hooks?.PreToolUse ?? [];
    for (const matcher of matchers) {
      for (const hook of matcher.hooks) {
        const controller = new AbortController();
        this.current = controller;
        try {
          const output = (await hook(
            {
              hook_event_name: 'PreToolUse',
              session_id: this.sessionId,
              transcript_path: '',
              cwd: this.options.cwd ?? '',
              tool_name: toolName,
              tool_input: structuredClone(input),
              tool_use_id: toolUseId,
            },
            toolUseId,
            { signal: controller.signal },
          )) as {
            hookSpecificOutput?: {
              permissionDecision?: unknown;
              permissionDecisionReason?: unknown;
            };
          };
          const specific = output.hookSpecificOutput;
          if (specific?.permissionDecision === 'deny') {
            return typeof specific.permissionDecisionReason === 'string'
              ? specific.permissionDecisionReason
              : DENIED;
          }
        } catch {
          // A failing hook does not block the tool.
        } finally {
          if (this.current === controller) this.current = undefined;
        }
      }
    }
    return null;
  }

  /** Emits the `tool_use` and asks the host, like the CLI's permission prompt. Never throws. */
  private async ask(
    toolName: string,
    toolUseId: string,
    input: Record<string, unknown>,
    extra: { title?: string; decisionReason?: string } = {},
  ): Promise<PermissionResult & { message?: string }> {
    this.emitAssistant([{ type: 'tool_use', id: toolUseId, name: toolName, input }]);
    await this.drained();
    if (this.terminal) return { behavior: 'deny', message: DENIED };
    const canUseTool: CanUseTool | undefined = this.options.canUseTool;
    if (canUseTool === undefined) return { behavior: 'deny', message: DENIED };
    const controller = new AbortController();
    this.current = controller;
    try {
      const result = await canUseTool(toolName, structuredClone(input), {
        signal: controller.signal,
        toolUseID: toolUseId,
        requestId: this.uuid(),
        suggestions: [],
        ...extra,
      });
      if (result === null) return { behavior: 'deny', message: DENIED };
      this.keepSessionRules(result);
      return result;
    } catch {
      return { behavior: 'deny', message: DENIED };
    } finally {
      if (this.current === controller) this.current = undefined;
    }
  }

  // ---------------------------------------------------------------------------------- QueryLike

  interrupt(options?: { readonly cancelQueued?: boolean }): Promise<unknown> {
    this.interruptCalls.push(options);
    const cancelQueued = options?.cancelQueued === true;
    const queued = this.inbox.flatMap((m) => (typeof m.uuid === 'string' ? [m.uuid] : []));
    if (cancelQueued) this.inbox.length = 0;
    // Idle between turns there is nothing to interrupt; otherwise the running step ends (its card is aborted).
    if (!this.waitingInput && !this.terminal) {
      this.interruptRequested = true;
      this.current?.abort();
    }
    return Promise.resolve(
      cancelQueued ? { still_queued: [], cancelled: queued } : { still_queued: queued },
    );
  }

  setPermissionMode(mode: NonNullable<Options['permissionMode']>): Promise<void> {
    this.mode = mode;
    return Promise.resolve();
  }

  close(): void {
    this.closeCalls += 1;
    this.finish();
  }

  [Symbol.asyncIterator](): AsyncIterator<unknown> {
    return {
      next: async () => {
        for (;;) {
          const item = this.queue.shift();
          if (this.queue.length === 0) this.releaseDrainWaiters();
          if (item !== undefined) {
            if (item.kind === 'message') return { done: false, value: item.value };
            this.finished = true;
            if (item.kind === 'error') throw new Error('O roteiro de teste falhou.');
            return { done: true, value: undefined };
          }
          await new Promise<void>((resolve) => {
            this.wake = resolve;
          });
        }
      },
    };
  }
}

/** A `QueryFn` over a script loaded at each `query()` (a failing load makes `query()` throw, like a failed spawn). */
export function createScriptedQueryFn(
  load: () => TestSdkScript,
  deps: ScriptedSdkDeps = {},
): QueryFn {
  return ({ prompt, options }) => new ScriptedQuery(load(), prompt, options, deps);
}

/** The `QueryFn` of a host the main approved for a scripted SDK: the file is read again at every session. */
export function createScriptedQueryFnFromFile(
  scriptPath: string,
  deps: ScriptedSdkDeps = {},
): QueryFn {
  return createScriptedQueryFn(() => readTestSdkScriptFile(scriptPath), deps);
}
