# Engineering design · OpenIDEA Lite nightlies

**Status** In review · [LITE-002](../docs/tickets/LITE-002-nightlies.md) · [Lite design](../EDD.md)

## Decision

Run one fork-only GitHub Actions workflow daily and on demand. Build for Apple Silicon macOS. For hosted nightlies only, replace the original release-tag baseline with an ephemeral merge of `l0ng-ai/openidea` main into `lite`. Keep the existing local installer and upstream workflows unchanged. Avoid a long-running agent, a sync branch and automatic conflict resolution. Never update the developer's checkout or running app from CI.

Upstream's nightly advances its own channel and the release matrix expects other platforms, remote servers and stock feeds. Reuse its toolchain, version preparation, Tauri bundler and existing update UI. Keep the fork-specific pipeline and tests under `lite/` with one workflow and a narrow desktop routing guard.

## One run

1. Serialize runs without cancelling a publication. Accept only this fork's default `lite` branch. On a read-only runner pin the triggering Lite SHA and upstream main SHA, fetch full history and compute the merge tree with Git. Record both SHAs and the tree in the summary. Report conflicts and fail before compilation. A maintainer resolves them once on `lite`. A workflow retry must never promote an older release over a newer one.
2. Skip an identical pair only when the current published Lite release records it. A tag, draft or green compilation cannot suppress a retry. Allow a deliberate rebuild. Use `1.0.<workflow run number>` as a separate increasing Lite version for package, Cargo, Tauri and feed. A rerun retains its version. Fail closed on a mismatched release, a version reset or a stale Lite head.
3. On a fresh read-only hosted arm64 Mac, reproduce that exact tree and check it before executing candidate code. Install from the frozen lockfile. Run the focused Lite frontend tests, host and workspace integration tests, and filename warmup test. These gate behavior such as no eager symbol indexing or source reads. They cannot certify thermal performance. Build the release binary with locked Rust dependencies. No shared build cache, release secrets or write token here.
4. Default to verification only. With explicit opt-in and a distinct public updater key, prepare the version and single feed before compilation. Transfer just the binary as an immutable run artifact. A fresh protected Mac checks out the trusted Lite SHA, consumes the binary as data and bundles with the fork's reviewed config, icons, launcher and entitlements. Never execute the candidate or use its scripts in this job. Packaging changes require a reviewed update to `lite`. Limit Apple and updater credentials to the signing step.
5. Verify arm64, bundle ID `local.openidea.lite`, version, Developer ID and team, strict code signature and stapled notarization. Verify the actual updater archive and signature against the embedded public key, including the signed version. Prepare a ZIP for first install, the updater archive and signature, a static `darwin-aarch64` manifest, SHA-256 checksums and `source.json`. Include the two input SHAs and tree in the record. Version and feed edits occur after that tree is recorded.
6. Only a trusted publisher needs contents write access. Stage all assets on a draft tagged `lite-nightly-1.0.N` pointing to the Lite input. Use the source record to reconstruct the merged input. Verify staged assets, recheck the branch and previous release, then publish the draft as the fork's latest regular release in one operation. Reserve latest for Lite. No `v*` tags, moving asset URLs inside the manifest, replacements of published assets or writes to upstream. An interrupted draft is recoverable. Never skip a failed candidate based on its tag.

## Update and trust boundaries

Local builds retain empty endpoints. Hosted releases only use `https://github.com/ericvanlare/openidea-lite/releases/latest/download/latest.json` and a Lite key. Ignore inherited channel, source, mirror and environment overrides for routing. Use Tauri signature and version checks and the existing user-confirmed install flow. No background installer or new service. One signed ZIP bootstraps each Mac into the channel.

The Lite branch, its workflow, pinned tools and protected `lite-release` environment are trusted. Upstream changes execute in the unprivileged build only. Isolation protects credentials but cannot establish the safety of the resulting program. Enabling unattended signing explicitly trusts upstream code and its dependencies for distribution. Start with required environment review, inspect the exact diff and job evidence before approval, and restrict deployments to `lite`. Keep production credentials out of repository-wide secrets. No publication until the operator opts in.

## Rollout and failure

Start with verification only. Exercise clean and conflicting history, repeated inputs, interrupted publication, wrong keys, invalid assets, version regression and both updater routing modes. Validate workflow syntax and the focused suites. Before unattended operation, provision signing, test the download on a clean Mac, approve a second higher build, test in-app update and prove a failed candidate leaves latest unchanged. Keep a previous signed ZIP for recovery. Disable promotion first on incident. Restore a known working ZIP manually with update checks off, then publish a corrected higher version. Never downgrade via the updater.

The Actions summary and failed run are the operator signal. Keep outputs to public source identities, conflict paths, versions, test results and artifact digests. No telemetry, local paths, user workspaces, signing material or extra reporting services. Unsupported platforms, automatic semantic conflict fixes, a second channel, UI redesign and automated CPU budgets stay out of scope.
