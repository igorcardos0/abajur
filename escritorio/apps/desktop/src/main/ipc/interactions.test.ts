// SR-077 / RF-18: answers bound to the displayed request, single use, focus, 700 ms card lock, "aprovar para a
// sessão" only after the native confirmation of the rule built by the main.
import { afterEach, describe, expect, it } from 'vitest';

import type { ManagerEvent } from '../../session-host/manager.ts';
import {
  HOSTED_ID,
  SESSION,
  SHA,
  dataOf,
  emitInteraction,
  errorCode,
  setup,
  type Harness,
} from './test-support.ts';

let h: Harness | undefined;
afterEach(() => {
  h?.reg.dispose();
  h = undefined;
});

function answer(x: Harness, i: Record<string, unknown>, over: Record<string, unknown> = {}) {
  return x.call('answerPermission', {
    sessionId: SESSION,
    requestId: i.requestId,
    toolUseId: i.toolUseId,
    inputSha256: i.inputSha256,
    decision: 'allow_once',
    ...over,
  });
}

function hostMessage(x: Harness, message: Record<string, unknown>): void {
  x.host.emit({
    hostedSessionId: HOSTED_ID,
    message: { v: 1, ...message } as ManagerEvent['message'],
  });
}

describe('binding to the displayed request', () => {
  it('rejects unknown requests, other sessions, another kind, a wrong toolUseId or hash', async () => {
    h = setup();
    const i = emitInteraction(h);
    expect(
      errorCode(await answer(h, i, { requestId: '00000000-0000-4000-8000-000000000000' })),
    ).toBe('REQUEST_NOT_FOUND');
    expect(errorCode(await answer(h, i, { sessionId: 'outra-sessao-1234' }))).toBe(
      'REQUEST_NOT_FOUND',
    );
    expect(errorCode(await answer(h, i, { toolUseId: 'toolu_99' }))).toBe('INPUT_HASH_MISMATCH');
    expect(errorCode(await answer(h, i, { inputSha256: 'd'.repeat(64) }))).toBe(
      'INPUT_HASH_MISMATCH',
    );
    expect(
      errorCode(
        await h.call('answerQuestion', {
          sessionId: SESSION,
          requestId: i.requestId,
          toolUseId: i.toolUseId,
          inputSha256: i.inputSha256,
          answers: { q: 'a' },
        }),
      ),
    ).toBe('REQUEST_NOT_FOUND');
    expect(h.host.api.answerPermission).not.toHaveBeenCalled();
    // The right binding still works afterwards (rejections do not consume it).
    expect(dataOf(await answer(h, i))).toEqual({ outcome: 'applied' });
  });

  it('single use: the same answer twice, and two answers in flight', async () => {
    h = setup();
    const i = emitInteraction(h);
    let release!: () => void;
    h.host.api.answerPermission.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, data: { outcome: 'applied' } });
          };
        }),
    );
    const first = answer(h, i);
    expect(errorCode(await answer(h, i))).toBe('REQUEST_ALREADY_ANSWERED');
    release();
    expect(dataOf(await first)).toEqual({ outcome: 'applied' });
    expect(errorCode(await answer(h, i))).toBe('REQUEST_ALREADY_ANSWERED');
    expect(h.host.api.answerPermission).toHaveBeenCalledTimes(1);
  });

  it('expired cards and cards resolved by the host', async () => {
    h = setup();
    const i = emitInteraction(h, { expiresAt: new Date(h.clock.now() + 1_000).toISOString() });
    h.clock.advance(1_000);
    expect(errorCode(await answer(h, i))).toBe('REQUEST_EXPIRED');
    const j = emitInteraction(h, { requestId: '11111111-1111-4111-8111-111111111111' });
    hostMessage(h, {
      type: 'interaction_resolved',
      resolved: { requestId: j.requestId, sessionId: SESSION, outcome: 'aborted' },
    });
    expect(errorCode(await answer(h, j))).toBe('REQUEST_EXPIRED');
    const k = emitInteraction(h, { requestId: '22222222-2222-4222-8222-222222222222' });
    hostMessage(h, {
      type: 'interaction_resolved',
      resolved: { requestId: k.requestId, sessionId: SESSION, outcome: 'answered' },
    });
    expect(errorCode(await answer(h, k))).toBe('REQUEST_ALREADY_ANSWERED');
    expect(h.pushed('onInteractionResolved')).toHaveLength(2);
  });

  it('a host refusal that ends the request removes it; another failure keeps it', async () => {
    h = setup();
    const i = emitInteraction(h);
    h.host.api.answerPermission.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:host-unavailable',
        title: 'x',
        status: 503,
        code: 'HOST_UNAVAILABLE',
      },
    });
    expect(errorCode(await answer(h, i))).toBe('HOST_UNAVAILABLE');
    h.host.api.answerPermission.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:request-expired',
        title: 'x',
        status: 410,
        code: 'REQUEST_EXPIRED',
      },
    });
    expect(errorCode(await answer(h, i))).toBe('REQUEST_EXPIRED');
    expect(errorCode(await answer(h, i))).toBe('REQUEST_ALREADY_ANSWERED');
  });

  it('three parallel requests are answered each with its own binding', async () => {
    const x = setup();
    h = x;
    const ids = [
      '33333333-3333-4333-8333-333333333331',
      '33333333-3333-4333-8333-333333333332',
      '33333333-3333-4333-8333-333333333333',
    ];
    const cards = ids.map((requestId, n) =>
      emitInteraction(
        x,
        { requestId, toolUseId: `toolu_${String(n)}`, inputSha256: String(n).repeat(64) },
        { age: 0 },
      ),
    );
    h.clock.advance(800);
    expect(errorCode(await answer(h, cards[0] ?? {}, { toolUseId: 'toolu_1' }))).toBe(
      'INPUT_HASH_MISMATCH',
    );
    const results = await Promise.all(cards.map((c) => answer(x, c)));
    expect(results.map((r) => dataOf(r).outcome)).toEqual(['applied', 'applied', 'applied']);
    expect(h.host.api.answerPermission.mock.calls.map(([c]) => [c.requestId, c.toolUseId])).toEqual(
      ids.map((id, n) => [id, `toolu_${String(n)}`]),
    );
  });
});

describe('focus and the card lock', () => {
  it('WINDOW_NOT_FOCUSED when the window is not focused', async () => {
    h = setup();
    const i = emitInteraction(h);
    h.win.setFocused(false);
    expect(errorCode(await answer(h, i))).toBe('WINDOW_NOT_FOCUSED');
    h.win.setFocused(true);
    expect(dataOf(await answer(h, i)).outcome).toBe('applied');
  });

  it('CARD_TOO_RECENT before 700 ms', async () => {
    h = setup();
    const i = emitInteraction(h, {}, { age: 699 });
    expect(errorCode(await answer(h, i))).toBe('CARD_TOO_RECENT');
    h.clock.advance(1);
    expect(dataOf(await answer(h, i)).outcome).toBe('applied');
  });
});

describe('allow_session (C1, SR-093)', () => {
  it('cancel keeps the card pending; confirm passes sessionRuleConfirmedByMain once', async () => {
    h = setup();
    const i = emitInteraction(h);
    h.dialog.respond(1);
    expect(dataOf(await answer(h, i, { decision: 'allow_session' }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.host.api.answerPermission).not.toHaveBeenCalled();
    const box = h.dialog.messageBoxes[0];
    expect(box?.message).toBe('Aprovar Bash para o resto da sessão?');
    expect(box?.detail).toContain('Regra: Bash(pnpm add:*)');
    expect(box).toMatchObject({
      buttons: ['Aprovar para a sessão', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    expect(dataOf(await answer(h, i, { decision: 'allow_session' }))).toEqual({
      outcome: 'applied',
    });
    expect(h.host.api.answerPermission).toHaveBeenCalledTimes(1);
    expect(h.host.api.answerPermission.mock.calls[0]?.[0]).toMatchObject({
      decision: 'allow_session',
      sessionRuleConfirmedByMain: true,
    });
  });

  it('without a session rule built by the main/host it is refused', async () => {
    h = setup();
    const i = emitInteraction(h, { sessionRule: undefined });
    expect(errorCode(await answer(h, i, { decision: 'allow_session' }))).toBe('CONFLICT');
    expect(h.dialog.messageBoxes).toHaveLength(0);
  });

  it('a card that expires while the dialog is open is not answered', async () => {
    const x = setup();
    h = x;
    const i = emitInteraction(h);
    const original = h.dialog.showMessageBox.bind(h.dialog);
    h.dialog.showMessageBox = (w, o) => {
      hostMessage(x, {
        type: 'interaction_resolved',
        resolved: { requestId: i.requestId, sessionId: SESSION, outcome: 'expired' },
      });
      return original(w, o);
    };
    expect(errorCode(await answer(h, i, { decision: 'allow_session' }))).toBe('REQUEST_EXPIRED');
    expect(h.host.api.answerPermission).not.toHaveBeenCalled();
  });
});

describe('registry fed by the host', () => {
  it('pushes new cards once, lists them and closes them when the session ends', async () => {
    h = setup();
    const i = emitInteraction(h);
    emitInteraction(h); // duplicate requestId: ignored
    expect(h.pushed('onInteractionRequest')).toEqual([i]);
    expect(
      dataOf(await h.call('listPendingInteractions', { sessionId: SESSION })).items,
    ).toHaveLength(1);
    hostMessage(h, { type: 'exited', code: 0 });
    expect(h.pushed('onInteractionResolved')).toEqual([
      { requestId: i.requestId, sessionId: SESSION, outcome: 'session_closed' },
    ]);
    expect(dataOf(await h.call('listPendingInteractions', {})).items).toEqual([]);
    expect(errorCode(await answer(h, i))).toBe('REQUEST_EXPIRED');
  });

  it('answers must name known questions (AskUserQuestion)', async () => {
    h = setup();
    const i = emitInteraction(h, {
      kind: 'question',
      toolName: 'AskUserQuestion',
      questions: [{ question: 'Q1', header: 'h', multiSelect: false, options: [] }],
    });
    const r = await h.call('answerQuestion', {
      sessionId: SESSION,
      requestId: i.requestId,
      toolUseId: i.toolUseId,
      inputSha256: SHA,
      answers: { 'Outra pergunta': 'x' },
    });
    expect(errorCode(r)).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(r)).not.toContain('Outra pergunta');
    expect(h.host.api.answerQuestion).not.toHaveBeenCalled();
  });
});
