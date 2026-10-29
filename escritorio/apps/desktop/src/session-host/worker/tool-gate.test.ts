// USO-09: the tool gate of a hosted session (pause holds the next tool call of that agent, resume lets it go, the pause
// ends by itself at the limit, stop denies, close denies everything).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_PAUSE_MS } from '../../main/control/shared/ports.ts';
import { HOSTED_PAUSE_MAX_MS } from '../protocol.ts';
import { createToolGate, HOSTED_MAX_PAUSE_MS, MAX_HELD_CALLS } from './tool-gate.ts';

const SUB = 'a1b2c3d4e5f60718';

function gate(onAutoRelease = vi.fn<(agentId: string | null) => void>()) {
  return { gate: createToolGate({ now: Date.now, onAutoRelease }), onAutoRelease };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('tool gate', () => {
  it('the longest pause is the one of the control channel (565 s, SR-037), in both places', () => {
    expect(HOSTED_MAX_PAUSE_MS).toBe(MAX_PAUSE_MS);
    expect(HOSTED_PAUSE_MAX_MS).toBe(MAX_PAUSE_MS);
  });

  it('a call of an agent that is not paused goes on at once', async () => {
    const { gate: g } = gate();
    await expect(g.check(null, new AbortController().signal)).resolves.toBe('continue');
  });

  it('pause holds the next call of THAT agent until resume; another agent goes on', async () => {
    const { gate: g } = gate();
    expect(g.pause(null)).toMatchObject({ expiresAt: expect.any(Number) as number });
    let settled: string | undefined;
    const held = g.check(null, new AbortController().signal).then((v) => (settled = v));
    await expect(g.check(SUB, new AbortController().signal)).resolves.toBe('continue');
    await Promise.resolve();
    expect(settled).toBeUndefined();
    expect(g.heldCount).toBe(1);
    expect(g.resume(null)).toEqual({ wasPaused: true });
    await held;
    expect(settled).toBe('continue');
    expect(g.resume(null)).toEqual({ wasPaused: false });
  });

  it('the pause ends by itself at its limit: the held call goes on and the main is told', async () => {
    vi.useFakeTimers();
    const { gate: g, onAutoRelease } = gate();
    g.pause(SUB, 1_000);
    const held = g.check(SUB, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(999);
    expect(onAutoRelease).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(held).resolves.toBe('continue');
    expect(onAutoRelease).toHaveBeenCalledWith(SUB);
    expect(g.isPaused(SUB)).toBe(false);
  });

  it('a new pause restarts the window (the old timer never fires)', async () => {
    vi.useFakeTimers();
    const { gate: g, onAutoRelease } = gate();
    g.pause(null, 1_000);
    await vi.advanceTimersByTimeAsync(800);
    g.pause(null, 1_000);
    await vi.advanceTimersByTimeAsync(800);
    expect(onAutoRelease).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onAutoRelease).toHaveBeenCalledTimes(1);
  });

  it('refuses a pause longer than the limit, or not a positive integer', () => {
    const { gate: g } = gate();
    expect(g.pause(null, HOSTED_MAX_PAUSE_MS + 1)).toBe('invalid');
    expect(g.pause(null, 0)).toBe('invalid');
    expect(g.pause(null, 1.5)).toBe('invalid');
    expect(g.isPaused(null)).toBe(false);
  });

  it('a sticky stop denies the held call and every later one; the agent cannot be paused again', async () => {
    const { gate: g } = gate();
    g.pause(SUB);
    const held = g.check(SUB, new AbortController().signal);
    expect(g.stop(SUB, true)).toBe(1);
    await expect(held).resolves.toBe('deny');
    await expect(g.check(SUB, new AbortController().signal)).resolves.toBe('deny');
    expect(g.pause(SUB)).toBe('stopped');
    // Other agents are untouched.
    await expect(g.check(null, new AbortController().signal)).resolves.toBe('continue');
  });

  it('a non-sticky stop (the main thread) denies what is held, and the next call goes on', async () => {
    const { gate: g } = gate();
    g.pause(null);
    const held = g.check(null, new AbortController().signal);
    expect(g.stop(null, false)).toBe(1);
    await expect(held).resolves.toBe('deny');
    await expect(g.check(null, new AbortController().signal)).resolves.toBe('continue');
  });

  it('an aborted call stops waiting (the CLI gave up on it)', async () => {
    const { gate: g } = gate();
    g.pause(null);
    const controller = new AbortController();
    const held = g.check(null, controller.signal);
    controller.abort();
    await expect(held).resolves.toBe('continue');
    expect(g.heldCount).toBe(0);
  });

  it('close denies what is held and every later call, and clears the timers', async () => {
    vi.useFakeTimers();
    const { gate: g, onAutoRelease } = gate();
    g.pause(null, 1_000);
    const held = g.check(null, new AbortController().signal);
    g.close();
    await expect(held).resolves.toBe('deny');
    await expect(g.check(SUB, new AbortController().signal)).resolves.toBe('deny');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(onAutoRelease).not.toHaveBeenCalled();
    expect(g.pause(null)).toBe('stopped');
  });

  it('above the cap of held calls, new calls go on at once (SR-037)', async () => {
    const { gate: g } = gate();
    g.pause(null);
    const held = Array.from({ length: MAX_HELD_CALLS }, () =>
      g.check(null, new AbortController().signal),
    );
    expect(g.heldCount).toBe(MAX_HELD_CALLS);
    await expect(g.check(null, new AbortController().signal)).resolves.toBe('continue');
    g.resume(null);
    await expect(Promise.all(held)).resolves.toEqual(
      Array.from({ length: MAX_HELD_CALLS }, () => 'continue'),
    );
  });
});
