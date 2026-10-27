import type { Rng } from './prng.ts';

/**
 * Id and path formats copied from the real payloads of the spike (tests/fixtures/spike/payloads):
 * - `session_id` / `prompt_id`: UUIDv4 (`2420a440-4efe-4f52-ba7b-770525fb8b92`);
 * - `agent_id`: `a` + 16 hex (`a5759d5ef3dbec82f`);
 * - `tool_use_id`: `toolu_01` + 22 base62 (`toolu_01MxVurWNXEeRyH3fCfdcKHn`);
 * - message id: `msg_011C` + 20 base62 (`msg_011CgTQhNgiC9GWhQcM3gAQx`); request id `req_011C` + 20 base62;
 * - transcript `uuid`: UUIDv4;
 * - `transcript_path`: `C:\Users\usuario\.claude\projects\<slug>\<session_id>.jsonl`, slug = cwd with `:` and `\` -> `-`.
 */
const HEX = '0123456789abcdef';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function chars(rng: Rng, alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[rng.int(0, alphabet.length - 1)] ?? '0';
  return out;
}

export function uuidV4(rng: Rng): string {
  const h = chars(rng, HEX, 32).split('');
  h[12] = '4';
  h[16] = HEX[8 + rng.int(0, 3)] ?? '8';
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export const agentId = (rng: Rng): string => `a${chars(rng, HEX, 16)}`;
export const toolUseId = (rng: Rng): string => `toolu_01${chars(rng, BASE62, 22)}`;
export const messageId = (rng: Rng): string => `msg_011C${chars(rng, BASE62, 20)}`;
export const requestId = (rng: Rng): string => `req_011C${chars(rng, BASE62, 20)}`;
export const hex = (rng: Rng, length: number): string => chars(rng, HEX, length);

/** Fictitious Windows user of every fixture (never a real name). */
export const WINDOWS_USER = 'usuario';
export const CLAUDE_CODE_VERSION = '2.1.304';

export interface ProjectPaths {
  /** `C:\Users\usuario\projetos\<name>` (cwd of the session = CLAUDE_PROJECT_DIR). */
  readonly root: string;
  /** Transcript folder slug (`C--Users-usuario-projetos-<name>`). */
  readonly slug: string;
}

export function projectPaths(name: string): ProjectPaths {
  const root = `C:\\Users\\${WINDOWS_USER}\\projetos\\${name}`;
  return { root, slug: root.replace(/[:\\/]/g, '-') };
}

export function transcriptPath(project: ProjectPaths, sessionId: string): string {
  return `C:\\Users\\${WINDOWS_USER}\\.claude\\projects\\${project.slug}\\${sessionId}.jsonl`;
}

export function agentTranscriptPath(
  project: ProjectPaths,
  sessionId: string,
  agent: string,
): string {
  return `C:\\Users\\${WINDOWS_USER}\\.claude\\projects\\${project.slug}\\${sessionId}\\subagents\\agent-${agent}.jsonl`;
}

/** Absolute Windows path of a project-relative path written with `/`. */
export function abs(project: ProjectPaths, relative: string): string {
  return `${project.root}\\${relative.replace(/\//g, '\\')}`;
}

export function isoTs(ms: number): string {
  return new Date(ms).toISOString();
}
