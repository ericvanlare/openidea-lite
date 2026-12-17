"""Check the public heads, or prepare a review branch in a clean detached worktree."""

import argparse
import json
import re
import subprocess
from pathlib import Path

from nightly import CONFIG, REPO, UPSTREAM, candidate, check, run

FORK = f"https://github.com/{REPO}.git"
# Same-path, regular file edits only. Additions, renames and deletions need review.
BRAND = re.compile(
    r"docs/(favicon|logo/(dark|light))\.svg|src/assets/openidea-logo\.svg|"
    r"src-tauri/icons/((32x32|128x128(@2x)?|Square\d+x\d+Logo|StoreLogo|icon)\.png|"
    r"icon\.(icns|ico)|source/openidea(-[a-z]+)*\.svg)"
)
REVIEW = re.compile(
    r"^(\.github/|lite/|scripts/|src-tauri/|\.cargo/)|"
    r"trust|sandbox|capabilit|permission|install|update|signing|publish", re.I
)


def heads():
    def tip(url, name):
        return run("git", "ls-remote", "--exit-code", url, f"refs/heads/{name}").split()[0]

    return tip(FORK, "lite"), tip(UPSTREAM, "main")


def fresh(pair):
    check(heads() == pair, "Stale inputs. Start again from the new heads.")


def changes(start, end, *flags):
    return set(run("git", "diff", "--no-renames", "--name-only", *flags, start, end).splitlines())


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
        check(run("git", "show", "-s", "--format=%P", f"refs/heads/{branch}").split() == list(pair),
              f"Unfinished or unexpected branch. Inspect {branch} in its original worktree.")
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
    check(not expected or tree == expected, "Prepared tree differs from the nightly plan.")
    fresh(pair)
    print("Review the staged merge and run the relevant tests before committing.", tree)


def sync(prepare_merge=False, verify=None):
    pair = lite, upstream = heads()
    print(f"Lite {lite}\nUpstream {upstream}", flush=True)
    for url, rev in zip((FORK, UPSTREAM), pair):
        run("git", "fetch", "--quiet", "--no-recurse-submodules", "--no-tags", "--no-write-fetch-head", url, rev)
    if verify:
        verify = run("git", "rev-parse", "--verify", "--end-of-options", verify + "^{commit}")
        parents = run("git", "show", "-s", "--format=%P", verify)
        check(parents.split() == list(pair), "Stale or unexpected merge parents. Replan before landing.")
    base = run("git", "merge-base", lite, upstream)
    if base == upstream:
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
        print("Review" if REVIEW.search(path) else "Both edited", path)
    tree = None
    try:
        tree = candidate(lite, upstream)
        print("Clean nightly tree", tree)
    except SystemExit as error:
        if not (prepare_merge or verify):
            raise
        print(error)
    finally:
        fresh(pair)
    if prepare_merge:
        prepare(pair, branch, tree)
    if verify:
        actual = run("git", "rev-parse", "--verify", "--end-of-options", verify + "^{tree}")
        check(not tree or actual == tree, "Merge differs from the clean nightly tree.")
        print("Verified parents. Review the resolution and test evidence for tree", actual)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--prepare", action="store_true", help="stage a merge in this detached checkout")
    modes.add_argument("--verify", metavar="MERGE", help="check the merge against both current remote tips")
    args = parser.parse_args()
    sync(args.prepare, args.verify)
