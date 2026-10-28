import { cloneJson, createObject, isPlainObject, type JsonObject, type JsonValue } from './json.ts';

/**
 * Masking for everything the installer shows (dry-run, diff, status): SR-021, HI-14.
 *
 * Values of the user's `env` block and of any key whose name contains `token`, `key`, `secret`, `password`,
 * `authorization` or `credential` become `***`. Arguments that look like `--token=value` are masked too.
 */

export const MASK = '***';
const SENSITIVE_KEY = /token|key|secret|password|authorization|credential/i;
const SENSITIVE_FLAG = /^--?[a-z0-9_-]*(token|key|secret|password|credential)[a-z0-9_-]*$/i;

function maskArgs(args: JsonValue[]): JsonValue[] {
  const out: JsonValue[] = [];
  let maskNext = false;
  for (const arg of args) {
    if (typeof arg !== 'string') {
      out.push(maskNext ? MASK : maskSecrets(arg));
      maskNext = false;
      continue;
    }
    if (maskNext) {
      out.push(MASK);
      maskNext = false;
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq > 0 && SENSITIVE_FLAG.test(arg.slice(0, eq))) {
      out.push(`${arg.slice(0, eq)}=${MASK}`);
    } else {
      out.push(arg);
      maskNext = SENSITIVE_FLAG.test(arg);
    }
  }
  return out;
}

/** Returns a masked deep copy; `value` is not modified. */
export function maskSecrets(value: JsonValue): JsonValue {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item));
  const out = createObject();
  for (const key of Object.keys(value)) {
    const inner = value[key] as JsonValue;
    if (key === 'env') {
      // Every value of an env block is masked, whatever its name.
      if (isPlainObject(inner)) {
        const masked = createObject();
        for (const name of Object.keys(inner)) masked[name] = MASK;
        out[key] = masked;
      } else {
        out[key] = MASK;
      }
    } else if (SENSITIVE_KEY.test(key)) {
      out[key] = MASK;
    } else if (key === 'args' && Array.isArray(inner)) {
      out[key] = maskArgs(inner);
    } else {
      out[key] = maskSecrets(inner);
    }
  }
  return out;
}

export function maskHandler(handler: JsonObject): JsonObject {
  return maskSecrets(cloneJson(handler)) as JsonObject;
}
