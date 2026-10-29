import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { AGENT_CATALOG } from '../../../packages/contracts/src/agents.ts';

import {
  buildTeamScene,
  leafTool,
  MAX_TEAM_AGENTS,
  probeFileName,
  selectTeam,
  spoolFileFor,
  type SpoolLine,
  type TeamScene,
} from './team-spool.ts';

const START = Date.parse('2026-10-28T12:00:00.000Z');
const CONFIG_DIR = String.raw`C:\Temp\sandbox\claude-config`;
const REDUCE_SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts', 'reduce-scene.mjs');
const workDir = mkdtempSync(path.join(tmpdir(), 'perf-team-spool-'));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function scene(agents: number, seed = 7): TeamScene {
  return buildTeamScene({ agents, startMs: START, claudeConfigDir: CONFIG_DIR, seed });
}

interface Reduced {
  readonly lines: number;
  readonly schemaInvalid: number;
  readonly rejected: number;
  readonly sessions: readonly {
    readonly sessionId: string;
    readonly inScene: number;
    readonly teamAgents: number;
    readonly visitors: number;
    readonly working: number;
  }[];
}

let counter = 0;

/**
 * The lines through the REAL schema, normalizer and office-state reducer (scripts/reduce-scene.mjs, a child process:
 * the sources of the other packages are not part of this package's type-check), viewed `afterMs` after the last line.
 */
function reduce(lines: readonly SpoolLine[], afterMs = 1000): Reduced {
  counter += 1;
  const file = path.join(workDir, `spool-${String(counter)}.jsonl`);
  writeFileSync(
    file,
    lines
      .map(
        (entry) => `${JSON.stringify(entry)}
`,
      )
      .join(''),
  );
  const out = execFileSync(process.execPath, [REDUCE_SCRIPT, file, '--after-ms', String(afterMs)], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(out) as Reduced;
}

function onlySession(reduced: Reduced) {
  expect(reduced.sessions).toHaveLength(1);
  const [session] = reduced.sessions;
  if (session === undefined) throw new Error('no session');
  return session;
}

describe('selectTeam', () => {
  it('has every agent of the catalog when asked for the whole team', () => {
    const team = selectTeam(MAX_TEAM_AGENTS);
    expect(team).toHaveLength(MAX_TEAM_AGENTS);
    expect(new Set(team.map((entry) => entry.name)).size).toBe(MAX_TEAM_AGENTS);
    expect(team.map((entry) => entry.name).sort()).toEqual(
      AGENT_CATALOG.map((entry) => entry.name).sort(),
    );
  });

  it('is TechLead + 8 leads for 9 agents (the second point of the curve)', () => {
    const team = selectTeam(9);
    expect(team[0]?.role).toBe('techlead');
    expect(team.slice(1).every((entry) => entry.role === 'lead')).toBe(true);
    expect(team).toHaveLength(9);
  });

  it('never has a sub without its lead for any size', () => {
    for (let count = 1; count <= MAX_TEAM_AGENTS; count += 1) {
      const names = new Set(selectTeam(count).map((entry) => entry.name));
      for (const entry of selectTeam(count)) {
        if (entry.lead !== null && entry.role === 'sub' && count >= 9) {
          expect(names.has(entry.lead)).toBe(true);
        }
      }
    }
  });

  it('rejects sizes outside 1..the team size', () => {
    expect(() => selectTeam(0)).toThrow(RangeError);
    expect(() => selectTeam(MAX_TEAM_AGENTS + 1)).toThrow(RangeError);
    expect(() => selectTeam(2.5)).toThrow(RangeError);
  });
});

describe('buildTeamScene', () => {
  it('writes lines that the real SpoolLineSchema and normalizer accept', () => {
    const built = scene(MAX_TEAM_AGENTS);
    // session start + prompt + TechLead leaf tool + (Agent call, spawn, leaf tool) for each of the others
    expect(built.initialLines).toHaveLength(3 + (MAX_TEAM_AGENTS - 1) * 3);
    const reduced = reduce(built.initialLines);
    expect(reduced.lines).toBe(built.initialLines.length);
    expect(reduced.schemaInvalid).toBe(0);
    expect(reduced.rejected).toBe(0);
  });

  it('is deterministic for a seed and different for another', () => {
    expect(scene(MAX_TEAM_AGENTS, 1).initialLines).toEqual(scene(MAX_TEAM_AGENTS, 1).initialLines);
    expect(scene(MAX_TEAM_AGENTS, 1).initialLines).not.toEqual(scene(MAX_TEAM_AGENTS, 2).initialLines);
  });

  it('has unique event ids, timestamps in order and the same session everywhere', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const ids = built.initialLines.map((entry) => entry.event_id);
    expect(new Set(ids).size).toBe(ids.length);
    const stamps = built.initialLines.map((entry) => Date.parse(entry.spool_ts));
    expect([...stamps].sort((a, b) => a - b)).toEqual(stamps);
    expect(stamps[0]).toBe(START);
    for (const entry of built.initialLines) {
      expect(entry.payload.session_id).toBe(built.sessionId);
    }
  });

  it('puts the transcript path inside the claude config folder of the sandbox, never in ~/.claude', () => {
    const built = scene(5);
    for (const entry of built.initialLines) {
      const transcript = entry.payload.transcript_path;
      expect(typeof transcript === 'string' && transcript.startsWith(CONFIG_DIR)).toBe(true);
    }
  });

  it('gives the spawned agents distinct valid agent ids and none to the TechLead', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const ids = built.agents.map((agent) => agent.agentId);
    expect(ids[0]).toBeNull();
    const spawned = ids.slice(1);
    expect(new Set(spawned).size).toBe(MAX_TEAM_AGENTS - 1);
    for (const id of spawned) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it('reduces to the whole team in the scene, all with a tool open (none idle or sleeping)', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const session = onlySession(reduce(built.initialLines));
    expect(session.sessionId).toBe(built.sessionId);
    expect(session.inScene).toBe(MAX_TEAM_AGENTS);
    expect(session.teamAgents).toBe(MAX_TEAM_AGENTS);
    expect(session.visitors).toBe(0);
    expect(session.working).toBe(MAX_TEAM_AGENTS);
  });

  it('keeps the whole team working long after the last line while a tool is open (no sleep within 4 minutes)', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const session = onlySession(reduce(built.initialLines, 4 * 60_000));
    expect(session.inScene).toBe(MAX_TEAM_AGENTS);
    expect(session.working).toBe(MAX_TEAM_AGENTS);
  });

  it('reduces to 9 agents for the 9-agent curve point and to 1 for the TechLead alone', () => {
    expect(onlySession(reduce(scene(9).initialLines)).inScene).toBe(9);
    expect(onlySession(reduce(scene(1).initialLines)).inScene).toBe(1);
  });

  it('has no visitor: the main thread is the TechLead and the others resolve to the catalog', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const session = onlySession(reduce(built.initialLines));
    expect(session.teamAgents).toBe(MAX_TEAM_AGENTS);
    expect(session.visitors).toBe(0);
    expect(built.agents.map((agent) => agent.name).sort()).toEqual(
      AGENT_CATALOG.map((entry) => entry.name).sort(),
    );
  });
});

describe('churn', () => {
  it('swaps one agent per call: closes the open leaf tool, opens another', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const churn = built.createChurn();
    const lines = churn.next(START + 60_000);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.payload.hook_event_name).toBe('PostToolUse');
    expect(lines[1]?.payload.hook_event_name).toBe('PreToolUse');
    expect(lines[0]?.payload.tool_use_id).not.toBe(lines[1]?.payload.tool_use_id);
    expect(churn.swaps).toBe(1);
  });

  it('visits every agent in turn and keeps the whole team working after many swaps', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const churn = built.createChurn();
    const all: SpoolLine[] = [...built.initialLines];
    const touched = new Set<unknown>();
    for (let step = 0; step < 100; step += 1) {
      const lines = churn.next(START + 60_000 + step * 500);
      for (const entry of lines) touched.add(entry.payload.agent_id ?? 'main');
      all.push(...lines);
    }
    expect(touched.size).toBe(MAX_TEAM_AGENTS);
    const reduced = reduce(all);
    expect(reduced.rejected).toBe(0);
    expect(reduced.schemaInvalid).toBe(0);
    const session = onlySession(reduced);
    expect(session.inScene).toBe(MAX_TEAM_AGENTS);
    expect(session.working).toBe(MAX_TEAM_AGENTS);
  });

  it('uses all six leaf tools across the team', () => {
    const built = scene(MAX_TEAM_AGENTS);
    const churn = built.createChurn();
    const tools = new Set<unknown>();
    for (const entry of built.initialLines) tools.add(entry.payload.tool_name);
    for (let step = 0; step < 120; step += 1) {
      for (const entry of churn.next(START + 60_000 + step)) tools.add(entry.payload.tool_name);
    }
    for (const tool of ['Read', 'Edit', 'Grep', 'Write', 'Bash', 'Glob', 'Agent']) {
      expect(tools.has(tool)).toBe(true);
    }
  });
});

describe('leafTool', () => {
  it('is deterministic and cycles through six tools', () => {
    const entry = AGENT_CATALOG[3];
    if (entry === undefined) throw new Error('catalog is empty');
    const tools = Array.from({ length: 6 }, (_v, index) => leafTool('C:\\p', entry, index).tool);
    expect(new Set(tools).size).toBe(6);
    expect(leafTool('C:\\p', entry, 4)).toEqual(leafTool('C:\\p', entry, 4));
  });
});

describe('probe (RNF-02 marker)', () => {
  it('is a Read of a uniquely named file by the main thread, closed 120 ms later', () => {
    const built = scene(3);
    const probe = built.probe(42, START + 5000);
    expect(probe.start.payload.tool_name).toBe('Read');
    expect(probe.start.payload.agent_id).toBeUndefined();
    const input = probe.start.payload.tool_input as { file_path: string };
    expect(input.file_path.endsWith(probeFileName(42))).toBe(true);
    expect(probeFileName(42)).toBe('probe-0042.txt');
    expect(probe.end.payload.tool_use_id).toBe(probe.start.payload.tool_use_id);
    expect(Date.parse(probe.end.spool_ts) - Date.parse(probe.start.spool_ts)).toBe(120);
    const reduced = reduce([...built.initialLines, probe.start, probe.end]);
    expect(reduced.rejected).toBe(0);
    expect(reduced.schemaInvalid).toBe(0);
  });

  it('gives different probes different markers and different event ids', () => {
    const built = scene(3);
    const a = built.probe(1, START);
    const b = built.probe(2, START);
    expect(a.start.event_id).not.toBe(b.start.event_id);
    expect(JSON.stringify(a.start.payload)).not.toBe(JSON.stringify(b.start.payload));
  });
});

describe('spoolFileFor', () => {
  it('puts the session under the UTC day of its first line', () => {
    const file = spoolFileFor(
      'C:\\data\\Escritorio',
      'abc-123',
      Date.parse('2026-10-28T23:59:59Z'),
    );
    expect(file.replaceAll('\\', '/')).toBe('C:/data/Escritorio/spool/2026-10-28/abc-123.jsonl');
  });
});
