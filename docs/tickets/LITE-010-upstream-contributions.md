# LITE-010 · Reduce the patches Lite carries

**Status** In progress · [Roadmap](../ROADMAP.md) · [Git measurements](LITE-001-git-refresh.md) · [Upstream integration](LITE-008-upstream-sync.md)

## When a sync touches a Lite patch

1. Try a [global default](../../lite/settings.toml) or [feature registration](../../src/features/lite.ts) first. Check that no background work starts while disabled and that explicit activation still works. Hiding a view can leave its subscriptions running.
2. Reuse upstream behavior where it meets the same contract. Keep filename search available with background indexing off. Test language server opt-in and restricted nested roots separately. A preference cannot grant trust.
3. Compare the previous Lite base with its accepted upstream parent, then the landed Lite tree with the upstream parent it actually includes. Record newly different and retired application paths, repeated conflicts, remaining omissions and the evidence needed to retire each patch in the private log. Include later dependent changes. Keep unmerged proposals separate.
4. Verify that a scheduled build contains the landed change. Each week pick one recurring cost and test whether the patch can shrink. Keep a guard when the evidence is incomplete.

## Git remote links

The remote menu subscribes to both repository roots and the selected tracking branch. When both arrive in the same turn, the first refresh is already obsolete. A separate problem occurs when a slow reply replaces the URL for a newer branch.

A headless test used 144 mock roots and checked all 144 link previews. The original menu made 288 remote reads. Waiting one microtask and discarding superseded refreshes took 144 reads and kept the correct link when replies finished in reverse order. Both new cases failed before the isolated fix and all nine menu tests passed afterward. The test counts calls. CPU time remains unmeasured. GitHub account discovery is separate.

The experiment used the accepted menu and tests from `377662887` in the Lite harness. Both files still matched upstream `63a54f3ed`. The isolated fix needs no Lite settings or concurrency limit. Check it in an upstream checkout before proposing it. After adoption, remove only the overlapping refresh logic. Keep Lite’s Power Save queue and [startup and stale-reply tests](../../src/features/vcs/__tests__/logPowerSave.test.tsx).

## Git status

[Upstream’s shared worker budget](https://github.com/l0ng-ai/openidea/commit/155eff183ef090821f97c02d73a587194879569c) can still assign several workers to one repository. Once integrated, compare that scheduler alone with the smallest adjustment needed for Lite’s one-worker Power Save preference. Repeat the [status benchmark](LITE-001-git-refresh.md#status-prototype) and overlap a large root with smaller ones and cancellation. Require identical results, fresh data and comparable peak and total CPU before retiring the adjustment. Git Log has its own two-read limit.

## Acceptance

- Compare with current upstream. Record which changes are already covered, broadly useful or specific to Lite's choices.
- Isolate one candidate with a reproducible before/after case, result parity, performance evidence and a regression test. Preserve upstream defaults.
- Prepare a small change against upstream for maintainer review. Request approval before submitting it externally.
- Track acceptance or rejection. Remove a local patch only once the upstream equivalent passes Lite's tests. Keep branding and release policy local.
