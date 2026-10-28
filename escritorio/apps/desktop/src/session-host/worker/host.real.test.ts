// REAL integration test (O2-BE-03a.2): host core + real manager + real API + the real Agent SDK (claude-login,
// bundled claude.exe, model haiku), all inside the Vitest process over `node:worker_threads` ports. It costs
// fractions of a cent and needs the Claude Code login of this machine, so it only runs with ABAJUR_SDK_REAL=1:
//
//   ABAJUR_SDK_REAL=1 pnpm --filter @escritorio/desktop exec vitest run src/session-host/worker/host.real.test.ts --maxWorkers=4
//
// The session runs in a temporary folder under os.tmpdir() (never ~/.claude, never Desktop), with
// persistSession:false, maxTurns small, tools AskUserQuestion + Write, project settings off, permissionMode default.
// It answers an AskUserQuestion through the API, DENIES the Write, checks the file was not created, stops, and
// checks no claude.exe child of this process is left. Nothing here writes under ~/.claude (only the CLI itself may,
// as it does on any run). Flakiness: the model may skip a tool; the test is retried at most once (`retry: 1`).
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  isUuidV7,
  NormalizedEventSchema,
  SESSION_ID_PATTERN,
  uuidv7,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';

import { createSessionHostApi } from '../api.ts';
import { createSessionHostManager, type ManagerEvent } from '../manager.ts';
import { resolveBundledClaudeExecutable } from '../options.ts';
import type { InteractionMessage, StartedMessage } from '../protocol.ts';
import { createRecordingLogger, KEY_CANARY, waitFor } from '../test-support.ts';
import { createSessionHostWorker } from './host.ts';
import { createInProcessRuntime } from './test-fakes.ts';

const REAL = process.env.ABAJUR_SDK_REAL === '1';
const execFileAsync = promisify(execFile);

const PROMPT = [
  'Do exactly these two steps, one at a time, and nothing else.',
  'Step 1: use the AskUserQuestion tool to ask me ONE multiple-choice question: "Which color do you prefer?"',
  'with header "Color" and exactly two options labelled "Blue" and "Green".',
  'Step 2: after my answer, use the Write tool to create the file color.txt in the current working directory',
  'containing only the color I chose.',
  'If the write is denied, do not retry and do not use any other tool: reply with the single word: done',
].join(' ');

/** PIDs of claude.exe processes whose parent is `pid` (no window: windowsHide, -NonInteractive). */
async function claudeChildren(pid: number): Promise<number[]> {
  const script = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${String(pid)} AND Name='claude.exe'" | ForEach-Object { $_.ProcessId }`;
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, timeout: 30_000 },
  );
  return stdout
    .split(/\s+/)
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

describe.skipIf(!REAL)('real SDK: hosted session with a question and a denied permission', () => {
  it(
    'start -> AskUserQuestion answered -> Write denied -> stop, with valid events and no claude.exe left',
    { timeout: 300_000, retry: 1 },
    async () => {
      const startedAt = Date.now();
      const tmp = realpathSync.native(os.tmpdir());
      const sandbox = await mkdtemp(path.join(tmp, 'abajur-real-'));
      const home = os.homedir().toLowerCase();
      expect(sandbox.toLowerCase().startsWith(path.join(home, '.claude').toLowerCase())).toBe(
        false,
      );
      expect(sandbox.toLowerCase().includes(`${path.sep}desktop${path.sep}`)).toBe(false);

      const { logger, entries } = createRecordingLogger();
      const runtime = createInProcessRuntime((port, exit) =>
        createSessionHostWorker({
          port,
          query,
          now: Date.now,
          uuid: uuidv7,
          exit,
          sourceEnv: process.env,
          resolveBundled: resolveBundledClaudeExecutable,
        }),
      );
      const manager = createSessionHostManager({
        fork: runtime.fork,
        createChannel: runtime.createChannel,
        getApiKey: () => Promise.resolve(null),
        workerPath: path.join(sandbox, 'unused-worker.mjs'),
        env: process.env,
        now: Date.now,
        uuid: uuidv7,
        logger,
      });
      const api = createSessionHostApi(manager);
      const events: ManagerEvent[] = [];
      manager.subscribe((e) => events.push(e));
      const messages = () => events.map((e) => e.message);
      const cards = (): InteractionMessage['interaction'][] =>
        messages().flatMap((m) => (m.type === 'interaction' ? [m.interaction] : []));
      const answered = new Set<string>();

      try {
        // No claude.exe child of this process before the session.
        expect(await claudeChildren(process.pid)).toEqual([]);
        const result = await api.start({
          cwd: sandbox,
          access: 'claude-login',
          permissionMode: 'default',
          projectSettings: { load: false },
          initialPrompt: PROMPT,
          model: 'haiku',
          maxTurns: 6,
          tools: ['AskUserQuestion', 'Write'],
          persistSession: false,
          interactionTimeoutMs: 120_000,
          stopGraceMs: 15_000,
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const hostedSessionId = result.data.hostedSessionId;
        expect(result.data.claudeExecutablePath.toLowerCase()).toMatch(
          /claude-agent-sdk-win32-x64.*claude\.exe$/,
        );

        // 1. The question.
        await waitFor(() => cards().some((c) => c.kind === 'question'), 120_000);
        const childrenDuring = await claudeChildren(process.pid);
        expect(childrenDuring.length).toBeGreaterThanOrEqual(1);
        const question = cards().find((c) => c.kind === 'question');
        if (question === undefined) throw new Error('no question');
        const first = question.questions?.[0];
        expect(first?.options.length).toBeGreaterThanOrEqual(2);
        const choice = first?.options[1]?.label ?? 'Green';
        const answer = await api.answerQuestion({
          hostedSessionId,
          requestId: question.requestId,
          toolUseId: question.toolUseId,
          inputSha256: question.inputSha256,
          answers: { [first?.question ?? '']: choice },
        });
        expect(answer).toEqual({ ok: true, data: { outcome: 'answered' } });
        answered.add(question.requestId);

        // 2. The write: denied (and any retry of it as well).
        await waitFor(() => cards().some((c) => c.kind === 'permission'), 120_000);
        const denyPending = async (): Promise<void> => {
          for (const card of cards()) {
            if (card.kind !== 'permission' || answered.has(card.requestId)) continue;
            answered.add(card.requestId);
            const denied = await api.answerPermission({
              hostedSessionId,
              requestId: card.requestId,
              toolUseId: card.toolUseId,
              inputSha256: card.inputSha256,
              decision: 'deny',
              message: 'Teste: gravação negada.',
            });
            expect(denied).toEqual({ ok: true, data: { outcome: 'applied' } });
          }
        };
        await denyPending();
        const write = cards().find((c) => c.kind === 'permission');
        expect(write?.toolName).toBe('Write');

        // 3. Wait for the end of the turn (a `stop` event after the deny), denying any retry meanwhile.
        const stopsBefore = (): number =>
          messages().filter((m) => m.type === 'event' && m.event.kind === 'stop').length;
        await waitFor(() => {
          void denyPending();
          return stopsBefore() >= 1;
        }, 120_000);
        expect(readdirSync(sandbox)).toEqual([]);
        expect(existsSync(path.join(sandbox, 'color.txt'))).toBe(false);

        // 4. Stop.
        const stopped = await api.stop({ hostedSessionId });
        expect(stopped).toEqual({ ok: true, data: { outcome: 'stopped' } });
        const states = messages().flatMap((m) => (m.type === 'status' ? [m.state] : []));
        expect(states).toContain('stopped');
        expect(states).not.toContain('ended');
        expect(runtime.children[0]?.exitCode).toBe(0);
        expect(runtime.children[0]?.killed).toBe(false);
        let left = await claudeChildren(process.pid);
        for (let i = 0; i < 10 && left.length > 0; i += 1) {
          await new Promise((r) => setTimeout(r, 500));
          left = await claudeChildren(process.pid);
        }
        expect(left).toEqual([]);

        // 5. Events, started, secrets.
        const normalized: NormalizedEvent[] = messages().flatMap((m) =>
          m.type === 'event' ? [m.event] : [],
        );
        expect(normalized.length).toBeGreaterThan(0);
        for (const e of normalized) {
          expect(NormalizedEventSchema.safeParse(e).success).toBe(true);
          expect(e.source).toBe('sdk');
          expect(isUuidV7(e.event_id)).toBe(true);
        }
        const usage = normalized.filter((e) => e.kind === 'usage');
        expect(usage.length).toBeGreaterThan(0);
        expect(usage.some((e) => (e.usage?.output_tokens ?? 0) > 0)).toBe(true);
        expect(normalized.some((e) => e.kind === 'question')).toBe(true);
        expect(normalized.some((e) => e.kind === 'permission_request' && e.tool === 'Write')).toBe(
          true,
        );

        const startedMsg = messages().find((m): m is StartedMessage => m.type === 'started');
        expect(startedMsg?.sessionId).toMatch(SESSION_ID_PATTERN);
        expect(startedMsg?.apiKeySource).toBe('none');
        expect(startedMsg?.capabilities).toContain('interrupt_cancel_queued_v1');

        const everything = JSON.stringify({ events, entries });
        expect(everything).not.toContain(KEY_CANARY);
        const envKey = process.env.ANTHROPIC_API_KEY;
        if (envKey !== undefined && envKey.length >= 20) expect(everything).not.toContain(envKey);
        expect(entries.some((e) => e.event === 'host_message_invalid')).toBe(false);

        const costs = normalized.flatMap((e) =>
          e.kind === 'stop' && typeof e.payload.total_cost_usd === 'number'
            ? [e.payload.total_cost_usd]
            : [],
        );
        console.warn(
          `[real] model=${startedMsg?.model ?? '?'} cli=${startedMsg?.cliVersion ?? '?'} ` +
            `events=${String(normalized.length)} usage=${String(usage.length)} ` +
            `cost_usd=${String(Math.max(0, ...costs))} duration_ms=${String(Date.now() - startedAt)} ` +
            `claude_children_during=${String(childrenDuring.length)} after=${String(left.length)}`,
        );
      } finally {
        await manager.dispose();
        await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        expect(existsSync(sandbox)).toBe(false);
      }
    },
  );
});
