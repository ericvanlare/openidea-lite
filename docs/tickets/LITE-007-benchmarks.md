# LITE-007 · Measure performance and flag regressions

**Status** Design review · [Engineering design](../../lite/BENCHMARKS.md) · [Roadmap](../ROADMAP.md) · [Performance guide](../../lite/PERFORMANCE.md)

How quickly can someone edit, search and navigate an ordinary TypeScript project? Measure the cost of switching from Lite defaults to Automatic before revisiting [on-demand servers](LITE-006-on-demand-language-servers.md).

## Acceptance

- Reproduce a fixed workload without a desktop, personal files or a running IDE. Record the fixture, host, tools and exact source revisions.
- Compare Off and Automatic with the same generated files, real operations and checked results. Report repeated measurements and the raw samples.
- Include a downloadable report and a comparison with the previous compatible run in nightly verification. Show missing data and noisy changes honestly. Keep timing changes advisory.
- Document a local command and verify regression detection with controlled inputs. Keep cold desktop launch, multi-window behavior and sustained idle measurements distinct from short host tests.

## Follow-up

Use [LITE-009](LITE-009-test-isolation.md) for time to the first visible edit, Search Everywhere rendering, restored windows and ten-minute idle memory. Extend the [Git investigation](LITE-001-git-refresh.md) with process-tree CPU during overlapping Git Log and status reads. Establish variance before setting release thresholds.
