// Relay of the ingestor's `onTargetEnded` to the control API (pedido O2-BE-03b §4), robust to the boot order
// (O3-CORR ciclo 2, techlead): at startup the ingestor replays sessions that already ended in the spool BEFORE the
// control server is up, and each `targetEnded` used to fail with `control_unavailable` and be logged as an error
// (dozens of `[runtime] control_target_ended:control_unavailable` lines). Now a target that ends while the control is
// absent or not `up` waits in a bounded, de-duplicated queue and is delivered once the control is up (`flush`, called
// by the runtime's attach timer and on every new end). `control_unavailable` from a race (server went down between
// the check and the command) puts the target back silently; any other failure is still a warning.
import type { ControlApi } from '../control/api/control-api.ts';
import type { EndedTarget } from '../ingest/ports.ts';

/** Most targets kept while the control is down; the oldest is dropped beyond it (one warning per drop burst). */
export const ENDED_TARGETS_MAX = 1_024;

export interface EndedTargetRelay {
  /** A target ended (from the ingestor). Delivered now when the control is up, queued otherwise. */
  push(target: EndedTarget): void;
  /** Delivers the queue when the control is up. Safe to call at any time (timer tick). */
  flush(): void;
  /** Targets waiting for the control. */
  size(): number;
}

export function createEndedTargetRelay(deps: {
  readonly getControl: () => Pick<ControlApi, 'targetEnded' | 'getState'> | undefined;
  readonly warn: (code: string) => void;
  readonly max?: number;
}): EndedTargetRelay {
  const max = deps.max ?? ENDED_TARGETS_MAX;
  /** Insertion-ordered, keyed by target: the same target ended twice is delivered once. */
  const queue = new Map<string, EndedTarget>();
  let dropping = false;

  const keyOf = (t: EndedTarget): string => `${t.sessionId}\u0000${t.agentId ?? ''}`;

  function enqueue(target: EndedTarget): void {
    queue.delete(keyOf(target));
    queue.set(keyOf(target), target);
    while (queue.size > max) {
      const oldest = queue.keys().next().value;
      if (oldest === undefined) break;
      queue.delete(oldest);
      if (!dropping) deps.warn('control_target_ended_dropped');
      dropping = true;
    }
  }

  function upControl(): Pick<ControlApi, 'targetEnded' | 'getState'> | undefined {
    const control = deps.getControl();
    if (control === undefined) return undefined;
    try {
      return control.getState().server === 'up' ? control : undefined;
    } catch {
      return undefined;
    }
  }

  function deliver(control: Pick<ControlApi, 'targetEnded'>, target: EndedTarget): void {
    control.targetEnded(target).then(
      (r) => {
        if (r.ok) return;
        if (r.error.code === 'control_unavailable') enqueue(target);
        else deps.warn(`control_target_ended:${r.error.code}`);
      },
      () => {
        deps.warn('control_target_ended_threw');
      },
    );
  }

  function flush(): void {
    if (queue.size === 0) return;
    const control = upControl();
    if (control === undefined) return;
    const pending = [...queue.values()];
    queue.clear();
    dropping = false;
    for (const target of pending) deliver(control, target);
  }

  return {
    push(target) {
      const control = upControl();
      if (control === undefined) {
        enqueue(target);
        return;
      }
      flush();
      deliver(control, target);
    },
    flush,
    size: () => queue.size,
  };
}
