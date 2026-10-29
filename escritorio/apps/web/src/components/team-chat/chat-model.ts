// "Conversa do time" (2026-10-29, pedido do usuário): the agents of a session talking to each other in plain words, built
// from the events the app already has. Pure (no React, no `t()`); `chat-text.ts` turns a message into the sentence.
//
//  - TechLead -> lead: each `Agent`/`Task` call of the main thread is a call by name ("Frontend, preciso de você: …").
//  - lead -> TechLead: the `agent_start` of an agent the main thread called is its "Ok, chefe!".
//  - lead -> its team: the calls a lead (or any non-main agent) makes in a row become one line ("Vou pedir pro UI (…) e pro
//    CRO e Analytics (…)"), so the chat stays short.
//  - anyone -> whoever called it: the `agent_end` is the "Pronto, chefe!", with the first sentence of the report and the
//    STATUS line of the team's report format read as the tone (pronto, com ressalvas, travado, deu problema).
//  - Você -> main thread: the prompts; main thread -> Você: the text of the end of each turn and the questions.
//
// Everything quoted from an event (the task description, the report, the prompt) is AGENT CONTENT: it stays a plain string
// here and the view renders it as text only (`PlainText`). The events arrive already masked by the main.
import { resolveAgent, type NormalizedEvent } from '@escritorio/contracts';

/** The kinds the chat reads (one `getSessionTimeline` filter and the live feed). */
export const CHAT_EVENT_KINDS = [
  'prompt',
  'tool_start',
  'agent_start',
  'agent_end',
  'stop',
  'question',
] as const satisfies readonly NormalizedEvent['kind'][];

const SPAWN_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

/** Messages kept on screen; older ones drop off the top. */
export const CHAT_MAX_MESSAGES = 200;
/** Calls of the same agent closer than this become one "Vou pedir…" line. */
export const PLAN_WINDOW_MS = 120_000;
/** Longest quoted task, summary and prompt (characters; the view wraps). */
export const TASK_MAX = 90;
export const SUMMARY_MAX = 180;
export const PROMPT_MAX = 180;

export type PartyRole = 'user' | 'techlead' | 'lead' | 'sub' | 'visitor';

/** Who speaks or is spoken to. `label` and `callName` are app text (catalog), never agent content. */
export interface ChatParty {
  /** `user`, `main` or the agent id. */
  readonly key: string;
  readonly role: PartyRole;
  /** Picks the portrait (catalog name, or the visitor's type). `null` for the user. */
  readonly portrait: string | null;
  /** Full name for the header ("Lead de Frontend"). */
  readonly label: string;
  /** How the others call it ("Frontend"). */
  readonly callName: string;
}

export type ChatTone = 'ok' | 'caveat' | 'blocked' | 'failed' | 'stopped';

export interface PlanItem {
  readonly party: ChatParty;
  readonly task: string | null;
}

export type ChatLine =
  | { readonly kind: 'user'; readonly text: string }
  | { readonly kind: 'call'; readonly task: string | null }
  | { readonly kind: 'ack' }
  | { readonly kind: 'plan'; readonly items: readonly PlanItem[] }
  | {
      readonly kind: 'done';
      readonly tone: ChatTone;
      readonly summary: string | null;
      readonly task: string | null;
    }
  | { readonly kind: 'reply'; readonly text: string }
  | { readonly kind: 'question'; readonly text: string };

export interface ChatMessage {
  readonly id: string;
  readonly atMs: number;
  readonly from: ChatParty;
  /** `null`: said to the whole team (a plan). */
  readonly to: ChatParty | null;
  readonly line: ChatLine;
  /** Picks one of the phrasings of the line (stable for the same message). */
  readonly variant: number;
}

// ------------------------------------------------------------------------------------------------ parties

/** The user: the view names it ("Você"), the model leaves the label empty. */
export const USER_PARTY: ChatParty = {
  key: 'user',
  role: 'user',
  portrait: null,
  label: '',
  callName: '',
};

/** The main thread: TechLead when the session started with `/techlead` (same rule as the office), else "Claude Códigos". */
export function mainParty(techlead: boolean): ChatParty {
  if (techlead) {
    const entry = resolveAgent('techlead');
    return {
      key: 'main',
      role: 'techlead',
      portrait: 'techlead',
      label: entry.label,
      callName: entry.label,
    };
  }
  const visitor = resolveAgent(null);
  return {
    key: 'main',
    role: 'visitor',
    portrait: 'main',
    label: visitor.label,
    callName: visitor.label,
  };
}

/** A sub-agent by its `agent_type` (team catalog or visitor). */
export function agentParty(key: string, agentType: string | null): ChatParty {
  const resolved = resolveAgent(agentType ?? '');
  if (resolved.kind === 'team') {
    const callName =
      resolved.role === 'lead' ? resolved.label.replace(/^Lead de /, '') : resolved.label;
    return {
      key,
      role: resolved.role === 'techlead' ? 'techlead' : resolved.role,
      portrait: resolved.name,
      label: resolved.label,
      callName,
    };
  }
  // A visitor says what it is ("Visitante (general-purpose)"): the type is untrusted text, the view shows it as text only.
  const typed =
    agentType === null || agentType === ''
      ? resolved.label
      : `${resolved.label} (${clip(agentType, 40)})`;
  return {
    key,
    role: 'visitor',
    portrait: agentType === null || agentType === '' ? 'visitor' : agentType,
    label: typed,
    callName: resolved.label,
  };
}

// ------------------------------------------------------------------------------------------------ text helpers

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function record(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Cuts at a word boundary and adds "…". */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/, '')}…`;
}

/** Markdown and decorations out, one line of plain words. */
function plain(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/^\s*(?:[-+•>]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SENTENCE_END = /[.!?…](?=\s|$)/;

/** The first sentence of a line (the whole line when it has no end mark). */
function firstSentence(text: string): string {
  const match = SENTENCE_END.exec(text);
  return match === null ? text : text.slice(0, match.index + 1);
}

/** Ends with a period unless it already ends with a mark. */
export function sentence(text: string): string {
  return /[.!?…:]$/.test(text) ? text : `${text}.`;
}

// Task codes of the team's briefings ("O0-IN-01", "R29-FE-A", "O1-FE-01.2") and short area prefixes ("UI:", "Perf-SEO:").
const TASK_CODE = /^(?=[A-Z0-9.-]*\d)[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,6}){1,3}(?:\.\d+)*\s*[:—–-]?\s*/;
const TRAILING_TASK_CODE =
  /\s+\(?(?=[A-Z0-9.-]*\d)[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,6}){1,3}(?:\.\d+)*\)?$/;
const AREA_PREFIX = /^[A-Za-zÀ-ú/&-]{1,12}:\s+/;

/** The task of a call, from the tool's `description` (or the first sentence of the prompt). */
export function taskOf(description: string | null, prompt: string | null): string | null {
  let text = description === null ? null : plain(description);
  if (text !== null) {
    text = text
      .replace(TASK_CODE, '')
      .replace(AREA_PREFIX, '')
      .replace(TRAILING_TASK_CODE, '')
      .trim();
  }
  if (text === null || text === '') {
    const first = prompt === null ? null : firstMeaningfulLine(prompt);
    text = first === null ? null : firstSentence(first);
  }
  return text === null || text === '' ? null : clip(text, TASK_MAX);
}

function firstMeaningfulLine(text: string): string | null {
  let fenced = false;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced || trimmed === '' || /^#{1,6}\s/.test(trimmed) || trimmed.startsWith('|')) continue;
    if (/^[-=*_]{3,}$/.test(trimmed)) continue;
    const line = plain(trimmed);
    if (line !== '') return line;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ reports

/** "STATUS: CONCLUIDO_COM_RESSALVAS" and friends, without accents, upper case. */
function toneOfStatus(word: string): ChatTone | null {
  const w = word.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (/RESSALVA|PARCIAL|CAVEAT|PARTIAL/.test(w)) return 'caveat';
  if (/BLOQUEAD|BLOCKED|IMPEDID/.test(w)) return 'blocked';
  if (/REPROVAD|FALH|FAIL|ERRO/.test(w)) return 'failed';
  if (/CONCLU|APROVAD|PRONT|ENTREGU|DONE|COMPLET|^OK$/.test(w)) return 'ok';
  return null;
}

// The SDK tells the caller that the report went by another path; that is not something the agent "said".
const HANDBACK_STUB = /report was delivered to you as a message/i;

export interface ReportGist {
  readonly tone: ChatTone | null;
  readonly summary: string | null;
}

/**
 * The tone (from a "STATUS: …" line) and the first real sentence of a report. Headings, tables, code, "Tarefa: …" lines and
 * the status line itself are skipped.
 */
export function gistOf(report: string | null): ReportGist {
  if (report === null || HANDBACK_STUB.test(report)) return { tone: null, summary: null };
  let tone: ChatTone | null = null;
  let fenced = false;
  for (const raw of report.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced || trimmed === '' || trimmed.startsWith('|') || /^[-=*_]{3,}$/.test(trimmed))
      continue;
    if (/^#{1,6}\s/.test(trimmed)) continue;
    let line = plain(trimmed);
    const status = /^status\s*:\s*([A-Za-zÀ-ú_]+)[.!]?\s*(.*)$/i.exec(line);
    if (status !== null) {
      tone ??= toneOfStatus(status[1] ?? '');
      const rest = (status[2] ?? '').trim();
      // "STATUS: CONCLUÍDO, com 2 desvios" qualifies the status: it is a caveat, not the summary.
      if (rest.startsWith(',') || rest.startsWith('(')) {
        if (tone === 'ok') tone = 'caveat';
        continue;
      }
      line = rest;
      if (line === '') continue;
    }
    if (/^(?:tarefa|task|agente|agent|lead|sub)\s*:/i.test(line)) continue;
    return { tone, summary: clip(sentence(firstSentence(line)), SUMMARY_MAX) };
  }
  return { tone, summary: null };
}

/** The report text of an `agent_end`: SDK `handback_report.text`, hook `last_assistant_message`, or a plain `result`. */
function reportOf(event: NormalizedEvent): string | null {
  const payload = event.payload;
  const handback = record(payload.handback_report);
  return (
    str(handback?.text) ??
    str(payload.handback_report) ??
    str(payload.last_assistant_message) ??
    str(payload.result)
  );
}

function toneOfEnd(event: NormalizedEvent, reportTone: ChatTone | null): ChatTone {
  const status = str(event.payload.status)?.toLowerCase() ?? null;
  if (status === 'failed' || status === 'error') return 'failed';
  if (status === 'stopped' || status === 'killed' || status === 'cancelled') return 'stopped';
  return reportTone ?? 'ok';
}

// ------------------------------------------------------------------------------------------------ prompts and turns

// What Claude Code injects as a "prompt" without the user typing it: the end of a background task, the hand-back of a
// sub-agent, the output of a local command.
const INJECTED_PROMPT =
  /^\s*<(?:task-notification|agent-message|local-command-[\w-]+|command-[\w-]+|system-reminder)\b/i;
const MARKUP_TAG = /<\/?[a-z][\w-]*(?:\s[^<>]{0,300})?>/gi;

/**
 * The words of a prompt without `/techlead`, the "[Tipo: …]" header of Novo projeto and wrapper tags (a paste arrives as
 * `<pasted_content …>`); `null` for what Claude Code injected on its own.
 */
export function promptText(prompt: string): string | null {
  if (INJECTED_PROMPT.test(prompt)) return null;
  const cleaned = prompt
    .replace(MARKUP_TAG, ' ')
    .replace(/^\s*\/techlead\b/i, '')
    .replace(/^\s*\[[^\]]{0,200}\]/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned === '' ? null : clip(cleaned, PROMPT_MAX);
}

// USO-08: the CLI's own "Not logged in · Please run /login" is not the TechLead talking.
function isLoginNotice(text: string): boolean {
  return text.length <= 160 && /not logged in/i.test(text) && /\/login/i.test(text);
}

/** The first sentence of the end of a turn (`stop` of the main thread). */
export function turnText(text: string): string | null {
  if (isLoginNotice(text)) return null;
  const line = firstMeaningfulLine(text);
  return line === null ? null : clip(sentence(firstSentence(line)), SUMMARY_MAX);
}

function isTechleadPrompt(event: NormalizedEvent): boolean {
  const prompt = str(event.payload.prompt);
  return prompt !== null && /^\/techlead\b/i.test(prompt.trimStart());
}

// ------------------------------------------------------------------------------------------------ the conversation

interface Spawn {
  readonly toolUseId: string | null;
  readonly parent: ChatParty;
  readonly childType: string | null;
  readonly task: string | null;
  childKey: string | null;
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** By time; same instant by event id (UUIDv7, creation order), so the order never depends on how the events arrived. */
function byTime(a: NormalizedEvent, b: NormalizedEvent): number {
  const delta = Date.parse(a.ts) - Date.parse(b.ts);
  if (delta !== 0) return delta;
  return a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0;
}

/**
 * The conversation of one session, oldest first, at most {@link CHAT_MAX_MESSAGES}. The events may come in any order, with
 * repeats (stored pages plus the live feed): each event id counts once.
 */
export function buildConversation(input: readonly NormalizedEvent[]): ChatMessage[] {
  const seen = new Set<string>();
  const events: NormalizedEvent[] = [];
  for (const event of input) {
    if (seen.has(event.event_id)) continue;
    seen.add(event.event_id);
    events.push(event);
  }
  events.sort(byTime);

  const firstMainPrompt = events.find((e) => e.kind === 'prompt' && e.agent_id === undefined);
  const main = mainParty(firstMainPrompt !== undefined && isTechleadPrompt(firstMainPrompt));

  const parties = new Map<string, ChatParty>([['main', main]]);
  const partyOf = (agentId: string | undefined, agentType: string | undefined): ChatParty => {
    if (agentId === undefined) return main;
    const known = parties.get(agentId);
    if (known !== undefined && (known.role !== 'visitor' || agentType === undefined)) return known;
    const party = agentParty(agentId, agentType ?? null);
    parties.set(agentId, party);
    return party;
  };

  const spawnsByToolUse = new Map<string, Spawn>();
  const spawnOfAgent = new Map<string, Spawn>();
  const unlinked: Spawn[] = [];
  const acked = new Set<string>();
  const ended = new Set<string>();
  const messages: ChatMessage[] = [];
  let lastTurnText: string | null = null;

  const push = (message: Omit<ChatMessage, 'variant'>) => {
    messages.push({ ...message, variant: hash(message.id) });
  };

  /** The call that started an agent: by `tool_use_id` (SDK), else the oldest open call of the same type (hooks). */
  const linkAgent = (event: NormalizedEvent): Spawn | null => {
    const agentId = event.agent_id;
    if (agentId === undefined) return null;
    const known = spawnOfAgent.get(agentId);
    if (known !== undefined) return known;
    let spawn: Spawn | undefined =
      event.tool_use_id === undefined ? undefined : spawnsByToolUse.get(event.tool_use_id);
    if (spawn === undefined && event.agent_type !== undefined) {
      spawn = unlinked.find((s) => s.childKey === null && s.childType === event.agent_type);
    }
    if (spawn === undefined) return null;
    spawn.childKey = agentId;
    const index = unlinked.indexOf(spawn);
    if (index >= 0) unlinked.splice(index, 1);
    spawnOfAgent.set(agentId, spawn);
    return spawn;
  };

  for (const event of events) {
    const atMs = Date.parse(event.ts);
    if (!Number.isFinite(atMs)) continue;
    switch (event.kind) {
      case 'prompt': {
        if (event.agent_id !== undefined) break;
        const text = promptText(str(event.payload.prompt) ?? '');
        if (text !== null) {
          push({
            id: event.event_id,
            atMs,
            from: USER_PARTY,
            to: main,
            line: { kind: 'user', text },
          });
        }
        break;
      }
      case 'tool_start': {
        if (event.tool === undefined || !SPAWN_TOOLS.has(event.tool)) break;
        if (event.tool_use_id !== undefined && spawnsByToolUse.has(event.tool_use_id)) break;
        const input = record(event.payload.tool_input);
        const childType = str(input?.subagent_type) ?? str(event.target) ?? null;
        const task = taskOf(str(input?.description), str(input?.prompt));
        const parent = partyOf(event.agent_id, event.agent_type);
        const spawn: Spawn = {
          toolUseId: event.tool_use_id ?? null,
          parent,
          childType,
          task,
          childKey: null,
        };
        if (event.tool_use_id !== undefined) spawnsByToolUse.set(event.tool_use_id, spawn);
        unlinked.push(spawn);
        const child = agentParty(`call:${event.tool_use_id ?? event.event_id}`, childType);
        if (parent.key === 'main') {
          push({ id: event.event_id, atMs, from: main, to: child, line: { kind: 'call', task } });
          break;
        }
        // A lead calling its team: one line per burst of calls.
        const last = messages[messages.length - 1];
        if (
          last?.line.kind === 'plan' &&
          last.from.key === parent.key &&
          atMs - last.atMs <= PLAN_WINDOW_MS
        ) {
          messages[messages.length - 1] = {
            ...last,
            line: { kind: 'plan', items: [...last.line.items, { party: child, task }] },
          };
        } else {
          push({
            id: event.event_id,
            atMs,
            from: parent,
            to: null,
            line: { kind: 'plan', items: [{ party: child, task }] },
          });
        }
        break;
      }
      case 'agent_start': {
        if (event.agent_id === undefined || event.agent_type === '') break;
        const spawn = linkAgent(event);
        const self = partyOf(event.agent_id, event.agent_type ?? spawn?.childType ?? undefined);
        if (acked.has(self.key)) break;
        acked.add(self.key);
        // Only the ones the main thread called answer out loud; the subs of a lead just get to work.
        const calledByMain = spawn === null ? self.role === 'lead' : spawn.parent.key === 'main';
        if (!calledByMain) break;
        push({ id: event.event_id, atMs, from: self, to: main, line: { kind: 'ack' } });
        break;
      }
      case 'agent_end': {
        if (event.agent_id === undefined || event.agent_type === '') break;
        const spawn = linkAgent(event);
        const self = partyOf(event.agent_id, event.agent_type ?? spawn?.childType ?? undefined);
        if (ended.has(self.key)) break;
        ended.add(self.key);
        const gist = gistOf(reportOf(event));
        push({
          id: event.event_id,
          atMs,
          from: self,
          to: spawn?.parent ?? (self.role === 'lead' ? main : null),
          line: {
            kind: 'done',
            tone: toneOfEnd(event, gist.tone),
            summary: gist.summary,
            task: spawn?.task ?? null,
          },
        });
        break;
      }
      case 'stop': {
        if (event.agent_id !== undefined) break;
        const raw = str(event.payload.result) ?? str(event.payload.last_assistant_message);
        const text = raw === null ? null : turnText(raw);
        // The SDK and the hook may both report the end of the same turn.
        if (text === null || text === lastTurnText) break;
        lastTurnText = text;
        push({
          id: event.event_id,
          atMs,
          from: main,
          to: USER_PARTY,
          line: { kind: 'reply', text },
        });
        break;
      }
      case 'question': {
        const text = str(event.target) ?? questionTextOf(event);
        if (text === null) break;
        push({
          id: event.event_id,
          atMs,
          from: partyOf(event.agent_id, event.agent_type),
          to: USER_PARTY,
          line: { kind: 'question', text: clip(text.replace(/\s+/g, ' ').trim(), SUMMARY_MAX) },
        });
        break;
      }
      default:
        break;
    }
  }
  return messages.length > CHAT_MAX_MESSAGES
    ? messages.slice(messages.length - CHAT_MAX_MESSAGES)
    : messages;
}

/** The first question of an `AskUserQuestion` input, when the event has no readable target. */
function questionTextOf(event: NormalizedEvent): string | null {
  const input = record(event.payload.tool_input);
  const questions = input?.questions;
  if (!Array.isArray(questions)) return null;
  return str(record(questions[0])?.question);
}
