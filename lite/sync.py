"""Check the public heads, or prepare a review branch in a clean detached worktree."""

import argparse
import hashlib
import json
import posixpath
import re
import subprocess
import tomllib
from functools import cache
from io import BytesIO
from pathlib import Path

from nightly import CONFIG, REPO, check, run

UPSTREAM = "https://github.com/l0ng-ai/openidea.git"
FORK = f"https://github.com/{REPO}.git"
# First Lite-only commit. Its descendants exclude the upstream side of each integration.
LITE_ROOT = "8936932952ba2c3c658233d179074edc9d937708"
# Same-path, regular file edits only. Additions, renames and deletions need review.
BRAND = re.compile(
    r"docs/(favicon|logo/(dark|light))\.svg|src/assets/openidea-logo\.svg|"
    r"src-tauri/icons/((32x32|128x128(@2x)?|Square\d+x\d+Logo|StoreLogo|icon)\.png|"
    r"icon\.(icns|ico)|source/openidea(-[a-z]+)*\.svg)"
)
REVIEW = re.compile(
    r"^(\.(github|agents|claude|cargo|gitmodules|gitattributes|npmrc|pnpmfile)|lite/|scripts/|patches/|"
    r"src-tauri/(?!src/|tests/)|src-tauri/src/commands/window\.rs|"
    r"pnpm-workspace|vite\.|mise\.toml)|(^|/)(AGENTS\.md|CLAUDE\.md|package\.json|Cargo\.toml)$|"
    r"trust|sandbox|capabilit|permission|install|update|signing|publish|release[-_./]|auth|credential", re.I
)
COMMANDS = "src-tauri/tests/commands.snap"
HOST_TESTS = {"crates/ide-host/tests/lite.rs", "crates/ide-workspace/tests/lite.rs"}
UI_TESTS = {
    "src/features/lite.test.ts", "src/features/todo/store.test.ts",
    "src/features/http-client/endpointsWindow/preload.test.ts",
    "src/features/vcs/__tests__/logPowerSave.test.tsx", "src/features/vcs/__tests__/logRefDownloads.test.tsx",
    "src/features/vcs/store.switch.test.ts", "src/features/viewers/markdown/richEditor/markdownCodec.test.ts",
    "src/features/viewers/markdown/richEditor/liveSource.test.ts",
}


# Clean upstream application files whose names also match infrastructure hints.
APP_FILES = {
    "src-tauri/src/commands/window.rs", "crates/ide-host/tests/integration/trust_vcs_sweep.rs",
    "docs/en/plugins/capabilities.mdx", "docs/zh/plugins/capabilities.mdx",
    "src/features/agents/permission.ts", "src/features/agents/permission.test.ts",
    "src/features/run/applicationUpdate.ts", "src/features/run/applicationUpdate.test.ts",
    "src/features/run/composerInstall.ts", "src/features/run/composerInstall.test.tsx",
}
TRUST = "crates/ide-host/src/trust.rs"
LITE = "src/features/lite.ts"
WINDOW = "src-tauri/src/commands/window.rs"
RECOVERY_LIMITS = {"application": 200, "test": 120}
RECOVERY_TESTS = HOST_TESTS | UI_TESTS | {
    "src/features/agents/taskbarFlash.test.ts", "src/features/settings/__tests__/settingsWindowOpen.test.ts",
    "src/features/vcs/__tests__/incoming.test.ts",
}


def blob(ref, path):
    return subprocess.check_output(["git", "show", f"{ref}:{path}"])


def regular(ref, path):
    return run("git", "--literal-pathspecs", "ls-tree", ref, "--", path).startswith("100644 blob ")


@cache
def cargo_scripts(tree):
    # Read Git objects only. A different package can select a script via ../.
    manifests, names = {}, {}
    for entry in subprocess.check_output(["git", "ls-tree", "-rz", tree]).split(b"\0")[:-1]:
        meta, name = entry.decode().split("\t", 1)
        root, _, filename = name.rpartition("/")
        if filename.casefold() == "cargo.toml":
            check(filename == "Cargo.toml" and meta.startswith("100644 blob "), "Review unusual Cargo manifest")
            manifests[root] = meta.split()[2]
        elif filename.casefold() == "build.rs":
            names[name] = meta.startswith("100644 blob ")

    # One batch for all manifests, including packages outside the workspace.
    request = "".join(oid + "\n" for oid in manifests.values()).encode()
    blobs = BytesIO(subprocess.check_output(["git", "cat-file", "--batch"], input=request))
    scripts, packages = set(), set()
    for root in manifests:
        size = int(blobs.readline().split()[2])
        data = tomllib.loads(blobs.read(size).decode())
        blobs.read(1)  # newline after each blob
        pkg = data.get("package", data.get("project"))
        if pkg is None:
            continue
        packages.add(root)
        build = pkg.get("build", True)
        if build is not False:
            target = "build.rs" if build is True else build.replace("\\", "/")
            scripts.add(posixpath.normpath(posixpath.join(root, target)).casefold())
    # Keep ambiguous locations and mode changes under review.
    sources = tuple(posixpath.join(root, "src/") for root in packages)
    for name, plain in names.items():
        if not plain or (posixpath.dirname(name) not in packages and not name.startswith(sources)):
            scripts.add(name.casefold())
    return scripts


def script_changes(paths, *refs):
    scripts = set().union(*(cargo_scripts(run("git", "rev-parse", ref + "^{tree}")) for ref in refs))
    return {p for p in paths if p.casefold() in scripts}


def hunks(lite, end, path):
    # Match complete, zero-context hunks by their original positions in L. Only
    # the new positions may shift when earlier upstream edits are omitted.
    patch = subprocess.check_output([
        "git", "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color",
        "--no-renames", "--unified=0", lite, end, "--", path,
    ])
    parts = re.split(rb"^@@ -([\d,]+) \+[\d,]+ @@[^\n]*\n", patch, flags=re.M)
    check(len(parts) > 1, f"Expected text hunks in {path!r}")
    return set(zip(parts[1::2], parts[2::2]))


def manifest(path, lite, merge):
    # For existing manifests compare all non-dependency fields, including
    # scripts and build targets. New app crates inherit workspace settings.
    if path == "package.json":
        if not regular(lite, path):
            return False

        def unique(pairs):
            check(len(pairs) == len(dict(pairs)), "Duplicate manifest key")
            return dict(pairs)

        before, after = (json.loads(blob(r, path), object_pairs_hook=unique) for r in (lite, merge))
        deps = after.pop("dependencies", {})
        old = before.pop("dependencies", {})
        return before == after and old.items() <= deps.items() and all(
            re.fullmatch(r"[\^~]?\d+\.\d+\.\d+", deps[k]) for k in deps.keys() - old.keys())
    fixture = re.fullmatch(r"crates/ide-plugin/tests/fixtures/([a-z0-9-]+)/Cargo\.toml", path)
    if fixture and not run("git", "ls-tree", lite, "--", path):
        # Standalone test plugins use the same local SDK and release profile.
        template = "crates/ide-plugin/tests/fixtures/commit/Cargo.toml"
        expected = tomllib.loads(blob(lite, template).decode())
        actual = tomllib.loads(blob(merge, path).decode())
        name = actual.get("package", {}).get("name", "")
        expected["package"]["name"] = name
        return name in {"openidea-" + kind + fixture[1] for kind in ("test-", "plugin-")} and actual == expected
    desktop = path == "src-tauri/Cargo.toml"
    if not desktop and not re.fullmatch(r"(?:(?:mobile|crates/ide-[\w-]+)/)?Cargo\.toml", path):
        return False
    after = tomllib.loads(blob(merge, path).decode())
    if regular(lite, path):
        before = tomllib.loads(blob(lite, path).decode())
    else:
        if not path.startswith("crates/ide-"):
            return False
        before = {"package": {"name": path.split("/")[1], "description": after["package"].get("description"),
                              **{k: {"workspace": True} for k in ("version", "edition", "license")}}}

    def dependencies(data):
        result = {}
        tables = {"": data, "workspace": data.get("workspace", {})}
        tables.update(("target." + k, v) for k, v in data.get("target", {}).items())
        for scope, table in tables.items():
            for section in ("dependencies", "dev-dependencies"):
                for name, dep in table.pop(section, {}).items():
                    result[scope, section, name] = dep
        if "target" in data:
            data["target"] = {k: v for k, v in data["target"].items() if v}
            if not data["target"]:
                del data["target"]
        return result

    old, new = dependencies(before), dependencies(after)
    if before != after:
        return False
    if desktop and old.keys() != new.keys():
        return False
    # Moving the same registry version out of a platform table keeps that
    # platform covered. Never treat a deletion or source change as a move.
    for scope, section, name in old.keys() - new.keys():
        dep = old[scope, section, name]
        if not (scope.startswith("target.") and section == "dependencies" and isinstance(dep, str)
                and re.fullmatch(r"\d+(?:\.\d+){0,2}", dep) and ("", section, name) not in old
                and new.get(("", section, name)) == dep):
            return False
    for key, dep in new.items():
        if key in old:
            if dep != old[key]:
                # Permit enabling features on an existing dependency.
                if not isinstance(dep, dict) or not isinstance(old[key], dict):
                    return False
                if desktop:
                    allowed = {"tauri": {"image-png"}, "objc2-app-kit": {"NSMenu", "NSMenuItem"}}
                    added = set(dep.get("features", [])) - set(old[key].get("features", []))
                    if not added or not added <= allowed.get(key[2], set()):
                        return False
                if old[key] | {"features": dep.get("features")} != dep or not set(
                        old[key].get("features", [])) <= set(dep["features"]):
                    return False
        elif isinstance(dep, dict):
            if dep.keys() - {"workspace", "path", "version", "features", "default-features"}:
                return False
            prefix = {"Cargo.toml": "crates/", "mobile/Cargo.toml": "../crates/"}.get(path, "../")
            if "path" in dep and (not re.fullmatch(r"ide-[\w-]+", key[2]) or dep["path"] != prefix + key[2]):
                return False
        elif not isinstance(dep, str):
            return False
    return True


def command_trust(ref):
    result = {}
    for line in blob(ref, COMMANDS).splitlines():
        if line and not line.startswith(b"#"):
            name, trust, *_ = line.split()
            check(name not in result, "Duplicate command")
            result[name] = trust
    return result


def check_access(lite, head):
    landed = changes(lite, head)
    mobile = "src-tauri/src/mobile.rs"
    if mobile in landed:
        check(regular(lite, mobile) and regular(head, mobile), "Review mobile dispatcher changes")
        # Freeze the registration section, including imports, command constants
        # and multiline handlers. Also flag new dispatcher references below it.
        boundary = b"\nfn host_names("
        before, after = (blob(ref, mobile) for ref in (lite, head))
        check(before.count(boundary) == after.count(boundary) == 1 and
              before.partition(boundary)[0] == after.partition(boundary)[0], "Review mobile dispatcher changes")
        for _, hunk in hunks(lite, head, mobile):
            check(not re.search(rb"dispatcher|TrustClass|host_list_dir|_COMMAND\b", hunk, re.I),
                  "Review mobile dispatcher changes")
    if COMMANDS in landed:
        check(regular(head, COMMANDS), "Missing command snapshot")
        current = command_trust(head)
        for name, trust in command_trust(lite).items():
            check(current.get(name) in {trust, b"trusted"}, "Command removed or trust changed")


def updater(ref):
    # Settings and installation share this module. Freeze the implementation
    # and update references outside it, including command registrations.
    data = blob(ref, WINDOW)
    start, end = b"use ide_core::updates::UpdateInfo;", b"ide_command::desktop_domain!("
    check(data.count(start) == data.count(end) == 1 and data.index(start) < data.index(end),
          "Review window module layout")
    return data[data.index(start):data.index(end)], [s for s in data.splitlines() if b"update" in s.lower()]


def additive_trust(lite, merge):
    # Only a clean upstream addition. No existing decision or authorization
    # method may change. The reviewer checks lookup semantics and call sites.
    before = blob(lite, TRUST).splitlines()
    for pos, hunk in hunks(lite, merge, TRUST):
        i = int(pos.split(b",")[0])
        if not pos.endswith(b",0"):
            return False
        if i < len(before) and before[i].startswith(b"    pub fn ") and re.fullmatch(
                rb"(?:\+    ///.*\n)*\+    pub\(crate\) fn \w+\(&self, \w+: &Path\) -> IdeResult<Option<PathBuf>> \{\n"
                rb"(?:\+        .*\n|\+\n)*\+    \}\n(?:\+\n)?", hunk):
            continue
        # Only observe changes in the refresh handler, never edit a trust decision.
        method = next((line for line in reversed(before[:i]) if line.startswith(b"    pub ")), b"")
        if b"fn refresh_project_trust(" not in method or not re.fullmatch(
                rb"\+ +(?:let mut member_trust_changed = false;|member_trust_changed = true;)\n|"
                rb"(?:\+ +//.*\n)*\+ +if member_trust_changed \|\| roots\.iter\(\)\.any\(\|r\| r != &project\.root\) \{\n"
                rb"\+ +project\.lsp\.reconfigure\(\)\.await;\n\+ +\}\n", hunk):
            return False
    return True


def check_repairs(start, end, paths, incoming, draft=None):
    if not paths:
        return
    for path in paths:
        app = re.fullmatch(r"src/[\w./-]+\.tsx?|(?:crates/[\w-]+|src-tauri)/src/[\w./-]+\.rs|docs/[\w./-]+\.mdx?", path)
        check(path in RECOVERY_TESTS or (path in incoming and
              (path in {COMMANDS, WINDOW} or (app and not REVIEW.search(path)))),
              f"Unrelated or sensitive recovery edit in {path!r}")
        check(regular(start, path) and regular(end, path), f"Expected existing regular file {path!r}")
    for scope, group in (("application", paths - RECOVERY_TESTS), ("test", paths & RECOVERY_TESTS)):
        if not group:
            continue
        stats = run("git", "--literal-pathspecs", "diff", "--numstat", "--no-renames", start, end, "--", *group)
        counts = [n for row in stats.splitlines() for n in row.split("\t")[:2]]
        check(counts and all(n.isdecimal() for n in counts), f"Binary recovery {scope} edits")
        lines = sum(map(int, counts))
        if draft is None:
            check(lines <= RECOVERY_LIMITS[scope], f"Oversized recovery {scope} edits")
        else:
            draft[scope] = max(draft[scope], lines)


def trailers(rev, key):
    return run("git", "show", "-s", f"--format=%(trailers:key=Lite-{key},valueonly)", rev).splitlines()


def resubmission(rev):
    marker = run("git", "show", "-s", "--format=%(trailers:key=Lite-Resubmission)", rev)
    check(marker in ("", "Lite-Resubmission: yes"), "Expected one exact resubmission marker")
    return bool(marker)


def check_exclusion(old, new, omit, *, snapshot=None, reviewed_through=None):
    # Only the private publisher has the original review and unpublished tree.
    for rev in (old, new, omit):
        check(re.fullmatch("[0-9a-f]{40}", rev) and run("git", "cat-file", "-t", rev) == "commit",
              "Expected three full commit SHAs")
    pins = dict(snapshot=snapshot, reviewed_through=reviewed_through)
    pair, recheck = inputs(**pins)
    check(merge_of(old, pair) == old and merge_of(new, pair) == new, "Exclusion uses the one review revision")
    check(not resubmission(old) and resubmission(new), "Expected one marked resubmission")
    before, after = trailers(old, "Omit"), trailers(new, "Omit")
    kept = [line for line in after if not line.startswith(omit + " ")]
    check(kept == before and len(after) == len(before) + 1, "Only add the requested omission")
    sync(verify=old, auto=True, recovery=bool(trailers(old, "Recovery")), **pins)
    filtered, conflicts = sync(verify=new, recovery=True, **pins)
    # Reverse the named commit on the original resolution. For overlaps accept
    # only a clean result from independently rebuilding the filtered merge.
    reverse, overlaps = merge_tree(old, omit + "^", omit)
    delta = changes(old, new)
    check(delta and delta <= changes(omit + "^", omit), "Expected only the requested change")
    check(changes(reverse, new) <= overlaps and overlaps.isdisjoint(conflicts | changes(filtered, new)),
          "Resubmission differs from the requested reversal")
    recheck()
    print("Verified exclusion. Return to the original reviewer:", new)


def check_recovery(base, lite, upstream, merge, head, incoming, tree, conflicts, draft=None):
    check(len(trailers(merge, "Recovery")) == 1, "Explain the blocked gate in Lite-Recovery on the merge")
    # Reverse complete, independently reviewed commits in memory. Lockfiles,
    # generated code and companion hunks must follow that same subtraction.
    filtered = upstream
    omitted = trailers(merge, "Omit")
    if resubmission(merge):
        check(omitted and merge == head and not trailers(merge, "Preserve"),
              "Expected a single recovery merge with an omission")
    if omitted:
        eligible = set(run("git", "rev-list", "--no-merges", "--first-parent", f"{lite}..{upstream}").splitlines())
        for entry in omitted:
            rev, _, reason = entry.partition(" ")
            check(rev in eligible and reason.strip(), "Expected a unique incoming Lite-Omit SHA and reason")
            eligible.remove(rev)
            result = subprocess.run(["git", "merge-tree", "--write-tree", "--no-messages",
                                     "--merge-base=" + rev, filtered, rev + "^"], capture_output=True, text=True)
            check(result.returncode == 0, f"Cannot cleanly omit {rev}")
            filtered = result.stdout.strip()
        check(changes(upstream, filtered) <= incoming, "Omission alters unrelated paths")
        tree, conflicts = merge_tree(lite, filtered, base)
        print("Recovery reference", tree)
    if head != merge:
        edits = changes(merge, head)
        tests = edits & RECOVERY_TESTS
        sources = edits - tests - {COMMANDS}
        check(1 <= len(tests) <= 2 and 1 <= len(sources) <= 2 and all(
              p.endswith((".rs", ".ts", ".tsx")) and ".test." not in p for p in sources),
              "Include a hosted regression and one or two application repairs")
        check_repairs(merge, head, edits, incoming & changes(lite, merge), draft)
        for test in tests:
            pattern = rb"^\+#\[(?:tokio::)?test" if test in HOST_TESTS else rb"^\+ *(?:it|test)\("
            patch = b"".join(h for _, h in hunks(merge, head, test))
            check(not re.search(rb"^-", patch, re.M) and re.search(pattern, patch, re.M),
                  "Add a regression without removing existing test lines")
    for candidate in dict.fromkeys((merge, head)):
        check_access(lite, candidate)
        check_preserved(lite, upstream, candidate, incoming, tree, conflicts, recovery=True, draft=draft)
    return tree, conflicts


def check_preserved(lite, upstream, merge, incoming, tree, conflicts, recovery=False, draft=None):
    landed = changes(lite, merge)
    scripts = script_changes(landed, lite, upstream, merge)
    check(not scripts, f"Maintainer review required for build scripts {sorted(scripts)!r}")
    changed = changes(tree, merge)
    kept = incoming - landed
    # Retaining a whole path means identical Git entries, including absence and mode.
    edits = changed - conflicts - kept
    if recovery:
        check(not any(p.endswith(("Cargo.lock", "pnpm-lock.yaml")) for p in changed | conflicts),
              "Lockfiles must follow the filtered merge")
        check_repairs(tree, merge, edits, incoming, draft)
        edits = set()
    for path in sorted(edits):
        check(path in incoming or path in {LITE, "src/features/lite.test.ts"},
              f"Unrelated merge edit in {path!r}")
        check(all(regular(r, path) for r in (lite, tree, merge)), f"Expected regular files in {path!r}")
        if path == "pnpm-lock.yaml":
            expected = blob(tree, path)
            for p in sorted(kept):
                if p.startswith("patches/") and regular(lite, p) and regular(tree, p):
                    old, new = (hashlib.sha256(blob(r, p)).hexdigest().encode() for r in (lite, tree))
                    expected = expected.replace(new, old)
            check(blob(merge, path) == expected, "Only restore retained patch hashes")
        elif path in {LITE, "src/features/lite.test.ts"}:
            check({LITE, "src/features/lite.test.ts"} <= changed, "Gate registrations with tests")
            pattern = (rb'\+    case "[\w-]+":\n' if path == LITE else rb'\+  expect\(enabledInLite\([^\n]+\n')
            check(all(re.fullmatch(pattern, line) for _, h in hunks(tree, merge, path) for line in h.splitlines(True)),
                  "Only add Lite registration cases and expectations")
        else:
            check(path in {TRUST, COMMANDS, "package.json"} or
                  (not REVIEW.search(path) and re.fullmatch(r"(src/[\w./-]+\.tsx?|(?:crates|src-tauri)/[\w./-]+\.rs)", path)),
                  f"Maintainer review required for {path!r}")
            check(hunks(lite, merge, path) < hunks(lite, tree, path), f"Only omit whole hunks in {path!r}")

    for path in sorted(landed):
        if not (REVIEW.search(path) or BRAND.fullmatch(path)):
            continue
        if version_only(lite, merge, path):
            continue
        if recovery and path == WINDOW and path in incoming:
            check(regular(lite, path) and regular(merge, path), "Expected regular window module")
            check(updater(lite) == updater(merge), "Review installer changes")
            continue
        check(path in incoming and path not in conflicts and regular(merge, path),
              f"Maintainer review required for {path!r}")
        if path in APP_FILES and path not in changed and regular(upstream, path):
            continue
        if path == TRUST and regular(lite, path):
            if recovery and path not in changed and additive_trust(lite, merge):
                continue
            # Keep the authorization logic intact. Permit upstream shutdown of
            # another project service in the existing trust revocation block.
            anchor = b"                self.processes.kill_project(&project.root);\n"
            before, after = blob(lite, path), blob(merge, path)
            start, _, end = before.partition(anchor)
            added = after[len(start):len(after) - len(anchor + end)]
            if (before.count(anchor) == 1 and re.fullmatch(rb"                project\.\w+\.stop\(\);\n", added)
                    and after == start + added + anchor + end):
                continue
        check(manifest(path, lite, merge), f"Maintainer review required for {path!r}")


def heads():
    def tip(url, name):
        return run("git", "ls-remote", "--exit-code", url, f"refs/heads/{name}").split()[0]

    return tip(FORK, "lite"), tip(UPSTREAM, "main")


def check_history(lite, upstream):
    # Derive the accepted upstream parents from trusted Lite history, even for
    # integrations nested inside a topic branch. A fresh observation alone
    # cannot detect a rewrite that took place before the run started.
    check(run("git", "merge-base", LITE_ROOT, lite) == LITE_ROOT, "Missing Lite history")
    edges = run("git", "rev-list", "--ancestry-path", "--boundary", f"{LITE_ROOT}..{lite}")
    accepted = {rev[1:] for rev in edges.splitlines() if rev.startswith("-")} - {LITE_ROOT}
    check(accepted.issubset(run("git", "rev-list", "--first-parent", upstream).splitlines()),
          "Upstream first-parent history lost an integrated commit")


def inputs(snapshot=None, reviewed_through=None):
    """Keep Lite current. Only an explicitly pinned upstream may advance during review."""
    for rev in (snapshot, reviewed_through):
        check(rev is None or re.fullmatch("[0-9a-f]{40}", rev), "Expected a full upstream commit SHA")
    check(not reviewed_through or snapshot, "A reviewed tip requires a snapshot")
    lite, tip = heads()
    upstream = snapshot or tip
    for url, rev in ((FORK, lite), (UPSTREAM, tip)):
        run("git", "fetch", "--quiet", "--no-recurse-submodules", "--no-tags", "--no-write-fetch-head", url, rev)

    def validate(previous, current):
        check(not reviewed_through or current == reviewed_through, "Stale review of intervening commits")
        if previous != current:
            base = run("git", "merge-base", lite, upstream)
            check(base != upstream, "Snapshot must advance the current upstream integration")
            # A boundary walk can also list a merge's excluded second parent.
            chain = run("git", "rev-list", "--first-parent", f"{lite}..{current}")
            check(previous in chain.splitlines(), "Snapshot left upstream first-parent history")
            check(run("git", "merge-base", "--all", lite, current) == base,
                  "Snapshot must advance the current upstream integration")

    def recheck():
        nonlocal tip
        fork, current = heads()
        check(fork == lite and (snapshot or current == tip), "Stale inputs. Start again from the new heads.")
        if current != tip:
            run("git", "fetch", "--quiet", "--no-recurse-submodules", "--no-tags", "--no-write-fetch-head", UPSTREAM, current)
            validate(tip, current)
            tip = current

    validate(upstream, tip)
    check_history(lite, upstream)
    return (lite, upstream), recheck


def changes(start, end, *flags):
    raw = subprocess.check_output(["git", "diff", "--no-renames", "--name-only", "-z", *flags, start, end])
    return set(raw.decode().split("\0")) - {""}


def version_only(start, end, path):
    if path not in (CONFIG, "package.json", "Cargo.toml"):
        return False
    # Never exempt a deletion, mode change or a second edit in the same file.
    for ref in (start, end):
        if not run("git", "ls-tree", ref, "--", path).startswith("100644 blob "):
            return False
    before, after = (subprocess.check_output(["git", "show", f"{ref}:{path}"]) for ref in (start, end))
    key = rb'^version = "' if path == "Cargo.toml" else rb'^  "version": "'
    pattern = re.compile(key + rb'\d+\.\d+\.\d+"', re.M)
    return pattern.subn(b"", before, 1) == pattern.subn(b"", after, 1) and before != after


def merge_of(candidate, pair):
    parents = run("git", "show", "-s", "--format=%P", candidate).split()
    if len(parents) == 1:
        candidate = parents[0]
        parents = run("git", "show", "-s", "--format=%P", candidate).split()
    check(parents == list(pair), "Stale or unexpected merge parents. Replan before landing.")
    return candidate


def check_correction(merge, candidate, incoming):
    paths = changes(merge, candidate)
    tests = paths & (HOST_TESTS | UI_TESTS)
    sources = paths - tests - {COMMANDS}
    check(1 <= len(tests) <= len(sources) <= 2 and sources <= incoming,
          "Correct one or two incoming sources and add hosted regression tests")
    rust = tests <= HOST_TESTS
    check(rust or tests <= UI_TESTS, "Use matching hosted suites")
    check(not any(map(REVIEW.search, sources)) and not script_changes(paths, merge, candidate), "Sensitive correction")
    source = r"(?:crates/[\w-]+/src|src-tauri/src)/[\w/-]+\.rs" if rust else r"src/[\w/-]+\.tsx?"
    check(all(re.fullmatch(source, p) for p in sources), "Unexpected correction source or test suite")
    for rev in (merge, candidate):
        entries = run("git", "ls-tree", rev, "--", *paths).splitlines()
        check(len(entries) == len(paths) and all(e.startswith("100644 blob ") for e in entries),
              "Corrections can only edit existing regular files")
    stats = run("git", "diff", "--numstat", "--no-renames", merge, candidate)
    counts = [n for row in stats.splitlines() for n in row.split("\t")[:2]]
    check(all(n.isdecimal() for n in counts) and sum(map(int, counts)) <= 120,
          "Binary or oversized correction")

    def contents(path):
        return [subprocess.check_output(["git", "show", f"{rev}:{path}"]) for rev in (merge, candidate)]

    pattern = rb"^#\[(?:tokio::)?test(?:\(.*\))?\]\n(?:async )?fn lite_\w+\(" if rust else rb"^it\("
    for test in tests:
        before, after = contents(test)
        check(after.startswith(before) and re.search(pattern, after[len(before):], re.M),
              "Append a new regression test selected by Lite checks")
    if COMMANDS in paths:
        old, new = [data.splitlines() for data in contents(COMMANDS)]
        check(rust and len(old) == len(new), "Unexpected command snapshot change")
        for a, b in zip(old, new):
            if a != b:
                fields = a.split()
                check(len(fields) >= 3 and fields[1] in (b"always", b"outside_restricted")
                      and b.split() == [fields[0], b"trusted", *fields[2:]], "Only tighten command trust")


def check_auto(base, upstream, lite, merge):
    # Inspect both sides. A conflict resolution must not conceal a sensitive upstream edit.
    landed = changes(lite, merge)
    kept = changes(base, upstream, "--diff-filter=M") - landed
    for start, end, paths in ((base, upstream, changes(base, upstream)), (lite, merge, landed)):
        scripts = script_changes(paths, start, end)
        check(not scripts, f"Maintainer review required for build scripts {sorted(scripts)!r}")
        for path in sorted(paths):
            if BRAND.fullmatch(path) and path in kept:
                continue
            if BRAND.fullmatch(path) or REVIEW.search(path):
                check(version_only(start, end, path), f"Maintainer review required for {path!r}")


def resolve_known(lite, upstream):
    # Git can put all three conflict stages at the *new* name of a renamed file.
    base = run("git", "merge-base", lite, upstream)
    edited = changes(base, lite, "--diff-filter=M") & changes(base, upstream, "--diff-filter=M")
    stages = {}
    for entry in run("git", "ls-files", "-u").splitlines():
        meta, path = entry.split("\t", 1)
        mode, oid, stage = meta.split()
        if mode == "100644" and path in edited and (path == CONFIG or BRAND.fullmatch(path)):
            stages.setdefault(path, {})[stage] = oid
    for path, blobs in stages.items():
        if set(blobs) != {"1", "2", "3"}:
            continue
        if path == CONFIG:
            try:
                original, local, other = (run("git", "cat-file", "blob", blobs[k]) for k in "123")
                old, kept, new = (json.loads(text)["version"] for text in (original, local, other))
            except (ValueError, TypeError, KeyError):
                continue
            if old != kept or not isinstance(new, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", new):
                continue
            before, after = f'"version": "{old}"', f'"version": "{new}"'
            if original.count(before) != 1 or local.count(before) != 1 or original.replace(before, after) != other:
                continue
            Path(path).write_text(local.replace(before, after) + "\n")
            run("git", "add", "--", path)
        else:
            run("git", "restore", "--source=HEAD", "--staged", "--worktree", "--", path)
        print("Resolved", path)


def prepare(pair, branch, expected, recheck):
    lite, upstream = pair
    if run("git", "branch", "--list", branch):
        check(run("git", "rev-parse", f"refs/heads/{branch}") != lite,
              f"Unfinished branch. Inspect {branch} in its original worktree.")
        merge_of(f"refs/heads/{branch}", pair)
        print("Already prepared. Inspect the existing branch", branch)
        return
    check(run("git", "branch", "--show-current") == "" and run("git", "rev-parse", "HEAD") == lite
          and not run("git", "status", "--porcelain")
          and not Path(run("git", "rev-parse", "--git-path", "MERGE_HEAD")).exists(),
          "Use a fresh detached worktree at the printed Lite SHA.")
    run("git", "switch", "-c", branch)
    merge = subprocess.run(["git", "-c", "rerere.enabled=false", "merge", "--no-ff", "--no-commit",
                            "--no-autostash", "--no-overwrite-ignore", upstream], stdout=subprocess.PIPE)
    if merge.returncode == 1 and run("git", "ls-files", "-u"):
        resolve_known(lite, upstream)
        remaining = run("git", "diff", "--name-only", "--diff-filter=U")
        check(not remaining, "Resolve manually in the review worktree\n" + remaining)
    else:
        merge.check_returncode()
    tree = run("git", "write-tree")
    check(not expected or tree == expected, "Prepared tree differs from the clean merge.")
    recheck()
    print("Review the staged merge before committing.", tree)


def merge_tree(lite, upstream, base=None):
    options = ["--merge-base=" + base] if base else []
    plan = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
                           *options, lite, upstream], stdout=subprocess.PIPE)
    if plan.returncode not in (0, 1):
        plan.check_returncode()
    tree, *conflicts = plan.stdout.decode().rstrip("\0").split("\0")
    check(bool(conflicts) == (plan.returncode == 1), "Unexpected merge-tree output")
    return tree, set(conflicts)


def sync(prepare_merge=False, verify=None, auto=False, report=False, recovery=False, *,
         snapshot=None, reviewed_through=None, repair_draft=False):
    recovery = recovery or repair_draft
    auto = auto or recovery
    check(not auto or re.fullmatch("[0-9a-f]{40}", verify or ""), "Expected the reviewed commit SHA")
    pair, recheck = inputs(snapshot, reviewed_through)
    lite, upstream = pair
    print(f"Lite {lite}\nUpstream {upstream}", flush=True)
    if verify:
        verify = run("git", "rev-parse", "--verify", "--end-of-options", verify + "^{commit}")
        merge = merge_of(verify, pair)
    base = run("git", "merge-base", lite, upstream)
    if base == upstream:
        check(not auto, "Nothing to sync")
        recheck()
        print("Already integrated.")
        return
    branch = f"sync/{lite[:12]}-{upstream[:12]}"
    paths = changes(base, upstream)
    print(branch, run("git", "rev-list", "--count", f"{lite}..{upstream}"), "new commits")
    review = {p for p in paths if REVIEW.search(p)} | script_changes(paths, base, upstream, lite)
    if verify:
        landed = changes(lite, verify)
        review.update(p for p in landed if REVIEW.search(p))
        review.update(script_changes(landed, lite, verify))
    for path in sorted((changes(base, lite) & paths) | review):
        print("Review" if REVIEW.search(path) else "Both edited", repr(path))
    tree, conflicts = merge_tree(lite, upstream)
    recheck()
    if conflicts:
        message = "Resolve upstream conflicts\n" + "\n".join(repr(p) for p in sorted(conflicts))
        check(prepare_merge or verify or report, message)
        print(message)
    else:
        print("Clean merge tree", tree)
    if prepare_merge:
        prepare(pair, branch, None if conflicts else tree, recheck)
    if verify:
        if recovery:
            draft = dict.fromkeys(RECOVERY_LIMITS, 0) if repair_draft else None
            reference = check_recovery(base, lite, upstream, merge, verify, paths, tree, set(conflicts), draft)
            recheck()
            if draft is not None:
                check(any(draft[k] > limit for k, limit in RECOVERY_LIMITS.items()),
                      "Within recovery limits. Use the regular review path.")
                print(f"PRIVATE REPAIR DRAFT {verify} application={draft['application']} test={draft['test']}")
                raise SystemExit(3)  # Deliberately never a successful publication check.
            print("Verified recovery candidate", verify, "for independent review")
            return reference
        if auto:
            check(not run("git", "show", "-s",
                          "--format=%(trailers:key=Lite-Recovery,key=Lite-Omit,key=Lite-Resubmission)", merge),
                  "Use the separate recovery review")
        actual = run("git", "rev-parse", merge + "^{tree}")
        preserve = run("git", "show", "-s", "--format=%(trailers:key=Lite-Preserve,valueonly)", merge) == "yes"
        if preserve:
            check_preserved(lite, upstream, merge, paths, tree, set(conflicts))
        else:
            check(conflicts or actual == tree, "Merge differs from the clean merge tree.")
        if merge != verify:
            check_correction(merge, verify, paths & changes(lite, merge))
            print("Review correction", merge, "to", verify)
        if auto:
            check_access(lite, verify)
        if auto and not preserve:
            check(changes(tree, actual) <= set(conflicts), "Edits outside conflicted paths")
            check_auto(base, upstream, lite, merge)
        if snapshot:
            recheck()
        print("Verified parents. Review the resolution and test evidence for tree",
              run("git", "rev-parse", verify + "^{tree}"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", metavar="U", help="check a fixed upstream first-parent commit")
    parser.add_argument("--reviewed-through", metavar="H", help="also require this exact live upstream tip")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--prepare", action="store_true", help="stage a merge in this detached checkout")
    modes.add_argument("--verify", metavar="HEAD", help="check the merge and optional correction against both tips")
    modes.add_argument("--check-auto", metavar="HEAD", help="also reject sensitive or unrelated edits")
    modes.add_argument("--check-recovery", metavar="HEAD", help="validate a separately reviewed repair")
    modes.add_argument("--check-repair-draft", metavar="HEAD", help="diagnose a size-only hold privately (exit 3)")
    modes.add_argument("--check-exclusion", nargs=3, metavar=("OLD", "NEW", "OMIT"),
                       help="check one reviewer-requested exclusion before resubmission")
    modes.add_argument("--report", action="store_true", help="report expected conflicts without failing CI")
    args = parser.parse_args()
    pins = dict(snapshot=args.snapshot, reviewed_through=args.reviewed_through)
    if args.check_exclusion:
        check_exclusion(*args.check_exclusion, **pins)
    else:
        sync(args.prepare, args.verify or args.check_auto or args.check_recovery or args.check_repair_draft,
             args.check_auto is not None, args.report, args.check_recovery is not None,
             repair_draft=args.check_repair_draft is not None, **pins)
