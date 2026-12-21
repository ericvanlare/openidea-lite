# LITE-007 · Measure performance and flag regressions

**Status** Verifying nightly reports · [Engineering design](../../lite/BENCHMARKS.md) · [Roadmap](../ROADMAP.md) · [Performance guide](../../lite/PERFORMANCE.md)

Measure ordinary editing, filename lookup, startup CPU, Git status and idle memory. [LITE-016](LITE-016-remove-semantic-services.md) retired Automatic. The protocol 1 results below are historical. The next compatible nightly starts a fresh protocol 2 baseline.

## Acceptance

- Reproduce a fixed workload without a desktop, personal files or a running IDE. Record the fixture, host, tools and exact source revisions.
- Compare repeated Lite trials with the same generated files, real operations and checked results. Report repeated measurements and the raw samples.
- Include a downloadable report and a comparison with the previous compatible run in nightly verification. Show missing data and noisy changes honestly. Keep timing changes advisory.
- Document a local command and verify regression detection with controlled inputs. Keep cold desktop launch, multi-window behavior and sustained idle measurements distinct from short host tests.

## Local verification

Ran [the benchmark twice](../../lite/BENCHMARKS.md#run-locally) on the [same source](https://github.com/ericvanlare/openidea-lite/commit/20722e3cabd60abf5480809c2bdcb1b030239780) to check repeatability. Each run used three alternating pairs on macOS arm64 with the Cargo test profile, vtsls 0.3.0 and TypeScript 6.0.3. All 12 trials passed the edit, search, index, Git and server checks. Every Automatic trial resolved the intended declaration.

| Median                                             | Off, run 1 | Off, run 2 | Automatic, run 1 | Automatic, run 2 |
| -------------------------------------------------- | ---------: | ---------: | ---------------: | ---------------: |
| First edit (ms)                                    |       23.0 |       28.2 |             16.5 |             20.7 |
| First filename hit (ms)                            |       24.9 |       30.7 |             18.6 |             29.8 |
| Startup CPU, host only (ms)                        |       25.1 |       25.6 |             26.6 |             29.3 |
| Git status (ms)                                    |        6.3 |        5.8 |              5.9 |              6.3 |
| Definition (ms)                                    |          — |          — |            588.4 |            650.2 |
| Memory after two seconds, including children (MiB) |       15.2 |       15.3 |            404.9 |            402.5 |

The early memory gap repeated. The short timings varied enough that a speed ranking would be misleading. Automatic's filename time rose by 61% between runs, only 11 ms. No metric crossed both advisory thresholds. The [offline tests](../../lite/test_benchmark.py) detected a controlled slowdown, rejected invalid samples, skipped incompatible reports and checked timeout cleanup across process groups.

## Ten-minute idle memory

On [`8de5dac27`](https://github.com/ericvanlare/openidea-lite/commit/8de5dac277991076435f73d5964a6d17cc316aa1), we kept one edited document open in the generated 2,000-file TypeScript project. Automatic resolved the cross-file declaration before the idle timer started. Each cell shows the macOS physical footprint of a fresh headless host and its children in one trial. We used the same arm64 test profile, vtsls 0.3.0 and TypeScript 6.0.3 throughout. WebKit and desktop windows are excluded.

| Language servers | After 2 seconds | After 10 minutes |
| ---------------- | --------------: | ---------------: |
| Off              |        15.5 MiB |         14.6 MiB |
| Automatic        |       402.4 MiB |        262.3 MiB |

Automatic retained **247.6 MiB more** at ten minutes. Between 60 and 590 seconds after launch, the host and its live children averaged 0.03% of one core for Off and 0.12% for Automatic. This CPU sample can miss short-lived processes.

Run `python3 lite/benchmark.py --pairs 1 --idle-seconds 600 --output target/idle.json` from a [prepared checkout](../../lite/BENCHMARKS.md#run-locally). Repeat with `--idle-seconds 2` and a separate output file. Keep the ten-minute run out of the nightly regression comparison.

### Closing the last document

A separate local host test revisited the [two-package finding](LITE-006-on-demand-language-servers.md#what-we-measured). We opened one document in each of two independent copies of the fixture, resolved each declaration and closed both documents. The project stayed open. These probes ran alongside the idle test in separate processes and profiles.

- Ten minutes after the last close, the host still had six children, including both vtsls servers. Calling [Stop](https://github.com/ericvanlare/openidea-lite/blob/8de5dac277991076435f73d5964a6d17cc316aa1/crates/ide-lsp/src/lib.rs#L6314-L6326) on each server reduced the footprint from 562.6 to 15.5 MiB. All original children exited.
- Reopening the first document restarted one server. Its definition resolved in 629 ms over 5 attempts. A single keyboard gesture still needs testing.
- Two shorter runs measured 610.3 MiB with default vtsls settings and 392.8 MiB with `useSyntaxServer = "never"` two minutes after closing both documents. Both servers remained alive in each run. Larger projects and editing latency need separate checks before changing that setting.

**Recommendation for LITE-006.** Prototype stopping an IDE-launched server after a grace period with no attached documents or pending requests. Recheck both conditions before stopping. Test reopening, shared windows and work in flight. Keep Off as the default and defer changing startup or evicting servers with open documents.

## Follow-up

Inspect the first two compatible [nightly runs](https://github.com/ericvanlare/openidea-lite/actions/workflows/lite-nightly.yml) for the `lite-perf` JSON artifact, revision metadata and summary deltas. Hosted retrieval and upload still need verification.

Use [LITE-009](LITE-009-test-isolation.md) for time to the first visible edit, Search Everywhere rendering, restored windows and full desktop idle memory. Extend the [Git investigation](LITE-001-git-refresh.md) with process-tree CPU during overlapping Git Log and status reads. Establish variance before setting release thresholds.
