// SEC-037 / SR-080 (O3-CORR ciclo 1): with the development renderer (`next dev` on 127.0.0.1:3417), the real runtime
// (control server, hooks, SDK host, ingestion, IPC) starts only with an explicit opt-in, ESCRITORIO_DEV_RUNTIME=1. A
// page served by whoever holds the port then gets no runtime unless the developer asked for it (the PID check of the
// port owner, scripts/lib/port-owner.ts of lead-infra, is the first barrier). Production mode is never affected.
// Pure module: testable without Electron.

export interface DevRuntimeDecision {
  readonly enabled: boolean;
  /** Logged once at start (never contains a value other than the variable's own). */
  readonly warning?: string;
}

export const DEV_RUNTIME_VARIABLE = 'ESCRITORIO_DEV_RUNTIME';

export function resolveDevRuntime(
  env: Readonly<Record<string, string | undefined>>,
  mode: 'production' | 'development',
): DevRuntimeDecision {
  if (mode === 'production') return { enabled: true };
  const raw = env[DEV_RUNTIME_VARIABLE];
  if (raw === '1' || raw === 'true') return { enabled: true };
  if (raw === undefined || raw === '' || raw === '0' || raw === 'false') {
    return {
      enabled: false,
      warning: `development renderer without the real runtime (set ${DEV_RUNTIME_VARIABLE}=1 to start it)`,
    };
  }
  return {
    enabled: false,
    warning: `${DEV_RUNTIME_VARIABLE} must be 1, true, 0 or false: the real runtime stays off`,
  };
}
