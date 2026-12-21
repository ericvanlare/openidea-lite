# LITE-010 · Reduce the patches Lite carries

**Status** In progress · [Roadmap](../ROADMAP.md) · [Git measurements](LITE-001-git-refresh.md) · [Upstream integration](LITE-008-upstream-sync.md)

## When a sync touches a Lite patch

1. Try a [global default](../../lite/settings.toml) or [feature registration](../../src/features/lite.ts) first. Check that no background work starts while disabled and that explicit activation still works. Hiding a view can leave its subscriptions running.
2. Reuse upstream behavior where it meets the same contract. Keep filename search available with background indexing off. Test language server opt-in and restricted nested roots separately. A preference cannot grant trust.
3. Compare the previous Lite base with its accepted upstream parent, then the landed Lite tree with the upstream parent it actually includes. Record newly different and retired application paths, repeated conflicts, remaining omissions and the evidence needed to retire each patch in the private log. Include later dependent changes. Keep unmerged proposals separate.
4. Verify that a scheduled build contains the landed change. Each week pick one recurring cost and test whether the patch can shrink. Keep a guard when the evidence is incomplete.

## Git remote links

In a clean upstream checkout at `377662887`, the menu read 144 repositories twice when roots and the tracking branch arrived together. The standalone patch waited one microtask and made 144 reads instead of 288, with all 144 previews correct. Four regressions failed before the fix and all 11 menu tests passed afterward. They cover duplicate reads, late replies, switching repositories on the same tracking branch and disposal. CPU time remains unmeasured.

Both target files still matched upstream `a72e4c746`. The patch needs no Lite settings. Get approval before submitting it upstream. If adopted, retire the duplicate refresh logic and keep Lite’s [two-read queue](../../src/features/vcs/log/reads.ts) and [regressions](../../src/features/vcs/__tests__/logPowerSave.test.tsx).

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
