// Shared helpers for the Agent SDK spike (O0-BE-01.2). Disposable code: not product code.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKE_DIR = dirname(fileURLToPath(import.meta.url));
export const EVIDENCE_DIR = join(SPIKE_DIR, 'evidencias');
export const PAYLOAD_DIR = join(SPIKE_DIR, '..', 'payloads', 'sdk');
export const SANDBOX_DIR = join(SPIKE_DIR, 'sandbox-projeto');
/** Claude Code installed by the native installer (absolute path, never resolved from PATH or cwd: SR-097). */
export const INSTALLED_CLAUDE = join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe');

/** Explicit allowlist (briefing / SR-099). Nothing from the parent Claude Code session leaks in. */
const ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'COMSPEC',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'HOMEDRIVE',
  'HOMEPATH',
];

export function baseEnv(extra = {}) {
  const env = {};
  for (const key of ENV_ALLOWLIST) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

/** Replace the Windows user name and e-mail addresses (briefing: igord -> usuario). */
export function anonymizeText(text) {
  return text
    .replace(/igord/gi, 'usuario')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'usuario@example.invalid');
}

export function anonymize(value) {
  return JSON.parse(anonymizeText(JSON.stringify(value)));
}

export function sha256File(path) {
  if (!existsSync(path)) return 'ausente';
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function evidenceLogger(name) {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const file = join(EVIDENCE_DIR, `${name}.jsonl`);
  writeFileSync(file, '');
  return {
    file,
    write(kind, data) {
      const line = { t: new Date().toISOString(), kind, data };
      appendFileSync(file, anonymizeText(JSON.stringify(line)) + '\n');
    },
  };
}

export function savePayload(fileName, message) {
  mkdirSync(PAYLOAD_DIR, { recursive: true });
  writeFileSync(join(PAYLOAD_DIR, fileName), JSON.stringify(anonymize(message), null, 2) + '\n');
}

/** Async iterable prompt for streaming input mode: push() user messages, end() closes the stream. */
export function messageChannel() {
  const queue = [];
  let wake;
  let closed = false;
  return {
    push(text, extra = {}) {
      queue.push({
        type: 'user',
        message: { role: 'user', content: text },
        parent_tool_use_id: null,
        ...extra,
      });
      wake?.();
    },
    end() {
      closed = true;
      wake?.();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (queue.length > 0) yield queue.shift();
        if (closed) return;
        await new Promise((resolve) => (wake = resolve));
        wake = undefined;
      }
    },
  };
}

/** Short one-line summary of an SDK message for console output. */
export function summarize(msg) {
  const base = `${msg.type}${msg.subtype ? '/' + msg.subtype : ''}`;
  if (msg.type === 'assistant') {
    const blocks = (msg.message?.content ?? []).map((b) =>
      b.type === 'text'
        ? `text:${JSON.stringify(b.text).slice(0, 160)}`
        : b.type === 'tool_use'
          ? `tool_use:${b.name}#${b.id}`
          : b.type,
    );
    return `${base} parent=${msg.parent_tool_use_id} agent_id=${msg.agent_id ?? '-'} [${blocks.join(', ')}] usage=${JSON.stringify(msg.message?.usage ?? null)}`;
  }
  if (msg.type === 'user') {
    const content = msg.message?.content;
    const blocks = Array.isArray(content)
      ? content.map((b) =>
          b.type === 'tool_result'
            ? `tool_result#${b.tool_use_id}${b.is_error ? '(erro)' : ''}:${JSON.stringify(b.content).slice(0, 160)}`
            : b.type,
        )
      : [JSON.stringify(content).slice(0, 120)];
    return `${base} parent=${msg.parent_tool_use_id} [${blocks.join(', ')}]`;
  }
  if (msg.type === 'result') {
    return `${base} is_error=${msg.is_error} turns=${msg.num_turns} cost=${msg.total_cost_usd} result=${JSON.stringify(msg.result ?? msg.errors ?? '').slice(0, 200)}`;
  }
  if (msg.type === 'system' && msg.subtype === 'init') {
    return `${base} apiKeySource=${msg.apiKeySource} model=${msg.model} cli=${msg.claude_code_version} permissionMode=${msg.permissionMode}`;
  }
  return base;
}

export function removeIfExists(path) {
  rmSync(path, { recursive: true, force: true });
}

// result.total_cost_usd is cumulative per session (g4 evidence): take the max per session_id, then sum.
export function printCost(name, results) {
  const perSession = new Map();
  for (const r of results) {
    perSession.set(
      r.session_id,
      Math.max(perSession.get(r.session_id) ?? 0, r.total_cost_usd ?? 0),
    );
  }
  const total = [...perSession.values()].reduce((sum, v) => sum + v, 0);
  console.log(`[custo] ${name}: total_cost_usd=${total.toFixed(6)} (${results.length} result(s))`);
  return total;
}
