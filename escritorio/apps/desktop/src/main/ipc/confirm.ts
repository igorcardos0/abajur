// Native confirmation (REC-13, SR-076): `dialog.showMessageBox(mainWindow, …)` with the confirm button first and
// "Cancelar" second as the default and cancel button (Enter and Esc cancel), `noLink: true`, no "do not ask again".
// One native dialog at a time (confirmations and the folder picker share the gate): a second one while another is
// open is refused (`busy`), so a compromised renderer cannot stack dialogs. A dialog that fails to open counts as
// cancelled (nothing runs).
import { APP_DISPLAY_NAME, CANCEL_LABEL, type ConfirmText } from './texts.ts';
import type { BrowserWindowLike, DialogLike } from './types.ts';

export type ConfirmOutcome = 'confirmed' | 'cancelled' | 'busy';

export type Confirm = (text: ConfirmText) => Promise<ConfirmOutcome>;

export const BUSY = Symbol('dialog-busy');

export interface DialogGate {
  /** Runs `fn` if no other native dialog is open; `BUSY` otherwise. */
  run<T>(fn: () => Promise<T>): Promise<T | typeof BUSY>;
}

export function createDialogGate(): DialogGate {
  let open = false;
  return {
    async run(fn) {
      if (open) return BUSY;
      open = true;
      try {
        return await fn();
      } finally {
        open = false;
      }
    },
  };
}

export function createConfirm<W extends BrowserWindowLike>(deps: {
  readonly dialog: DialogLike<W>;
  readonly getMainWindow: () => W | null;
  readonly gate: DialogGate;
  readonly warn: (code: string) => void;
}): Confirm {
  return async (text) => {
    const window = deps.getMainWindow();
    if (window === null || window.isDestroyed()) return 'cancelled';
    const outcome = await deps.gate.run(async (): Promise<ConfirmOutcome> => {
      try {
        const { response } = await deps.dialog.showMessageBox(window, {
          type: text.type,
          title: APP_DISPLAY_NAME,
          message: text.message,
          detail: text.detail,
          buttons: [text.action, CANCEL_LABEL],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        return response === 0 ? 'confirmed' : 'cancelled';
      } catch {
        deps.warn('dialog_failed');
        return 'cancelled';
      }
    });
    return outcome === BUSY ? 'busy' : outcome;
  };
}
