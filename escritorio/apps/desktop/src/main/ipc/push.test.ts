// Pushes (ipc/push.ts and their wiring in register.ts): validated payloads, only to the main window, chunked events,
// grouped session ids, connection changes, control notices/state, message statuses, notifications.
import { ipcChannel } from '@escritorio/contracts';
import type { RedactedEvent } from '@escritorio/core';
import { trustRedacted } from '@escritorio/core/trusted';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPusher } from './push.ts';
import { registerIpc } from './register.ts';
import {
  AGENT,
  HOSTED_ID,
  OTHER_SESSION,
  SESSION,
  event,
  fakeWindow,
  iso,
  setup,
  type Harness,
} from './test-support.ts';

let h: Harness | undefined;
afterEach(() => {
  h?.reg.dispose();
  h = undefined;
  vi.useRealTimers();
});

/** Masked events as the ingestion hands them over (SR-051: the push accepts only `RedactedEvent`). */
function events(n: number): RedactedEvent[] {
  return Array.from({ length: n }, (_, i) =>
    trustRedacted(
      event({ event_id: `019a2b3c-4d5e-7f60-8a1b-${i.toString(16).padStart(12, '0')}` }),
      'fixture',
    ),
  );
}

describe('pusher', () => {
  it('sends only to the main window webContents, and nothing when it is gone', () => {
    const main = fakeWindow();
    const other = fakeWindow();
    let current: typeof main.window | null = main.window;
    const counts: string[] = [];
    const pusher = createPusher({ getMainWindow: () => current, count: (c) => counts.push(c) });
    expect(pusher.push('onOpenSession', { sessionId: SESSION })).toBe(true);
    expect(main.sent).toEqual([
      { channel: ipcChannel('onOpenSession'), payload: { sessionId: SESSION } },
    ]);
    expect(other.sent).toEqual([]);
    main.destroy();
    expect(pusher.push('onOpenSession', { sessionId: SESSION })).toBe(false);
    current = null;
    expect(pusher.push('onOpenSession', { sessionId: SESSION })).toBe(false);
    expect(main.sent).toHaveLength(1);
  });

  it('drops invalid payloads (never sent) and counts them', () => {
    const main = fakeWindow();
    const counts: string[] = [];
    const pusher = createPusher({ getMainWindow: () => main.window, count: (c) => counts.push(c) });
    expect(pusher.pushUntrusted('onOpenSession', { sessionId: '../x' })).toBe(false);
    expect(pusher.pushUntrusted('onOpenSession', { sessionId: SESSION, extra: 1 })).toBe(false);
    expect(main.sent).toEqual([]);
    expect(counts).toEqual(['push_invalid:onOpenSession', 'push_invalid:onOpenSession']);
  });

  it('onEvents goes in pieces of at most 1 000; invalid events are dropped one by one', () => {
    const main = fakeWindow();
    const counts: string[] = [];
    const pusher = createPusher({ getMainWindow: () => main.window, count: (c) => counts.push(c) });
    const list = events(2_500);
    // A registered (masked) event that fails the schema: dropped by the validation, not by the registry check.
    list[1_500] = trustRedacted({ ...list[1_500], kind: 'nope' } as never, 'fixture');
    // @ts-expect-error SR-051: a raw NormalizedEvent never reaches the IPC push
    pusher.pushEvents([event()]);
    main.sent.length = 0;
    counts.length = 0;
    pusher.pushEvents(list);
    const sizes = main.sent.map((s) => (s.payload as { events: unknown[] }).events.length);
    expect(sizes).toEqual([1_000, 999, 500]);
    expect(counts).toEqual(['push_invalid:onEvents']);
  });

  it('SEC-054: onEvents only through pushEvents, and only events of the core registry (a cast is dropped)', () => {
    const main = fakeWindow();
    const counts: string[] = [];
    const pusher = createPusher({ getMainWindow: () => main.window, count: (c) => counts.push(c) });
    const raw = event();
    // @ts-expect-error SR-051: the generic push no longer accepts `onEvents`
    expect(pusher.push('onEvents', { events: [raw] })).toBe(false);
    // @ts-expect-error SR-051: nor does the untrusted one
    expect(pusher.pushUntrusted('onEvents', { events: [raw] })).toBe(false);
    pusher.pushEvents([raw as RedactedEvent, ...events(1)]);
    expect(counts).toEqual([
      'push_refused:onEvents',
      'push_refused:onEvents',
      'push_unredacted:onEvents',
    ]);
    expect(main.sent).toHaveLength(1);
    expect((main.sent[0]?.payload as { events: unknown[] }).events).toHaveLength(1);
  });
});

describe('wiring in registerIpc', () => {
  it('ingested batches -> onEvents now and onSessionsChanged grouped every 250 ms', () => {
    vi.useFakeTimers();
    h = setup();
    h.ingest.emitBatch({ events: events(3), sessionIds: [SESSION] });
    h.ingest.emitBatch({ events: events(1), sessionIds: [OTHER_SESSION, SESSION] });
    expect(h.pushed('onEvents')).toHaveLength(2);
    expect(h.pushed('onSessionsChanged')).toEqual([]);
    vi.advanceTimersByTime(250);
    expect(h.pushed('onSessionsChanged')).toEqual([{ sessionIds: [SESSION, OTHER_SESSION] }]);
  });

  it('connection state is pushed only when it changes', () => {
    h = setup();
    h.ingest.emitState({ ...h.ingest.state });
    expect(h.pushed('onConnectionState')).toEqual([]);
    h.ingest.emitState({
      ingest: 'catching_up',
      pendingEvents: 42,
      lastEventAt: null,
      lastErrorCode: null,
    });
    expect(h.pushed('onConnectionState')).toEqual([
      {
        ingest: 'catching_up',
        controlServer: 'up',
        hooks: 'not_installed',
        lastEventAt: null,
        pendingEvents: 42,
        electronSupport: 'supported',
        lastErrorCode: null,
      },
    ]);
  });

  it('lastErrorCode crosses only from the closed list (v1.3); an unknown code becomes null', () => {
    h = setup();
    h.ingest.emitState({ ...h.ingest.state, ingest: 'stopped', lastErrorCode: 'disk_full' });
    h.ingest.emitState({ ...h.ingest.state, ingest: 'live', lastErrorCode: 'disk_low' });
    h.ingest.emitState({ ...h.ingest.state, ingest: 'stopped', lastErrorCode: 'disk_on_fire' });
    const pushed = h.pushed('onConnectionState') as { ingest: string; lastErrorCode: unknown }[];
    expect(pushed.map((c) => [c.ingest, c.lastErrorCode])).toEqual([
      ['stopped', 'disk_full'],
      ['live', 'disk_low'],
      ['stopped', null],
    ]);
    expect(h.reg.stats().ingest_error_code_unknown).toBeGreaterThan(0);
  });

  it('control notices go to onControlNotice; an automatic release also to onControlState', () => {
    h = setup();
    const at = iso(h.clock.now());
    h.control.emit({
      type: 'notice',
      notice: {
        kind: 'pause_auto_released',
        target: { sessionId: SESSION, agentId: AGENT },
        at,
        message: 'Pausa encerrada: liberado automaticamente.',
      },
    });
    h.control.state = { ...h.control.state, server: 'down' };
    h.control.emit({
      type: 'notice',
      notice: {
        kind: 'server_down',
        at,
        code: 'exit_1',
        message: 'O servidor de controle está fora do ar.',
      },
    });
    expect(h.pushed('onControlNotice').map((n) => (n as { kind: string }).kind)).toEqual([
      'pause_auto_released',
      'server_down',
    ]);
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: AGENT, state: 'running', pausedUntil: null },
    ]);
    expect((h.pushed('onConnectionState').at(-1) as { controlServer: string }).controlServer).toBe(
      'down',
    );
  });

  it('message statuses from the control and from the host', () => {
    h = setup();
    const a = {
      messageId: '019a2b3c-4d5e-7f60-8a1b-0000000000a1',
      status: 'delivered' as const,
      updatedAt: iso(h.clock.now()),
    };
    const b = {
      messageId: '019a2b3c-4d5e-7f60-8a1b-0000000000a2',
      status: 'failed' as const,
      reason: 'cancelled' as const,
      updatedAt: iso(h.clock.now()),
    };
    h.control.emit({ type: 'message_status', payload: a });
    h.host.emit({
      hostedSessionId: HOSTED_ID,
      message: { v: 1, type: 'message_status', status: b },
    });
    expect(h.pushed('onMessageStatus')).toEqual([a, b]);
  });

  it('user_action events of the control are not pushed (the composition forwards them to the ingestor)', () => {
    h = setup();
    h.control.emit({ type: 'user_action', event: event({ kind: 'user_action' }) as never });
    expect(h.win.sent).toEqual([]);
  });

  it('notifications are validated (unknown subkind dropped) and clicks open the session by id', () => {
    h = setup();
    const n = {
      notificationId: '019a2b3c-4d5e-7f60-8a1b-0000000000c1',
      kind: 'needs_you' as const,
      subkind: 'permission',
      sessionId: SESSION,
      title: 'loja',
      body: 'Precisa de você.',
      systemSound: true,
      createdAt: iso(h.clock.now()),
    };
    h.notifier.emitNotification(n);
    h.notifier.emitNotification({ ...n, subkind: 'unknown-kind' });
    h.notifier.emitOpen(SESSION);
    h.notifier.emitOpen('../../x --approve');
    expect(h.pushed('onNotification')).toEqual([n]);
    expect(h.pushed('onOpenSession')).toEqual([{ sessionId: SESSION }]);
    expect(h.reg.stats()['push_invalid:onNotification']).toBe(1);
    expect(h.reg.stats()['push_invalid:onOpenSession']).toBe(1);
  });

  it('a control API / session host that appears later is attached by the poll', () => {
    vi.useFakeTimers();
    const base = setup();
    base.reg.dispose();
    let ready = false;
    const reg = registerIpc({
      ...base.deps,
      control: () => (ready ? base.control.api : undefined),
      sessionHost: () => (ready ? base.host.bridge : undefined),
      connectionPollMs: 100,
    });
    expect(base.control.listeners()).toBe(0);
    expect(base.host.listeners()).toBe(0);
    ready = true;
    vi.advanceTimersByTime(100);
    expect(base.control.listeners()).toBe(1);
    expect(base.host.listeners()).toBe(1);
    vi.advanceTimersByTime(1_000);
    expect(base.control.listeners()).toBe(1);
    reg.dispose();
    expect(base.control.listeners()).toBe(0);
    expect(base.host.listeners()).toBe(0);
  });
});
