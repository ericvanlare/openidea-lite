<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src-tauri/icons/source/openidea-wordmark-dark.svg">
    <img src="src-tauri/icons/source/openidea-wordmark.svg" alt="OpenIDEA Lite" width="336">
  </picture>
</p>

<p align="center"><strong>Open the folder above your repos.</strong></p>

<p align="center">
  <a href="#install-on-macos">Install</a>
  &nbsp;·&nbsp;
  <a href="#settings">Settings</a>
  &nbsp;·&nbsp;
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

**OpenIDEA Lite** is an independent macOS fork of [OpenIDEA](https://github.com/l0ng-ai/openidea). Search your API, web client, and mobile app in one window. Review changes across all three without configuring each checkout. Full symbol indexing and language servers are opt-in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-workspace-dark.png">
  <img src=".github/assets/lite-workspace.png" alt="OpenIDEA Lite with three repositories in the project tree and Markdown syntax revealed on the active checklist item in Live Preview.">
</picture>

## What makes it Lite?

**Find files first.** Press Shift twice and start typing. A single low-priority worker gathers filenames in memory. Leave the search open and new matches appear as it goes. You can use Find in Files, syntax highlighting, Vim, and the terminal while the list fills in.

**Review the whole workspace.** Press ⌘9 for Git Log or ⌘0 for Commit. Power Save Mode is on by default. It limits bulk reads for Git Log, branches, and worktrees to two at a time. That keeps CPU spikes down, though some refreshes take longer. [See the measurements across 144 repositories.](docs/tickets/LITE-001-git-refresh.md)

**Edit Markdown where you read it.** In Live Preview, move to a line or select a passage to reveal its Markdown. Type an `x` between the brackets of a task, or click its checkbox. Copy and Cut put Markdown on the clipboard. The formatting and table toolbars stay hidden by default.

<details>
<summary>More Live Preview shortcuts</summary>

- **Move and select.** On macOS, Option-Left and Option-Right move by word. Option-Up and Option-Down move to logical line boundaries. Add Shift to select.
- **Lists and code.** Enter continues a list and increments the next numbered item. Type a backtick or tilde fence with an optional language and press Enter to add its closing line. Press Enter at the end of that line to leave the block.
- **Headings and quotes.** Move into an underlined heading to edit its `===` or `---` line. Enter continues a quote. Press Enter again on an empty quoted line to leave it.
- **Quotes with lists or tables.** Click the left border or press Left at the start of a list item or a row's first cell. Edit the whole quote, including the `>` markers. Move out or press ⌘Enter to render it again. Escape cancels the edit.
- **Exact source.** Select All preserves the original spacing when you copy. Partial selections balance formatting markers and may normalize equivalent delimiters. Use Editor Only to edit standalone table separators, horizontal rules, and the source of images and equations.

</details>

## Install on macOS

Building from source requires Python 3.11+, the [pinned versions of Rust, Node.js, and pnpm](mise.toml), and the [Tauri prerequisites](docs/en/contribute/setup.mdx#prerequisites). Quit Lite first if it’s running.

```sh
git clone --branch lite https://github.com/ericvanlare/openidea-lite.git
cd openidea-lite
./lite/install_macos.py
```

Open `~/Applications/OpenIDEA Lite.app`. Local builds keep your profile and don’t update automatically. To update, quit Lite, pull the latest changes on `lite`, and rerun the installer. We’re testing [nightly builds for Apple Silicon](docs/tickets/LITE-002-nightlies.md).

<details>
<summary>What the installer does and how to check your build</summary>

The [installer](lite/install_macos.py) runs focused tests, builds with locked dependencies, applies an ad hoc signature, and verifies the bundle before replacing the installed copy. It moves the app out of the build folder to avoid duplicate launcher results. It leaves your shell commands alone. If you open Lite during the build, quit it and rerun the installer.

Local builds default to two Cargo jobs, optimization level 1, 16 codegen units, and no link-time optimization. You can override these with `CARGO_BUILD_JOBS` and `CARGO_PROFILE_RELEASE_*`.

```sh
"$HOME/Applications/OpenIDEA Lite.app/Contents/Resources/bin/openidea" --version
```

</details>

## Settings

**One profile for every folder.** Lite copies the [starter settings](lite/settings.toml) to `~/Library/Application Support/local.openidea.lite/settings.toml` on first launch. Edit that file and restart Lite. The `[lite]` switches apply to every folder, including new checkouts. Project settings can’t override them.

<details>
<summary>Choose which background features to turn on</summary>

Set a switch to `true` to enable that feature. Some integrations need more than one switch.

```toml
[lite]
backgroundIndexing = false  # Full symbol index
languageServers = false     # Server-based navigation
diagnostics = false         # Editor underlines and Problems
buildDiscovery = false      # Run and build integrations
dependencyDiscovery = false # Packages and libraries
notifications = false       # Background alerts
```

With the full index off, project-wide TODO scanning waits for you to open its Project or Changes tab or request a refresh. Disk conflicts and direct responses to commands stay visible. Other notifications go to history as read.

Under the same `[lite]` heading, set `markdownSyntaxReveal = false` to hide formatting markers or `markdownFormattingToolbar = true` to show the toolbars.

</details>

<details>
<summary>See what Lite is doing in the background</summary>

With Lite open, run the bundled launcher to get a [local activity snapshot](lite/OBSERVABILITY.md).

```sh
"$HOME/Applications/OpenIDEA Lite.app/Contents/Resources/bin/openidea" --activity
```

The snapshot includes filename walks, index refreshes, Git status checks, and fetches across windows. Lite keeps up to 512 completed events for 15 minutes in memory, without paths or file contents. Each `processCpuMs` covers the whole backend during that interval. Overlapping intervals can count the same CPU time twice.

</details>

## Built on OpenIDEA

Lite began as a fork of [OpenIDEA v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60). The OpenIDEA contributors built the Rust core, editor, keymap, and tool windows. Our [design](EDD.md) keeps the changes small so Lite can follow upstream development.

<img align="left" width="56" src="src-tauri/icons/source/openidea-mark.svg" alt="Blink, a face between two curly braces on a yellow tile">

**Meet Blink.** We kept OpenIDEA in the name to show where Lite comes from. We put a face between two braces on a bright yellow tile so you can spot Lite in the Dock. You can install both apps side by side, each with its own settings.

<br clear="left">

<details>
<summary>Upstream OpenIDEA README · downloads, benchmarks, and community</summary>

The downloads, Homebrew command, and benchmarks below are for [upstream OpenIDEA](https://github.com/l0ng-ai/openidea#readme). For Lite, follow [Install on macOS](#install-on-macos).

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.tr.md">Türkçe</a> · <a href="README.ru.md">Русский</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/l0ng-ai/openidea/releases/latest"><b>Download</b></a>
  &nbsp;·&nbsp;
  <a href="https://openidea.sh">Website</a>
  &nbsp;·&nbsp;
  <a href="https://openidea.sh/en/introduction">Docs</a>
  &nbsp;·&nbsp;
  <a href="#benchmark">Benchmark</a>
  &nbsp;·&nbsp;
  <a href="#plugins">Plugins</a>
  &nbsp;·&nbsp;
  <a href="#community">Community</a>
</p>

https://github.com/user-attachments/assets/234dd54c-1255-4b3a-b35c-533d78d737c0

OpenIDEA brings the IntelliJ IDEA way of working — its keymap, its tool windows,
its search-everything habits — to a native app with a Rust core.

Editor, code insight, debugger, Git, terminal, database and HTTP clients,
for 60+ languages. Builds for macOS, Windows and Linux.

On macOS you can also install it with Homebrew:

```bash
brew install --cask l0ng-ai/tap/openidea
```

## Sponsors

<table>
  <tr>
    <td width="180" align="center"><a href="https://openidea.hualong-ai.com/"><img src=".github/assets/hualong.png" alt="HuaLongAI" width="150"></a></td>
    <td>Thanks to <strong>HuaLongAI</strong> for sponsoring this project!<br>HuaLongAI is a stable, efficient API relay service for Codex, DeepSeek and Claude models, with 100% direct access to official sources, undiluted models and an average SLA above 99.2%. It offers transparent, token-level billing you can verify line by line, plus enterprise contracts and invoices. <a href="https://openidea.hualong-ai.com/">Sign up through OpenIDEA to get $2 in free credit.</a></td>
  </tr>
</table>

## Benchmark

Opening [freqtrade](https://github.com/freqtrade/freqtrade) (Python, ~770 files)
with warm caches, median of 5 runs:

|                             | OpenIDEA          | IntelliJ IDEA 2026.2.3 |
| --------------------------- | ----------------- | ---------------------- |
| Window with the project     | **0.9 s**         | 3.1 s                  |
| Ready (CPU settled)         | **1.1 s**         | 13.2 s                 |
| Memory (USS, all processes) | **169 MB**        | 2011 MB                |
| CPU time until ready        | **2.4 s**         | 47.9 s                 |
| Idle CPU                    | **4 %** of a core | 7 % of a core          |
| Quit                        | **0.3 s**         | 5.9 s                  |

A release build of OpenIDEA from `main` and IDEA with default settings and plugins, on
Windows 11, 32-core AMD, 62 GB RAM.
IDEA analyses Python more deeply, so "ready" doesn't mean the same work on
both sides. Both are measured from the outside, the same way: see
[`perf/compare`](perf/compare) to run it on your machine and projects.

## Plugins

Plugins add actions, completion, quick fixes, tool windows, custom editors,
themes, file icons and languages. They run as sandboxed WebAssembly components;
themes, icon themes and languages need no code at all.

Install them from Settings › Plugins, or start your own with
`openidea-plugin new` — see [Writing OpenIDEA plugins](https://openidea.sh/en/plugins).
The plugin API is still a preview.

## Community

- [Discord](https://discord.gg/AsZqMgxZm) — questions, feedback and release news.
- QQ group (ID `959996167`) — scan to join:

  <img src=".github/assets/qq-group-qr.png" alt="OpenIDEA QQ group QR code" width="200">

- WeChat group — scan to join:

  <img src=".github/assets/wechat-group-7.png" alt="WeChat group QR code" width="200">

- Contributing: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [contributor docs](https://openidea.sh/en/contribute/setup).

</details>

## License

[Apache 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](THIRD_PARTY_LICENSES.md)

<sub>Not affiliated with JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
