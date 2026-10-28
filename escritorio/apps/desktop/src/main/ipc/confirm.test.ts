// Native confirmation (REC-13, SR-076) and the fixed texts (docs/design/ux/confirmacoes.md).
import { describe, expect, it } from 'vitest';

import { createConfirm, createDialogGate } from './confirm.ts';
import { fakeDialog, fakeWindow } from './test-support.ts';
import { bytes, c8StopSession, c9DeleteProject, clean, lines, name, pathText } from './texts.ts';

const TEXT = {
  type: 'warning' as const,
  message: 'Parar?',
  detail: 'detalhe',
  action: 'Parar agente',
};

describe('createConfirm', () => {
  it('opens a modal box on the main window with Cancel as default and cancel button, no link, no checkbox', async () => {
    const dialog = fakeDialog();
    const win = fakeWindow();
    const confirm = createConfirm({
      dialog,
      getMainWindow: () => win.window,
      gate: createDialogGate(),
      warn: () => undefined,
    });
    expect(await confirm(TEXT)).toBe('confirmed');
    expect(dialog.messageBoxes).toEqual([
      {
        type: 'warning',
        title: 'Abajur',
        message: 'Parar?',
        detail: 'detalhe',
        buttons: ['Parar agente', 'Cancelar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      },
    ]);
    dialog.respond(1);
    expect(await confirm(TEXT)).toBe('cancelled');
    dialog.respond(-1);
    expect(await confirm(TEXT)).toBe('cancelled');
  });

  it('one dialog at a time: a second one while the first is open is busy', async () => {
    const win = fakeWindow();
    let close!: (n: number) => void;
    const dialog = {
      ...fakeDialog(),
      showMessageBox: () =>
        new Promise<{ response: number }>((resolve) => {
          close = (response) => {
            resolve({ response });
          };
        }),
    };
    const confirm = createConfirm({
      dialog,
      getMainWindow: () => win.window,
      gate: createDialogGate(),
      warn: () => undefined,
    });
    const first = confirm(TEXT);
    expect(await confirm(TEXT)).toBe('busy');
    close(0);
    expect(await first).toBe('confirmed');
  });

  it('no window or a failing dialog count as cancelled (nothing runs)', async () => {
    const warnings: string[] = [];
    const failing = { ...fakeDialog(), showMessageBox: () => Promise.reject(new Error('x')) };
    const win = fakeWindow();
    const c1 = createConfirm({
      dialog: failing,
      getMainWindow: () => win.window,
      gate: createDialogGate(),
      warn: (w) => warnings.push(w),
    });
    expect(await c1(TEXT)).toBe('cancelled');
    expect(warnings).toEqual(['dialog_failed']);
    const c2 = createConfirm({
      dialog: fakeDialog(),
      getMainWindow: () => null,
      gate: createDialogGate(),
      warn: () => undefined,
    });
    expect(await c2(TEXT)).toBe('cancelled');
  });
});

describe('texts', () => {
  it('dynamic parts: invisible characters made visible, names cut at 60, paths at 80 in the middle', () => {
    expect(clean('a\u202Eb\u200Bc\u0007')).toBe('a⟨U+202E⟩b⟨U+200B⟩c⟨U+0007⟩');
    expect(Array.from(name('x'.repeat(100)))).toHaveLength(60);
    const p = pathText(`C:\\${'a'.repeat(100)}\\fim`);
    expect(Array.from(p)).toHaveLength(80);
    expect(p.startsWith('C:\\aaa')).toBe(true);
    expect(p.endsWith('\\fim')).toBe(true);
    expect(lines(Array.from({ length: 12 }, (_, i) => `l${String(i)}`)).split('\n')).toHaveLength(
      11,
    );
    expect(lines(Array.from({ length: 12 }, (_, i) => `l${String(i)}`))).toContain('e mais 2');
  });

  it('C8 and C9 follow the catalog', () => {
    expect(c8StopSession({ hosted: false, project: 'loja' })).toMatchObject({
      type: 'warning',
      message: 'Parar a sessão de "loja"?',
      action: 'Parar sessão',
    });
    expect(
      c9DeleteProject({ project: 'loja', sessions: 3, events: 20_412, bytes: 1_572_864 }).detail,
    ).toMatch(
      /^3 sessões e 20\.412 eventos \(1,5 MB\) serão apagados deste computador\. Não dá para desfazer\./,
    );
    expect(bytes(512)).toBe('512 B');
    expect(bytes(1_073_741_824)).toBe('1 GB');
  });
});
