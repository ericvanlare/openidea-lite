# LITE-002 · Ship Apple Silicon nightlies

**Status** Verification active on `lite` · [Roadmap](../ROADMAP.md) · [Engineering design](../../lite/RELEASES.md)

Build and verify an Apple Silicon candidate from the pinned Lite revision. A failed build or signing attempt must leave the last working download available.

## Release scope

This ticket owns the build, signing, notarization and publication pipeline. [LITE-004](LITE-004-distribution.md) covers what people download and how they install it. [LITE-005](LITE-005-updates.md) covers the update controls and what happens when Lite quits.

The [current design](../../lite/RELEASES.md#update-and-trust-boundaries) uses one feed tied to GitHub’s latest regular release. Before enabling automatic updates, define separate Stable and Nightly feeds and version ordering in LITE-005. A successful nightly must never advance Stable automatically.

## Done when

- A daily or manual hosted run records the exact Lite commit and tree and skips already shipped inputs. It can proceed while an [upstream conflict](LITE-008-upstream-sync.md) awaits review.
- The pinned commit passes Lite's quiet-start and search checks and compiles for Apple Silicon without release credentials. This works before provisioning.
- Only an explicitly enabled, protected release job can sign, notarize and publish. Check the shipped archive, updater signature, version, checksums and source record before promotion.
- A fresh install and an in-app upgrade between two signed builds work on a clean Mac. A failed run leaves the previous release available. Local builds keep updates disabled.
- Document first setup, conflicts, recovery and verification. Keep the branch, installed apps and upstream release matrix independent of each run.

## Next steps

- Track Linux verification, Mac allocation attempts and completed builds separately for seven nights. Confirm the [retry workflow](../../.github/workflows/lite-retry.yml) retries only allocation failures and preserves the tested source tree.
- In parallel, follow the [provisioning plan](../../lite/RELEASES.md#provision-once) for Developer ID signing, notarization, an independent updater key and the protected release environment. Keep publishing off during verification.
- Rehearse a clean install, a signed upgrade and recovery from a failed release before unattended promotion.

## Rollout evidence

- [Design review](https://github.com/ericvanlare/openidea-lite/commit/4d3fa5bbeed985b3a9beb1f87a0f01a54e7c1ffa) accepted after adding key continuity, mandatory signed versions and per-run routing and packaging checks.
- [Workflow](../../.github/workflows/lite-nightly.yml) and [operating instructions](../../lite/RELEASES.md#operating-the-channel) cover verification, provisioning, installation and rollback.
- Local checks passed for [the implementation](https://github.com/ericvanlare/openidea-lite/commit/8a8192f54d915e8f0a53d4bab60a15db8b6c5a82). Actionlint, ShellCheck, Cargo formatting, 11 Python tests, 10 frontend tests, 13 desktop window tests and 5 Lite Rust tests passed. The two Rust groups share the routing test. The real planner stopped on six upstream conflicts and selected a build on a temporary integration tree.
- A temporary arm64 fixture used the Tauri bundler and a disposable updater key. Verification rejected a foreign key, a wrong version and a modified archive. The macOS gate rejected the fixture without a valid Apple signature. Upload and promotion tests used simulated GitHub responses.
- All four initial runs passed planning. GitHub cancelled the Mac jobs after 15 minutes without assigning a runner, including the [scheduled run](https://github.com/ericvanlare/openidea-lite/actions/runs/49754173166) and the [morning retry](https://github.com/ericvanlare/openidea-lite/actions/runs/49854337669). Upstream's [December 15 arm64 compile](https://github.com/l0ng-ai/openidea/actions/runs/49612665022/job/152790341840) took 3 h 33 min. Lite now allows six hours for compilation.
- [Run 5](https://github.com/ericvanlare/openidea-lite/actions/runs/49860819333/job/153645140328) passed Linux verification. GitHub [could not assign an Apple Silicon runner](https://github.com/ericvanlare/openidea-lite/actions/runs/49860819333/job/153661887959) for the fifth time.
- [Run 6](https://github.com/ericvanlare/openidea-lite/actions/runs/49866616083/job/153693546288) acquired an Intel runner in 5 min 7 s and cross-compiled in 2 h 26 min. The arm64 check passed. Intel is now the default build host with Apple Silicon as the fallback.
