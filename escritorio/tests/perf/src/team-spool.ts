// Generator of the spool for the measurement scenes (O3-QA-01.3): one Claude Code session in which the agents of the
// team (TechLead + 8 leads + 24 subs, `AGENT_CATALOG` of @escritorio/contracts) are working AT THE SAME TIME, written in
// the format of the native hook (`SpoolLineSchema`), so the app ingests them through the real pipeline
// (spool -> ingestor -> SQLite -> IPC -> reducer -> scene). Nothing here talks to the app: it only builds lines.
//
// Shape of the session (what a real run of the team looks like):
//   * the main thread is the TechLead (first prompt starts with `/techlead`) and holds one open `Agent` call per lead;
//   * every lead holds one open `Agent` call per sub of its area (the catalog fallback and the `Agent` target link them);
//   * every agent also has a "leaf" tool open (Read, Edit, Write, Grep, Glob, Bash), so the scene shows 33 characters
//     doing something (typing, reading, running a command) and none of them falls asleep (an open tool never sleeps);
//   * `createChurn` keeps the scene alive: each call closes the leaf tool of the next agent (round-robin) and opens a
//     new one, so balloons, poses and the list keep changing as in a long run.
//
// `agents` < 33 picks a prefix of the hierarchy (TechLead, then the 8 leads, then the subs area by area) so the curve
// "9 agents x 33 agents" of RNF-04 uses the same generator. The generator is deterministic for a given seed.
//
// Pure Node (no Electron). Relative imports with `.ts` and erasable syntax only.
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

import { AGENT_CATALOG, type AgentEntry } from '../../../packages/contracts/src/agents.ts';

import { createRng, hex, newSessionId, uuidV7 } from './rng.ts';

/** The envelope the native hook writes (`SpoolLineSchema` of @escritorio/contracts). */
export interface SpoolLine {
  readonly schema_version: 1;
  readonly event_id: string;
  readonly spool_ts: string;
  readonly source: 'hook';
  readonly redact_version: string;
  readonly project_dir: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** `redact_version` the fixtures use: the lines are synthetic and carry nothing to redact. */
export const SCENE_REDACT_VERSION = '0.0.0-fixture+000000000000';
export const MAX_TEAM_AGENTS = AGENT_CATALOG.length;

export interface SceneAgent {
  /** Catalog name (`agent_type`): `techlead`, `lead-qa`, `qa-performance-carga`... */
  readonly name: string;
  readonly role: AgentEntry['role'];
  readonly area: AgentEntry['area'];
  /** Catalog name of the parent that spawns it; null for the TechLead. */
  readonly parent: string | null;
  /** `agent_id` of the hook events; null for the main thread (the TechLead). */
  readonly agentId: string | null;
}

/** The first `count` agents of the team in the order they join the scene. */
export function selectTeam(count: number): AgentEntry[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_TEAM_AGENTS) {
    throw new RangeError(`agents must be an integer between 1 and ${String(MAX_TEAM_AGENTS)}`);
  }
  const techlead = AGENT_CATALOG.filter((entry) => entry.role === 'techlead');
  const leads = AGENT_CATALOG.filter((entry) => entry.role === 'lead');
  const subsByLead = leads.map((lead) =>
    AGENT_CATALOG.filter((entry) => entry.role === 'sub' && entry.lead === lead.name),
  );
  const interleavedSubs: AgentEntry[] = [];
  for (let round = 0; round < 3; round += 1) {
    for (const subs of subsByLead) {
      const sub = subs[round];
      if (sub !== undefined) interleavedSubs.push(sub);
    }
  }
  return [...techlead, ...leads, ...interleavedSubs].slice(0, count);
}

interface LeafTool {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly response: Readonly<Record<string, unknown>>;
}

const AREA_DIRS: Readonly<Record<AgentEntry['area'], string>> = {
  techlead: 'docs',
  frontend: 'apps\\web\\src',
  backend: 'apps\\api\\src',
  dados: 'packages\\db\\src',
  infra: 'infra',
  design: 'design',
  qa: 'tests',
  seguranca: 'docs\\seguranca',
  mobile: 'apps\\mobile\\src',
  video: 'video',
  social: 'social',
};

const FILE_NAMES = [
  'index.ts',
  'schema.ts',
  'routes.ts',
  'client.ts',
  'layout.tsx',
  'tokens.css',
  'plan.md',
  'queue.ts',
  'config.json',
  'service.ts',
] as const;

const GREP_PATTERNS = ['TODO', 'export function', 'useEffect', 'SELECT', 'timeout'] as const;
const COMMANDS = [
  'pnpm test',
  'pnpm lint',
  'git status',
  'pnpm typecheck',
  'node --version',
] as const;

/** Leaf tool number `index` of `agent`: the six tools the scene animates, deterministic. */
export function leafTool(projectDir: string, agent: AgentEntry, index: number): LeafTool {
  const dir = `${projectDir}\\${AREA_DIRS[agent.area]}`;
  const file = `${dir}\\${FILE_NAMES[index % FILE_NAMES.length] ?? 'index.ts'}`;
  switch (index % 6) {
    case 0:
      return { tool: 'Read', input: { file_path: file }, response: { type: 'text' } };
    case 1:
      return {
        tool: 'Edit',
        input: { file_path: file, old_string: 'const a = 1;', new_string: 'const a = 2;' },
        response: { filePath: file, success: true },
      };
    case 2:
      return {
        tool: 'Grep',
        input: { pattern: GREP_PATTERNS[index % GREP_PATTERNS.length] ?? 'TODO', path: dir },
        response: { mode: 'files_with_matches', numFiles: 2 },
      };
    case 3:
      return {
        tool: 'Write',
        input: { file_path: file, content: '// synthetic scene content\n' },
        response: { type: 'update', filePath: file },
      };
    case 4:
      return {
        tool: 'Bash',
        input: {
          command: COMMANDS[index % COMMANDS.length] ?? 'git status',
          description: 'synthetic scene command',
        },
        response: { stdout: '', stderr: '', interrupted: false },
      };
    default:
      return {
        tool: 'Glob',
        input: { pattern: '**/*.ts', path: dir },
        response: { filenames: [file], numFiles: 1 },
      };
  }
}

export interface TeamSceneOptions {
  /** Number of agents in the scene, 1..33 (33 = the whole team). */
  readonly agents: number;
  /** Timestamp of the first line; the following ones are `stepMs` apart. */
  readonly startMs: number;
  /** Folder the transcript paths point to (the files are never created). */
  readonly claudeConfigDir: string;
  readonly seed?: number;
  readonly sessionId?: string;
  /** Fictitious project path (the app never touches it). */
  readonly projectDir?: string;
  readonly stepMs?: number;
}

export interface Churn {
  /** Lines (a `PostToolUse` and a `PreToolUse`) that swap the leaf tool of the next agent, stamped `atMs`. */
  next(atMs: number): SpoolLine[];
  /** Agents whose leaf tool was swapped so far. */
  readonly swaps: number;
}

export interface TeamScene {
  readonly sessionId: string;
  readonly projectDir: string;
  readonly agents: readonly SceneAgent[];
  /** The session start, the prompt and, for every agent, its spawn and its first leaf tool. */
  readonly initialLines: readonly SpoolLine[];
  createChurn(): Churn;
  /** A `PreToolUse` and its `PostToolUse` for a unique Read of `probe-<n>.txt` by the main thread (RNF-02 marker). */
  probe(n: number, atMs: number): { readonly start: SpoolLine; readonly end: SpoolLine };
}

function projectDirFor(seedHex: string): string {
  return `C:\\Users\\usuario\\projetos\\carga-${seedHex}`;
}

/** The marker a probe puts in the file name; the page watcher looks for `probe-` followed by four digits. */
export function probeFileName(n: number): string {
  return `probe-${String(n).padStart(4, '0')}.txt`;
}

export function buildTeamScene(options: TeamSceneOptions): TeamScene {
  const rng = createRng(options.seed ?? 20261028);
  const sessionId = options.sessionId ?? newSessionId(rng);
  const team = selectTeam(options.agents);
  const projectDir = options.projectDir ?? projectDirFor(hex(rng, 6));
  const transcriptPath = path.win32.join(
    options.claudeConfigDir,
    'projects',
    projectDir.replaceAll(/[:\\]/g, '-'),
    `${sessionId}.jsonl`,
  );
  const promptId = `${hex(rng, 8)}-${hex(rng, 4)}-4${hex(rng, 3)}-8${hex(rng, 3)}-${hex(rng, 12)}`;
  const stepMs = options.stepMs ?? 40;

  const agents: SceneAgent[] = team.map((entry) => ({
    name: entry.name,
    role: entry.role,
    area: entry.area,
    parent: entry.lead,
    agentId: entry.role === 'techlead' ? null : `a${hex(rng, 16)}`,
  }));

  const base = (agent: SceneAgent | undefined, hookEvent: string): Record<string, unknown> => ({
    session_id: sessionId,
    transcript_path: transcriptPath,
    cwd: projectDir,
    prompt_id: promptId,
    permission_mode: 'default',
    ...(agent?.agentId === null || agent === undefined
      ? {}
      : { agent_id: agent.agentId, agent_type: agent.name }),
    hook_event_name: hookEvent,
  });

  const line = (ms: number, payload: Record<string, unknown>): SpoolLine => ({
    schema_version: 1,
    event_id: uuidV7(rng, ms),
    spool_ts: new Date(ms).toISOString(),
    source: 'hook',
    redact_version: SCENE_REDACT_VERSION,
    project_dir: projectDir,
    payload,
  });

  const toolUseId = (): string => `toolu_${hex(rng, 24)}`;
  const leafOpen = new Map<string, { id: string; tool: LeafTool }>();
  const leafCount = new Map<string, number>();

  const preTool = (
    ms: number,
    agent: SceneAgent | undefined,
    id: string,
    tool: string,
    input: Record<string, unknown>,
  ): SpoolLine =>
    line(ms, {
      ...base(agent, 'PreToolUse'),
      tool_name: tool,
      tool_input: input,
      tool_use_id: id,
    });

  const postTool = (
    ms: number,
    agent: SceneAgent | undefined,
    id: string,
    tool: string,
    input: Record<string, unknown>,
    response: Record<string, unknown>,
  ): SpoolLine =>
    line(ms, {
      ...base(agent, 'PostToolUse'),
      tool_name: tool,
      tool_input: input,
      tool_response: response,
      tool_use_id: id,
      duration_ms: 40,
    });

  const entryOf = (agent: SceneAgent): AgentEntry => {
    const found = team.find((entry) => entry.name === agent.name);
    if (found === undefined) throw new Error(`agent ${agent.name} is not in the scene`);
    return found;
  };

  const openLeaf = (ms: number, agent: SceneAgent): SpoolLine => {
    const index = leafCount.get(agent.name) ?? 0;
    leafCount.set(agent.name, index + 1);
    const tool = leafTool(projectDir, entryOf(agent), index + agents.indexOf(agent));
    const id = toolUseId();
    leafOpen.set(agent.name, { id, tool });
    return preTool(ms, agent, id, tool.tool, { ...tool.input });
  };

  const initial: SpoolLine[] = [];
  let clock = options.startMs;
  const tick = (): number => {
    const ms = clock;
    clock += stepMs;
    return ms;
  };

  initial.push(line(tick(), { ...base(undefined, 'SessionStart'), source: 'startup' }));
  initial.push(
    line(tick(), {
      ...base(undefined, 'UserPromptSubmit'),
      prompt: '/techlead Carga sintetica de medicao de desempenho (33 agentes)',
    }),
  );

  const techlead = agents[0];
  if (techlead === undefined) throw new Error('the scene needs at least the TechLead');
  initial.push(openLeaf(tick(), techlead));
  // Leads first, then subs: a sub is spawned by its lead, a lead by the TechLead.
  const spawnOrder = [
    ...agents.slice(1).filter((a) => a.role === 'lead'),
    ...agents.filter((a) => a.role === 'sub'),
  ];
  for (const agent of spawnOrder) {
    const parent = agents.find((candidate) => candidate.name === agent.parent) ?? techlead;
    initial.push(
      preTool(tick(), parent, toolUseId(), 'Agent', {
        description: `Trabalho de ${agent.name}`,
        prompt: 'Carga sintetica de medicao.',
        subagent_type: agent.name,
      }),
    );
    initial.push(line(tick(), { ...base(agent, 'SubagentStart') }));
    initial.push(openLeaf(tick(), agent));
  }

  let swaps = 0;
  return {
    sessionId,
    projectDir,
    agents,
    initialLines: initial,
    createChurn() {
      let cursor = 0;
      return {
        get swaps() {
          return swaps;
        },
        next(atMs) {
          const agent = agents[cursor % agents.length];
          cursor += 1;
          if (agent === undefined) return [];
          const open = leafOpen.get(agent.name);
          const lines: SpoolLine[] = [];
          if (open !== undefined) {
            lines.push(
              postTool(
                atMs,
                agent,
                open.id,
                open.tool.tool,
                { ...open.tool.input },
                { ...open.tool.response },
              ),
            );
          }
          lines.push(openLeaf(atMs + 1, agent));
          swaps += 1;
          return lines;
        },
      };
    },
    probe(n, atMs) {
      const file = `${projectDir}\\${probeFileName(n)}`;
      const id = toolUseId();
      const input = { file_path: file };
      return {
        start: preTool(atMs, undefined, id, 'Read', input),
        end: postTool(atMs + 120, undefined, id, 'Read', input, { type: 'text' }),
      };
    },
  };
}

/** `<dataDir>\spool\<AAAA-MM-DD>\<session>.jsonl`, the day being the UTC day of `firstTsMs`. */
export function spoolFileFor(dataDir: string, sessionId: string, firstTsMs: number): string {
  const day = new Date(firstTsMs).toISOString().slice(0, 10);
  return path.join(dataDir, 'spool', day, `${sessionId}.jsonl`);
}

/** Appends the lines in ONE write (the ingestor holds a trailing partial line until its newline). */
export async function appendSpoolLines(
  file: string,
  lines: readonly (SpoolLine | Record<string, unknown>)[],
): Promise<void> {
  if (lines.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, lines.map((entry) => `${JSON.stringify(entry)}\n`).join(''), 'utf8');
}
