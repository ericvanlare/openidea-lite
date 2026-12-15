# LITE-002 · Ship Apple Silicon nightlies

**Status** Design · [Roadmap](../ROADMAP.md) · [Engineering design](../../lite/RELEASES.md)

Keeping multiple Macs current should take one initial install and an in-app update thereafter. Rebuilding every upstream release locally is expensive. A bad merge or a failed signing run must leave a working download in place.

## Done when

- A daily or manual hosted run records exact Lite and upstream inputs, stops on conflicts with actionable output, and skips already shipped inputs.
- A clean merge passes Lite's quiet-start and search checks and compiles on Apple Silicon without release credentials. This works before provisioning.
- Only an explicitly enabled, protected release job can sign, notarize and publish. Check the shipped archive, updater signature, version, checksums and source record before promotion.
- A fresh install and an in-app upgrade between two signed builds work on a clean Mac. A failed run leaves the previous release available. Local builds keep updates disabled.
- Document first setup, conflicts, recovery and verification. Keep the branch, installed apps and upstream release matrix independent of each run.
