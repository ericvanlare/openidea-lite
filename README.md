<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src-tauri/icons/source/openidea-wordmark-dark.svg">
    <img src="src-tauri/icons/source/openidea-wordmark.svg" alt="OpenIDEA Lite" width="336">
  </picture>
</p>

<p align="center">
  <a href="#install-on-macos">Install</a>
  &nbsp;·&nbsp;
  <a href="#settings">Settings</a>
  &nbsp;·&nbsp;
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

**OpenIDEA Lite** is an independent macOS fork of [OpenIDEA](https://github.com/l0ng-ai/openidea), a native IDE with a Rust core. If you use IntelliJ IDEA, the keymap, tool windows, and Search Everywhere will be familiar.

The fork began with a directory full of Git repositories and linked worktrees. We wanted to search the entire directory and review changes in one window without indexing every symbol in every project.

By default, Lite gathers filenames and Git status when you open a folder. You can enable project-wide indexing, language servers, and build discovery separately in the [user settings file](#settings). Those choices apply to every folder you open.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-workspace-dark.png">
  <img src=".github/assets/lite-workspace.png" alt="OpenIDEA Lite with three repositories in the project tree and Markdown syntax revealed on the active checklist item in Live Preview.">
</picture>

_The `trails` folder contains three repositories and a second checkout of the web app. The “Changes by repository” table is part of `offline-maps.md`, shown in [Live Preview](lite/MARKDOWN.md). [View full size](.github/assets/lite-workspace.png)._

## Working across repositories

Both checkouts of the web app have edits to `DownloadSize.tsx`. You want to review the change on `fix/units`, where you corrected the units shown next to the download size.

1. Choose **File → Open** and select `trails`, the folder that contains both checkouts.
2. Press Shift twice and type `DownloadSize.tsx`. Open the match under `trail-web-fix`, the linked worktree. Results appear as Lite finds files.
3. Press ⌘0 for **Commit**. If the files are in one list, open **View Options** (the eye icon) and select **Repository** under **Group By**.
4. Right-click `DownloadSize.tsx` under `trail-web-fix` and choose **Show Diff**. You’ll see your edits against `HEAD` on `fix/units`. The other copy is on `main`.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-commit-dark.png">
    <img src=".github/assets/lite-commit.png" width="342" alt="Sample changes in the Commit tool window. DownloadSize.tsx appears under both trail-web on main and trail-web-fix on fix/units. The second copy is selected.">
  </picture>
</p>

## Install on macOS

Build Lite from source with Python 3.11+, the [pinned versions of Rust, Node.js, and pnpm](mise.toml), and the [Tauri prerequisites](docs/en/contribute/setup.mdx#prerequisites). Quit Lite first if it’s running.

```sh
git clone https://github.com/ericvanlare/openidea-lite.git
cd openidea-lite
./lite/install_macos.py
```

The [installer](lite/install_macos.py) runs tests, builds with locked dependencies, signs the app locally, and verifies it before replacing your installed copy. In `~/Applications`, open `OpenIDEA Lite.app`.

Local builds keep your settings and don’t update automatically. To update, quit Lite. On the `lite` branch, run `git pull --ff-only` and rerun the installer. We’re testing [nightly builds for Apple Silicon](docs/tickets/LITE-002-nightlies.md).

### Check the version and activity

With Lite running, use the bundled launcher to print the version and a [local activity snapshot](lite/OBSERVABILITY.md).

```sh
app="$HOME/Applications/OpenIDEA Lite.app"
"$app/Contents/Resources/bin/openidea" --version
"$app/Contents/Resources/bin/openidea" --activity
```

The snapshot covers filename scans, indexing, Git status checks, and fetches across windows. Lite keeps up to 512 completed events in memory for 15 minutes. It omits file paths and contents. Overlapping events can count the same backend CPU time twice.

## Settings

On first launch, Lite copies the [starter settings](lite/settings.toml) to your user profile. In Finder, choose **Go → Go to Folder** and paste this path.

```text
~/Library/Application Support/local.openidea.lite
```

Edit `settings.toml` and restart Lite. The `[lite]` section applies to every folder you open. Project settings can’t override it.

```toml
[lite]
backgroundIndexing = false
languageServers = false
diagnostics = false
buildDiscovery = false
dependencyDiscovery = false
notifications = false
markdownFormattingToolbar = false
markdownSyntaxReveal = true
```

Find in Files and syntax highlighting work with the full symbol index off. To navigate with a language server, set `languageServers = true`. To keep diagnostic underlines off, leave `diagnostics = false`.

With notifications off, background alerts go to history as read. Lite still shows disk conflicts and responses to your commands.

In [Markdown Live Preview](lite/MARKDOWN.md), formatting markers appear on the active line and any lines you select. The toolbars have a separate setting.

## Git performance

Power Save Mode is on by default. Lite limits bulk reads for Git Log, branches, and worktrees to two at a time. Branch labels can take longer to appear.

We timed Project tree branch lookups across 144 Git roots. Each run used the same build and restored eight tabs. In the control run, we lifted the limit only for those lookups.

| Run             | Peak lookups in flight | First pass |
| --------------- | ---------------------: | ---------: |
| Control         |                    144 |     3.45 s |
| Limited         |                      2 |     4.83 s |
| Limited, repeat |                      2 |     4.68 s |

All 61 visible branch labels matched Git. The backend and its child processes had lower CPU peaks and similar total CPU time with the limit. Remote activity varied. See the [results and controlled replay](docs/tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff).

## About the fork

The OpenIDEA contributors built the editor and most of Lite’s tools. We started from [OpenIDEA v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60). We use existing settings where we can to keep [our changes](EDD.md) small and make it easier to merge upstream fixes and features.

<img align="left" width="48" src="src-tauri/icons/source/openidea-mark.svg" alt="Blink, the yellow OpenIDEA Lite icon">

Lite and OpenIDEA can run side by side with separate settings. We gave Lite a yellow icon called Blink so the two are easy to tell apart in the Dock.

<br clear="left">

See [OpenIDEA’s README](https://github.com/l0ng-ai/openidea#readme) for upstream downloads, sponsors, and benchmarks.

## Editor and plugins

The [OpenIDEA docs](https://openidea.sh/en/introduction) cover shared tools including the editor, Vim mode, terminal, and database and HTTP clients.

Plugins run as sandboxed WebAssembly components. They can add actions, completion, quick fixes, tool windows, and custom editors. Themes, file icons, and languages need no code.

Install plugins from **Settings › Plugins**. To [write a plugin](https://openidea.sh/en/plugins), start with `openidea-plugin new`. The plugin API is still a preview.

## Community

The [Lite roadmap](docs/ROADMAP.md) tracks work on this fork. See the [contributor guide](CONTRIBUTING.md) and [OpenIDEA developer docs](https://openidea.sh/en/contribute/setup) for build and test instructions.

OpenIDEA contributors and users discuss the IDE on [Discord](https://discord.gg/AsZqMgxZm), QQ, and WeChat.

<details>
<summary>OpenIDEA community QR codes</summary>

- QQ group (ID `959996167`)

  <img src=".github/assets/qq-group-qr.png" alt="OpenIDEA QQ group QR code" width="200">

- WeChat group

  <img src=".github/assets/wechat-group-7.png" alt="WeChat group QR code" width="200">

</details>

## License

[Apache 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](THIRD_PARTY_LICENSES.md)

<sub>Not affiliated with JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
