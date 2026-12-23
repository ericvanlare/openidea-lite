#!/usr/bin/env bash
set -euo pipefail

sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev patchelf
mkdir -p dist
# One feature graph avoids rebuilding common dependencies for each test target.
OPENIDEA_UPDATE_ENDPOINT=https://invalid.example cargo test --locked \
  -p openidea -p ide-host -p ide-workspace -p ide-index --lib --test lite --test lite_perf lite_ | tee "$RUNNER_TEMP/tests"
for check in lite_mixed_project_warms_names_without_symbol_indexing \
             lite_global_policy_is_stable_across_roots_and_saves \
             lite_streams_searchable_names_at_open_without_tasks_or_source_reads \
             lite_desktop_commands_stay_out_of_shared_rpc \
             lite_update_routing; do
  grep -Fq "$check ... ok" "$RUNNER_TEMP/tests"
done
cargo test --locked -p ide-core --test pty_unix
cargo test --locked -p ide-sdk --test typescript_auto_tsdk -- --exact untrusted_projects_never_load_project_typescript
cargo test --locked -p ide-http --test pre_request_scripts
