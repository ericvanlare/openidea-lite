"""Check the public heads, or prepare a review branch in a clean detached worktree."""

import argparse
import hashlib
import json
import re
import subprocess
import tomllib
from pathlib import Path

from nightly import CONFIG, REPO, check, run

UPSTREAM = "https://github.com/l0ng-ai/openidea.git"
FORK = f"https://github.com/{REPO}.git"
# Same-path, regular file edits only. Additions, renames and deletions need review.
BRAND = re.compile(
    r"docs/(favicon|logo/(dark|light))\.svg|src/assets/openidea-logo\.svg|"
    r"src-tauri/icons/((32x32|128x128(@2x)?|Square\d+x\d+Logo|StoreLogo|icon)\.png|"
    r"icon\.(icns|ico)|source/openidea(-[a-z]+)*\.svg)"
)
REVIEW = re.compile(
    r"^(\.(github|agents|claude|cargo|gitmodules|gitattributes|npmrc|pnpmfile)|lite/|scripts/|patches/|"
    r"src-tauri/(?!src/|tests/)|src-tauri/src/commands/window\.rs|"
    r"pnpm-workspace|vite\.|mise\.toml)|(^|/)(AGENTS\.md|CLAUDE\.md|package\.json|Cargo\.toml|build\.rs)$|"
    r"trust|sandbox|capabilit|permission|install|update|signing|publish|release[-_./]|auth|credential", re.I
)
# A host application module, not a Cargo build script.
HOST_BUILD = "crates/ide-host/src/ops/build.rs"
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
    HOST_BUILD, "src-tauri/src/commands/window.rs", "crates/ide-host/tests/integration/trust_vcs_sweep.rs",
    "docs/en/plugins/capabilities.mdx", "docs/zh/plugins/capabilities.mdx",
    "src/features/agents/permission.ts", "src/features/agents/permission.test.ts",
    "src/features/run/applicationUpdate.ts", "src/features/run/applicationUpdate.test.ts",
    "src/features/run/composerInstall.ts", "src/features/run/composerInstall.test.tsx",
}
TRUST = "crates/ide-host/src/trust.rs"
LITE = "src/features/lite.ts"


def blob(ref, path):
    return subprocess.check_output(["git", "show", f"{ref}:{path}"])


def regular(ref, path):
    return run("git", "--literal-pathspecs", "ls-tree", ref, "--", path).startswith("100644 blob ")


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


def check_preserved(lite, upstream, merge, incoming, tree, conflicts):
    landed = changes(lite, merge)
    changed = changes(tree, merge)
    kept = incoming - landed
    # Retaining a whole path means identical Git entries, including absence and mode.
    for path in sorted(changed - conflicts - kept):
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
        check(path in incoming and path not in conflicts and regular(merge, path),
              f"Maintainer review required for {path!r}")
        if path in APP_FILES and path not in changed and regular(upstream, path):
            continue
        if path == TRUST and regular(lite, path):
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


def fresh(pair):
    check(heads() == pair, "Stale inputs. Start again from the new heads.")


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
    check(all(p == HOST_BUILD or not REVIEW.search(p) for p in sources), "Sensitive correction")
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
    return sources


def check_auto(base, upstream, lite, merge, corrected=()):
    # Inspect both sides. A conflict resolution must not conceal a sensitive upstream edit.
    landed = changes(lite, merge)
    kept = changes(base, upstream, "--diff-filter=M") - landed
    for start, end, paths in ((base, upstream, changes(base, upstream)), (lite, merge, landed)):
        for path in sorted(paths):
            if (BRAND.fullmatch(path) and path in kept) or (path == HOST_BUILD and path in corrected):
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


def prepare(pair, branch, expected):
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
    fresh(pair)
    print("Review the staged merge before committing.", tree)


def sync(prepare_merge=False, verify=None, auto=False, report=False):
    check(not auto or re.fullmatch("[0-9a-f]{40}", verify or ""), "Expected the reviewed commit SHA")
    pair = lite, upstream = heads()
    print(f"Lite {lite}\nUpstream {upstream}", flush=True)
    for url, rev in zip((FORK, UPSTREAM), pair):
        run("git", "fetch", "--quiet", "--no-recurse-submodules", "--no-tags", "--no-write-fetch-head", url, rev)
    if verify:
        verify = run("git", "rev-parse", "--verify", "--end-of-options", verify + "^{commit}")
        merge = merge_of(verify, pair)
    base = run("git", "merge-base", lite, upstream)
    if base == upstream:
        check(not auto, "Nothing to sync")
        fresh(pair)
        print("Already integrated.")
        return
    branch = f"sync/{lite[:12]}-{upstream[:12]}"
    paths = changes(base, upstream)
    print(branch, run("git", "rev-list", "--count", f"{lite}..{upstream}"), "new commits")
    review = {p for p in paths if REVIEW.search(p)}
    if verify:
        review.update(p for p in changes(lite, verify) if REVIEW.search(p))
    for path in sorted((changes(base, lite) & paths) | review):
        print("Review" if REVIEW.search(path) else "Both edited", repr(path))
    plan = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
                           lite, upstream], stdout=subprocess.PIPE)
    if plan.returncode not in (0, 1):
        plan.check_returncode()
    tree, *conflicts = plan.stdout.decode().rstrip("\0").split("\0")
    check(bool(conflicts) == (plan.returncode == 1), "Unexpected merge-tree output")
    fresh(pair)
    if conflicts:
        message = "Resolve upstream conflicts\n" + "\n".join(repr(p) for p in conflicts)
        check(prepare_merge or verify or report, message)
        print(message)
    else:
        print("Clean merge tree", tree)
    if prepare_merge:
        prepare(pair, branch, None if conflicts else tree)
    if verify:
        actual = run("git", "rev-parse", merge + "^{tree}")
        preserve = run("git", "show", "-s", "--format=%(trailers:key=Lite-Preserve,valueonly)", merge) == "yes"
        if preserve:
            check_preserved(lite, upstream, merge, paths, tree, set(conflicts))
        else:
            check(conflicts or actual == tree, "Merge differs from the clean merge tree.")
        corrected = set()
        if merge != verify:
            corrected = check_correction(merge, verify, paths & changes(lite, merge))
            print("Review correction", merge, "to", verify)
        if auto:
            check_access(lite, verify)
        if auto and not preserve:
            check(changes(tree, actual) <= set(conflicts), "Edits outside conflicted paths")
            check_auto(base, upstream, lite, merge, corrected)
        print("Verified parents. Review the resolution and test evidence for tree",
              run("git", "rev-parse", verify + "^{tree}"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--prepare", action="store_true", help="stage a merge in this detached checkout")
    modes.add_argument("--verify", metavar="HEAD", help="check the merge and optional correction against both tips")
    modes.add_argument("--check-auto", metavar="HEAD", help="also reject sensitive or unrelated edits")
    modes.add_argument("--report", action="store_true", help="report expected conflicts without failing CI")
    args = parser.parse_args()
    sync(args.prepare, args.verify or args.check_auto, args.check_auto is not None, args.report)
