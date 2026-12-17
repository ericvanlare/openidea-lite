# LITE-007 · Measure performance and flag regressions

**Status** Verifying nightly reports · [Engineering design](../../lite/BENCHMARKS.md) · [Roadmap](../ROADMAP.md) · [Performance guide](../../lite/PERFORMANCE.md)

How quickly can someone edit, search and navigate an ordinary TypeScript project? Measure the cost of switching from Lite defaults to Automatic before revisiting [on-demand servers](LITE-006-on-demand-language-servers.md).

## Acceptance

- Reproduce a fixed workload without a desktop, personal files or a running IDE. Record the fixture, host, tools and exact source revisions.
- Compare Off and Automatic with the same generated files, real operations and checked results. Report repeated measurements and the raw samples.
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

## Follow-up

Inspect the first two compatible [nightly runs](https://github.com/ericvanlare/openidea-lite/actions/workflows/lite-nightly.yml) for the `lite-perf` JSON artifact, revision metadata and summary deltas. Hosted retrieval and upload still need verification.

Use [LITE-009](LITE-009-test-isolation.md) for time to the first visible edit, Search Everywhere rendering, restored windows and ten-minute idle memory. Extend the [Git investigation](LITE-001-git-refresh.md) with process-tree CPU during overlapping Git Log and status reads. Establish variance before setting release thresholds.
