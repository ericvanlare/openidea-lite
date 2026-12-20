<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src-tauri/icons/source/openidea-wordmark-dark.svg">
    <img src="src-tauri/icons/source/openidea-wordmark.svg" alt="OpenIDEA Lite" width="336">
  </picture>
</p>

<p align="center">
  <a href="#install-on-macos">Build for macOS</a>
  &nbsp;·&nbsp;
  <a href="#coming-from-jetbrains">Coming from JetBrains</a>
  &nbsp;·&nbsp;
  <a href="#settings">Settings</a>
  &nbsp;·&nbsp;
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

**OpenIDEA Lite** is an independent macOS fork of [OpenIDEA](https://github.com/l0ng-ai/openidea), a desktop IDE with a Rust core. You can [bring your keymap, fonts, and color schemes](#coming-from-jetbrains) from a JetBrains IDE.

We missed working in IntelliJ IDEA. In OpenIDEA, Double Shift opened Search Everywhere, ⌘E brought up recent files, and ⌘9 opened Git, just as we remembered. Then we opened a folder full of repositories to review a few diffs and watched the IDE start indexing nearly 900,000 files.

We built Lite so we could open that same folder and start editing without a full symbol index. Lite gathers filenames and Git status in the background. You can turn on indexing, language servers, diagnostics, and build discovery separately in [settings](#settings).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-search-dark.png">
  <img src=".github/assets/lite-search.png" alt="TypeScript open in Lite. Search Everywhere finds DownloadSize.tsx in two checkouts and shows the path to each copy.">
</picture>

_Search Everywhere found `DownloadSize.tsx` in two checkouts of the sample project. [View full size](.github/assets/lite-search.png)._

## Install on macOS

**You’ll need to build Lite from source.** We’re testing [Apple Silicon nightlies](docs/tickets/LITE-002-nightlies.md). The OpenIDEA download and Homebrew package install the upstream app.

Install Python 3.11+, the [pinned Rust, Node.js, and pnpm versions](mise.toml), and the [Tauri prerequisites for macOS](https://v2.tauri.app/start/prerequisites/#macos).

```sh
git clone https://github.com/ericvanlare/openidea-lite.git
cd openidea-lite
./lite/install_macos.py
```

The [installer](lite/install_macos.py) runs tests, builds the app, signs it locally, and verifies it. Open `OpenIDEA Lite.app` in `~/Applications`. Lite keeps its own settings and can run alongside OpenIDEA.

Keep one copy of Lite. If you already have it in `/Applications`, quit it and move that copy out of Applications before building locally. If Homebrew owns it, use Homebrew to uninstall it first. Leave your settings in place.

To open the current folder from Terminal without changing your `openidea` command, run `"$HOME/Applications/OpenIDEA Lite.app/Contents/Resources/bin/openidea" .`.

**To update**, quit Lite, run `git pull --ff-only` in the checkout on the `lite` branch, and rerun the installer. Local builds keep your settings and don’t update automatically.

## Coming from JetBrains

Lite uses the IntelliJ IDEA macOS keymap by default. For your own shortcuts, fonts, color schemes, and live templates, choose **File › Manage IDE Settings › Import Settings from JetBrains IDE…**. Review the changes before importing.

You can also [import a theme](https://openidea.sh/en/guide/migrate#import-a-theme) or use **Import Recent Projects from JetBrains IDE…** in the same menu. IntelliJ Platform plugins can’t run directly in Lite. See the [migration guide](https://openidea.sh/en/guide/migrate) for details.

## Try it on a project

Choose **File › Open** and pick a familiar project. Press Shift twice and type a filename. If yours is missing, leave the search open. Results fill in as Lite scans.

| Action                       | Shortcut     |
| ---------------------------- | ------------ |
| Search Everywhere            | Double Shift |
| Open the Project tree        | ⌘1           |
| Go straight to a file        | ⇧⌘O          |
| Reopen a recent file         | ⌘E           |
| Find text across the project | ⇧⌘F          |
| Find an action by name       | ⇧⌘A          |
| Open the terminal            | ⌥F12         |
| Review local changes         | ⌘0           |
| Browse Git history           | ⌘9           |

### Read PDFs beside your notes

Open a PDF from the Project tree or a local Markdown link. Use **Split Right** to keep the PDF beside your notes. Press ⌘F to search the document and Enter or ⇧Enter to move between matches. Lite remembers your position and zoom.

The reader supports PDFs up to 128 MiB. Choose **Open in Preview** for larger files, password prompts or markup. If PDFs still open externally, check **Settings › Editor › File Types › Files opened in associated applications** and remove `*.pdf` from any saved patterns.

### Code navigation and completion

Syntax highlighting works out of the box for Java, Kotlin, TypeScript, Python, Go, Rust, C++, and [other languages](https://openidea.sh/en/languages).

- **Find Usages (⌥F7)** can identify local references from syntax. For other names it can fall back to text matches, which may include unrelated symbols.
- **Cyclic Expand Word (⌥/)** completes a word from open editors. Press it again for the next match.
- **Go to Declaration (⌘B), symbol Rename (⇧F6), and Basic Completion (⌃Space)** are off on a fresh install. [Enable language servers](#settings) to use them. Support varies by language and server.

## Settings

Language servers are **Off** by default. To enable navigation and completion, open **Settings › Appearance & Behavior › System Settings**, set **Language servers** to **Automatic** and restart Lite. This applies to all projects and leaves diagnostics unchanged. Installed servers can start when you open supported files in trusted projects.

Lite also reads these preferences from `settings.toml`, which it creates on first launch. To find it in Finder, choose **Go › Go to Folder** and paste this path.

```text
~/Library/Application Support/local.openidea.lite
```

For automatic language servers without diagnostic underlines, use these values in the existing `[lite]` section and restart Lite.

```toml
[lite]
languageServers = true
diagnostics = false
```

To see suggestions as you type, turn off **File › Power Save Mode**. It’s on by default.

The [settings file](lite/settings.toml) applies to every folder. Set any of these switches to `true` under `[lite]` and restart Lite to enable them.

- `backgroundIndexing` builds a persistent file and symbol index for project-wide navigation.
- `buildDiscovery` enables build integration, run configurations, and the debugger.
- `dependencyDiscovery` enables package and library discovery. Enable it alongside `languageServers` to use the installer in **Settings › Languages & Frameworks › Language Servers**.
- `notifications` restores background alerts. With it off, disk conflicts and replies to commands still appear.

## Git and worktrees

Open the folder containing your repositories. In **Commit** (⌘0), choose **View Options › Group By › Repository** to see changes by checkout and branch.

Both copies of `DownloadSize.tsx` have edits. To review `fix/units`, right-click the file under `trail-web-fix` and choose **Show Diff**. The copy under `trail-web` is on `main`.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-commit-dark.png">
    <img src=".github/assets/lite-commit.png" width="342" alt="Sample changes in the Commit tool window. DownloadSize.tsx appears under both trail-web on main and trail-web-fix on fix/units. The second copy is selected.">
  </picture>
</p>

You can [commit selected changes, stash, rebase, and resolve conflicts](https://openidea.sh/en/guide/vcs). [Local History](https://openidea.sh/en/guide/vcs#local-history) can also recover edits you never committed.

## Performance

In a test with just over a million files, the first 512 filenames were searchable 0.28 seconds after the scan began. The full scan took 16.26 seconds.

Power Save Mode pauses scheduled Git fetches. When you switch back to Lite, it checks open files for external edits and lets the file watcher update the Project tree. You can still fetch manually. Opening Commit with ⌘0 refreshes Git status. The [performance guide](lite/PERFORMANCE.md) explains how to check CPU and memory use on your Mac.

## Markdown

[Live Preview](lite/MARKDOWN.md) reveals Markdown on the active line and any lines you select. Edit a checkbox or code fence directly. Copying a selection preserves Markdown formatting.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/lite-workspace-dark.png">
  <img src=".github/assets/lite-workspace.png" alt="OpenIDEA Lite with three repositories in the project tree and Markdown syntax revealed on the active checklist item in Live Preview.">
</picture>

_Editing the second checklist item. The table is part of `offline-maps.md`. [View full size](.github/assets/lite-workspace.png)._

The [Markdown settings](lite/MARKDOWN.md#settings) control syntax reveal and formatting toolbars independently.

## Tools and plugins

- **Editing.** Split the editor, use live templates, or switch on **Tools › Vim**. [Vim mode](https://openidea.sh/en/guide/vim) reads IdeaVim-style mappings from `~/.ideavimrc`.
- **Running code.** Use the [terminal](https://openidea.sh/en/guide/terminal) or enable build discovery for [run configurations](https://openidea.sh/en/guide/run), [tests](https://openidea.sh/en/guide/testing), and [debugging](https://openidea.sh/en/guide/debugging).
- **HTTP and SQL.** Run [requests](https://openidea.sh/en/guide/http-client) from `.http` files, browse [schemas](https://openidea.sh/en/guide/database), and query a database.
- **Remote work.** [Open a project over SSH](https://openidea.sh/en/guide/remote/ssh) to run the backend on the host that holds your code.
- **Coding agents.** Connect an [installed agent](https://openidea.sh/en/guide/agents), give a task its own worktree, and review the diff.
- **Plugins.** Browse **Settings › Plugins** for themes and tools. [WebAssembly plugins](https://openidea.sh/en/plugins) can add actions, editors, and tool windows. The API is in preview.

## About the fork

The [OpenIDEA](https://github.com/l0ng-ai/openidea) contributors built the editor and most of Lite’s tools. We started from [v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60). We use existing settings where possible to keep [our changes](EDD.md) small and make upstream updates easier to merge.

<img align="left" width="48" src="src-tauri/icons/source/openidea-mark.svg" alt="Blink, the yellow OpenIDEA Lite icon">

We gave Lite a yellow icon called Blink so you can tell the two apps apart in the Dock. See [OpenIDEA’s README](https://github.com/l0ng-ai/openidea#readme) for upstream downloads, sponsors, and benchmarks.

<br clear="left">

## Community

The [Lite roadmap](docs/ROADMAP.md) tracks work on this fork. See the [contributor guide](CONTRIBUTING.md) and [OpenIDEA developer docs](https://openidea.sh/en/contribute/setup) for build and test instructions.

OpenIDEA contributors and users discuss the IDE on [Discord](https://discord.gg/AsZqMgxZm), QQ, and WeChat.

<details>
<summary>OpenIDEA community QR codes</summary>

- QQ group (ID `959996167`)

  <img src=".github/assets/qq-group-qr.png" alt="OpenIDEA QQ group QR code" width="200">

- WeChat group

  <img src=".github/assets/wechat-group-8.png" alt="WeChat group QR code" width="200">

</details>

## License

[Apache 2.0](LICENSE) · [Notices](NOTICE) · [Third-party licenses](THIRD_PARTY_LICENSES.md)

<sub>Not affiliated with JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
