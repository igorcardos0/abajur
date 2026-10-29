// Typed API the main calls to drive hosted sessions: `start`, `send`, `interrupt`, `answerQuestion`,
// `answerPermission`, `setPermissionMode`, `stop`. Every input is validated here with a zod `strictObject`
// (unknown fields rejected, no key accepted: the manager fetches it) and every method resolves to a `Result`:
// it never rejects and never throws (RFC 9457 problems, no stack, no received values).
//
// Addressing a session: the primary key is `hostedSessionId` (UUIDv7, ours). `sessionId` (the Claude Code id,
// known after `system/init`) is accepted instead, exactly one of the two; the ipc.ts names are kept for the
// rest of the fields so the IPC handlers (O2-BE-03c) map one to one. `answerQuestion` / `answerPermission` /
// `setPermissionMode` / `stop` use the same addressing.
import {
  AgentMessageTextSchema,
  SessionIdSchema,
  uuidV7,
  type Result,
} from '@escritorio/contracts';
import { z } from 'zod';

import { fromZodError, internalError, validationFailed } from './errors.ts';
import type { SessionHostManager, SessionRef, StartResult } from './manager.ts';
import { checkForbiddenModeField } from './permission-mode.ts';
import {
  AgentInputSchema,
  AnswerPermissionInputSchema,
  AnswerQuestionInputSchema,
  InterruptInputSchema,
  parseStartInput,
  PauseAgentInputSchema,
  SetPermissionModeInputSchema,
  type AckData,
  type StartInputSchema,
} from './protocol.ts';

const refShape = {
  hostedSessionId: uuidV7.optional(),
  sessionId: SessionIdSchema.optional(),
};

/** Exactly one of `hostedSessionId` / `sessionId`. */
const exactlyOneRef = {
  check: (v: { hostedSessionId?: string | undefined; sessionId?: string | undefined }) =>
    (v.hostedSessionId === undefined) !== (v.sessionId === undefined),
  params: { path: ['hostedSessionId'], message: 'exactly one of hostedSessionId / sessionId' },
};

const StopInputSchema = z.strictObject(refShape).refine(exactlyOneRef.check, exactlyOneRef.params);
const SendApiInputSchema = z
  .strictObject({ ...refShape, text: AgentMessageTextSchema })
  .refine(exactlyOneRef.check, exactlyOneRef.params);
const InterruptApiInputSchema = z
  .strictObject({ ...refShape, ...InterruptInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params);
const AnswerQuestionApiInputSchema = z
  .strictObject({ ...refShape, ...AnswerQuestionInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params);
const AnswerPermissionApiInputSchema = z
  .strictObject({ ...refShape, ...AnswerPermissionInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params)
  .refine((v) => v.decision !== 'allow_session' || v.sessionRuleConfirmedByMain === true, {
    path: ['sessionRuleConfirmedByMain'],
    message: 'required for allow_session',
  });
const SetPermissionModeApiInputSchema = z
  .strictObject({ ...refShape, ...SetPermissionModeInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params);
const PauseAgentApiInputSchema = z
  .strictObject({ ...refShape, ...PauseAgentInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params);
const AgentApiInputSchema = z
  .strictObject({ ...refShape, ...AgentInputSchema.shape })
  .refine(exactlyOneRef.check, exactlyOneRef.params);

export type SessionAddress = z.input<typeof StopInputSchema>;
export type SendApiInput = z.input<typeof SendApiInputSchema>;
export type InterruptApiInput = z.input<typeof InterruptApiInputSchema>;
export type AnswerQuestionApiInput = z.input<typeof AnswerQuestionApiInputSchema>;
export type AnswerPermissionApiInput = z.input<typeof AnswerPermissionApiInputSchema>;
export type SetPermissionModeApiInput = z.input<typeof SetPermissionModeApiInputSchema>;
export type PauseAgentApiInput = z.input<typeof PauseAgentApiInputSchema>;
export type AgentApiInput = z.input<typeof AgentApiInputSchema>;
/** Everything `start` accepts (no key and no ids: the manager fetches the key and makes the ids). */
export type StartApiInput = z.input<typeof StartInputSchema>;

export interface SessionHostApi {
  /** Starts a hosted session (one utilityProcess); `sessionId` is `null` until `system/init`. */
  start(input: StartApiInput): Promise<Result<StartResult>>;
  send(input: SendApiInput): Promise<Result<AckData<'send'>>>;
  interrupt(input: InterruptApiInput): Promise<Result<AckData<'interrupt'>>>;
  answerQuestion(input: AnswerQuestionApiInput): Promise<Result<AckData<'answer_question'>>>;
  answerPermission(input: AnswerPermissionApiInput): Promise<Result<AckData<'answer_permission'>>>;
  setPermissionMode(
    input: SetPermissionModeApiInput,
  ): Promise<
    Result<{ readonly outcome: 'applied'; readonly mode: AckData<'set_permission_mode'>['mode'] }>
  >;
  stop(input: SessionAddress): Promise<Result<{ readonly outcome: 'stopped' }>>;
  /** USO-09: pause one agent of the session at its next tool call (at most 565 s, then it goes on by itself). */
  pauseAgent(input: PauseAgentApiInput): Promise<Result<AckData<'pause_agent'>>>;
  resumeAgent(input: AgentApiInput): Promise<Result<AckData<'resume_agent'>>>;
  /** Subagent: its next calls are denied. Main thread: interrupted, queued messages cancelled. */
  stopAgent(input: AgentApiInput): Promise<Result<AckData<'stop_agent'>>>;
}

function parse<S extends z.ZodType>(schema: S, raw: unknown): Result<z.output<S>> {
  try {
    const parsed = schema.safeParse(raw);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, error: fromZodError(parsed.error) };
  } catch {
    return { ok: false, error: validationFailed() };
  }
}

function refOf(v: {
  hostedSessionId?: string | undefined;
  sessionId?: string | undefined;
}): SessionRef {
  return { hostedSessionId: v.hostedSessionId, sessionId: v.sessionId };
}

export function createSessionHostApi(manager: SessionHostManager): SessionHostApi {
  /** Validates, runs, and turns anything unexpected into INTERNAL_ERROR (never a rejection). */
  async function run<S extends z.ZodType, T>(
    schema: S,
    raw: unknown,
    action: (input: z.output<S>) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const parsed = parse(schema, raw);
    if (!parsed.ok) return parsed;
    try {
      return await action(parsed.data);
    } catch (err) {
      return { ok: false, error: internalError(err) };
    }
  }

  return {
    start: async (input) => {
      const parsed = parseStartInput(input);
      if (!parsed.ok) return parsed;
      try {
        return await manager.start(parsed.data);
      } catch (err) {
        return { ok: false, error: internalError(err) };
      }
    },
    send: (input) =>
      run(SendApiInputSchema, input, (v) => manager.send(refOf(v), { text: v.text })),
    interrupt: (input) =>
      run(InterruptApiInputSchema, input, (v) =>
        manager.interrupt(
          refOf(v),
          v.cancelQueued === undefined ? {} : { cancelQueued: v.cancelQueued },
        ),
      ),
    answerQuestion: (input) =>
      run(AnswerQuestionApiInputSchema, input, (v) => {
        const { hostedSessionId, sessionId, ...payload } = v;
        return manager.answerQuestion({ hostedSessionId, sessionId }, payload);
      }),
    answerPermission: (input) =>
      run(AnswerPermissionApiInputSchema, input, (v) => {
        const { hostedSessionId, sessionId, ...payload } = v;
        return manager.answerPermission({ hostedSessionId, sessionId }, payload);
      }),
    setPermissionMode: async (input) => {
      const forbidden = checkForbiddenModeField(input, 'mode');
      if (forbidden !== undefined) return { ok: false, error: forbidden };
      return run(SetPermissionModeApiInputSchema, input, async (v) => {
        const { hostedSessionId, sessionId, ...payload } = v;
        const result = await manager.setPermissionMode({ hostedSessionId, sessionId }, payload);
        return result.ok
          ? { ok: true as const, data: { outcome: 'applied' as const, mode: result.data.mode } }
          : result;
      });
    },
    stop: (input) => run(StopInputSchema, input, (v) => manager.stop(refOf(v))),
    pauseAgent: (input) =>
      run(PauseAgentApiInputSchema, input, (v) => {
        const { hostedSessionId, sessionId, ...payload } = v;
        return manager.pauseAgent({ hostedSessionId, sessionId }, payload);
      }),
    resumeAgent: (input) =>
      run(AgentApiInputSchema, input, (v) => manager.resumeAgent(refOf(v), { agentId: v.agentId })),
    stopAgent: (input) =>
      run(AgentApiInputSchema, input, (v) => manager.stopAgent(refOf(v), { agentId: v.agentId })),
  };
}
