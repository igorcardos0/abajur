// Runs in the window before any app code (Next `instrumentation-client`). zod must be jitless before the FIRST schema is
// parsed anywhere (preferences, IPC, fixtures), otherwise its `new Function("")` probe is reported as a CSP violation on
// every load (pedido P-3 da O2-IN-05; measured in the real Electron window). See `src/lib/zod-jitless.ts`.
import '@/lib/zod-jitless';
