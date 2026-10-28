# @escritorio/perf

Performance measurements of Escritório (O3-QA-01.3). It holds the **RNF-04 frame meter** (33 animated agents at 1080p must
hold fps p50 >= 55, fps p5 >= 45 and p95 of the frame interval <= 16 ms, PLANO section 6, milestone M6) and one scenario per
other requirement. Every scenario runs the REAL app (spool, ingestor, SQLite, IPC, scene) inside a sandbox: a temporary
folder for the Electron profile, LOCALAPPDATA, APPDATA, USERPROFILE and CLAUDE_CONFIG_DIR, with a guard that refuses to start
the app if one of them points outside it. The real `~/.claude` is never read or written.

| Requirement                                                 | Command (from the repository root)                                        | Needs a quiet machine       |
| ----------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------- |
| RNF-04 frame rate, 33 and 9 agents                          | `pnpm --filter @escritorio/perf measure:fps --app --agents 33 --repeat 3` | yes, visible window, GPU    |
| RNF-01 hook overhead                                        | `pnpm --filter @escritorio/perf measure:hooks`                            | yes                         |
| RNF-02 event to screen                                      | `pnpm --filter @escritorio/perf measure:latency`                          | yes, visible window         |
| RNF-03 integrity                                            | `pnpm --filter @escritorio/perf verify:integrity`                         | no (a count; hidden window) |
| RNF-06 resources and cold start                             | `pnpm --filter @escritorio/perf measure:resources`                        | yes, visible window         |
| RNF-05 / RNF-07 database benches                            | `pnpm --filter @escritorio/perf bench:db`                                 | yes                         |
| everything pending, in order, then the report               | `pnpm --filter @escritorio/perf window` (`--dry-run` first)               | yes                         |
| report `docs/qa/relatorio-carga-<date>.md` from the results | `pnpm --filter @escritorio/perf report`                                   | no                          |

Each scenario takes `--smoke` (a few seconds, hidden window): it proves the scenario runs and writes its JSON to
`results/smoke/` with the verdict `NAO_VERIFICADO`. A smoke number is never a result. `measure:fps --app --scene-check` is the
frame-rate equivalent: hidden window, measures nothing, proves the scene reaches `ready` with `agentCount === 33`.
The scenarios refuse to measure when another Electron, a compiler, a test runner or a bench is running (`--allow-busy` records
the run as taken under load). Layout of the new code: `team-spool.ts` (the 33-agent spool), `sandbox.ts`, `app-scene.ts`,
`rnf.ts` (limits and verdicts), `latency.ts`, `integrity.ts`, `resources.ts`, `results.ts`, `window-plan.ts`,
`report-data.ts`, `report-render.ts`; `scripts/read-db.mjs` reads the database read-only, `scripts/reduce-scene.mjs` runs a
spool through the real normalizer and reducer.

The meter was built before the scene exists (O1-FE-01a), so it is validated on its own test page, in a light variant that
must pass and a heavy variant that must fail.

## Run it

All commands open a real Electron window (not part of `pnpm verify`), from the repo root:

```bash
pnpm --filter @escritorio/perf test                       # unit tests of the statistics (no window)
pnpm --filter @escritorio/perf measure:fps                # light test page: expected to pass
pnpm --filter @escritorio/perf measure:fps --mode heavy   # heavy test page: expected to FAIL (negative control)
pnpm --filter @escritorio/perf measure:fps --self-test    # both; exit 0 only if light passes and heavy fails
pnpm build && pnpm --filter @escritorio/perf measure:fps --app   # the real app, sandboxed, 33 agents (see above)
```

Options: `--duration <s>` (10), `--warmup <s>` (2), `--n`, `--burn`, `--fx` (test page knobs), `--out <dir>`,
`--ready-timeout <s>` (60), `--agents`, `--churn`, `--arrival`, `--settle`, `--repeat`, `--scene-check`, `--allow-busy`, `--help`. Do not close or cover the window while it runs and keep the machine idle.

Exit code (call `node src/measure-fps.ts` from `tests/perf` to see it; `pnpm` turns every non-zero code into 1):

| Code | Meaning                                                                                  |
| ---- | ---------------------------------------------------------------------------------------- |
| 0    | RNF-04 limits met                                                                        |
| 1    | RNF-04 limits violated (or the self-test did not behave as expected)                     |
| 2    | could not measure, or the two sources disagree (result not trustworthy), or hook missing |

Every run writes `tests/perf/results/fps-<target>-<mode>-<timestamp>.json` (git-ignored by `results/.gitignore`) with
the exact command, the configuration, both summaries, the cross-check, the verdict and the environment (CPU, RAM, OS,
Electron/Chromium versions, display size and refresh rate, battery state, GPU adapters, GPU feature status, WebGL
renderer, `hardwareAccelerated`).

## Method

1. **Scene**: Electron window with content area exactly 1920x1080 and device scale factor 1
   (`--force-device-scale-factor=1`), so 1080p means 1920x1080 real pixels even on displays with scaling.
   Rendering throttling is switched off (`--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`,
   `backgroundThrottling: false`) so using another window during the run does not distort it.
2. **Window**: the sampler opens the window with `performance.mark('escritorio-perf:start')`, runs for
   `warm-up + duration` driven by the frames themselves (no timers) and closes it with a second mark. The marks are
   trace events, so both sources use the same window and the trace identifies the renderer pid of the page.
3. **Source A, primary: Chromium trace** through CDP (`Tracing.start` on the page session, which records all processes).
   Frame = `DrawFrame` event of the page's renderer, restricted to the pid of the marks and to the layer tree with the
   most draws. Categories: only `disabled-by-default-devtools.timeline.frame` and `blink.user_timing`.
4. **Source B, reference: `requestAnimationFrame` sampler** injected in the page (callback timestamps).
5. **Warm-up**: the first 2 s of the window are dropped from both sources (`discardWarmup`, same rule on both clocks).
6. **Statistics** (`src/frame-stats.ts`): interval = difference between consecutive frames; fps = 1000 / interval per
   frame; percentiles by linear interpolation, rank = (n - 1) p / 100 (Hyndman-Fan type 7, numpy default, Excel
   `PERCENTILE.INC`); long frame = interval > 50 ms. Reported: frames, window, fps p5/p50/mean/min, interval
   p50/p95/p99/max, long frames.
7. **Verdict** on the trace summary: fps p50 >= 55, fps p5 >= 45, interval p95 <= budget (below).
8. **Cross-check** trace x rAF on the same window (tolerances in `CROSS_CHECK_TOLERANCE`): frame count within
   max(2 %, 3 frames), average fps within 2 %, interval p95 within max(1 ms, 10 %, one refresh period). The median is
   deliberately not compared: when frames land on two clusters (4 or 5 vsyncs at 144 Hz) p50 flips between them from
   run to run and between sources, while count, average and tail stay put. If the cross-check fails the run is
   INVALID (exit 2): the meter does not trust itself.

### Which trace events (empirical, Electron 45 / Chromium 156, Windows 11, 144 Hz)

Counts in a 3 s window, light page (rAF fired 434 times) and heavy page (rAF fired 95 times):

| Event (category)                                                       | Light       | Heavy | Verdict                                                                                                                                    |
| ---------------------------------------------------------------------- | ----------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `DrawFrame` (devtools.timeline.frame, renderer Compositor thread)      | 434         | 94    | **Used.** Follows the real draw cadence; has `layerTreeId`; the pid ties it to the page.                                                   |
| `Display::DrawAndSwap` (viz, GPU process)                              | 434         | 95    | Same cadence, but `viz` multiplies the event volume (~50k events in 3 s) and slowed the page; no argument identifies the window. Not used. |
| `BeginMainThreadFrame` (devtools.timeline.frame, renderer main thread) | 434         | 95    | Same cadence; counts main-thread frames only, so it misses compositor-only frames. Not used.                                               |
| `BeginFrame` (devtools.timeline.frame)                                 | 435         | 432   | **Do not use.** Fires on every vsync even when the page cannot keep up: it measures the display.                                           |
| `PipelineReporter` async pairs (cc,benchmark,...frame)                 | 2 per frame | -     | Duplicated per frame (a FORKED copy) and describes latency, not cadence. Not used.                                                         |

`Tracing.start` works on the page session obtained from `context.newCDPSession(page)`, and the trace includes the
renderer and the GPU process; no browser-level connection is needed. `dataLossOccurred` is checked and fails the run.

## Interpreting a result

- **Which fps**: per-frame, from consecutive `DrawFrame` events. fps p5 is the slowest 5 % of frames, so it is
  (almost exactly) 1000 / interval p95. On a fast display the "p95 <= 16 ms" limit therefore implies the p5 limit; they
  differ only because of the vsync allowance below.
- **The 16 ms budget and the display refresh rate**: a display cannot show frames faster than its refresh rate, so on
  a 60 Hz panel the interval floor is 16.67 ms and the literal "p95 <= 16 ms" can never hold. The enforced budget is
  `max(16 ms, one refresh period x 1.05)`: 16 ms on this 144 Hz machine, 17.5 ms on a 60 Hz one. The report prints
  the literal verdict too (`rnf04.strictPass` in the JSON). This is a reading of the requirement and is raised as a
  finding to the lead (see the report of the task).
- **Quantisation**: intervals are multiples of the refresh period (a heavy frame takes 4 or 5 vsyncs at 144 Hz), so
  tail percentiles move in steps of 6.9 ms there. A pass or fail near a step should be repeated.
- **`provesM6`** is true only for `--app`, with 33 agents reported by the hook, a 1920x1080 viewport, a hardware GPU and
  the limits met. Anything else, including every run on the test pages, is a validation of the meter, not of the product.

## Limitations

- **GPU**: a run without a real GPU (`hardwareAccelerated: false`: software compositing, SwiftShader, "Basic Render
  Driver") does not prove M6. On hybrid-graphics laptops Chromium picks one adapter (here the integrated Intel UHD, not
  the NVIDIA one): the JSON records which, and M6 is about the user's machine, so that is the adapter that counts.
  Battery power and thermal throttling change results; the report flags battery power.
- **Observer effect**: tracing costs CPU. On a fully main-thread-bound page (`--n 4000`, 30 fps) enabling the trace
  lowered the frame rate by about 12 % (30 to 26 fps, two runs each). On the light page it is not visible. The bias
  makes the meter pessimistic, so a pass is trustworthy; a fail close to the limit should be checked against the rAF
  summary, which is in the same JSON.
- **What `DrawFrame` is**: the compositor drawing a frame, not the photon reaching the eye. It does not see frames
  dropped after the draw (GPU backlog). `PipelineReporter` carries presentation feedback if that ever matters.
- **Test page is not the product**: it draws a canvas 2D scene. The PixiJS/WebGL scene of the app will cost differently;
  the same meter measures it through `--app`.
- **One window, one renderer**: the meter measures the renderer that emits the marks. Detached DevTools or extra windows
  add frames of other layer trees (reported as `otherLayerTreeFrames`, never mixed in).
- **A static scene produces no `DrawFrame`** while rAF keeps firing: the cross-check then fails loudly instead of
  reporting a fake high rate. The M6 fixture must animate continuously.
- **Window size on Windows**: `BrowserWindow` clamps `useContentSize` to the work area; the harness applies
  `setContentSize(1920, 1080)` after creation (verified: `innerWidth/innerHeight` = 1920x1080 on a 1920x1080 display).
  The scene reports its viewport and the run is flagged when it is not 1080p.
- **Why `file://` for the test page**: no listening socket is opened on the machine (a local static server would need a
  port and a lifecycle), the page has no network or storage needs, and the harness window is sandboxed with
  context isolation, no node integration, no preload, navigation and new windows denied, permissions denied, plus a CSP
  in the page itself. The harness main avoids top-level `await` because Playwright's Electron launcher never finishes
  attaching to a main module still pending on one.

## Hook the app must expose (`--app`)

`window.__escritorioPerf` with `ready: true` once the scene has drawn its first frame with all agents, and
`agentCount: 33`. Requested in `docs/techlead/pedidos/O1-QA-00.md`. Until it exists `--app` stops with exit code 2 and
says so; the app itself starts and closes correctly under the launcher.

## Reference runs (this machine, test pages)

Core i5-13420H, 15.7 GiB, Windows 11, display 1920x1080 @ 144 Hz, hardware accelerated through Intel UHD Graphics
(ANGLE/D3D11), Electron 45.0.0 / Chromium 156. Full outputs: `docs/techlead/relatorios/O1-QA-00.2-qa-performance-carga.md`.

| Page                              | fps p50 | fps p5  | ms p95  | RNF-04 | Trace x rAF                                     |
| --------------------------------- | ------- | ------- | ------- | ------ | ----------------------------------------------- |
| light (33 sprites)                | 144.0   | 131-137 | 7.3-7.6 | pass   | count 0-1 frames, mean 0.01 fps, p95 0.2-0.5 ms |
| heavy (1500 sprites + 24 ms burn) | 34-36   | 31-33   | 31-32   | fail   | count 0 frames, mean 0.01 fps, p95 2.7-4.0 ms   |

## Layout

```text
src/frame-stats.ts      pure statistics, RNF-04 limits, budget, cross-check (+ frame-stats.test.ts)
src/fps-meter.ts        trace + rAF collection, DrawFrame extraction
src/environment.ts      machine, display and GPU facts
src/launch.ts           Electron launchers (test page / built app), ready hook wait, 1080p
src/measure-fps.ts      CLI
pages/canvas-benchmark.html   test page (light / heavy)
harness/main.mjs        Electron main of the test page
results/                JSON outputs (git-ignored)
hooks/                  RNF-01 notes (ingest/ and replay/ keep their READMEs: the benches live in packages/db)
```
