# tests/perf/hooks (RNF-01)

Overhead of the native hooks on the agent. The runner is `src/measure-hooks.ts` (`pnpm --filter @escritorio/perf measure:hooks`):
it runs the bench of the hooks package, `packages/hooks/bench/hooks-bench.mjs`, three times in a row, takes the median of
each field over the three executions and judges it with `evaluateHooks` (`src/rnf.ts`). The bench is not duplicated here and
**no Rust is built**: it runs the executables already in `packages/hooks/native/target/release/` (their size, mtime and
SHA-256 go into the result). The bench spawns each executable the way Claude Code does (stdin with a real payload,
`windowsHide`) and measures the wall time, interleaving the conditions every round so machine noise hits all of them equally.

| Condition in the bench | Hook                                                 | SR-156 cell (app x kind)   | Judged against                                                              |
| ---------------------- | ---------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------- |
| `floor`                | `escritorio-hook-ctl.exe` with no args               | process-creation floor     | not judged: it is the reference measured in the same execution              |
| `observe-real`         | `escritorio-hook.exe observe`                        | asynchronous, app open (*) | p95 <= 50 ms (goal of the techlead); asynchronous: does not block the agent |
| `observe-rules`        | `observe` with a payload that triggers redact rules  | asynchronous, app open (*) | same                                                                        |
| `ctl-up`               | `escritorio-hook-ctl.exe ctl`, test server answering | synchronous, app open      | literal p95 <= 20 ms **and** p95 minus floor <= 10 ms (decision L-QA-02)    |
| `ctl-down`             | `ctl` with the pipe absent                           | synchronous, app closed    | literal p95 <= 10 ms **and** p95 minus floor <= 10 ms (decision L-QA-02)    |

(*) The bench keeps the test server up during every condition, so `observe` is measured with the pipe present. `observe` only
writes to the spool and never opens the pipe; "app closed" for the asynchronous hook is therefore the same code path. This is
an argument, not a measurement: it is registered as finding QA-305 with the recommendation to add an `observe` condition
without the server to the bench. The other conditions the strategy lists for RNF-01 (5 sessions at 500 ev/s, guardian, main in
a busy loop) are robustness conditions of G-QA-09 and belong to the integration suite (QA unit/integration).

The pass criterion of the result is the increase over the floor (L-QA-02); the literal 20/10 ms is reported next to it and
both go into the JSON. They differ on this machine because the process-creation floor alone is above 10 ms.
