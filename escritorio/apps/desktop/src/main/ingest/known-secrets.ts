// Known secrets of the ingestion redact (SR-060/SR-065). The redact registry of `@escritorio/core/redact` lives in a
// module instance, and a worker_thread has its own: the main hands the values over and this helper keeps the
// registry of the current thread equal to the last set received (unregisters what left, registers what is new).
// Values are never logged; a value the redact refuses (too short) is counted by code only.
import { registerKnownSecret, unregisterKnownSecret } from '@escritorio/core/redact';

import type { KnownSecret } from './ports.ts';

export interface KnownSecretSink {
  register(value: string, type: string): void;
  unregister(value: string): void;
}

const coreSink: KnownSecretSink = {
  register: (value, type) => {
    registerKnownSecret(value, type);
  },
  unregister: (value) => {
    unregisterKnownSecret(value);
  },
};

export interface KnownSecretsApplier {
  /** Makes the registry hold exactly `secrets` among the values this applier registered. */
  apply(secrets: readonly KnownSecret[]): void;
  /** How many values are registered by this applier (diagnostics only). */
  size(): number;
}

export function createKnownSecretsApplier(
  warn: (code: string) => void,
  sink: KnownSecretSink = coreSink,
): KnownSecretsApplier {
  const registered = new Map<string, string>();
  return {
    apply(secrets) {
      const wanted = new Map<string, string>();
      for (const s of secrets) wanted.set(s.value, s.type);
      for (const value of [...registered.keys()]) {
        if (!wanted.has(value)) {
          sink.unregister(value);
          registered.delete(value);
        }
      }
      for (const [value, type] of wanted) {
        if (registered.get(value) === type) continue;
        try {
          sink.register(value, type);
          registered.set(value, type);
        } catch {
          warn('known_secret_rejected');
        }
      }
    },
    size: () => registered.size,
  };
}
