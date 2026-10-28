// Unit tests of the audit trail (O3-CORR-2.2, QA-102): the event and the local line it builds, the payload guard (no
// free text, no path), the local record (append only, rotation, disk failure) and the `audited` outcome mapping.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  USER_ACTION_REDACT_VERSION,
  UserActionEventSchema,
  createUuidV7Generator,
  problem,
  type UserActionEvent,
} from '@escritorio/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import {
  APP_ACTIONS_FILE,
  APP_ACTIONS_ROTATED_FILE,
  AppActionLineSchema,
  audited,
  createAppActionLog,
  createAuditTrail,
  outcomeOfProblem,
  type AppActionLine,
  type AppActionLogFs,
} from './audit-trail.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const SHA = 'a'.repeat(64);
const NOW = Date.parse('2026-10-28T12:00:00.000Z');

let tmp: string | undefined;
afterEach(async () => {
  if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

function harness() {
  const events: UserActionEvent[] = [];
  const lines: AppActionLine[] = [];
  const warnings: string[] = [];
  const trail = createAuditTrail({
    submit: (batch) => events.push(...batch),
    local: { append: (l) => lines.push(l), flush: () => Promise.resolve() },
    newId: createUuidV7Generator({ now: () => NOW }),
    now: () => NOW,
    warn: (c) => warnings.push(c),
  });
  return { trail, events, lines, warnings };
}

describe('createAuditTrail', () => {
  it('with a session: one valid user_action event from the app, no text', () => {
    const h = harness();
    h.trail.record({
      action: 'approve_once',
      outcome: 'applied',
      confirmation: 'card',
      sessionId: SESSION,
      agentId: 'a7ef54b8dcf846b4e',
      toolUseId: 'toolu_01',
      tool: 'Bash',
      contentSha256: SHA,
      payload: { request_id: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b', decision: 'allow_once' },
    });
    expect(h.lines).toEqual([]);
    expect(h.events).toHaveLength(1);
    const e = h.events[0];
    expect(UserActionEventSchema.safeParse(e).success).toBe(true);
    expect(e).toMatchObject({
      kind: 'user_action',
      source: 'app',
      session_id: SESSION,
      project_dir: null,
      agent_id: 'a7ef54b8dcf846b4e',
      tool_use_id: 'toolu_01',
      tool: 'Bash',
      action: 'approve_once',
      outcome: 'applied',
      confirmation: 'card',
      content_sha256: SHA,
      redact_version: USER_ACTION_REDACT_VERSION,
      ts: '2026-10-28T12:00:00.000Z',
    });
  });

  it('without a session: one strict local line (no project dir, no agent)', () => {
    const h = harness();
    h.trail.record({
      action: 'delete_project',
      outcome: 'applied',
      confirmation: 'native_dialog',
      sessionId: null,
      projectDir: 'C:\\Users\\x\\proj',
      payload: { project_id: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b', sessions: 3 },
    });
    expect(h.events).toEqual([]);
    expect(h.lines).toHaveLength(1);
    expect(AppActionLineSchema.safeParse(h.lines[0]).success).toBe(true);
    expect(JSON.stringify(h.lines[0])).not.toContain('Users');
  });

  it('a payload with free text or a path is replaced, the line stays', () => {
    for (const bad of [
      { text: 'olá mundo' },
      { file: 'C:\\Users\\x\\.claude\\settings.json' },
      { file: '/home/x/y' },
      { 'Bad Key': 1 },
      Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`k${String(i)}`, i])),
    ]) {
      const h = harness();
      h.trail.record({
        action: 'install_hooks',
        outcome: 'applied',
        confirmation: 'native_dialog',
        sessionId: null,
        payload: bad,
      });
      expect(h.lines[0]?.payload).toEqual({ payload_invalid: true });
      expect(h.warnings).toContain('audit_payload_invalid');
    }
  });

  it('an event the contract refuses still leaves a local line; an invalid tool name is dropped', () => {
    const h = harness();
    h.trail.record({
      action: 'message',
      outcome: 'queued',
      confirmation: 'none',
      sessionId: 'x',
      payload: {},
    });
    expect(h.events).toEqual([]);
    expect(h.lines).toHaveLength(1);
    expect(h.warnings).toContain('audit_event_invalid');
    h.trail.record({
      action: 'deny',
      outcome: 'applied',
      confirmation: 'card',
      sessionId: SESSION,
      tool: 'tool with spaces',
      payload: {},
    });
    expect(h.events[0]?.tool).toBeUndefined();
  });

  it('never throws (a failing sink is a warning)', () => {
    const trail = createAuditTrail({
      submit: () => {
        throw new Error('ingestor down');
      },
      local: {
        append: () => {
          throw new Error('disk');
        },
        flush: () => Promise.resolve(),
      },
      newId: createUuidV7Generator(),
      now: () => NOW,
      warn: () => undefined,
    });
    expect(() => {
      trail.record({
        action: 'pause',
        outcome: 'failed',
        confirmation: 'none',
        sessionId: SESSION,
        payload: {},
      });
      trail.record({
        action: 'set_api_key',
        outcome: 'applied',
        confirmation: 'native_dialog',
        sessionId: null,
        payload: {},
      });
    }).not.toThrow();
  });
});

describe('createAppActionLog', () => {
  const line = (i: number): AppActionLine => ({
    v: 1,
    id: createUuidV7Generator({ now: () => NOW + i })(),
    ts: new Date(NOW + i).toISOString(),
    source: 'app',
    redact_version: USER_ACTION_REDACT_VERSION,
    action: 'install_hooks',
    outcome: 'applied',
    confirmation: 'native_dialog',
    payload: { n: i },
  });

  it('appends one JSON line per action, strict and parseable', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-audit-'));
    const dir = path.join(tmp, 'audit');
    const log = createAppActionLog({ dir, warn: () => undefined });
    log.append(line(1));
    log.append(line(2));
    await log.flush();
    const text = await readFile(path.join(dir, APP_ACTIONS_FILE), 'utf8');
    const rows = text.trimEnd().split('\n');
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(AppActionLineSchema.safeParse(JSON.parse(row)).success).toBe(true);
  });

  it('refuses a line outside the schema', async () => {
    const warnings: string[] = [];
    const appended: string[] = [];
    const fs: AppActionLogFs = {
      mkdir: () => Promise.resolve(),
      appendFile: (_f, d) => {
        appended.push(d);
        return Promise.resolve();
      },
      size: () => Promise.reject(new Error('ENOENT')),
      rename: () => Promise.resolve(),
    };
    const log = createAppActionLog({ dir: 'C:\\x', fs, warn: (c) => warnings.push(c) });
    log.append({ ...line(1), extra: 'texto' } as AppActionLine);
    await log.flush();
    expect(appended).toEqual([]);
    expect(warnings).toEqual(['audit_local_line_invalid']);
  });

  it('rotates at the cap, keeping one previous file', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-audit-'));
    const dir = path.join(tmp, 'audit');
    const one = `${JSON.stringify(line(0))}\n`;
    const log = createAppActionLog({
      dir,
      maxBytes: Buffer.byteLength(one) * 2,
      warn: () => undefined,
    });
    for (let i = 0; i < 5; i += 1) log.append(line(i));
    await log.flush();
    const live = (await readFile(path.join(dir, APP_ACTIONS_FILE), 'utf8')).trimEnd().split('\n');
    const old = (await readFile(path.join(dir, APP_ACTIONS_ROTATED_FILE), 'utf8'))
      .trimEnd()
      .split('\n');
    expect(live.map((r) => (JSON.parse(r) as AppActionLine).payload.n)).toEqual([4]);
    expect(old.map((r) => (JSON.parse(r) as AppActionLine).payload.n)).toEqual([2, 3]);
  });

  it('continues an existing file (append only) and rotates by its size', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-audit-'));
    const dir = path.join(tmp, 'audit');
    const first = createAppActionLog({ dir, warn: () => undefined });
    first.append(line(1));
    await first.flush();
    const second = createAppActionLog({ dir, warn: () => undefined });
    second.append(line(2));
    await second.flush();
    const rows = (await readFile(path.join(dir, APP_ACTIONS_FILE), 'utf8')).trimEnd().split('\n');
    expect(rows).toHaveLength(2);
  });

  it('a disk failure is a warning; the next write tries again', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-audit-'));
    // A FILE where the folder should be: mkdir fails.
    const dir = path.join(tmp, 'audit');
    await writeFile(dir, 'not a folder', 'utf8');
    const warnings: string[] = [];
    const log = createAppActionLog({ dir, warn: (c) => warnings.push(c) });
    log.append(line(1));
    await log.flush();
    expect(warnings).toEqual(['audit_local_write_failed']);
    await rm(dir, { force: true });
    log.append(line(2));
    await log.flush();
    const rows = (await readFile(path.join(dir, APP_ACTIONS_FILE), 'utf8')).trimEnd().split('\n');
    expect(rows).toHaveLength(1);
  });
});

describe('audited', () => {
  it('maps the result to the outcome and records once', async () => {
    const h = harness();
    const base = { action: 'remove_api_key', sessionId: null } as const;
    await audited(h.trail, base, (note) => {
      note.confirmation = 'native_dialog';
      return Promise.resolve({ ok: true, data: { outcome: 'removed' } });
    });
    await audited(h.trail, base, (note) => {
      note.confirmation = 'native_dialog';
      return Promise.resolve({ ok: true, data: { outcome: 'cancelled' } });
    });
    await audited(h.trail, base, () =>
      Promise.resolve({ ok: false, error: problem('OPERATION_IN_PROGRESS') }),
    );
    await audited(h.trail, base, () =>
      Promise.resolve({ ok: false, error: problem('ENCRYPTION_UNAVAILABLE') }),
    );
    await expect(audited(h.trail, base, () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    expect(h.lines.map((l) => [l.outcome, l.confirmation, l.payload.error ?? null])).toEqual([
      ['applied', 'native_dialog', null],
      ['cancelled', 'native_dialog', null],
      ['rejected', 'none', 'OPERATION_IN_PROGRESS'],
      ['failed', 'none', 'ENCRYPTION_UNAVAILABLE'],
      ['failed', 'none', 'INTERNAL_ERROR'],
    ]);
  });

  it('records nothing for a delegated call (the control API records it)', async () => {
    const h = harness();
    await audited(h.trail, { action: 'pause', sessionId: SESSION }, (note) => {
      note.delegated = true;
      return Promise.resolve({ ok: false, error: problem('RATE_LIMITED') });
    });
    expect(h.events).toEqual([]);
    expect(h.lines).toEqual([]);
  });

  it('outcomeOfProblem: 4xx rejected, 5xx and unknown failed', () => {
    expect(outcomeOfProblem('CONFLICT')).toBe('rejected');
    expect(outcomeOfProblem('HOST_UNAVAILABLE')).toBe('failed');
    expect(outcomeOfProblem('INTERNAL_ERROR')).toBe('failed');
    expect(outcomeOfProblem('NOPE')).toBe('failed');
  });
});
