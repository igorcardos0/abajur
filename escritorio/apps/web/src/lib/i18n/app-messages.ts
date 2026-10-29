// The app's own microcopy (O2-FE-02): texts the screens need that docs/design/ux/microcopy.md does not have yet, one file
// per front (see the header of each). Registered for the design in docs/techlead/pedidos/O2-FE-02.md.
// R29 (2026-10-29): one more file per front of R29-FE-B (texts.r29-ui, texts.personas, texts.r29-sessao), and the
// "Conversa do time" (texts.chat).
import { CHAT_TEXTS } from './texts.chat';
import { CONTROL_TEXTS } from './texts.control';
import { DATA_TEXTS } from './texts.data';
import { HOOKS_TEXTS } from './texts.hooks';
import { PERSONA_TEXTS } from './texts.personas';
import { R29_SESSION_TEXTS } from './texts.r29-sessao';
import { R29_UI_TEXTS } from './texts.r29-ui';
import { SHELL_TEXTS } from './texts.shell';

export const APP_MESSAGES = {
  ...SHELL_TEXTS,
  ...CONTROL_TEXTS,
  ...DATA_TEXTS,
  ...HOOKS_TEXTS,
  ...R29_UI_TEXTS,
  ...PERSONA_TEXTS,
  ...R29_SESSION_TEXTS,
  ...CHAT_TEXTS,
} as const;

export type AppMessageKey = keyof typeof APP_MESSAGES;

/** Each part, for the test that forbids a key in two places. */
export const APP_MESSAGE_PARTS = {
  shell: SHELL_TEXTS,
  control: CONTROL_TEXTS,
  data: DATA_TEXTS,
  hooks: HOOKS_TEXTS,
  r29Ui: R29_UI_TEXTS,
  personas: PERSONA_TEXTS,
  r29Sessao: R29_SESSION_TEXTS,
  chat: CHAT_TEXTS,
} as const;
