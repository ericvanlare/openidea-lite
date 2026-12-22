# LITE-010 · Reduce the patches Lite carries

**Status** In progress · [Roadmap](../ROADMAP.md) · [Git measurements](LITE-001-git-refresh.md) · [Upstream integration](LITE-008-upstream-sync.md)

## When a sync touches a Lite patch

1. Try a [global default](../../lite/settings.toml) or [feature registration](../../src/features/lite.ts) first. Check that no background work starts while disabled and that explicit activation still works. Hiding a view can leave its subscriptions running.
2. Reuse upstream behavior where it meets the same contract. Keep filename search available with background indexing off. Test language server opt-in and restricted nested roots separately. A preference cannot grant trust.
3. Compare the previous Lite base with its accepted upstream parent, then the landed Lite tree with the upstream parent it actually includes. Record newly different and retired application paths, repeated conflicts, remaining omissions and the evidence needed to retire each patch in the private log. Include later dependent changes. Keep unmerged proposals separate.
4. Verify that a scheduled build contains the landed change. Each week pick one recurring cost and test whether the patch can shrink. Keep a guard when the evidence is incomplete.

## Git remote links

**[Merged upstream](https://github.com/l0ng-ai/openidea/pull/12112) and adopted in Lite.** Copy Link and Open In can point at the wrong repository when an old remote lookup finishes last. The standalone fix combines updates from the same status refresh and uses the repository that supplied the branch. It has no Lite dependencies.

Five new tests failed before the fix on upstream `78bc7ea6f` and again on [`b8a601f0a`](https://github.com/l0ng-ai/openidea/commit/b8a601f0a4ab36167311dabd8fe9a76e1876762e). All 12 passed afterward with `pnpm exec vitest run src/features/vcs/__tests__/copyRemoteLink.test.ts`. One simulated update across 144 repositories made 288 lookups before and 144 after, with all 144 previews correct. In headless Chromium, delaying the old reply reproduced the wrong preview and clipboard request. Both pointed to the fork after the fix.

Lite now uses [upstream’s implementation](https://github.com/l0ng-ai/openidea/commit/6fb0a1b02c31e8ff7d1a0925f68ed6c4e8109d25) and its tests. Only the import and call to [the shared Git queue](../../src/features/vcs/log/reads.ts) differ in the implementation. Keep that call until upstream limits concurrent startup reads across features and skips obsolete work. The [Power Save tests](../../src/features/vcs/__tests__/logPowerSave.test.tsx) check the shared limit and remote choice when switching repositories.

## Git branches and stashes

**[Submitted upstream in #12307](https://github.com/l0ng-ai/openidea/pull/12307).** A delayed status refresh can put the previous repository’s branches in the current popup or overwrite a list opened during the scan. Stashes are requested before the scan and branches after it, so each result needs its own repository check.

Three new cases failed on upstream `37537169a`. All 29 tests in `src/features/vcs/store.switch.test.ts` passed with the fix. In headless Chromium, the `service` popup showed `api-release` before the fix and `service-release` afterward in both themes.

Lite `468a08ede` still failed three cases with the proposed tests. A merge can select a different repository without clearing the lists, and cached branches can miss a ref change with or without a switch. In a disposable copy, using the reviewed refresh logic with [Lite’s shared queue](../../src/features/vcs/log/reads.ts) passed all 40 regular switch and Power Save tests. The optional benchmark was off.

If merged, compare upstream’s fix with [Lite’s store](../../src/features/vcs/store.ts). Keep the queue and project cancellation. Retire the local refresh checks only after rerunning `pnpm exec vitest run src/features/vcs/store.switch.test.ts src/features/vcs/__tests__/logPowerSave.test.tsx` with the new cases.

## Git Log

Against `377662887`, moving identity reads into Lite’s queue helper reduced the [log store](../../src/features/vcs/logStore.ts) diff from 56 to 37 added and deleted lines combined (76 to 69 counting the helper). Replacing an author filter during config reads now starts zero obsolete history scans instead of three in the three-root test. The replacement still returns all three tips. Reuse complete identities only while paging. Reload must read fresh config.

The rehearsal against `a72e4c746` still found two overlaps. Keep upstream’s branch and tag routing and retry. Check for superseded loads between asynchronous reads and before saving the loaded head. Retire the queue only when overlapping panels still stay within two reads in Power Save Mode, with fresh results and cancellation intact.

## Git status

[Upstream’s scheduler](https://github.com/l0ng-ai/openidea/commit/155eff183ef090821f97c02d73a587194879569c) is pending integration. Keep its shared budget, coalescing and cancellation. The proposed adjustment requests one worker per local full-tree scan on macOS in Power Save Mode before acquiring a slot. The isolated request calculation passed 3,072 cases including toggling the preference. The full scheduler still needs verification.

After integration run `cargo test --locked -p ide-vcs --lib status::tests::status_` and repeat the [macOS status benchmark](LITE-001-git-refresh.md#status-prototype) with and without the adjustment. Overlap a large root with smaller ones and cancel a request. Require identical fresh results and comparable peak and total CPU before retiring the adjustment. Git Log’s limit is independent.

## Acceptance

- Compare with current upstream. Record which changes are already covered, broadly useful or specific to Lite's choices.
- Isolate one candidate with a reproducible before/after case, result parity, performance evidence and a regression test. Preserve upstream defaults.
- Prepare a small change against upstream for maintainer review. Request approval before submitting it externally.
- Track acceptance or rejection. Remove a local patch only once the upstream equivalent passes Lite's tests. Keep branding and release policy local.
