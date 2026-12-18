# Engineering design · OpenIDEA Lite nightlies

**Status** Accepted after [two design review passes](https://github.com/ericvanlare/openidea-lite/commit/4d3fa5bbeed985b3a9beb1f87a0f01a54e7c1ffa) · [LITE-002](../docs/tickets/LITE-002-nightlies.md) · [Lite design](../EDD.md)

## Decision

Build the triggering `lite` commit for Apple Silicon macOS every night and on demand. [Upstream synchronization](../docs/tickets/LITE-008-upstream-sync.md) runs separately. A conflict can delay an upstream update while verification of the current fork continues. Keep the local installer, running app and upstream workflows independent.

Upstream's nightly advances its own channel and the release matrix expects other platforms, remote servers and stock feeds. Reuse its toolchain, version preparation, Tauri bundler and existing update UI. Keep the fork-specific pipeline and tests under `lite/` with a narrow desktop routing guard.

## One run

1. Serialize runs without cancelling a publication. Accept only this fork's default `lite` branch. Check that the triggering SHA is current and record its tree. A workflow retry must never promote an older release over a newer one.
2. Skip an identical Lite commit and tree only when the current published Lite release records it. A tag, draft or green compilation cannot suppress a retry. Allow a deliberate rebuild. Use `1.0.<workflow run number>` as a separate increasing Lite version for package, Cargo, Tauri and feed. A rerun retains its version. Fail closed on a mismatched release, a version reset or a stale Lite head.
3. Verify the exact Lite tree on read-only Linux and macOS runners and install from the frozen lockfile. Run the focused Lite frontend tests, host and workspace integration tests, and filename warmup test on Linux. These gate behavior such as no eager symbol indexing or source reads. They cannot certify thermal performance. Every run also tests local-off and hosted-only updater routing across channel, source and environment settings and validates the prepared config. After Linux passes, compile the release binary on macOS with locked Rust dependencies and a six-hour timeout. No shared build cache, release secrets or write token here.
4. Default to verification only. With explicit opt-in and a distinct public updater key, prepare the version and single feed before compilation. Transfer just the binary as an immutable run artifact. A fresh protected Mac checks out the trusted Lite SHA, consumes the binary as data and bundles with the fork's reviewed config, icons, launcher and entitlements. Never run the candidate binary in this job. Packaging changes require a reviewed update to `lite`. Limit Apple and updater credentials to the signing step.
5. Verify arm64, bundle ID `local.openidea.lite`, version, Developer ID and team, strict code signature and stapled notarization. Verify the actual updater archive and signature against the embedded public key, including the signed version. Prepare a ZIP for first install, the updater archive and signature, a static `darwin-aarch64` manifest, SHA-256 checksums and `source.json`. Include the Lite SHA and tree in the record. Version and feed edits occur after that tree is recorded.
6. Only a trusted publisher needs contents write access. Stage all assets on a draft tagged `lite-nightly-1.0.N` pointing to the Lite input. Use the source record to identify the exact checkout. Verify staged assets, recheck the branch and previous release, then publish the draft as the fork's latest regular release in one operation. Reserve latest for Lite. No `v*` tags, moving asset URLs inside the manifest, replacements of published assets or writes to upstream. An interrupted draft is recoverable. Never skip a failed candidate based on its tag.

## Update and trust boundaries

Local builds retain empty endpoints. Hosted releases only use `https://github.com/ericvanlare/openidea-lite/releases/latest/download/latest.json` and a Lite key. Ignore inherited channel, source, mirror and environment overrides for routing. The stock controls and mirror retry may remain visible. All choices retry the same Lite URL. Keep Tauri signature and version checks. macOS offers the [Lite release page](https://github.com/ericvanlare/openidea-lite/releases) until the [in-place update gates](UPDATES.md#review-and-verification) pass. One signed ZIP bootstraps each Mac into the channel.

Pin the public key in a reviewed `lite/updater.pub` on `lite` before enabling releases. With no production key use only a test fixture for config checks and leave updates disabled on the binary. Pass a Tauri config overlay to both compilation and bundling so the stock key for remote server verification in the checked-in config remains separate. Set `plugins.updater.requireSignedVersion` to true from the first hosted build. Record the SHA-256 fingerprint of the decoded public key in `source.json`. Compare it against the previous release even for a forced rebuild. Reject a different key even if its matching private key signed the new archive. Key migration requires a separate reviewed migration plan and a manual bootstrap if necessary.

The Lite branch, its workflow, pinned tools and protected `lite-release` environment are trusted. Review upstream changes before merging. The release job uses packaging scripts from the same Lite commit. Isolation protects credentials but cannot establish the safety of the resulting program. Enabling unattended signing explicitly trusts upstream code and its dependencies for distribution. Start with required environment review, inspect the exact diff and job evidence before approval, and restrict deployments to `lite`. Keep production credentials out of repository-wide secrets. No publication until the operator opts in.

## Rollout and failure

Start with verification only. Exercise clean and conflicting history, repeated inputs, interrupted publication, a replacement keypair, unsigned versions, packaging drift, invalid assets, version regression and both updater routing modes. Validate workflow syntax and the focused suites. Before unattended operation, provision signing, test the download on a clean Mac, approve a second higher build, test in-app update and prove a failed candidate leaves latest unchanged. Keep a previous signed ZIP for recovery. Disable promotion first on incident. Restore a known working ZIP manually with update checks off, then publish a corrected higher version. Never downgrade via the updater.

The Actions summary and failed run are the operator signal. Keep outputs to public source identities, conflict paths, versions, test results and artifact digests. No telemetry, local paths, user workspaces, signing material or extra reporting services. Unsupported platforms, automatic semantic conflict fixes, a second channel, UI redesign and automated CPU budgets stay out of scope.

## Operating the channel

### Verification first

[Lite nightly](../.github/workflows/lite-nightly.yml) starts at 10:23 PM Pacific on `lite`. For a manual dry run keep `verify_only` checked. The default `macos-15-intel` host cross-compiles. Choose `macos-latest` or `macos-15` for a native build. Every host targets `aarch64-apple-darwin` and checks the output with `lipo`. Leave `LITE_PUBLISH` unset. Until the first publication, the schedule verifies every night. After that, `force` allows rebuilding an already published commit.

[Retry Lite Mac allocation](../.github/workflows/lite-retry.yml) checks at 12:23, 2:23 and 4:23 AM Pacific. It can rerun the Mac build only when the most recent nightly is a scheduled run on the same Lite commit, GitHub explicitly reports no runner was acquired and no step ran. Scheduled attempts use `macos-15-intel`, `macos-latest`, `macos-15-intel`, then `macos-15`. Rerunning the job preserves the original plan, Linux results and version. The helper has Actions write access and checks read access. It checks out no code. Manual runs, test failures, compilation failures and signing failures require operator attention.

For a private [manual candidate](../docs/tickets/LITE-002-nightlies.md#manual-candidates), use the [local signer](../docs/tickets/LITE-004-distribution.md#local-signing) before provisioning any publishing credentials.

For an upstream conflict, use the [sync runbook](../docs/tickets/LITE-008-upstream-sync.md). The next nightly picks up the reviewed change once it lands. Never promote an old draft by hand.

### Provision once

1. Protect the `lite` branch and review workflow changes. Reserve this fork's latest regular release for Lite. Avoid upstream release dispatches and `v*` tags on the fork. Configure a [GitHub environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) named `lite-release` restricted to branch `lite` and require a reviewer for rollout.
2. Follow [Tauri's updater key instructions](https://v2.tauri.app/plugin/updater/). Generate a dedicated encrypted key pair outside the checkout, back it up securely, and commit only the one-line base64 public file as `lite/updater.pub`. Set the environment secrets `LITE_TAURI_SIGNING_PRIVATE_KEY` and `LITE_TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Losing the key strands installed copies.
3. Follow [Tauri's macOS signing instructions](https://v2.tauri.app/distribute/sign/macos/). Use a Developer ID Application identity. Store the base64 PKCS#12 export, its password and the identity name in `LITE_APPLE_CERTIFICATE`, `LITE_APPLE_CERTIFICATE_PASSWORD` and `LITE_APPLE_SIGNING_IDENTITY`. Add `LITE_APPLE_ID`, `LITE_APPLE_PASSWORD` (app-specific) and `LITE_APPLE_TEAM_ID` for notarization. Keep all eight secrets in that environment.
4. Set the repository variable `LITE_PUBLISH=true` only when ready. This enables scheduled promotion subject to the environment rules. Dispatch with `verify_only` unchecked, inspect the source commit, tree and successful tests, then approve the release job. Use `force` for a second build of the same commit. Keep the review gate until both installs and failure recovery have been exercised. Removing reviewers delegates trust in every eligible clean build to the upstream project and its dependencies.

### Install, upgrade and recover

After the first successful release, download `OpenIDEA-Lite.zip` and `SHA256SUMS` from the [same Lite release](https://github.com/ericvanlare/openidea-lite/releases/latest). In that directory run `grep '  OpenIDEA-Lite.zip$' SHA256SUMS | shasum -a 256 -c -`. Quit Lite, extract the ZIP and replace the single `~/Applications/OpenIDEA Lite.app`. Leave Gatekeeper enabled. Launch and confirm the version. On the second release use **Check for Updates** and **Open Release Page**. Confirm that Lite stays open. Repeat the verified manual replacement above and confirm one installed copy. Running `lite/install_macos.py` again replaces that release with a local build and disables updates.

If a publication fails, confirm latest and the old manifest still point to the last verified build. Clear `LITE_PUBLISH` and cancel pending release jobs to pause publication. Inspect the failed run and its draft. Leave published tags and assets untouched. A new dispatch uses a fresh version, so abandoned drafts can be discarded after inspection. Keep the workflow filename stable to preserve the run counter. If the counter falls behind, fix versioning before enabling promotion again.
