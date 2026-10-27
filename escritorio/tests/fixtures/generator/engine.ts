import { createHash } from 'node:crypto';
import {
  EVENT_KINDS,
  EVENT_SOURCES,
  type EventKind,
  type EventSource,
  type JsonObject,
  type JsonValue,
} from '../../../packages/contracts/src/index.ts';
import {
  CLAUDE_CODE_VERSION,
  abs,
  agentId as newAgentId,
  agentTranscriptPath,
  isoTs,
  messageId as newMessageId,
  requestId as newRequestId,
  toolUseId as newToolUseId,
  uuidV4,
  type ProjectPaths,
} from './formats.ts';
import type { Intervention } from './model.ts';
import type { Rng } from './prng.ts';
import { DIST, TOKENS, draw, type Range } from './timing.ts';

/*
 * Simulation primitives. Each agent ("actor") has its own clock; children run concurrently from their spawn time
 * and the parent resumes after the last child returns. Every primitive appends raw records (hook stdin payloads,
 * transcript lines, app actions) and updates the ground truth (`Truth`) directly from the model — never from the
 * normalized output — so the validator can compare two independent computations.
 */

export type Role = 'techlead' | 'lead' | 'sub' | 'visitor' | 'internal';

export type RawRecord =
  | {
      readonly type: 'hook';
      readonly ts: number;
      readonly seq: number;
      readonly payload: JsonObject;
    }
  | {
      readonly type: 'transcript';
      readonly ts: number;
      readonly seq: number;
      readonly line: JsonObject;
      readonly parentAgentId: string | undefined;
    }
  | {
      readonly type: 'app';
      readonly ts: number;
      readonly seq: number;
      readonly agentId: string | undefined;
      readonly agentType: string | undefined;
      readonly action: 'message' | 'pause' | 'resume' | 'stop_agent';
      readonly outcome: 'queued' | 'delivered' | 'applied';
      readonly confirmation: 'none' | 'card' | 'native_dialog';
      readonly contentSha256: string | undefined;
      readonly payload: JsonObject;
    };

export interface TokenTotals {
  input: number;
  output: number;
  cache_creation: number;
  cache_read: number;
}

export interface AgentTruth {
  readonly key: string;
  readonly agentId: string | null;
  readonly agentType: string | null;
  readonly name: string;
  readonly role: Role;
  readonly parent: string | null;
  start: number;
  end: number;
  toolCalls: number;
  toolErrors: number;
  messages: number;
  readonly tokens: TokenTotals;
  readonly filesWritten: Set<string>;
  readonly filesRead: Set<string>;
}

export interface WaveTruth {
  readonly index: number;
  readonly id: string;
  readonly leads: string[];
  start: number;
  end: number;
}

export interface Truth {
  readonly kinds: Record<EventKind, number>;
  readonly sources: Record<EventSource, number>;
  readonly agents: Map<string, AgentTruth>;
  readonly waves: WaveTruth[];
  readonly corrections: Map<string, Set<string>>;
  readonly reverifications: { agentKey: string; command: string }[];
  readonly pending: { toolUseId: string; agentKey: string; tool: string; reason: string }[];
  redactedEvents: number;
}

export interface World {
  readonly rng: Rng;
  readonly project: ProjectPaths;
  readonly sessionId: string;
  readonly transcriptPath: string;
  readonly gitBranch: string;
  readonly records: RawRecord[];
  seq: number;
  readonly truth: Truth;
  /** Commands that failed earlier in the session (reverification = a QA agent re-running one of them). */
  readonly failedCommands: Set<string>;
}

export interface Actor {
  readonly key: string;
  readonly agentId: string | undefined;
  readonly agentType: string | undefined;
  readonly name: string;
  readonly role: Role;
  readonly area: string;
  readonly model: string;
  readonly effort: string;
  /** `parentAgentId` of `<session>/subagents/agent-<id>.meta.json` (only when the parent is a subagent). */
  readonly metaParentAgentId: string | undefined;
  readonly rng: Rng;
  promptId: string;
  t: number;
  /** Context accounting: tokens already in the prompt cache and tokens added since the last call. */
  cached: number;
  pending: number;
  readonly ephemeral: '1h' | '5m';
  calls: number;
  stopped: boolean;
  /** Tool of the call denied by a stop (PreToolUse deny). */
  deniedTool: string | undefined;
  readonly interventions: Map<number, Intervention>;
  lastUsage: UsageShape | undefined;
  readonly toolStats: Record<string, number>;
}

export interface UsageShape {
  input_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  output_tokens: number;
}

export function createTruth(): Truth {
  const kinds = Object.fromEntries(EVENT_KINDS.map((k) => [k, 0])) as Record<EventKind, number>;
  const sources = Object.fromEntries(EVENT_SOURCES.map((s) => [s, 0])) as Record<
    EventSource,
    number
  >;
  return {
    kinds,
    sources,
    agents: new Map(),
    waves: [],
    corrections: new Map(),
    reverifications: [],
    pending: [],
    redactedEvents: 0,
  };
}

const MARKER = '[REDACTED:';

function countMarker(world: World, value: JsonValue): void {
  if (JSON.stringify(value).includes(MARKER)) world.truth.redactedEvents += 1;
}

// ------------------------------------------------------------------------------------------- records

function pushHook(world: World, ts: number, payload: JsonObject, kind: EventKind): void {
  world.records.push({ type: 'hook', ts, seq: world.seq++, payload });
  world.truth.kinds[kind] += 1;
  world.truth.sources.hook += 1;
  countMarker(world, payload);
}

function pushTranscript(world: World, ts: number, line: JsonObject, actor: Actor): void {
  world.records.push({
    type: 'transcript',
    ts,
    seq: world.seq++,
    line,
    parentAgentId: actor.metaParentAgentId,
  });
  world.truth.kinds.usage += 1;
  world.truth.sources.transcript += 1;
  countMarker(world, line);
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function pushApp(
  world: World,
  ts: number,
  target: Actor,
  action: 'message' | 'pause' | 'resume' | 'stop_agent',
  outcome: 'queued' | 'delivered' | 'applied',
  confirmation: 'none' | 'card' | 'native_dialog',
  payload: JsonObject,
  content?: string,
): void {
  world.records.push({
    type: 'app',
    ts,
    seq: world.seq++,
    agentId: target.agentId,
    agentType: target.agentType,
    action,
    outcome,
    confirmation,
    contentSha256: content === undefined ? undefined : sha256(content),
    payload,
  });
  world.truth.kinds.user_action += 1;
  world.truth.sources.app += 1;
}

// -------------------------------------------------------------------------------------------- actors

export interface ActorInit {
  readonly agentType: string | undefined;
  readonly name: string;
  readonly role: Role;
  readonly area: string;
  readonly model: string;
  readonly effort: string;
  readonly parent: Actor | null;
  readonly start: number;
  readonly promptId: string;
  readonly interventions?: readonly Intervention[];
  /** Tokens of the agent-specific prompt (first call writes them to the cache). */
  readonly promptTokens: Range;
}

export function createActor(world: World, init: ActorInit): Actor {
  const isMain = init.parent === null;
  const id = isMain ? undefined : newAgentId(world.rng);
  const key = id ?? 'main';
  const rng = world.rng.fork(`actor:${key}`);
  const actor: Actor = {
    key,
    agentId: id,
    agentType: init.agentType,
    name: init.name,
    role: init.role,
    area: init.area,
    model: init.model,
    effort: init.effort,
    metaParentAgentId: init.parent?.agentId,
    rng,
    promptId: init.promptId,
    t: init.start,
    cached: draw(rng, TOKENS.sharedPrefix),
    pending: draw(rng, init.promptTokens),
    ephemeral: isMain ? '1h' : '5m',
    calls: 0,
    stopped: false,
    deniedTool: undefined,
    interventions: new Map((init.interventions ?? []).map((i) => [i.beforeCall, i])),
    lastUsage: undefined,
    toolStats: {
      readCount: 0,
      searchCount: 0,
      bashCount: 0,
      editFileCount: 0,
      linesAdded: 0,
      linesRemoved: 0,
      otherToolCount: 0,
    },
  };
  world.truth.agents.set(key, {
    key,
    agentId: id ?? null,
    agentType: init.agentType ?? null,
    name: init.name,
    role: init.role,
    parent: init.parent?.key ?? null,
    start: init.start,
    end: init.start,
    toolCalls: 0,
    toolErrors: 0,
    messages: 0,
    tokens: { input: 0, output: 0, cache_creation: 0, cache_read: 0 },
    filesWritten: new Set(),
    filesRead: new Set(),
  });
  return actor;
}

export function truthOf(world: World, actor: Actor): AgentTruth {
  const t = world.truth.agents.get(actor.key);
  if (!t) throw new Error(`no truth for ${actor.key}`);
  return t;
}

/** Common hook fields, in the order of the captured payloads. */
function common(
  world: World,
  a: Actor,
  opts: { mode?: boolean; effort?: boolean; agent?: boolean; prompt?: boolean } = {},
): JsonObject {
  const p: JsonObject = {
    session_id: world.sessionId,
    transcript_path: world.transcriptPath,
    cwd: world.project.root,
  };
  if (opts.prompt !== false) p.prompt_id = a.promptId;
  if (opts.mode !== false) p.permission_mode = 'default';
  if (opts.agent !== false && a.agentId !== undefined && a.agentType !== undefined) {
    p.agent_id = a.agentId;
    p.agent_type = a.agentType;
  }
  if (opts.effort !== false) p.effort = { level: a.effort };
  return p;
}

// ------------------------------------------------------------------------------------------ messages

export type Block =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'tool_use';
      readonly id: string;
      readonly name: string;
      readonly input: JsonObject;
    };

/**
 * One model message of `actor` at its current clock: one transcript line per content block (the real transcripts
 * repeat the same `message.id` and `usage` on each line), so the ingestion sees duplicated `usage` events that
 * must be deduplicated by `message_id`.
 */
export function message(world: World, a: Actor, blocks: readonly Block[], output: Range): number {
  const rng = a.rng;
  const id = newMessageId(rng);
  const outputTokens = draw(rng, output);
  const usage: UsageShape = {
    input_tokens: draw(rng, TOKENS.input),
    cache_creation_input_tokens: a.pending,
    cache_read_input_tokens: a.cached,
    output_tokens: outputTokens,
  };
  a.cached += a.pending;
  a.pending = outputTokens;
  a.lastUsage = usage;
  const truth = truthOf(world, a);
  truth.messages += 1;
  truth.tokens.input += usage.input_tokens;
  truth.tokens.output += usage.output_tokens;
  truth.tokens.cache_creation += usage.cache_creation_input_tokens;
  truth.tokens.cache_read += usage.cache_read_input_tokens;

  const request = newRequestId(rng);
  const hasTool = blocks.some((b) => b.type === 'tool_use');
  let parent: string = uuidV4(rng);
  const thinking = Math.floor(outputTokens * rng.range(0, 0.4));
  blocks.forEach((block, index) => {
    const uuid = uuidV4(rng);
    const line: JsonObject = {
      parentUuid: parent,
      isSidechain: a.agentId !== undefined,
    };
    if (a.agentId !== undefined) line.agentId = a.agentId;
    line.message = {
      model: a.model,
      id,
      type: 'message',
      role: 'assistant',
      content: [block],
      stop_reason: hasTool ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: usage.input_tokens,
        cache_creation_input_tokens: usage.cache_creation_input_tokens,
        cache_read_input_tokens: usage.cache_read_input_tokens,
        output_tokens: usage.output_tokens,
        output_tokens_details: { thinking_tokens: thinking },
        service_tier: 'standard',
        cache_creation: {
          ephemeral_1h_input_tokens: a.ephemeral === '1h' ? usage.cache_creation_input_tokens : 0,
          ephemeral_5m_input_tokens: a.ephemeral === '5m' ? usage.cache_creation_input_tokens : 0,
        },
      },
    };
    line.requestId = request;
    if (a.agentId !== undefined && a.agentType !== undefined) line.attributionAgent = a.agentType;
    line.type = 'assistant';
    line.uuid = uuid;
    line.timestamp = isoTs(a.t + index);
    line.userType = 'external';
    line.entrypoint = 'cli';
    line.cwd = world.project.root;
    line.sessionId = world.sessionId;
    line.version = CLAUDE_CODE_VERSION;
    line.gitBranch = world.gitBranch;
    pushTranscript(world, a.t + index, line, a);
    parent = uuid;
  });
  return a.t + blocks.length;
}

export function think(a: Actor, range: Range = DIST.thinkMs): void {
  a.t += draw(a.rng, range);
}

// --------------------------------------------------------------------------------------------- tools

export interface ToolCall {
  readonly tool: string;
  readonly input: JsonObject;
  readonly durationMs: number;
  /** PostToolUse `tool_response`; ignored when `error` is set. */
  readonly response: JsonObject;
  /** PostToolUseFailure `error`. */
  readonly error?: string;
  /** Context tokens the result adds to the next call. */
  readonly resultTokens: number;
  /** Human wait before the tool runs (AskUserQuestion answer, permission prompt). */
  readonly humanMs?: number;
  /** PermissionRequest + Notification(permission_prompt) before running. */
  readonly permission?: boolean;
  readonly writes?: string;
  readonly reads?: string;
  readonly correction?: boolean;
  readonly statKey?: keyof Actor['toolStats'];
}

export interface CallOptions {
  readonly text?: string;
  readonly output?: Range;
}

/** One message with N tool_use blocks (parallel calls), then the hooks of each call. */
export function callTools(
  world: World,
  a: Actor,
  calls: readonly ToolCall[],
  opts: CallOptions = {},
): void {
  if (a.stopped || calls.length === 0) return;
  const before = a.t;
  think(a);
  const ids = calls.map(() => newToolUseId(a.rng));
  const blocks: Block[] = [];
  if (opts.text !== undefined) blocks.push({ type: 'text', text: opts.text });
  calls.forEach((c, i) =>
    blocks.push({ type: 'tool_use', id: ids[i] ?? '', name: c.tool, input: c.input }),
  );
  const output =
    opts.output ??
    (calls.some((c) => c.tool === 'Write' || c.tool === 'Edit')
      ? TOKENS.outputWrite
      : TOKENS.outputToolCall);
  const msgEnd = message(world, a, blocks, output);
  let end = msgEnd;
  let pre = msgEnd;
  calls.forEach((c, i) => {
    if (a.stopped) return;
    pre += draw(a.rng, DIST.preHookLagMs);
    const toolUseId = ids[i] ?? '';
    const finish = runOne(world, a, c, toolUseId, pre, before);
    end = Math.max(end, finish);
  });
  a.t = end;
}

function runOne(
  world: World,
  a: Actor,
  c: ToolCall,
  toolUseId: string,
  pre: number,
  idleSince: number,
): number {
  const truth = truthOf(world, a);
  const intervention = a.interventions.get(a.calls);
  a.interventions.delete(a.calls);
  a.calls += 1;
  truth.toolCalls += 1;
  a.toolStats[c.statKey ?? 'otherToolCount'] =
    (a.toolStats[c.statKey ?? 'otherToolCount'] ?? 0) + 1;

  const preKind: EventKind = c.tool === 'AskUserQuestion' ? 'question' : 'tool_start';
  const preTs = pre;
  let release = pre;
  if (intervention) {
    // The user acts while the agent is thinking, after its previous tool ended and before this PreToolUse.
    const clickTs = Math.max(idleSince + 200, preTs - a.rng.int(1_500, 6_000));
    if (intervention.type === 'message') {
      const ref = uuidV4(a.rng);
      pushApp(
        world,
        clickTs,
        a,
        'message',
        'queued',
        'none',
        { message_ref: ref, chars: intervention.text.length },
        intervention.text,
      );
      pushApp(
        world,
        preTs + a.rng.int(8, 25),
        a,
        'message',
        'delivered',
        'none',
        { message_ref: ref, chars: intervention.text.length, via: 'PreToolUse' },
        intervention.text,
      );
    } else if (intervention.type === 'pause') {
      const ref = uuidV4(a.rng);
      pushApp(world, clickTs, a, 'pause', 'applied', 'none', {
        control_ref: ref,
        hold: 'next_pre_tool_use',
      });
      release = preTs + intervention.holdMs;
      pushApp(world, release, a, 'resume', 'applied', 'none', { control_ref: ref });
      release += a.rng.int(8, 25);
    } else {
      const ref = uuidV4(a.rng);
      pushApp(world, clickTs, a, 'stop_agent', 'queued', 'native_dialog', { control_ref: ref });
      pushApp(world, preTs + a.rng.int(8, 25), a, 'stop_agent', 'applied', 'native_dialog', {
        control_ref: ref,
        via: 'PreToolUse',
        decision: 'deny',
      });
    }
  }

  pushHook(
    world,
    preTs,
    {
      ...common(world, a),
      hook_event_name: 'PreToolUse',
      tool_name: c.tool,
      tool_input: c.input,
      tool_use_id: toolUseId,
    },
    preKind,
  );

  if (intervention?.type === 'stop') {
    // A denied call has no PostToolUse (spike item e): the tool_use stays open on purpose.
    world.truth.pending.push({
      toolUseId,
      agentKey: a.key,
      tool: c.tool,
      reason: 'denied_by_stop_agent',
    });
    a.stopped = true;
    a.deniedTool = c.tool;
    a.pending += 60;
    return preTs + 30;
  }

  if (c.permission === true) {
    const reqTs = preTs + a.rng.int(5, 30);
    pushHook(
      world,
      reqTs,
      {
        ...common(world, a),
        hook_event_name: 'PermissionRequest',
        tool_name: c.tool,
        tool_input: c.input,
        permission_suggestions: [
          { type: 'addDirectories', directories: [world.project.root], destination: 'session' },
          { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
        ],
      },
      'permission_request',
    );
    pushHook(
      world,
      reqTs + a.rng.int(600, 1_500),
      {
        session_id: world.sessionId,
        transcript_path: world.transcriptPath,
        cwd: world.project.root,
        hook_event_name: 'Notification',
        message: `Claude needs your permission to use ${c.tool}`,
        notification_type: 'permission_prompt',
      },
      'notification',
    );
    release = Math.max(release, reqTs) + (c.humanMs ?? draw(a.rng, DIST.humanAnswerMs));
  } else if (c.humanMs !== undefined) {
    release = Math.max(release, preTs) + c.humanMs;
  }

  const post = release + c.durationMs + a.rng.int(1, 12);
  if (c.error !== undefined) {
    truth.toolErrors += 1;
    if (c.tool === 'Bash' || c.tool === 'PowerShell') {
      const cmd = c.input.command;
      if (typeof cmd === 'string') world.failedCommands.add(cmd);
    }
    pushHook(
      world,
      post,
      {
        ...common(world, a),
        hook_event_name: 'PostToolUseFailure',
        tool_name: c.tool,
        tool_input: c.input,
        tool_use_id: toolUseId,
        error: c.error,
        is_interrupt: false,
        duration_ms: c.durationMs,
      },
      'tool_error',
    );
  } else {
    if (c.writes !== undefined) truth.filesWritten.add(c.writes);
    if (c.reads !== undefined) truth.filesRead.add(c.reads);
    if (c.writes !== undefined && c.correction === true) {
      const set = world.truth.corrections.get(a.key) ?? new Set<string>();
      set.add(c.writes);
      world.truth.corrections.set(a.key, set);
    }
    if ((c.tool === 'Bash' || c.tool === 'PowerShell') && a.area === 'qa') {
      const cmd = c.input.command;
      const already = world.truth.reverifications.some(
        (r) => r.agentKey === a.key && r.command === cmd,
      );
      if (typeof cmd === 'string' && world.failedCommands.has(cmd) && !already)
        world.truth.reverifications.push({ agentKey: a.key, command: cmd });
    }
    pushHook(
      world,
      post,
      {
        ...common(world, a),
        hook_event_name: 'PostToolUse',
        tool_name: c.tool,
        tool_input: c.input,
        tool_response: c.response,
        tool_use_id: toolUseId,
        duration_ms: c.durationMs,
      },
      'tool_end',
    );
  }
  a.pending += c.resultTokens;
  return post;
}

// -------------------------------------------------------------------------------------- agent spawns

export interface ChildRun {
  readonly actor: Actor;
  /** Runs the child program from `actor.t`; returns its final text (`last_assistant_message`). */
  readonly run: () => string;
}

export interface SpawnSpec {
  readonly agentType: string;
  readonly description: string;
  readonly prompt: string;
  /** Builds the child actor (start time, prompt id) and its program. */
  readonly make: (start: number) => ChildRun;
}

function agentResponse(child: Actor, text: string, durationMs: number, prompt: string): JsonObject {
  const u = child.lastUsage ?? {
    input_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 0,
  };
  const total =
    u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens + u.output_tokens;
  return {
    status: 'completed',
    prompt,
    agentId: child.agentId ?? '',
    agentType: child.agentType ?? '',
    content: [{ type: 'text', text }],
    resolvedModel: child.model,
    totalDurationMs: durationMs,
    totalTokens: total,
    totalToolUseCount: child.calls,
    usage: {
      input_tokens: u.input_tokens,
      cache_creation_input_tokens: u.cache_creation_input_tokens,
      cache_read_input_tokens: u.cache_read_input_tokens,
      output_tokens: u.output_tokens,
      service_tier: 'standard',
    },
    toolStats: { ...child.toolStats },
    canContinueAgent: true,
  };
}

/** SubagentStart hook of a child that is about to run. */
function startChild(world: World, child: Actor): void {
  pushHook(
    world,
    child.t,
    {
      ...common(world, child, { mode: false, effort: false }),
      hook_event_name: 'SubagentStart',
    },
    'agent_start',
  );
}

/** SubagentStop hook; `background` lists the running background task as Claude Code does. */
function stopChild(
  world: World,
  child: Actor,
  text: string,
  background: { readonly description: string } | undefined,
): void {
  if (child.interventions.size > 0)
    throw new Error(
      `intervention never applied on ${child.name}: call(s) ${[...child.interventions.keys()].join(', ')}`,
    );
  const ts = child.t + child.rng.int(30, 200);
  child.t = ts;
  pushHook(
    world,
    ts,
    {
      ...common(world, child),
      hook_event_name: 'SubagentStop',
      stop_hook_active: false,
      agent_transcript_path: agentTranscriptPath(
        world.project,
        world.sessionId,
        child.agentId ?? '',
      ),
      last_assistant_message: text,
      background_tasks: background
        ? [
            {
              id: child.agentId ?? '',
              type: 'subagent',
              status: 'running',
              description: background.description,
              agent_type: child.agentType ?? '',
            },
          ]
        : [],
      session_crons: [],
    },
    'agent_end',
  );
  const truth = truthOf(world, child);
  truth.end = ts;
}

/**
 * One message with N `Agent` tool calls (foreground, run concurrently), as the techlead does with the leads of a
 * wave and a lead with the subs of a group. Returns the child actors (for wave accounting).
 */
export function spawn(
  world: World,
  a: Actor,
  specs: readonly SpawnSpec[],
  text?: string,
): { actors: Actor[]; pres: number[]; posts: number[] } {
  const out = { actors: [] as Actor[], pres: [] as number[], posts: [] as number[] };
  if (a.stopped || specs.length === 0) return out;
  think(a);
  const ids = specs.map(() => newToolUseId(a.rng));
  const inputs: JsonObject[] = specs.map((s) => ({
    description: s.description,
    prompt: s.prompt,
    subagent_type: s.agentType,
  }));
  const blocks: Block[] = [];
  if (text !== undefined) blocks.push({ type: 'text', text });
  specs.forEach((_, i) =>
    blocks.push({ type: 'tool_use', id: ids[i] ?? '', name: 'Agent', input: inputs[i] ?? {} }),
  );
  let pre = message(world, a, blocks, TOKENS.outputToolCall);
  let end = pre;
  const truth = truthOf(world, a);
  specs.forEach((spec, i) => {
    pre += draw(a.rng, DIST.preHookLagMs);
    const toolUseId = ids[i] ?? '';
    const input = inputs[i] ?? {};
    a.calls += 1;
    truth.toolCalls += 1;
    a.toolStats.otherToolCount = (a.toolStats.otherToolCount ?? 0) + 1;
    pushHook(
      world,
      pre,
      {
        ...common(world, a),
        hook_event_name: 'PreToolUse',
        tool_name: 'Agent',
        tool_input: input,
        tool_use_id: toolUseId,
      },
      'tool_start',
    );
    const child = spec.make(pre + draw(a.rng, DIST.spawnLagMs));
    startChild(world, child.actor);
    const finalText = child.run();
    stopChild(world, child.actor, finalText, undefined);
    const post = child.actor.t + draw(a.rng, DIST.returnLagMs);
    const duration = post - pre;
    pushHook(
      world,
      post,
      {
        ...common(world, a),
        hook_event_name: 'PostToolUse',
        tool_name: 'Agent',
        tool_input: input,
        tool_response: agentResponse(child.actor, finalText, duration - 2, spec.prompt),
        tool_use_id: toolUseId,
        duration_ms: duration,
      },
      'tool_end',
    );
    a.pending += draw(a.rng, TOKENS.resultAgent);
    out.actors.push(child.actor);
    out.pres.push(pre);
    out.posts.push(post);
    end = Math.max(end, post);
  });
  a.t = end;
  return out;
}

/**
 * Background spawn (`async_launched`): the PostToolUse arrives right away; the child keeps running and its
 * SubagentStop lists itself in `background_tasks`. Returns the child's end time.
 */
export function spawnBackground(
  world: World,
  a: Actor,
  spec: SpawnSpec,
): { child: Actor; toolUseId: string; end: number; text: string } {
  think(a);
  const toolUseId = newToolUseId(a.rng);
  const input: JsonObject = {
    description: spec.description,
    prompt: spec.prompt,
    subagent_type: spec.agentType,
    run_in_background: true,
  };
  let pre = message(
    world,
    a,
    [{ type: 'tool_use', id: toolUseId, name: 'Agent', input }],
    TOKENS.outputToolCall,
  );
  pre += draw(a.rng, DIST.preHookLagMs);
  const truth = truthOf(world, a);
  a.calls += 1;
  truth.toolCalls += 1;
  pushHook(
    world,
    pre,
    {
      ...common(world, a),
      hook_event_name: 'PreToolUse',
      tool_name: 'Agent',
      tool_input: input,
      tool_use_id: toolUseId,
    },
    'tool_start',
  );
  const child = spec.make(pre + draw(a.rng, DIST.spawnLagMs));
  startChild(world, child.actor);
  const outputFile = `C:\\Users\\usuario\\AppData\\Local\\Temp\\claude\\${world.project.slug}\\${world.sessionId}\\tasks\\${child.actor.agentId ?? ''}.output`;
  const post = child.actor.t + a.rng.int(10, 40);
  pushHook(
    world,
    post,
    {
      ...common(world, a),
      hook_event_name: 'PostToolUse',
      tool_name: 'Agent',
      tool_input: input,
      tool_response: {
        isAsync: true,
        status: 'async_launched',
        agentId: child.actor.agentId ?? '',
        description: spec.description,
        resolvedModel: child.actor.model,
        prompt: spec.prompt,
        outputFile,
        canReadOutputFile: true,
        canContinueAgent: true,
      },
      tool_use_id: toolUseId,
      duration_ms: post - pre,
    },
    'tool_end',
  );
  a.t = post;
  a.pending += 120;
  const text = child.run();
  stopChild(world, child.actor, text, { description: spec.description });
  return { child: child.actor, toolUseId, end: child.actor.t, text };
}

/** Final message of an agent (its report), with no tool call. */
export function finalMessage(world: World, a: Actor, text: string): string {
  think(a, a.stopped ? [1_500, 6_000] : DIST.thinkMs);
  a.t = message(world, a, [{ type: 'text', text }], a.stopped ? [40, 200] : TOKENS.outputReport);
  return text;
}

// ------------------------------------------------------------------------------- main-thread events

export function sessionStart(world: World, main: Actor): void {
  pushHook(
    world,
    main.t,
    {
      session_id: world.sessionId,
      transcript_path: world.transcriptPath,
      cwd: world.project.root,
      hook_event_name: 'SessionStart',
      source: 'startup',
    },
    'session_start',
  );
}

export function userPrompt(world: World, main: Actor, prompt: string): void {
  main.promptId = uuidV4(main.rng);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main, { effort: false }),
      hook_event_name: 'UserPromptSubmit',
      prompt,
    },
    'prompt',
  );
  main.pending += Math.ceil(prompt.length / 3) + 30;
}

export function stop(
  world: World,
  main: Actor,
  text: string,
  background: readonly { id: string; description: string; agentType: string }[] = [],
): void {
  main.t += main.rng.int(40, 200);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main),
      hook_event_name: 'Stop',
      stop_hook_active: false,
      last_assistant_message: text,
      background_tasks: background.map((b) => ({
        id: b.id,
        type: 'subagent',
        status: 'running',
        description: b.description,
        agent_type: b.agentType,
      })),
      session_crons: [],
    },
    'stop',
  );
}

/** Claude Code shows "waiting for your input" after 60 s of idle prompt. */
export function idleNotification(world: World, ts: number): void {
  pushHook(
    world,
    ts,
    {
      session_id: world.sessionId,
      transcript_path: world.transcriptPath,
      cwd: world.project.root,
      hook_event_name: 'Notification',
      message: 'Claude is waiting for your input',
      notification_type: 'idle_prompt',
    },
    'notification',
  );
}

/** Waits for the human to type the next prompt (with the idle notification when it takes over 60 s). */
export function humanPrompt(world: World, main: Actor, prompt: string): void {
  const wait = draw(main.rng, DIST.humanPromptMs);
  if (wait > 60_000) idleNotification(world, main.t + 60_000 + main.rng.int(0, 900));
  main.t += wait;
  userPrompt(world, main, prompt);
}

export function taskNotification(
  world: World,
  main: Actor,
  bg: { child: Actor; toolUseId: string; text: string; description: string },
): void {
  const id = bg.child.agentId ?? '';
  const u = bg.child.lastUsage;
  const tokens = u
    ? u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens + u.output_tokens
    : 0;
  const truth = truthOf(world, bg.child);
  const prompt = [
    '<task-notification>',
    `<task-id>${id}</task-id>`,
    `<tool-use-id>${bg.toolUseId}</tool-use-id>`,
    `<output-file>C:\\Users\\usuario\\AppData\\Local\\Temp\\claude\\${world.project.slug}\\${world.sessionId}\\tasks\\${id}.output</output-file>`,
    '<status>completed</status>',
    `<summary>Agent "${bg.description}" finished</summary>`,
    `<result>${bg.text}</result>`,
    `<usage><subagent_tokens>${String(tokens)}</subagent_tokens><tool_uses>${String(bg.child.calls)}</tool_uses><duration_ms>${String(truth.end - truth.start)}</duration_ms></usage>`,
    '</task-notification>',
  ].join('\n');
  main.t = Math.max(main.t, bg.child.t) + main.rng.int(200, 900);
  userPrompt(world, main, prompt);
}

/**
 * Auto-compaction of the main thread: PreCompact -> internal summarizer (SubagentStop with `agent_type: ""`
 * and no SubagentStart, as captured in the spike) -> SessionStart(source compact) -> PostCompact.
 */
export function compact(world: World, main: Actor, summary: string): void {
  main.t += main.rng.int(500, 2_000);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main, { mode: false, effort: false }),
      hook_event_name: 'PreCompact',
      trigger: 'auto',
      custom_instructions: null,
    },
    'compact',
  );
  const summarizerId = newAgentId(world.rng);
  const stopTs = main.t + main.rng.int(25_000, 70_000);
  pushHook(
    world,
    stopTs,
    {
      session_id: world.sessionId,
      transcript_path: world.transcriptPath,
      cwd: world.project.root,
      prompt_id: main.promptId,
      permission_mode: 'default',
      agent_id: summarizerId,
      agent_type: '',
      effort: { level: main.effort },
      hook_event_name: 'SubagentStop',
      stop_hook_active: false,
      agent_transcript_path: agentTranscriptPath(world.project, world.sessionId, summarizerId),
      last_assistant_message: summary,
      background_tasks: [],
      session_crons: [],
    },
    'agent_end',
  );
  world.truth.agents.set(summarizerId, {
    key: summarizerId,
    agentId: summarizerId,
    agentType: '',
    name: '',
    role: 'internal',
    parent: null,
    start: stopTs,
    end: stopTs,
    toolCalls: 0,
    toolErrors: 0,
    messages: 0,
    tokens: { input: 0, output: 0, cache_creation: 0, cache_read: 0 },
    filesWritten: new Set(),
    filesRead: new Set(),
  });
  main.t = stopTs + main.rng.int(60, 120);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main, { mode: false, effort: false }),
      hook_event_name: 'SessionStart',
      source: 'compact',
      model: main.model,
    },
    'session_start',
  );
  main.t += main.rng.int(40, 90);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main, { mode: false, effort: false }),
      hook_event_name: 'PostCompact',
      trigger: 'auto',
      compact_summary: summary,
    },
    'compact',
  );
  // The context restarts from the system prompt plus the summary.
  main.cached = draw(main.rng, TOKENS.sharedPrefix);
  main.pending = draw(main.rng, [2_000, 5_000]);
}

export function sessionEnd(world: World, main: Actor): void {
  main.t += draw(main.rng, [20_000, 300_000]);
  pushHook(
    world,
    main.t,
    {
      ...common(world, main, { mode: false, effort: false }),
      hook_event_name: 'SessionEnd',
      reason: 'other',
    },
    'session_end',
  );
  const truth = truthOf(world, main);
  truth.end = main.t;
}

export function projectFile(world: World, relative: string): string {
  return abs(world.project, relative);
}
