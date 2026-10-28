// Frame loop. Real mode: requestAnimationFrame, optional fps cap (30 fps out of focus). Manual mode
// (deterministic.manualTicker): no rAF at all; time moves only with advance(ms) in fixed 1000/60 ms steps.

export const FIXED_STEP_MS = 1000 / 60;
/** Longest simulated step of one real frame (a stalled tab must not teleport the choreography). */
export const MAX_FRAME_DT_MS = 100;

export interface FrameScheduler {
  request(cb: (timeMs: number) => void): number;
  cancel(handle: number): void;
}

export const rafScheduler: FrameScheduler = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (h) => {
    cancelAnimationFrame(h);
  },
};

export class Ticker {
  private handle: number | null = null;
  private last: number | null = null;
  private lastDrawn = Number.NEGATIVE_INFINITY;
  private maxFps = 0;
  private readonly scheduler: FrameScheduler;
  private readonly onFrame: (dtMs: number, timeMs: number) => void;

  constructor(scheduler: FrameScheduler, onFrame: (dtMs: number, timeMs: number) => void) {
    this.scheduler = scheduler;
    this.onFrame = onFrame;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  /** 0 = uncapped (display rate). */
  setMaxFps(fps: number): void {
    this.maxFps = fps;
  }

  start(): void {
    if (this.handle !== null) return;
    this.last = null;
    this.handle = this.scheduler.request(this.loop);
  }

  stop(): void {
    if (this.handle !== null) this.scheduler.cancel(this.handle);
    this.handle = null;
    this.last = null;
  }

  private readonly loop = (time: number): void => {
    this.handle = this.scheduler.request(this.loop);
    if (this.maxFps > 0) {
      // 1 ms of slack so a 60 Hz display reliably gives every other frame at a 30 fps cap.
      if (time - this.lastDrawn < 1000 / this.maxFps - 1) return;
    }
    const dt = this.last === null ? 0 : Math.min(MAX_FRAME_DT_MS, Math.max(0, time - this.last));
    this.last = time;
    this.lastDrawn = time;
    this.onFrame(dt, time);
  };
}

/** Splits manual time into fixed steps, carrying the remainder to the next call. */
export class FixedStepper {
  private carry = 0;

  steps(ms: number): number {
    if (!(ms > 0)) return 0;
    const total = this.carry + ms;
    // Tolerance for float error (e.g. 1000 ms = 60 steps exactly).
    const n = Math.floor(total / FIXED_STEP_MS + 1e-9);
    this.carry = Math.max(0, total - n * FIXED_STEP_MS);
    return n;
  }
}
