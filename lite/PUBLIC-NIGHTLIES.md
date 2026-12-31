# Unattended public Nightlies

Engineering design for [LITE-002](../docs/tickets/LITE-002-nightlies.md) · [Private pipeline](RELEASES.md) · [Installation](DISTRIBUTION.md)

## Decision

Publish one immutable GitHub prerelease per eligible build. Direct Nightlies carry their own update key. Existing unkeyed builds require one manual install. Keep Stable and Homebrew separate. The build workflow has read-only access and cannot sign or publish.

## Ongoing operation

The seven-day pilot expires on its original deadline. A reviewed replacement uses `ongoing-v1:<UTC epoch deadline>:<base64 DER certificate>`. The encrypted handoff record binds this exact value by digest. The signer independently reconstructs it from the approved certificate and cutoff before decryption. Limit each enrollment to one year and end it more than three days before certificate expiry. Renew before the cutoff, verify the new recipient with a private round trip and keep the old decryption key until outstanding artifacts expire. If authorization lapses, continue verification without retention. Never renew a pilot implicitly.

Provision a dedicated Nightly signing key separately. Prove it can sign a disposable message and verify the result before committing the base64-encoded two-line public file as `lite/nightly.pub`. Bind its SHA-256 over the decoded 42-byte key to the build, signer and publisher. Without this file builds stay disconnected. A different key requires explicit migration.

The signer signs the final stapled ZIP with its version, Nightly channel and Apple Silicon target. The publisher independently verifies the signature, a matching inventory and installation evidence. It uploads the DMG, ZIP, `source.json`, `latest.json` and checksums together. Each manifest points to its own tag. The [client](nightly_feed.rs) selects the highest immutable Nightly by build number. There is no mutable feed or separate hosting service.

Qualify a signed upgrade from a previous keyed build on a clean Mac before the first release. Repeat qualification after changes to packaging, updater behavior, team or key. Verify the first public download without credentials before enabling routine publication.

## Identity and authority

Treat a successful workflow attempt as a fixed snapshot. Record the repository, workflow, event, run ID, attempt, run number, Lite SHA, tree and encrypted artifact digest. Verify the source record and arm64 binary digest again on the signer. Changing the attempt invalidates prior approvals. Only the protected `lite` branch of this fork is eligible, including manual runs of the same workflow. Require successful plan, Linux verification and Mac build from that attempt.

Use one clean, separately installed and pinned copy of the tools on a trusted Mac. Fetch Git objects without checking out candidate code. Disable Git replacements. Use an isolated Python invocation and fixed tool paths. Changes to controller code require a reviewed installation. No application, script, package hook or command from the candidate runs on the controller. The signer uses the existing private Keychain, transfer key and Notary API. Only the publisher has release write access. The test guest has neither.

An independent release reviewer on a separate trusted system authorizes two exact requests using a dedicated SSH signing key. Pin its public identity outside the repository. Use detached OpenSSH signatures over canonical, versioned requests, with a dedicated namespace and distinct purposes. No role can approve itself. The reviewer can operate on a schedule, subject to the same rules as a human. Keep requests, signatures, Apple receipts, test evidence and decisions private.

The reviewer starts at a privately approved baseline. Walk every subsequent first-parent merge through the candidate and the observed tip. Use the landed commit’s associated merged fork PR into `lite`, with matching base and head parents, and a successful `pull_request` run of the reviewed `lite-pr.yml` for the head. Verify the landed tree matches the checked integration of that base and head. Require the independently reviewed change record, including any upstream integration. A green check alone cannot grant approval. Missing or ambiguous history, unreviewed inputs and changes to the trusted build or review policy require a separate decision.

1. **Sign.** Bind the snapshot, installed controller revision and current reviewed Lite tip. Verify provenance, successful protected checks, source and build inputs including entitlements, and relevant changes since the previous review. Reject unreviewed code or policy changes. The approved source must be on the first-parent history of the current tip. A new tip requires review of the intervening changes and a fresh request. Ordinary movement costs a review, not a rebuild. Withdraw affected candidates after a required fix or a revert.
2. **Publish.** Bind the same snapshot and reviewed tip, final private checksum digest, exact public inventory, prior public Nightly and independent install evidence digest. The reviewer checks the authenticated tester result against that inventory. Require the current controller and policy, a successful first launch on a stock Mac with SIP and Gatekeeper enabled and no developer tools, and quiet quit, reopen, saved data and upgrade from the prior version in isolation. Retain the test suite revision, OS, security state and results privately. Simulated, incomplete or mismatched evidence cannot authorize publication.

A new tip after signing refreshes only the release decision for the same inventoried bytes. Never repeat signing or Apple submission for that reason. For an initial publication, bind a null prior Nightly and use the last verified private installer for the upgrade test. Thereafter select the greatest numeric published `lite-nightly-1.0.N` prerelease across all pages. Skip an already shipped snapshot, except for an explicit higher-version rebuild. The Stable planner remains separate.

## Operating one run

Run on a private timer with one writer and a shared exclusive lock across release operations. Review the latest eligible run, then resume from its persisted state. Default to read-only planning. A local stop switch and a minimum allowed run number block further signing or publication. Recheck them, the exact signed request, live branch, attempt, policy and prior release immediately before each external commitment. Treat a missing decision as a hold. Record one actionable reason per hold.

| State             | Action on the next tick                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Passing build     | Verify the exact sign authorization. Reuse the private downloader, privacy checks, assembler and signer. Preserve the current strict tip check for legacy commands.                                                                                                      |
| Submission staged | Resume the saved Apple submission using the existing receipt and ticket checks. An ambiguous upload requires reconciliation. Never upload again on a timer.                                                                                                              |
| Verified packages | Send the sealed inventory digest independently to the tester. Verify both archives. Keep the Stable cask private. Generate a public `SHA256SUMS` covering the DMG, ZIP, `source.json` and, for keyed builds, `latest.json`.                                              |
| Approved packages | Enforce the [immutable release setting](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases). Create a draft for `lite-nightly-1.0.N` targeting the exact commit. Use fixed notes with the source, supported Mac and update mode. |
| Draft             | Read back identity and assets. Upload only missing approved files. Match names, sizes and GitHub SHA-256 digests. Refuse unexpected, partial or conflicting uploads. Recheck authorization and promote that same draft as a prerelease with `make_latest=false`.         |
| Published         | Verify the tag commit, immutable flag and complete inventory online. Identical retries succeed without writes. Never replace, delete or retag an existing release. Fix forward with a higher number.                                                                     |

Serialize across all Nightly writers and coordinate with Stable. Protect the tag prefix against other writers. Reject foreign or ambiguous drafts, existing conflicting tags, a changed previous release and numerical rollback. After lost responses, read GitHub state before any retry. A network failure may be retried on the next tick. An integrity failure stops promotion. A post-publication mismatch stops further releases and needs immediate investigation. External APIs cannot atomically check the branch and publish, so recheck immediately before and after the change.

## Rehearsing one candidate

These manual commands apply only to unkeyed rehearsals. Keyed builds require the isolated signer and publisher. The [controller](promote.py) runs one step at a time. A private scheduler can call the same commands after rollout. Installing this file does not enable a timer. Use the separately reviewed, clean controller checkout. Fetch the fork’s current `lite` history without changing that checkout. Disable Git replacements and use the signing environment in [local signing](../docs/tickets/LITE-004-distribution.md#local-signing). Keep the release write credential out of the signing environment.

Use an owner-only `nightly` directory beside the signer's `candidates` directory. Its private `policy.json` pins `controller` (installed commit), `publisher` (numeric GitHub user ID), `minimum` (first allowed workflow number) and `expires` (UTC epoch seconds within seven days). A `STOP` file here pauses new actions. Pin the independent reviewer’s public key as principal `reviewer` in `allowed_signers`. Keep the signing key for decisions on the review system. Use the OpenSSH namespace `openidea-lite-nightly-v1`. Sign the exact JSON bytes including the final newline only after the corresponding review.

Run each step first without a signature. Send the request through the private review channel. Supply a detached signature only for an approved operation. A new request replaces a stale decision. Use an absolute path to each signature.

```sh
umask 077
git fetch --no-tags origin lite
python3 -I -B lite/promote.py sign "$sha" "$run" "$attempt" > "$private/sign.json"
python3 -I -B lite/promote.py sign "$sha" "$run" "$attempt" --signature "$private/sign.json.sig"
```

After independent installation testing, repeat for `publish` with `--evidence` set to the SHA-256 of the authenticated test report. The reviewer verifies the actual report and inventory. The digest alone grants no authority. Applying this approval creates a **public** prerelease. The publisher needs release write access and [read access to the repository immutability setting](https://docs.github.com/en/rest/repos/repos#check-if-immutable-releases-are-enabled-for-a-repository). Hold if a draft conflicts, a staged attempt changes, Apple’s response is ambiguous, or an approval expires. Keep the original staged files. The saved artifact digest allows recovery after the encrypted download expires. A confirmed public mismatch sets `STOP` for all later versions. Reconcile with Apple or GitHub before proceeding.

For an offline rehearsal, run `python3 -B -m unittest discover -s lite -p test_promote.py`. This uses disposable approvals and a simulated publisher. No installed app, release credential or Apple request is involved.

## Time to download

[Run 16](https://github.com/ericvanlare/openidea-lite/actions/runs/50991510723) spent 31 minutes on Linux and 219 on the Mac. Cargo reported 172 minutes between the final crate announcement and build completion. That interval includes work Cargo did not break down. Run Linux and macOS concurrently after planning and require both successes. Guard both jobs on the planner’s build decision. Read Git Log history in the Mac job. Retry only the latest, current, scheduled run within the existing age and attempt limits when plan and Linux passed and a runner-allocation cancellation is confirmed. Rerun the full workflow to keep all three results on one attempt. Retain only encrypted candidates for three days. Keep the seven-day transfer trial cutoff intact until a separate rotation plan is active.

Measure a manual fast compiler profile against the regular build on the same source and runner. Keep production settings unchanged until a comparison covers binary size, first launch, filename lookup, idle memory and Git latency. Use a separate manual experiment with no candidate sealing or release identity. No cache of untrusted compiled objects.

## Rollout and stop conditions

1. Test offline with disposable credentials, interrupted submission and publication, stale or missing approvals, changed source, changed files, failed verification and repeated attempts. Prove a rejected promotion leaves the previous download intact.
2. Rehearse privately against a real encrypted candidate. Confirm two consecutive signed candidates, a signed upgrade, seven nights of build and sync records, independent review, a stock install, trusted tag controls and correct guest isolation. Test the stop switch. The first publication receives a separate inventory review. Acknowledge the first public download before turning on the timer.
3. Monitor the latest completed build, last published version and held reason. Retry transient failures privately. Escalate an owner decision or a release integrity incident once. Pause with the local stop switch. Existing immutable downloads stay available. Stable, updater enrollment, key rotation and Homebrew promotion remain separate decisions.
