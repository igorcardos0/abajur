import { format, type MessageParams } from './format';
import { APP_MESSAGES, type AppMessageKey } from './app-messages';
import { MESSAGES, type MessageKey as GeneratedKey } from './messages.generated';

/** A microcopy key: from docs/design/ux/microcopy.md (generated) or from the app's own texts (`app-messages.ts`). */
export type MessageKey = GeneratedKey | AppMessageKey;
export type { MessageParams };
export { format };

/** Provisional product name (docs/design/naming.md). Single place to change when the user chooses. */
export const APP_NAME = 'Abajur';

/**
 * Looks up a PT-BR microcopy string and formats it. `{app}` is filled automatically.
 * Unknown keys never throw in production: they render the key, so the gap is visible on screen and in tests.
 */
export function t(key: MessageKey, params: MessageParams = {}): string {
  const template =
    (MESSAGES as Readonly<Record<string, string | undefined>>)[key] ??
    (APP_MESSAGES as Readonly<Record<string, string | undefined>>)[key];
  if (template === undefined) return key;
  return format(template, { app: APP_NAME, ...params });
}
