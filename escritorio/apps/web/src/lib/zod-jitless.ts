// Side-effect module (pedido P-3 da O2-IN-05): zod 4 probes `new Function("")` the first time an object schema is parsed,
// to decide whether it may compile a fast parser. Under the production CSP (no 'unsafe-eval') the probe is blocked and
// caught, but it still reports one CSP violation per load. `jitless` skips the probe and the compiled path: the renderer
// only validates small payloads, so the interpreted parser costs nothing that shows. The config lives on
// `globalThis.__zod_globalConfig`, shared by every copy of zod in the bundle (contracts, core and this app use one).
// Imported first by `src/lib/ipc/api.ts`, before any schema is parsed.
import { z } from 'zod';

z.config({ jitless: true });
