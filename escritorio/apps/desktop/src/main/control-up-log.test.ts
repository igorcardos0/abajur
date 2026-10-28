import { describe, expect, it } from 'vitest';

import {
  CONTROL_UP_LOG_LINE,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_TIMEOUT_MS,
  watchControlUp,
  type TimerHandle,
} from './control-up-log.ts';

/** A manual clock and interval: `advance(ms)` runs the callback once per interval elapsed. */
function fakeClock(intervalMsHint = DEFAULT_POLL_INTERVAL_MS) {
  let time = 0;
  let nextAt = 0;
  let callback: (() => void) | undefined;
  let interval = intervalMsHint;
  let unrefCalled = false;
  let cleared = false;
  const handle: TimerHandle = {
    unref: () => {
      unrefCalled = true;
    },
  };
  return {
    now: () => time,
    setInterval: (cb: () => void, ms: number): TimerHandle => {
      callback = cb;
      interval = ms;
      nextAt = time + ms;
      return handle;
    },
    clearInterval: () => {
      cleared = true;
      callback = undefined;
    },
    advance(ms: number) {
      const end = time + ms;
      while (callback !== undefined && nextAt <= end) {
        time = nextAt;
        nextAt += interval;
        callback();
      }
      time = end;
    },
    get unrefCalled() {
      return unrefCalled;
    },
    get cleared() {
      return cleared;
    },
    get scheduled() {
      return callback !== undefined;
    },
  };
}

function run(states: (string | undefined)[], overrides: { timeoutMs?: number } = {}) {
  const clock = fakeClock();
  const lines: string[] = [];
  let index = 0;
  const watch = watchControlUp({
    getServerState: () => {
      const state = states[Math.min(index, states.length - 1)];
      index++;
      return state;
    },
    log: (line) => lines.push(line),
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    ...overrides,
  });
  return { clock, lines, watch, reads: () => index };
}

describe('watchControlUp', () => {
  it('has the line the smoke looks for and the documented defaults', () => {
    expect(CONTROL_UP_LOG_LINE).toBe('[control] server up');
    expect(DEFAULT_POLL_INTERVAL_MS).toBe(250);
    expect(DEFAULT_TIMEOUT_MS).toBe(30_000);
  });

  it('logs once when the state turns up, then stops polling', async () => {
    const { clock, lines, watch } = run(['starting', 'starting', 'up']);
    expect(lines).toEqual([]);
    clock.advance(250);
    expect(lines).toEqual([]);
    clock.advance(250);
    expect(lines).toEqual(['[control] server up']);
    clock.advance(10_000);
    expect(lines).toEqual(['[control] server up']);
    expect(clock.cleared).toBe(true);
    await expect(watch.finished).resolves.toBe('up');
  });

  it('logs at once when the state is already up at the first look', async () => {
    const { clock, lines, watch } = run(['up']);
    expect(lines).toEqual(['[control] server up']);
    expect(clock.scheduled).toBe(false);
    await expect(watch.finished).resolves.toBe('up');
  });

  it('waits while the control API does not exist yet (undefined) or throws', async () => {
    const clock = fakeClock();
    const lines: string[] = [];
    let call = 0;
    const watch = watchControlUp({
      getServerState: () => {
        call++;
        if (call === 1) return undefined;
        if (call === 2) throw new Error('not ready');
        return 'up';
      },
      log: (line) => lines.push(line),
      now: clock.now,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
    });
    clock.advance(500);
    expect(lines).toEqual(['[control] server up']);
    await expect(watch.finished).resolves.toBe('up');
  });

  it.each(['down', 'pipe_in_use'] as const)(
    'stops without logging when the state is %s',
    async (state) => {
      const { clock, lines, watch } = run(['starting', state]);
      clock.advance(250);
      expect(lines).toEqual([]);
      expect(clock.cleared).toBe(true);
      await expect(watch.finished).resolves.toBe(state);
      clock.advance(60_000);
      expect(lines).toEqual([]);
    },
  );

  it('gives up after the time limit without logging', async () => {
    const { clock, lines, watch, reads } = run(['starting'], { timeoutMs: 1_000 });
    clock.advance(900);
    expect(clock.cleared).toBe(false);
    clock.advance(200);
    expect(clock.cleared).toBe(true);
    expect(lines).toEqual([]);
    await expect(watch.finished).resolves.toBe('timeout');
    const readsAtTimeout = reads();
    clock.advance(60_000);
    expect(reads()).toBe(readsAtTimeout);
  });

  it('does not keep the process alive (the timer is unref-ed)', () => {
    const { clock } = run(['starting']);
    expect(clock.unrefCalled).toBe(true);
  });

  it('stop() ends the watch silently and is idempotent', async () => {
    const { clock, lines, watch } = run(['starting']);
    watch.stop();
    watch.stop();
    expect(clock.cleared).toBe(true);
    await expect(watch.finished).resolves.toBe('stopped');
    expect(lines).toEqual([]);
  });

  it('works with the real timers (a state that is up at the first look)', async () => {
    const lines: string[] = [];
    const watch = watchControlUp({ getServerState: () => 'up', log: (line) => lines.push(line) });
    await expect(watch.finished).resolves.toBe('up');
    expect(lines).toEqual(['[control] server up']);
  });
});
