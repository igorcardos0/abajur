// SR-044 / SR-045 / SR-046 / SR-050 against temporary folders that imitate the layouts (never the real ~/.claude).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { uuidv7, type NormalizedEvent } from '@escritorio/contracts';

import type { DataQueries } from '../ingest/ports.ts';
import { InlineIngestService } from '../ingest/service.ts';
import { REPO_ROOT, dayDir, removeDir, spoolLine, tempDir, until } from '../ingest/test-support.ts';
import { createSessionDocuments, parseWave } from './documents.ts';
import { checkFile, checkLexical, type PolicyFs } from './path-policy.ts';
import { allowlistedUsageLine, createTranscriptReader } from './reader.ts';
import { capText } from './text-cap.ts';

const dirs: string[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const FIXTURES = path.join(REPO_ROOT, 'tests/fixtures/spike/payloads/transcripts');
const CANARY = `sk-ant-api03-${'K'.repeat(93)}AA`;

function tryLink(target: string, at: string, type: 'junction' | 'file'): boolean {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch {
    return false; // file symlinks need Developer Mode / privilege on Windows
  }
}

describe('path policy (SR-044)', () => {
  const root = 'C:\\Users\\u\\.claude\\projects';
  const evil = [
    'C:\\Users\\u\\.claude\\projects\\..\\..\\.ssh\\id_ed25519.jsonl',
    'C:\\Users\\u\\.ssh\\id_ed25519',
    'C:\\Users\\u\\.claude\\projects\\p\\x.json',
    'C:\\Users\\u\\.claude\\projects\\p\\x.jsonl:stream',
    'C:\\Users\\u\\.claude\\projects\\p\\x.jsonl.',
    'C:\\Users\\u\\.claude\\projects\\p\\x.jsonl ',
    '\\\\host\\share\\x.jsonl',
    '//host/share/x.jsonl',
    '\\\\?\\C:\\Users\\u\\.claude\\projects\\p\\x.jsonl',
    '\\\\.\\C:\\Users\\u\\.claude\\projects\\p\\x.jsonl',
    '\\\\?\\UNC\\host\\share\\x.jsonl',
    'relative\\x.jsonl',
    'C:\\Users\\u\\.claude\\projects\\p\\NUL.jsonl',
    'C:\\Users\\u\\.claude\\projects\\p\\x\0.jsonl',
    'C:\\Users\\u\\.claude\\projectsX\\p\\x.jsonl',
    'C:\\Users\\u\\.claude\\projects',
  ];
  it.each(evil)('rejects %j without any filesystem call', (candidate) => {
    const lstat = vi.fn<PolicyFs['lstatSync']>();
    const realpath = vi.fn<PolicyFs['realpathSync']>();
    const result = checkFile(root, candidate, ['.jsonl'], {
      lstatSync: lstat,
      realpathSync: realpath,
    });
    expect(result.ok).toBe(false);
    expect(lstat).not.toHaveBeenCalled();
    expect(realpath).not.toHaveBeenCalled();
  });

  it('accepts a plain path lexically', () => {
    expect(checkLexical(root, `${root}\\p\\s.jsonl`, ['.jsonl']).ok).toBe(true);
  });

  it('rejects a junction (and a file symlink when the OS allows creating one) inside projects', () => {
    const base = tempDir('policy');
    dirs.push(base);
    const projects = path.join(base, '.claude', 'projects');
    const outside = path.join(base, 'outside');
    fs.mkdirSync(projects, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.jsonl'), 'x\n');
    expect(tryLink(outside, path.join(projects, 'evil'), 'junction')).toBe(true);
    expect(checkFile(projects, path.join(projects, 'evil', 'secret.jsonl'), ['.jsonl'])).toEqual({
      ok: false,
      reason: 'link_or_junction',
    });
    fs.mkdirSync(path.join(projects, 'p'));
    if (
      tryLink(path.join(outside, 'secret.jsonl'), path.join(projects, 'p', 'link.jsonl'), 'file')
    ) {
      expect(checkFile(projects, path.join(projects, 'p', 'link.jsonl'), ['.jsonl'])).toEqual({
        ok: false,
        reason: 'link_or_junction',
      });
    }
    fs.writeFileSync(path.join(projects, 'p', 'ok.jsonl'), 'x\n');
    expect(checkFile(projects, path.join(projects, 'p', 'ok.jsonl'), ['.jsonl']).ok).toBe(true);
  });
});

describe('transcript reader (SR-046)', () => {
  it('keeps only the allowlist of an assistant line', () => {
    const line = allowlistedUsageLine({
      type: 'assistant',
      sessionId: SESSION,
      agentId: 'a1',
      timestamp: '2026-10-28T10:00:00.000Z',
      message: {
        id: 'msg_1',
        model: 'm',
        content: [{ type: 'text', text: CANARY }],
        usage: {
          input_tokens: 1,
          output_tokens: 2,
          cache_read_input_tokens: 3,
          server_tool_use: { x: 1 },
        },
      },
      requestId: 'r',
    });
    expect(line).toEqual({
      type: 'assistant',
      sessionId: SESSION,
      agentId: 'a1',
      timestamp: '2026-10-28T10:00:00.000Z',
      message: {
        id: 'msg_1',
        model: 'm',
        usage: {
          input_tokens: 1,
          output_tokens: 2,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 3,
        },
      },
    });
    expect(allowlistedUsageLine({ type: 'api-request-blob', body: CANARY })).toBeNull();
  });

  it('ingests per-message usage and the subagent parent; the canary never reaches the database (IG-09)', async () => {
    const base = tempDir('transcripts');
    dirs.push(base);
    const claude = path.join(base, 'claude');
    const slugDir = path.join(claude, 'projects', 'C--proj');
    const subDir = path.join(slugDir, SESSION, 'subagents');
    fs.mkdirSync(subDir, { recursive: true });
    const mainPath = path.join(slugDir, `${SESSION}.jsonl`);
    const blob = JSON.stringify({
      type: 'api-request-blob',
      sessionId: SESSION,
      body: `system prompt ${CANARY}`,
    });
    const leaky = JSON.stringify({
      type: 'assistant',
      sessionId: SESSION,
      timestamp: '2026-10-28T10:00:00.000Z',
      message: {
        id: 'msg_canary',
        model: 'claude-x',
        content: [{ type: 'text', text: CANARY }],
        usage: { input_tokens: 5, output_tokens: 7 },
      },
    });
    fs.writeFileSync(
      mainPath,
      `${fs.readFileSync(path.join(FIXTURES, 'main.jsonl'), 'utf8').trimEnd()}\n${blob}\n${leaky}\n`,
    );
    const agentPath = path.join(subDir, 'agent-acf6f1dfcffb269d2.jsonl');
    fs.copyFileSync(path.join(FIXTURES, 'sub-spike-b.jsonl'), agentPath);
    fs.copyFileSync(
      path.join(FIXTURES, 'sub-spike-b.meta.json'),
      path.join(subDir, 'agent-acf6f1dfcffb269d2.meta.json'),
    );

    const dataDir = path.join(base, 'data');
    const databasePath = path.join(dataDir, 'escritorio.db');
    const service = new InlineIngestService(
      { dataDir, databasePath, mode: 'inline', warn: () => undefined },
      {
        engine: {
          watch: false,
          tuning: { scanIntervalMs: 20, batchWindowMs: 10, idleJobDelayMs: 10 },
        },
      },
    );
    const codes: string[] = [];
    const reader = createTranscriptReader(
      {
        claudeConfigDir: claude,
        dataDir,
        submit: (events, origin) => {
          service.submit(events, origin);
        },
        warn: (c) => codes.push(c),
      },
      { pollMs: 30 },
    );
    service.onIngested((b) => {
      reader.observe(b.events);
    });
    await service.start();
    await reader.start();
    stops.push(
      () => reader.stop(),
      () => service.stop(),
    );
    fs.appendFileSync(
      path.join(dayDir(dataDir), `${SESSION}.jsonl`),
      spoolLine({
        session_id: SESSION,
        hook_event_name: 'SessionStart',
        source: 'startup',
        transcript_path: mainPath,
      }) +
        spoolLine({
          session_id: SESSION,
          hook_event_name: 'SubagentStop',
          agent_id: 'acf6f1dfcffb269d2',
          agent_type: 'spike-b',
          agent_transcript_path: agentPath,
          transcript_path: mainPath,
        }) +
        // A forged path outside projects is refused (HK-07).
        spoolLine({
          session_id: SESSION,
          hook_event_name: 'Stop',
          transcript_path: path.join(base, 'outside.jsonl'),
        }),
    );
    let usage: NormalizedEvent[] = [];
    await until(async () => {
      const page = await service.queries.getSessionTimeline({
        sessionId: SESSION,
        kinds: ['usage'],
        limit: 50,
      });
      usage = page.ok ? page.data.items : [];
      return usage.length === 4;
    }, 15_000);
    const ids = usage.map((e) => e.message_id).sort();
    expect(ids).toEqual([
      'msg_011CgTQhNgiC9GWhQcM3gAQx',
      'msg_011CgTQhuYqhwYpVevHC5YoT',
      'msg_011CgTQiAr6z7zSM5BkMBocn',
      'msg_canary',
    ]);
    const sub = usage.find((e) => e.message_id === 'msg_011CgTQhuYqhwYpVevHC5YoT');
    expect(sub).toMatchObject({
      agent_id: 'acf6f1dfcffb269d2',
      parent_agent_id: 'a5759d5ef3dbec82f',
      source: 'transcript',
    });
    expect(codes).toContain('transcript_path_outside_root');
    await reader.stop();
    await service.stop();
    stops.splice(0);
    for (const suffix of ['', '-wal']) {
      const file = `${databasePath}${suffix}`;
      if (fs.existsSync(file))
        expect(fs.readFileSync(file).includes(Buffer.from('KKKKKKKKKKKKKKKK'))).toBe(false);
    }
    expect(fs.existsSync(path.join(dataDir, 'transcripts', 'checkpoints.json'))).toBe(true);
  }, 30_000);
});

describe('session documents (SR-045, SR-050)', () => {
  function queriesFor(
    projectDir: string | null,
    extra: Partial<
      Record<'agents', { agentId: string | null; agentType: string | null; firstAt: string }[]>
    > = {},
  ) {
    const q: Pick<DataQueries, 'getSessionContext' | 'listAgents' | 'getLastAssistantMessage'> & {
      getAgentTaskId: () => Promise<{ ok: true; data: string | null }>;
    } = {
      getSessionContext: () =>
        Promise.resolve({
          ok: true,
          data: {
            sessionId: SESSION,
            projectId: uuidv7(),
            origin: 'external',
            projectDir,
            status: 'active',
          },
        }),
      listAgents: () =>
        Promise.resolve({
          ok: true,
          data: (extra.agents ?? []).map((a) => ({ ...a, lastAt: a.firstAt })),
        }),
      getLastAssistantMessage: () =>
        Promise.resolve({
          ok: true,
          data: { text: `resumo ${CANARY}`, ts: '2026-10-28T10:00:00.000Z' },
        }),
      getAgentTaskId: () => Promise.resolve({ ok: true, data: 'O2-BE-03c.2' }),
    };
    return q;
  }

  it('reads status.md masked, with the strict wave, and a relative path', async () => {
    const proj = tempDir('docs');
    dirs.push(proj);
    fs.mkdirSync(path.join(proj, 'docs', 'techlead', 'relatorios'), { recursive: true });
    fs.writeFileSync(
      path.join(proj, 'docs', 'techlead', 'status.md'),
      `# Status\n\n**Onda 2 de 4** em andamento\nchave: ${CANARY}\n`,
    );
    const docs = createSessionDocuments({ queries: queriesFor(proj) });
    const board = await docs.getSessionBoard({ sessionId: SESSION });
    expect(board).toMatchObject({
      ok: true,
      data: {
        outcome: 'available',
        relativePath: 'docs/techlead/status.md',
        wave: { current: 2, total: 4 },
        truncated: false,
      },
    });
    expect(JSON.stringify(board)).not.toContain('KKKKKKKK');
    expect(parseWave('Atualizado hoje\nOnda 5 de 3')).toBeNull();
    expect(parseWave('texto qualquer sobre a Onda 2 de 4')).toBeNull();
  });

  it('refuses UNC, relative and junction escapes; reads at most 1 MiB and returns at most 64 KiB', async () => {
    for (const bad of [
      '\\\\host\\share\\proj',
      '//host/share',
      'relative\\proj',
      'C:\\proj\\..\\x',
    ]) {
      const r = await createSessionDocuments({ queries: queriesFor(bad) }).getSessionBoard({
        sessionId: SESSION,
      });
      expect(r).toEqual({ ok: true, data: { outcome: 'unavailable', reason: 'not_allowed' } });
    }
    expect(
      await createSessionDocuments({ queries: queriesFor(null) }).getSessionBoard({
        sessionId: SESSION,
      }),
    ).toEqual({
      ok: true,
      data: { outcome: 'unavailable', reason: 'session_dir_unknown' },
    });
    const proj = tempDir('docs2');
    const outside = tempDir('outside');
    dirs.push(proj, outside);
    fs.mkdirSync(path.join(outside, 'techlead'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'techlead', 'status.md'), 'segredo de fora');
    fs.mkdirSync(path.join(proj, 'docs'));
    expect(
      tryLink(path.join(outside, 'techlead'), path.join(proj, 'docs', 'techlead'), 'junction'),
    ).toBe(true);
    expect(
      await createSessionDocuments({ queries: queriesFor(proj) }).getSessionBoard({
        sessionId: SESSION,
      }),
    ).toEqual({
      ok: true,
      data: { outcome: 'unavailable', reason: 'not_allowed' },
    });
    const big = tempDir('docs3');
    dirs.push(big);
    fs.mkdirSync(path.join(big, 'docs', 'techlead'), { recursive: true });
    fs.writeFileSync(path.join(big, 'docs', 'techlead', 'status.md'), 'á'.repeat(25 * 1024 * 1024));
    const r = await createSessionDocuments({ queries: queriesFor(big) }).getSessionBoard({
      sessionId: SESSION,
    });
    expect(r.ok && r.data.outcome === 'available' && r.data.truncated).toBe(true);
    if (r.ok && r.data.outcome === 'available')
      expect(Buffer.byteLength(r.data.markdown)).toBeLessThanOrEqual(64 * 1024);
  });

  it('agent report: the file matched by task id and agent type, else the masked last_assistant_message', async () => {
    const proj = tempDir('reports');
    dirs.push(proj);
    const rel = path.join(proj, 'docs', 'techlead', 'relatorios');
    fs.mkdirSync(rel, { recursive: true });
    fs.writeFileSync(path.join(rel, 'O2-BE-03c.2-backend-dados-cache.md'), 'STATUS: CONCLUIDO');
    fs.writeFileSync(path.join(rel, 'O1-XX-01-backend-dados-cache.md'), 'velho');
    const agents = [
      { agentId: 'agent01', agentType: 'backend-dados-cache', firstAt: '2020-01-01T00:00:00.000Z' },
      { agentId: 'agent02', agentType: 'qa-e2e', firstAt: '2020-01-01T00:00:00.000Z' },
    ];
    const docs = createSessionDocuments({ queries: queriesFor(proj, { agents }) });
    expect(await docs.getAgentReport({ sessionId: SESSION, agentId: 'agent01' })).toMatchObject({
      ok: true,
      data: {
        outcome: 'available',
        source: 'report_file',
        relativePath: 'docs/techlead/relatorios/O2-BE-03c.2-backend-dados-cache.md',
        markdown: 'STATUS: CONCLUIDO',
      },
    });
    const fallback = await docs.getAgentReport({ sessionId: SESSION, agentId: 'agent02' });
    expect(fallback).toMatchObject({
      ok: true,
      data: { outcome: 'available', source: 'last_assistant_message', relativePath: null },
    });
    expect(JSON.stringify(fallback)).not.toContain('KKKKKKKK');
    expect(await docs.getAgentReport({ sessionId: SESSION, agentId: 'nobody' })).toMatchObject({
      ok: false,
      error: { code: 'AGENT_NOT_FOUND' },
    });
  });

  it('cuts without splitting a redaction marker or a surrogate pair', () => {
    expect(capText(`${'a'.repeat(10)}[REDACTED:chave]fim`, 15)).toEqual({
      text: 'a'.repeat(10),
      truncated: true,
    });
    expect(capText('ab😀', 5)).toEqual({ text: 'ab', truncated: true });
  });
});
