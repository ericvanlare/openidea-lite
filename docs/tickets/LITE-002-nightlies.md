# LITE-002 · Ship Apple Silicon nightlies

**Status** Private builds · [Public Nightly design](../../lite/PUBLIC-NIGHTLIES.md) · [Roadmap](../ROADMAP.md) · [Engineering design](../../lite/RELEASES.md)

Build and verify an Apple Silicon candidate from the pinned Lite revision. A failed build or signing attempt must leave the last working download available.

## Release scope

This ticket owns the build, signing, notarization and publication pipeline. [LITE-004](LITE-004-distribution.md) covers what people download and how they install it. [LITE-005](LITE-005-updates.md) covers the update controls and what happens when Lite quits.

The [unified pipeline](../../lite/RELEASES.md#one-run) ends at a verified private package set. The hosted workflow cannot publish. [Future promotion](../../lite/RELEASES.md#promotion-contract-for-the-next-stage) requires separate Stable and Nightly feeds and keys. Only Stable can advance the latest regular release or Homebrew.

## Done when

- A daily or manual hosted run records the exact Lite commit and tree and skips already shipped inputs. It can proceed while an [upstream conflict](LITE-008-upstream-sync.md) awaits review.
- The pinned commit passes Lite's quiet-start and search checks and compiles for Apple Silicon without release credentials. This works before provisioning.
- Sign private candidates locally. Only an explicitly enabled, protected release job can publish. Check the shipped archive, updater signature, version, checksums and source record before promotion.
- A fresh install and an in-app upgrade between two signed builds work on a clean Mac. A failed run leaves the previous release available. Local builds keep updates disabled.
- Document first setup, conflicts, recovery and verification. Keep the branch, installed apps and upstream release matrix independent of each run.

## Direct Nightly downloads

The [promotion controller](../../lite/PUBLIC-NIGHTLIES.md#rehearsing-one-candidate) prepares separate signing and publication requests. Each approval names the exact workflow attempt, controller and reviewed tip. A newer Lite commit requires review of the changes since the candidate. The verified packages can be reused. Only a separate release decision covering the tested bytes can expose a DMG and ZIP. Direct Nightlies have manual updates. Stable, its updater and Homebrew stay separate.

The offline rehearsal covers interrupted transfers, approval changes, mismatched assets and a repeated publication. Verify a real encrypted handoff, stock installation and upgrade, independent approvals and tag protection before rollout. Keep the timer off until the first download is confirmed.

## Build time

[Run 24](https://github.com/ericvanlare/openidea-lite/actions/runs/52465661750) passed Linux verification four times without getting a Mac. Start on `macos-15-intel` and retry hourly after confirmed allocation failures. Use `macos-26-intel` only on attempt two. Its [arm64 build and privacy check](https://github.com/ericvanlare/openidea-lite/actions/runs/52613804480) took 5 h 56 min, so only the first retry at 11:23 PM Pacific leaves a full six hours before morning review. Later attempts and manual builds use Intel 15. Both images must produce an arm64-only executable before encryption.

[Run 16](https://github.com/ericvanlare/openidea-lite/actions/runs/50991510723) spent 31 minutes verifying and 219 minutes building. Start both jobs after planning. A candidate requires the entire workflow to pass, even if its encrypted artifact arrives first. Retry a confirmed runner allocation failure only after Linux succeeds, using a full rerun so the attempt matches.

Manual `fast_profile` measures a separate Mac build with 16 codegen units, optimization level 2 and link-time optimization off. It cannot retain a candidate. Compare elapsed time and size with the standard profile on the same inputs. Keep the shipped settings until runtime comparisons pass.

## Release privacy

[Lite builds](../../lite/privacy.py) replace local source, dependency and build directories with portable paths in Rust and C/C++ diagnostics. The nightly scans the arm64 executable even in verification-only mode, before any artifact upload. The protected job repeats the check before signing. Before creating a draft, the publisher reads the ZIP and updater archive members and checks the signature file, manifests and checksums.

Checks reject known home and runner paths, local file URLs in metadata, private file names and recognizable key or token material. These patterns cannot detect every secret or encoded payload.

[Run 9](https://github.com/ericvanlare/openidea-lite/actions/runs/50197278005/job/154823311226) compiled successfully but the scan flagged a local path or URL. GitHub retained no executable. The old message cannot tell us which rule matched.

[Run 10](https://github.com/ericvanlare/openidea-lite/actions/runs/50240851740/job/154960023980) reported `file URL`. An arm64 Rust fixture reproduced a false positive when a URI prefix and an unrelated string were separated by a zero byte. The discarded executable cannot confirm the cause of Run 10. The scanner now checks binary URLs within contiguous text, including escaped slashes and UTF-16 and UTF-32 strings. Metadata still rejects local file URLs even without a complete path.

[Run 11](https://github.com/ericvanlare/openidea-lite/actions/runs/50356487851/job/155360774053) flagged a contiguous file URL before encryption. No executable was retained, so the exact match is unknown. A local arm64 rebuild of the same revision reproduced the failure in the executable. The apparent URL spanned five separate eight-byte constants. All five were present independently in the compiled inputs and public source. The agent and language server helpers now construct the same root URI from its parts. This keeps the scanner strict even when the linker changes the order of the constants.

[Candidate 12](https://github.com/ericvanlare/openidea-lite/actions/runs/50445175683) passed the hosted privacy check on [the reviewed revision](https://github.com/ericvanlare/openidea-lite/commit/3dbb449dbb194fd6535c276d9970f172272c82f7). The run retained only an encrypted executable with its source record and a separate performance report. The local signer verified the archive digest, decrypted the candidate and confirmed its source, binary digest and arm64 architecture. The second privacy scan passed. The release job stayed off. [Scheduled run 13](https://github.com/ericvanlare/openidea-lite/actions/runs/50454723711) rebuilt the same revision and passed the scan again. It retained only the performance report.

In **Check release privacy before artifact upload**, failures list fixed categories for the first failing block. A `(normalized)` label indicates a match after decoding or unescaping. Keep paths, matched bytes and filenames out of logs and tickets.

## Manual candidates

Use the [local signing instructions](LITE-004-distribution.md#local-signing) to request a manual build. The same checks and arm64 build run on schedule. By default verification discards the executable. To keep the nightly as a private candidate, [configure a dedicated public recipient](../../lite/RELEASES.md#provision-once) before the build. The seven-day trial uses an absolute deadline. At or after that deadline even delayed scheduled retries discard the executable. Manual builds ignore that variable. Neither event can upload a plaintext executable through this workflow.

[Signed-in readers can download Actions artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts). For three days GitHub retains the encrypted executable and public `source.json` with the revision, tree, run ID, attempt, version and binary SHA-256. The Mac holds the separate decryption key. Apple credentials and updater keys stay out of this workflow.

The [signer](../../lite/candidate.py) checks the successful run against the fork, workflow, `lite` branch and reviewed commit. It checks GitHub's archive digest, decrypts the executable and checks its source record, architecture and privacy again. These checks still rely on the hosted builder and dependencies. Review the source, workflow and run before signing. Discard a suspect build.

## Next steps

- Track Linux verification, Mac allocation attempts and completed builds separately for seven nights. Confirm the [retry workflow](../../.github/workflows/lite-retry.yml) retries only allocation failures and preserves the tested source tree.
- Confirm scheduled retention stops after the trial. Keep updater enrollment and publication off.
- Rehearse a clean install, a signed upgrade and recovery from a failed release before unattended promotion.

## Rollout evidence

[Scheduled run 14](https://github.com/ericvanlare/openidea-lite/actions/runs/50591647468) passed on the first attempt at `d2c4e4932`. Linux verification took 19 minutes and the macOS job took 147 minutes. The privacy check passed before encryption. The signer reused the retained executable without rebuilding, obtained Apple acceptance and [verified the final inventory](LITE-004-distribution.md#local-signing) for the [private 1.0.14 upgrade](LITE-005-updates.md#signed-upgrade-from-1012-to-1014).

The unified design passed its second review after requiring the reviewed run attempt and a signer-side record for recovery. The first implementation replaces the unused hosted publisher. The historical release tests below describe the prior design.

- [Offline tests](../../lite/test_candidate.py) use disposable keys and simulated GitHub responses. They cover successful decryption, wrong runs, changed digests and ciphertext, extra archive entries and private paths.
- [Design review](https://github.com/ericvanlare/openidea-lite/commit/4d3fa5bbeed985b3a9beb1f87a0f01a54e7c1ffa) accepted after adding key continuity, mandatory signed versions and per-run routing and packaging checks.
- [Workflow](../../.github/workflows/lite-nightly.yml) and [operating instructions](../../lite/RELEASES.md#operating-the-channel) cover verification, provisioning, installation and rollback.
- Local checks passed for [the implementation](https://github.com/ericvanlare/openidea-lite/commit/8a8192f54d915e8f0a53d4bab60a15db8b6c5a82). Actionlint, ShellCheck, Cargo formatting, 11 Python tests, 10 frontend tests, 13 desktop window tests and 5 Lite Rust tests passed. The two Rust groups share the routing test. The real planner stopped on six upstream conflicts and selected a build on a temporary integration tree.
- A temporary arm64 fixture used the Tauri bundler and a disposable updater key. Verification rejected a foreign key, a wrong version and a modified archive. The macOS gate rejected the fixture without a valid Apple signature. Upload and promotion tests used simulated GitHub responses.
- All four initial runs passed planning. GitHub cancelled the Mac jobs after 15 minutes without assigning a runner, including the [scheduled run](https://github.com/ericvanlare/openidea-lite/actions/runs/49754173166) and the [morning retry](https://github.com/ericvanlare/openidea-lite/actions/runs/49854337669). Upstream's [December 15 arm64 compile](https://github.com/l0ng-ai/openidea/actions/runs/49612665022/job/152790341840) took 3 h 33 min. Lite now allows six hours for compilation.
- [Run 5](https://github.com/ericvanlare/openidea-lite/actions/runs/49860819333/job/153645140328) passed Linux verification. GitHub [could not assign an Apple Silicon runner](https://github.com/ericvanlare/openidea-lite/actions/runs/49860819333/job/153661887959) for the fifth time.
- [Run 6](https://github.com/ericvanlare/openidea-lite/actions/runs/49866616083/job/153693546288) acquired an Intel runner in 5 min 7 s and cross-compiled in 2 h 26 min. The arm64 check passed. This was the first successful Intel cross-build.
