# LITE-015 · Sustainable upstream integration

**Status** In progress · [Engineering design](../../lite/INTEGRATION.md) · [Roadmap](../ROADMAP.md)

Make it easier to adopt upstream improvements without changing what happens when someone opens a folder. Own the decision to start work and reuse the implementation that performs it.

## Acceptance

- Record the behavior, test and retirement condition for each recurring difference we tackle. Keep identity, release ownership and permission decisions explicit.
- Move automatic HTTP endpoint discovery to the registration boundary. Keep explicit refresh, cancellation and upstream checks. Run headless tests on the Lite base and the change. Replay the incoming merge in disposable storage and compare conflicted paths.
- Show maintainers which differences to reconsider when upstream touches them. Require behavioral evidence and review before retiring any patch.
- Review permission handling separately. Preserve the effective command restrictions across desktop, remote, restricted and loose-file windows. A clean text merge alone cannot justify an access change.

[Upstream contributions](LITE-010-upstream-contributions.md) owns patch retirement and proposals. [Synchronization](LITE-008-upstream-sync.md) owns the merge, independent approval and release checks. Keep the existing [behavioral contract](../../EDD.md#contract) and global settings.

## Pilot

Against upstream `585454d8f` the endpoint store merged cleanly after moving Lite’s check from the scheduler to the index subscription. The rehearsal went from 39 conflicted paths to 38. The preloader now has no index listener while disabled. Manual refresh still reads the current project. The project observer keeps the warm state across a settings toggle and resets it on root or trust changes.

**Sync review required.** The automatic merge drops the remote and web exclusions at scheduling and dispatch. If those removals and their imports are still the only incoming edits to the store, preserve the exact Lite store. Review safe provider additions and tests separately. Recheck against the actual parents before deciding.

The [headless suite](../../src/features/http-client/endpointsWindow/preload.test.ts) caught the old subscription. Removing either window check independently failed both remote and web cases. The [offline report](../../lite/INTEGRATION.md#patch-retirement) flagged the store even without a textual conflict. Run it manually during evaluation. The verifier, access decisions and schedules are unchanged.
