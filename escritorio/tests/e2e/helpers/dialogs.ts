// Native dialogs under test. Playwright cannot click a Win32 dialog, so the main process gets a stub for
// `dialog.showMessageBox` and `dialog.showOpenDialog` (the app calls them on the `dialog` object at the moment of use:
// apps/desktop/src/main/ipc/confirm.ts, folders.ts). The stub records the text of every dialog and answers by script:
// immediately (confirm / cancel / a button index) or by holding the dialog open until the test releases it, which is how
// the "Confirmando no Windows..." state is observed. Nothing here opens a real window.
import { expect, type ElectronApplication } from '@playwright/test';

/** What the app asked the OS to show. */
export interface DialogCall {
  readonly api: 'showMessageBox' | 'showOpenDialog';
  /** `showMessageBox`: `info`, `warning`, `question`... */
  readonly type: string | null;
  readonly title: string | null;
  readonly message: string | null;
  readonly detail: string | null;
  readonly buttons: readonly string[];
  readonly defaultId: number | null;
  readonly cancelId: number | null;
  readonly checkboxLabel: string | null;
  readonly noLink: boolean | null;
  /** `showOpenDialog`: the `properties` list (`openDirectory`...). */
  readonly properties: readonly string[];
  /** Whether a parent window was passed (the app must always pass one). */
  readonly hasParent: boolean;
  /** How the stub answered: a button index, a folder path, `cancelled` (no folder) or `held`. */
  readonly answer: string;
}

/** How a message box is answered: `confirm` = first button, `cancel` = the button marked `cancelId`, `hold` = wait. */
export type MessageBoxAnswer = 'confirm' | 'cancel' | 'hold' | number;

export interface DialogStubOptions {
  /** Folder returned by `showOpenDialog`; `null` = the user cancelled the picker. Default: cancelled. */
  readonly openDirectory?: string | null;
  /** Default answer to message boxes. Default: `cancel` (a test must opt in to a destructive confirmation). */
  readonly messageBox?: MessageBoxAnswer;
}

export interface DialogStub {
  /** Every dialog the app has asked for since the stub was installed (a copy). */
  calls(): Promise<DialogCall[]>;
  /** Waits until at least `count` dialogs were requested; resolves with all of them. */
  waitForCalls(count: number): Promise<DialogCall[]>;
  /** Changes the answer of the NEXT message boxes. */
  setMessageBox(answer: MessageBoxAnswer): Promise<void>;
  /** Changes the folder returned by the NEXT folder pickers (`null` = cancelled). */
  setOpenDirectory(folder: string | null): Promise<void>;
  /** Answers the message box held by `hold` (the oldest one). Fails if none is held. */
  release(answer: 'confirm' | 'cancel' | number): Promise<void>;
  /** Number of message boxes currently held open. */
  held(): Promise<number>;
}

interface StubState {
  calls: DialogCall[];
  messageBox: MessageBoxAnswer;
  openDirectory: string | null;
  holders: ((answer: 'confirm' | 'cancel' | number) => void)[];
}

/** Installs the stub in the main process. Call it right after the launch (before the test acts). */
export async function stubDialogs(
  app: ElectronApplication,
  options: DialogStubOptions = {},
): Promise<DialogStub> {
  await app.evaluate(
    ({ dialog }, initial) => {
      const scope = globalThis as unknown as { __e2eDialogs?: StubState };
      const state: StubState = {
        calls: [],
        messageBox: initial.messageBox,
        openDirectory: initial.openDirectory,
        holders: [],
      };
      scope.__e2eDialogs = state;

      const asStrings = (value: unknown): string[] =>
        Array.isArray(value) ? value.map((item) => String(item)) : [];
      const asString = (value: unknown): string | null =>
        typeof value === 'string' ? value : null;
      const asNumber = (value: unknown): number | null =>
        typeof value === 'number' ? value : null;

      // The app calls dialog.showMessageBox(window, options) (or without a window); read both forms.
      const split = (args: unknown[]): { hasParent: boolean; options: Record<string, unknown> } => {
        const last = args[args.length - 1];
        const options =
          typeof last === 'object' && last !== null && !Array.isArray(last)
            ? (last as Record<string, unknown>)
            : {};
        return { hasParent: args.length > 1, options };
      };

      const mutable = dialog as unknown as Record<string, unknown>;
      mutable.showMessageBox = (
        ...args: unknown[]
      ): Promise<{ response: number; checkboxChecked: boolean }> => {
        const { hasParent, options: opts } = split(args);
        const buttons = asStrings(opts.buttons);
        const cancelId = asNumber(opts.cancelId);
        const call: DialogCall = {
          api: 'showMessageBox',
          type: asString(opts.type),
          title: asString(opts.title),
          message: asString(opts.message),
          detail: asString(opts.detail),
          buttons,
          defaultId: asNumber(opts.defaultId),
          cancelId,
          checkboxLabel: asString(opts.checkboxLabel),
          noLink: typeof opts.noLink === 'boolean' ? opts.noLink : null,
          properties: [],
          hasParent,
          answer: '',
        };
        state.calls.push(call);
        const resolveAnswer = (answer: 'confirm' | 'cancel' | number): number =>
          typeof answer === 'number' ? answer : answer === 'confirm' ? 0 : (cancelId ?? 1);
        const answer = state.messageBox;
        if (answer === 'hold') {
          (call as { answer: string }).answer = 'held';
          return new Promise((resolve) => {
            state.holders.push((released) => {
              const index = resolveAnswer(released);
              (call as { answer: string }).answer = String(index);
              resolve({ response: index, checkboxChecked: false });
            });
          });
        }
        const index = resolveAnswer(answer);
        (call as { answer: string }).answer = String(index);
        return Promise.resolve({ response: index, checkboxChecked: false });
      };

      mutable.showOpenDialog = (
        ...args: unknown[]
      ): Promise<{ canceled: boolean; filePaths: string[] }> => {
        const { hasParent, options: opts } = split(args);
        const folder = state.openDirectory;
        state.calls.push({
          api: 'showOpenDialog',
          type: null,
          title: asString(opts.title),
          message: asString(opts.message),
          detail: null,
          buttons: [],
          defaultId: null,
          cancelId: null,
          checkboxLabel: null,
          noLink: null,
          properties: asStrings(opts.properties),
          hasParent,
          answer: folder ?? 'cancelled',
        });
        return Promise.resolve(
          folder === null
            ? { canceled: true, filePaths: [] }
            : { canceled: false, filePaths: [folder] },
        );
      };
    },
    {
      messageBox: options.messageBox ?? 'cancel',
      openDirectory: options.openDirectory ?? null,
    },
  );

  const read = (): Promise<DialogCall[]> =>
    app.evaluate(() => {
      const scope = globalThis as unknown as { __e2eDialogs?: StubState };
      return (scope.__e2eDialogs?.calls ?? []).map((call) => ({ ...call }));
    });

  return {
    calls: read,
    async waitForCalls(count) {
      await expect
        .poll(async () => (await read()).length, { message: 'native dialogs requested' })
        .toBeGreaterThanOrEqual(count);
      return read();
    },
    async setMessageBox(answer) {
      await app.evaluate((_electron, value) => {
        const scope = globalThis as unknown as { __e2eDialogs?: StubState };
        if (scope.__e2eDialogs) scope.__e2eDialogs.messageBox = value;
      }, answer);
    },
    async setOpenDirectory(folder) {
      await app.evaluate((_electron, value) => {
        const scope = globalThis as unknown as { __e2eDialogs?: StubState };
        if (scope.__e2eDialogs) scope.__e2eDialogs.openDirectory = value;
      }, folder);
    },
    async release(answer) {
      const released = await app.evaluate((_electron, value) => {
        const scope = globalThis as unknown as { __e2eDialogs?: StubState };
        const state = scope.__e2eDialogs;
        const holder = state?.holders.shift();
        if (holder === undefined) return false;
        holder(value);
        return true;
      }, answer);
      if (!released) throw new Error('No native dialog is being held open.');
    },
    held() {
      return app.evaluate(() => {
        const scope = globalThis as unknown as { __e2eDialogs?: StubState };
        return scope.__e2eDialogs?.holders.length ?? 0;
      });
    },
  };
}
