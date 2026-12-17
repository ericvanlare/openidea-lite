# LITE-008 · Keep Lite current with upstream

**Status** Planned · [Roadmap](../ROADMAP.md) · [Nightly verification](LITE-002-nightlies.md)

A clean [nightly merge](../../lite/nightly.py) builds a temporary tree. It leaves the fork branch unchanged. A settings conflict has already [stopped a scheduled build](https://github.com/ericvanlare/openidea-lite/actions/runs/49992930791).

## Acceptance

- Pin both revisions. Reuse the nightly planner and checks. Skip identical inputs and supersede stale attempts.
- Prepare a reviewable integration branch and summarize the fork changes, conflicts and test evidence. Distinguish overlapping edits from packaging drift and runner failures.
- Route conflicts to a maintainer. Require review for workflow, installer, updater and trust changes. Never pass release credentials to candidate code.
- Exercise clean, conflicting, stale and repeated runs. Failed integration leaves the default branch and published downloads intact. After landing, verify the exact new head.
