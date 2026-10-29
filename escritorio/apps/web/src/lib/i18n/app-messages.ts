// The app's own microcopy (O2-FE-02): texts the screens need that docs/design/ux/microcopy.md does not have yet, one file
// per front (see the header of each). Registered for the design in docs/techlead/pedidos/O2-FE-02.md.
import { CONTROL_TEXTS } from './texts.control';
import { DATA_TEXTS } from './texts.data';
import { HOOKS_TEXTS } from './texts.hooks';
import { SHELL_TEXTS } from './texts.shell';

export const APP_MESSAGES = {
  ...SHELL_TEXTS,
  ...CONTROL_TEXTS,
  ...DATA_TEXTS,
  ...HOOKS_TEXTS,
} as const;

export type AppMessageKey = keyof typeof APP_MESSAGES;

/** Each part, for the test that forbids a key in two places. */
export const APP_MESSAGE_PARTS = {
  shell: SHELL_TEXTS,
  control: CONTROL_TEXTS,
  data: DATA_TEXTS,
  hooks: HOOKS_TEXTS,
} as const;
