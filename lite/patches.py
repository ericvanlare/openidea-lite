"""Read-only LITE-015 review hints for two locally available commits."""

import argparse
import os
from pathlib import Path
import re
import subprocess
import tomllib


def git(*args):
    try:
        return subprocess.check_output(
            ["git", "--no-lazy-fetch", "--no-replace-objects", *args],
            env={**os.environ, "GIT_ALLOW_PROTOCOL": ""}, stderr=subprocess.PIPE,
        )
    except subprocess.CalledProcessError as error:
        raise SystemExit("Cannot compare these commits locally") from error


def changed(start, end):
    names = git("diff-tree", "-r", "--no-commit-id", "--no-renames", "--no-ext-diff",
                "--no-textconv", "--name-only", "-z", start, end, "--")
    return set(names.split(b"\0")) - {b""}


def report(lite, upstream):
    for rev in (lite, upstream):
        if not re.fullmatch("[0-9a-f]{40}", rev) or git("cat-file", "-t", rev) != b"commit\n":
            raise SystemExit("Expected a full commit ID")
    bases = git("merge-base", "--all", lite, upstream).splitlines()
    if len(bases) != 1:
        raise SystemExit("Expected one common base")
    incoming = changed(bases[0], upstream)
    different = changed(lite, upstream)
    with Path(__file__).with_suffix(".toml").open("rb") as f:
        inventory = tomllib.load(f)
    print(f"Advisory only. Lite {lite}, upstream {upstream}, base {bases[0].decode()}")
    for topic, entry in inventory.items():
        touched = [path for path in entry["paths"] if path.encode() in incoming]
        if touched:
            print(f"\n[{topic}] {entry['reason']}")
            for path in touched:
                state = "different" if path.encode() in different else "same at both tips"
                print(f"  {state}  {path}")
            print(f"  {entry['decision']} See {entry['check']}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lite")
    parser.add_argument("upstream")
    args = parser.parse_args()
    report(args.lite, args.upstream)
