// Detector of the secret tripwire (SR-116): development and tests only. Loaded by `import()` from `secret-tripwire.ts`, so the
// rules of the redact and the engine never reach a production bundle. `@escritorio/core` has no detection-only entry point
// yet (pedido O3-CORR-1-lead-frontend); until it has, detection is "the engine would change this text", with the rule ids
// read from the counters of a private redactor. The text is never changed or kept, and never leaves this function.
import { RULES_FILE, createRedactor } from '@escritorio/core/redact';

import { installSecretDetector, type SecretDetector } from './secret-tripwire';

const redactor = createRedactor(RULES_FILE);
const CACHE_LIMIT = 8192;
const cache = new Map<string, readonly string[] | null>();

export const detectSecretRules: SecretDetector = (text) => {
  if (text.length === 0) return null;
  const known = cache.get(text);
  if (known !== undefined) return known;
  redactor.resetStats();
  const masked = redactor.redactText(text);
  let found: readonly string[] | null = null;
  if (masked !== text) {
    const rules = Object.keys(redactor.stats.rules);
    const failedClosed = Object.values(redactor.stats.failClosed).some((count) => count > 0);
    // A text the engine could not finish (time budget, size) is not evidence of a secret: it fails closed to a marker.
    if (rules.length > 0) found = rules;
    else if (!failedClosed) found = ['indeterminada'];
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(text, found);
  return found;
};

installSecretDetector(detectSecretRules);
