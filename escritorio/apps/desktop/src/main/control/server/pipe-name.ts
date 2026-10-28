// Name of the control pipe (contract §3): `\\.\pipe\<base>-<user SID>`. The name is not a secret; the SID only avoids
// collisions between accounts (pipes are global on the machine).
import { PIPE_BASE_NAME } from '../shared/ports.ts';
import { isValidSid } from './user-sid.ts';

export const PIPE_PREFIX = '\\\\.\\pipe\\';
const BASE_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
/** Short name (after `\\.\pipe\`) accepted by the helpers that hand it to PowerShell. */
const SHORT_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,240}$/;

export function controlPipeName(sid: string, base: string = PIPE_BASE_NAME): string {
  if (!BASE_PATTERN.test(base)) throw new TypeError('invalid pipe base name');
  if (!isValidSid(sid)) throw new TypeError('invalid SID');
  return `${PIPE_PREFIX}${base}-${sid}`;
}

/** `escritorio-ctl-S-1-…` from `\\.\pipe\escritorio-ctl-S-1-…`; null unless it is a local pipe with a plain name. */
export function shortPipeName(pipeName: string): string | null {
  if (!pipeName.toLowerCase().startsWith(PIPE_PREFIX)) return null;
  const short = pipeName.slice(PIPE_PREFIX.length);
  return SHORT_NAME_PATTERN.test(short) ? short : null;
}
