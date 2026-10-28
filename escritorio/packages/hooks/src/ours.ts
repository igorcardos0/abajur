import { isPlainObject, type JsonObject, type JsonValue } from './json.ts';

/**
 * Identification of our hook entries (SR-017, HI-05).
 *
 * An entry is ours only when two independent, documented facts hold: the argument vector carries the marker
 * `--escritorio-hook=v<n>` AND `command` ends (case-insensitively) with `\escritorio-hook.exe` or
 * `\escritorio-hook-ctl.exe`. A user hook that merely looks like ours (same executable without the marker, or the
 * marker with another executable) is never touched.
 *
 * The previous (v0) shape of the product is recognised too, so reinstalling replaces it and uninstalling removes
 * it: a `type: "http"` hook carrying the `X-Escritorio-Hook` header, and a `command` hook with the `v0` marker.
 */

export type OurKind = 'observe' | 'ctl' | 'legacy-command' | 'legacy-http';

export interface OurMatch {
  readonly kind: OurKind;
  /** Marker version for command hooks (`v0` = old product); 0 for the old http hook. */
  readonly version: number;
}

const MARKER = /^--escritorio-hook=v(\d{1,6})$/;
const EXE = /[\\/]escritorio-hook(-ctl)?\.exe$/i;
const LEGACY_SHELL_EXE = /escritorio-hook(?:-ctl)?\.exe/i;
const LEGACY_SHELL_MARKER = /--escritorio-hook=v0(?!\d)/;
const LEGACY_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/hooks\/control$/;

function stringProp(object: JsonObject, key: string): string | undefined {
  const value = Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function hasHeader(headers: JsonValue | undefined, name: string): boolean {
  if (!isPlainObject(headers)) return false;
  const wanted = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted);
}

/** Returns how `handler` is ours, or `null` when it belongs to the user (or is malformed). */
export function matchOurs(handler: unknown): OurMatch | null {
  if (!isPlainObject(handler)) return null;
  const type = stringProp(handler, 'type');

  if (type === 'http') {
    const headers = Object.prototype.hasOwnProperty.call(handler, 'headers')
      ? handler.headers
      : undefined;
    const url = stringProp(handler, 'url');
    if (hasHeader(headers, 'X-Escritorio-Hook')) return { kind: 'legacy-http', version: 0 };
    // The token header and the control URL together identify the old product; the URL alone does not.
    if (hasHeader(headers, 'X-Escritorio-Token') && url !== undefined && LEGACY_URL.test(url)) {
      return { kind: 'legacy-http', version: 0 };
    }
    return null;
  }

  if (type !== 'command') return null;
  const command = stringProp(handler, 'command');
  if (command === undefined) return null;
  const args = Object.prototype.hasOwnProperty.call(handler, 'args') ? handler.args : undefined;

  if (Array.isArray(args)) {
    let version: number | undefined;
    for (const arg of args) {
      if (typeof arg !== 'string') continue;
      const match = MARKER.exec(arg);
      if (match?.[1] !== undefined) {
        version = Number(match[1]);
        break;
      }
    }
    if (version === undefined) return null;
    const exe = EXE.exec(command.trim());
    if (exe === null) return null;
    if (version === 0) return { kind: 'legacy-command', version };
    return { kind: exe[1] === undefined ? 'observe' : 'ctl', version };
  }

  // Shell form only existed in the old product (v0).
  if (args === undefined && LEGACY_SHELL_MARKER.test(command) && LEGACY_SHELL_EXE.test(command)) {
    return { kind: 'legacy-command', version: 0 };
  }
  return null;
}

export function isOurHandler(handler: unknown): boolean {
  return matchOurs(handler) !== null;
}

export interface OurEntryRecord {
  readonly event: string;
  readonly matcher: string | undefined;
  readonly handler: JsonObject;
  readonly match: OurMatch;
}

/** Every handler of ours found under `settings.hooks`, in file order. Malformed shapes are skipped. */
export function collectOurEntries(settings: JsonObject): OurEntryRecord[] {
  const found: OurEntryRecord[] = [];
  const hooks = Object.prototype.hasOwnProperty.call(settings, 'hooks')
    ? settings.hooks
    : undefined;
  if (!isPlainObject(hooks)) return found;
  for (const event of Object.keys(hooks)) {
    const groups = hooks[event];
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isPlainObject(group)) continue;
      const handlers = group.hooks;
      if (!Array.isArray(handlers)) continue;
      const matcher = typeof group.matcher === 'string' ? group.matcher : undefined;
      for (const handler of handlers) {
        const match = matchOurs(handler);
        if (match !== null && isPlainObject(handler))
          found.push({ event, matcher, handler, match });
      }
    }
  }
  return found;
}
