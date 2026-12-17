# Engineering design · Headless performance checks for Lite

[LITE-007](../docs/tickets/LITE-007-benchmarks.md) · [Measurements so far](PERFORMANCE.md) · [Nightly verification](RELEASES.md)

## Decision

Add a small, opt-in Rust integration test and a Python standard library driver. Exercise real project, editor, navigation and Git operations in the same [host harness](../crates/ide-host/tests/common/mod.rs) as Lite's behavior tests. Keep the application, ordinary tests and release binary unchanged. Existing UI benchmarks use a browser with simulated services. Existing index benchmarks exercise a persisted symbol index. Neither measures the default filename worker alongside an installed TypeScript server.

Use the Linux verification job's checked merge and test profile. Run after mandatory correctness tests. Reuse their Cargo package selection and cache. Compile the test once and locate its executable from Cargo's JSON output. Each trial runs in a fresh process because the desktop policy freezes once. Local runs require the same tools. The measurements describe a warm filesystem and fresh process on that machine. They cannot predict native launch time.

## Run locally

Use a prepared [development checkout](../docs/en/contribute/setup.mdx) on macOS or x86-64 Linux with Python 3.10+, Git, Node 22, npm and Rust. Run from the repository root. The first invocation compiles the test targets and needs access to the pinned packages or a populated npm cache.

```sh
python3 lite/benchmark.py --output target/before.json
python3 lite/benchmark.py --baseline target/before.json --output target/after.json
```

The [driver](benchmark.py) runs the [host trial](../crates/ide-host/tests/lite_perf.rs) once per mode per pair. Use `--pairs 1 --idle-seconds 600` for a longer observation of each mode. Keep parameters identical across runs. In Lite nightly, open the run summary for medians or download `lite-perf` for the raw JSON. A failed measurement leaves the release checks in place.

## Workload

Generate one disposable, local Git repository per trial with a tsconfig, 2,000 TypeScript files, a known cross-file import and one deliberate tracked change. Exclude setup, Git initialization, profile creation and tool installation from timing. Use no remotes, user repositories, existing settings, graphical session or persistent caches. Trust only the fixture. Isolate Git configuration, home and tool data. Install vtsls and TypeScript at the [language smoke versions](../.github/tool-versions.env) in a private prefix without lifecycle scripts. In both profiles, set `languages.typescript.version` to the pinned TypeScript lib directory. Check both installed package versions before running and prefer the private vtsls executable. No global installation. Keep tool provisioning outside the measured process.

Run three paired trials by default, alternating which mode goes first. Keep the seeded global profile and Power Save Mode constant. Only Automatic sets `lite.languageServers` to true. Measure each stage in order with a monotonic clock.

| Metric                 | Boundary and correctness check                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First edit, ms         | From opening the trusted project in a prepared host through opening a TypeScript document and acknowledging a real in-memory edit. Check the changed contents.                                                      |
| First filename hit, ms | From the same start through the first correct result for a unique unopened file. Poll at 10 ms intervals. Check the exact path.                                                                                     |
| Startup CPU, ms        | Backend process CPU over project open through filename worker completion, including the edit and search. Require zero indexed symbols and the expected file coverage.                                               |
| Git status, ms         | One full host status request after the filename walk. Check the expected changed path.                                                                                                                              |
| Definition, ms         | Automatic only. From the first definition request until vtsls resolves the intended declaration, including readiness retries. Off must have no servers. Leave the cell empty in Off.                                |
| Settled memory, MiB    | Sum the [platform memory readings](../crates/ide-workspace/src/memory.rs) of the host and its live process tree after two seconds without input. Check that the expected server is still present. Record the delay. |

Report backend CPU separately from memory including descendants. Short-lived Git and Node children are outside the CPU measurement. A missing OS reading is unavailable. Never substitute zero. Linux uses PSS with an RSS fallback. macOS uses physical footprint. The brief memory sample captures early cost. A configurable wait allows a ten-minute local experiment.

Bound each child with a timeout plus the observation period. Shut down the host and clean up the temporary directory. Start each trial in a dedicated POSIX session. On timeout, failure or exit, check session membership with `getsid` and clean up only the trial session, including Git and vtsls children that create their own process groups. Test the timeout with a nested process group. Missing tools, wrong results, failed trials and incomplete reports must never look fast. Return a failing local command and omit a publishable sample set.

## Comparison and reporting

Save versioned JSON with raw samples, the fixture and protocol revision, repeat count, delay, OS, architecture, CPU class, Rust and language tool versions, profile and source identity. Record the fork commit, upstream commit and actual merge tree on Actions. Identify local dirty builds. Emit a Markdown table of medians for both modes with separate previous medians and changes. Use numeric data and fixed labels only. Exclude paths, hostnames, contents, process lists, secrets and raw logs.

Compare the same mode and metric only when the protocol, host class, toolchain and observation parameters match. A missing, invalid, older-format or incompatible baseline leaves the current data visible without a verdict. Flag a possible slowdown only when the median increases by at least 30% and an absolute floor (20 ms or 32 MiB). Report deltas even below the floor. Treat a zero baseline as non-comparable. These are investigation prompts. Shared runners, filesystem order, coarse CPU ticks and server startup introduce noise. Reproduce locally before assigning a cause.

The first run establishes a baseline. Search up to five earlier successful Lite nightly runs on the default branch, newest first, excluding this run and later runs. Accept only the named report artifact. Skip missing, expired or incompatible reports, including no-build runs. Use the newest compatible report and identify its revision. If none qualifies, record that comparison is unavailable. Keep the read token in the retrieval step. Upload only the new JSON and append the table to the job summary. Bound the additional work and make failures visible without blocking the existing build. Keep the correctness gate, release job, permissions to publish and Mac runner allocation unchanged. Support a local baseline file and explicit output path. Never silently replace the baseline.

## Verification and rollout

Exercise both modes locally on generated data. Test deterministic threshold crossings, noise, bad or absent baselines, incompatible runs, invalid results and cleanup. Check a local comparison and the workflow syntax. Record results in the ticket. Inspect the first two hosted reports before setting any budget. Revert the optional steps to disable reporting.

Use [LITE-009](../docs/tickets/LITE-009-test-isolation.md) for desktop first paint and keystroke, WebKit, multiple windows and sustained idle. [LITE-001](../docs/tickets/LITE-001-git-refresh.md) owns process-tree CPU peaks during concurrent history and status reads. One repository and one status request cannot characterize those bursts. Keep [LITE-006](../docs/tickets/LITE-006-on-demand-language-servers.md) parked pending repeatable evidence.
