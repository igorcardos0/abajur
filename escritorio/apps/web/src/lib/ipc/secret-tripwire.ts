// Tripwire of unmasked secrets in the data adapters of the renderer (SEC-042, SR-116, threats IP-08 and RX-16).
//
// The main process masks every string before it reaches the renderer (RF-04). The renderer trusts that. A regression of the
// masking would show a secret on screen with no alarm at all. In development and in tests every string that comes out of the
// data API (the real preload and the fixture adapter, both wrapped by `armSecretTripwire`) is run through the detection of the
// redact engine (`@escritorio/core/redact`, detection only: the text is never changed). A finding throws a
// `SecretTripwireError` that carries the rule ids and the path of the field, NEVER the value.
//
// In production the tripwire is off and none of its code is in the bundle: the first line of `armSecretTripwire` is
// resolved at build time (`NODE_ENV` and `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE` are inlined), so the dynamic import of the
// detector and of the rules of the redact is dropped with it. The E2E build sets `NEXT_PUBLIC_ESCRITORIO_TRIPWIRE=1` to
// have it on in the real app (SR-162: 0 findings on every screen); `=0` turns it off in development.
import {
  IPC_METHOD_NAMES,
  type EscritorioApi,
  type IpcMethodName,
  type Result,
  type Unsubscribe,
} from '@escritorio/contracts';

import { isInvokeMethod } from './no-input';

/** Rule ids that matched a text, or `null` when it has no secret. Never returns or keeps the text itself. */
export type SecretDetector = (text: string) => readonly string[] | null;

export class SecretTripwireError extends Error {
  /** Rule ids that matched (`indeterminada` when the engine changed the text without a rule). */
  readonly rules: readonly string[];
  /** Where it was found: `method.path.to[3].field`. A key is never copied into it. */
  readonly path: string;

  constructor(rules: readonly string[], path: string) {
    super(`Segredo sem máscara chegou ao renderer em ${path} (regra ${rules.join(', ')}). O valor não é mostrado aqui.`);
    this.name = 'SecretTripwireError';
    this.rules = rules;
    this.path = path;
  }
}

const MAX_DEPTH = 32;
const MAX_NODES = 200_000;
const MAX_KEY_SHOWN = 48;

/**
 * Looks for an unmasked secret in every string and every key of a JSON-like value. Throws on the first one. Pure; used by
 * the tripwire and by its tests.
 */
export function assertNoSecrets(value: unknown, root: string, detect: SecretDetector): void {
  let nodes = 0;
  const walk = (node: unknown, path: string, depth: number): void => {
    nodes += 1;
    if (nodes > MAX_NODES || depth > MAX_DEPTH) return;
    if (typeof node === 'string') {
      const rules = detect(node);
      if (rules !== null) throw new SecretTripwireError(rules, path);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) {
      node.forEach((item: unknown, index) => {
        walk(item, `${path}[${String(index)}]`, depth + 1);
      });
      return;
    }
    for (const [key, item] of Object.entries(node)) {
      const rules = detect(key);
      // A key that is itself a secret is reported without being copied into the path.
      if (rules !== null) throw new SecretTripwireError(rules, `${path}.<chave>`);
      const shown = key.length > MAX_KEY_SHOWN ? `${key.slice(0, MAX_KEY_SHOWN)}…` : key;
      walk(item, `${path}.${shown}`, depth + 1);
    }
  };
  walk(value, root, 0);
}

// ------------------------------------------------------------------------------------------------ detector slot

let detector: SecretDetector | null = null;
let loading: Promise<SecretDetector | null> | null = null;
const waiting: (() => void)[] = [];

/** Called by `secret-detector.ts` when it is evaluated. Test setups import that module to have the detector ready. */
export function installSecretDetector(next: SecretDetector): void {
  detector = next;
  // Deliveries that arrived while the detector was loading, in the order they arrived.
  for (const run of waiting.splice(0)) run();
}

function loadDetector(): Promise<SecretDetector | null> {
  // The same comparisons as `armSecretTripwire`, written inline so the bundler resolves them at build time and the dynamic import
  // (and with it the engine and the rules of the redact) is not even emitted as a chunk in a production build.
  if (
    process.env.NEXT_PUBLIC_ESCRITORIO_TRIPWIRE === '0' ||
    (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_ESCRITORIO_TRIPWIRE !== '1')
  ) {
    return Promise.resolve(null);
  }
  loading ??= import('./secret-detector').then(
    () => detector,
    (error: unknown) => {
      console.error('secret tripwire could not load its detector', error);
      return null;
    },
  );
  return loading;
}

/** Runs `deliver` with the detector: at once when it is loaded, otherwise after it, keeping the order of arrival. */
function withDetector(deliver: (detect: SecretDetector) => void): void {
  if (detector !== null && waiting.length === 0) {
    deliver(detector);
    return;
  }
  waiting.push(() => {
    if (detector !== null) deliver(detector);
  });
  void loadDetector();
}

/** The alarm: loud in the console and, because a listener cannot reject, thrown out of band so a test run fails too. */
function raise(error: SecretTripwireError): void {
  console.error(error.message);
  queueMicrotask(() => {
    throw error;
  });
}

// ----------------------------------------------------------------------------------------------------- wrapping

/**
 * `api` with every answer and every push inspected for unmasked secrets. In production (without the E2E flag) it returns
 * `api` itself; otherwise a new object (the caller freezes it if it wants to). An invoke whose answer has a secret rejects
 * with the error; a push with a secret is NOT delivered.
 */
export function armSecretTripwire(api: EscritorioApi): EscritorioApi {
  if (
    process.env.NEXT_PUBLIC_ESCRITORIO_TRIPWIRE === '0' ||
    (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_ESCRITORIO_TRIPWIRE !== '1')
  ) {
    return api;
  }
  const wrapped: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    const original = api[name] as (...args: unknown[]) => unknown;
    wrapped[name] = isInvokeMethod(name) ? armInvoke(name, original) : armSubscribe(name, original);
  }
  return wrapped as unknown as EscritorioApi;
}

function armInvoke(name: IpcMethodName, call: (...args: unknown[]) => unknown) {
  return async (...args: unknown[]): Promise<Result<unknown>> => {
    const result = (await call(...args)) as Result<unknown>;
    const ready = detector ?? (await loadDetector());
    if (ready === null) return result;
    try {
      assertNoSecrets(result, name, ready);
    } catch (error) {
      if (error instanceof SecretTripwireError) console.error(error.message);
      throw error;
    }
    return result;
  };
}

function armSubscribe(name: IpcMethodName, subscribe: (...args: unknown[]) => unknown) {
  return (listener: (payload: unknown) => void): Unsubscribe =>
    subscribe((payload: unknown) => {
      withDetector((detect) => {
        try {
          assertNoSecrets(payload, name, detect);
        } catch (error) {
          if (error instanceof SecretTripwireError) raise(error);
          else throw error;
          return;
        }
        listener(payload);
      });
    }) as Unsubscribe;
}
