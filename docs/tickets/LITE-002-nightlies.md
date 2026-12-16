# LITE-002 · Ship Apple Silicon nightlies

**Status** Staged for verification · [Roadmap](../ROADMAP.md) · [Engineering design](../../lite/RELEASES.md)

Keeping multiple Macs current should take one initial install and an in-app update thereafter. Rebuilding every upstream release locally is expensive. A bad merge or a failed signing run must leave a working download in place.

## Done when

- A daily or manual hosted run records exact Lite and upstream inputs, stops on conflicts with actionable output, and skips already shipped inputs.
- A clean merge passes Lite's quiet-start and search checks and compiles on Apple Silicon without release credentials. This works before provisioning.
- Only an explicitly enabled, protected release job can sign, notarize and publish. Check the shipped archive, updater signature, version, checksums and source record before promotion.
- A fresh install and an in-app upgrade between two signed builds work on a clean Mac. A failed run leaves the previous release available. Local builds keep updates disabled.
- Document first setup, conflicts, recovery and verification. Keep the branch, installed apps and upstream release matrix independent of each run.

## Rollout evidence

- [Design review](https://github.com/ericvanlare/openidea-lite/commit/4d3fa5bbeed985b3a9beb1f87a0f01a54e7c1ffa) accepted after adding key continuity, mandatory signed versions and per-run routing and packaging checks.
- [Workflow](../../.github/workflows/lite-nightly.yml) and [operating instructions](../../lite/RELEASES.md#operating-the-channel) cover verification, provisioning, installation and rollback.
- Local checks passed for [the implementation](https://github.com/ericvanlare/openidea-lite/commit/8a8192f54d915e8f0a53d4bab60a15db8b6c5a82). Actionlint, ShellCheck, Cargo formatting, 11 Python tests, 10 frontend tests, 13 desktop window tests and 5 Lite Rust tests passed. The two Rust groups share the routing test. The real planner stopped on six upstream conflicts and selected a build on a temporary integration tree.
- A temporary arm64 fixture used the Tauri bundler and a disposable updater key. Verification rejected a foreign key, a wrong version and a modified archive. The macOS gate rejected the fixture without a valid Apple signature. Upload and promotion tests used simulated GitHub responses.
- Pending hosted verification on `lite`, production signing and notarization, a fresh install, a second signed in-app upgrade, and failure recovery. Keep publishing off until provisioning is complete.
