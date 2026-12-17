# LITE-010 · Reduce the patches Lite carries

**Status** Planned · [Roadmap](../ROADMAP.md) · [Git measurements](LITE-001-git-refresh.md) · [Upstream integration](LITE-008-upstream-sync.md)

Find fixes that also benefit stock OpenIDEA. Start with repeated Git remote reads and redundant history refreshes.

## Acceptance

- Compare with current upstream. Record which changes are already covered, broadly useful or specific to Lite's choices.
- Isolate one candidate with a reproducible before/after case, result parity, performance evidence and a regression test. Preserve upstream defaults.
- Prepare a small change against upstream for maintainer review. Request approval before submitting it externally.
- Track acceptance or rejection. Remove a local patch only once the upstream equivalent passes Lite's tests. Keep branding and release policy local.
