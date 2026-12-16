# OpenIDEA Lite

An independent macOS fork of [OpenIDEA v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60) for browsing, editing and reviewing changes across local checkouts. The [engineering design](EDD.md) describes the scope and tradeoffs.

Open a folder anywhere. The project tree, Git, terminal, Vim support, syntax highlighting and Find in Files stay available. One low-priority worker starts listing filenames shortly after a project opens. Go to File and Search Everywhere show matches as they arrive. If a file is missing during startup, leave the query open. The list follows file changes and stays in memory until the last window closes.

**One profile for every folder.** Lite seeds [the starter settings](lite/settings.toml) once at `~/Library/Application Support/local.openidea.lite/settings.toml`. Edit that file and restart the app. Existing profiles survive upgrades. No project configuration is required. Project settings cannot override the switches in `[lite]`.

Background features start off. Set `backgroundIndexing` for the full symbol index, `languageServers` for server-based navigation, `diagnostics` for underlines and Problems, `buildDiscovery` for run and build integrations, `dependencyDiscovery` for package and library discovery, or `notifications` for background alerts. Some integrations need more than one switch. With the full index off, project-wide TODO scanning waits until you open its Project or Changes tab or request a refresh. Power Save Mode is an ordinary preference and starts on. Disk conflicts and marked command responses stay visible. Other notifications go to history as read.

**Markdown Live Preview** shows formatting markers on the cursor line and across selections. Use the arrow keys to edit emphasis, links, inline code, ATX and underlined headings, prose blockquotes, list markers and code fences. Inside `[ ]`, type `x` to check the task or Space to clear it. Clicking the checkbox works too. On macOS, Option-Left and Option-Right move by word. Option-Up and Option-Down move to logical line boundaries. Add Shift to select.

Enter continues the current list marker. A new numbered item increments the previous number and keeps its punctuation. Existing numbers stay as written. Type a backtick or tilde fence with an optional language and press Enter to create the closing line. Enter at the end of the closing fence exits the block.

Move into an underlined heading to edit its `===` or `---` line. Enter continues a prose quote with the same prefix. Press Enter again on an empty quoted line to leave the quote.

For quotes containing lists or tables, click the left border or press Left at the start of a list item or the first cell of a row. Edit the whole quote as Markdown, including the `>` prefixes and table separators. Move out of the quote or press Cmd+Enter (Ctrl+Enter on other platforms) to render it again. Escape cancels the edit.

Use Editor Only to edit standalone table separators, horizontal rules and the literal markup around images and equations.

Copy and Cut put Markdown on the clipboard. Select All copies the current source, including its original spacing. Partial selections use balanced Markdown and may normalize equivalent delimiters.

The formatting and table action bars stay hidden by default. You can still edit table cells, check off tasks and change code block languages. To hide markers set `markdownSyntaxReveal = false`. To restore the bars set `markdownFormattingToolbar = true`. Both settings live under `[lite]` and take effect on restart.

**Investigating a spike?** Run `openidea --activity` while Lite is open. It prints [a JSON snapshot](lite/OBSERVABILITY.md) of running and recent filename walks, index refreshes, Git status checks and fetches across windows. Lite keeps up to 512 completions for 15 minutes in memory, without paths or file contents. Each `processCpuMs` covers the whole backend during that interval. Overlapping intervals can count the same CPU time, and child processes have separate counters.

## Rebuild and install Lite on macOS

Use Python 3.11+, the [upstream prerequisites](docs/en/contribute/setup.mdx) and the tool versions in [mise.toml](mise.toml). Quit Lite, then run this from the `lite` branch

```sh
./lite/install_macos.py
```

The [installer](lite/install_macos.py) runs focused tests and builds the current checkout with locked dependencies. Local builds default to two Cargo jobs, optimization level 1, 16 codegen units and no link-time optimization. You can override these with `CARGO_BUILD_JOBS` and `CARGO_PROFILE_RELEASE_*`.

The installer moves the bundle out of the build folder so Alfred finds just `~/Applications/OpenIDEA Lite.app`. It signs the local build ad hoc, verifies the signature and runs the bundled launcher before atomically replacing the installed app. If you open Lite during the build, the installer stops before replacing it. Quit Lite and rerun the command.

Your profile and shell commands stay in place. To check the installed revision, run `"$HOME/Applications/OpenIDEA Lite.app/Contents/Resources/bin/openidea" --version`. The upstream download links and dogfood install scripts below are for upstream OpenIDEA.

## Upstream README

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src-tauri/icons/source/openidea-wordmark-dark.svg">
    <img src="src-tauri/icons/source/openidea-wordmark.svg" alt="OpenIDEA" height="56">
  </picture>
</p>

<p align="center">
  The IDE you know, rebuilt in Rust.
</p>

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

## License

[Apache 2.0](LICENSE). Bundled third-party assets are listed in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

<sub>Not affiliated with JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
