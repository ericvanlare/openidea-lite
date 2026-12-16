"""Fork-only nightly preparation and promotion. Run from the repository root."""

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

REPO = "ericvanlare/openidea-lite"
UPSTREAM = "https://github.com/l0ng-ai/openidea.git"
RELEASES = f"https://github.com/{REPO}/releases"
FEED = f"{RELEASES}/latest/download/latest.json"
CONFIG = "src-tauri/tauri.conf.json"
KEY = Path("lite/updater.pub")
ARCHIVE = "OpenIDEA-Lite.app.tar.gz"
ZIP = "OpenIDEA-Lite.zip"
OUT = Path("target/lite-release")
PREFIX = "lite-nightly-"


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def check(ok, message):
    if not ok:
        raise SystemExit(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def public_key(encoded):
    _, line = base64.b64decode(encoded, validate=True).splitlines()
    raw = base64.b64decode(line, validate=True)
    check(len(raw) == 42 and raw[:2] == b"Ed", "Invalid updater key")
    return raw


def overlay(key):
    stock = json.loads(Path(CONFIG).read_text())["plugins"]["updater"]
    check(stock["endpoints"] == [], "Local updater must be disabled")
    if not key:
        return {}
    check(public_key(key)[10:] != public_key(stock["pubkey"])[10:], "Refusing the stock updater key")
    return {"bundle": {"createUpdaterArtifacts": True}, "plugins": {"updater": {
        "pubkey": key, "endpoints": [FEED], "requireSignedVersion": True,
    }}}


def candidate(lite, upstream):
    merge = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages",
                            lite, upstream], text=True, stdout=subprocess.PIPE)
    if merge.returncode == 1:
        paths = merge.stdout.splitlines()[1:]
        raise SystemExit("Resolve upstream conflicts on lite first\n" + "\n".join(f"    {p}" for p in paths))
    merge.check_returncode()
    tree = merge.stdout.strip()
    changed = run("git", "diff", "--name-only", lite, tree, "--", "lite/", "src-tauri/icons/",
                  "src-tauri/cli/", "src-tauri/*.plist", "src-tauri/tauri.macos.conf.json",
                  ".github/workflows/lite-nightly.yml")
    check(not changed, f"Review packaging changes on lite first\n{changed}")

    def config(ref):
        data = json.loads(run("git", "show", f"{ref}:{CONFIG}"))
        del data["version"]
        return data

    check(config(lite) == config(tree), "Review tauri.conf.json changes on lite first")
    return tree


def version():
    return "1.0." + str(int(os.environ["GITHUB_RUN_NUMBER"]))


def source(tree, upstream):
    return dict(lite=os.environ["GITHUB_SHA"], upstream=upstream, tree=tree, version=version(),
                key_sha256=sha(public_key(KEY.read_text().strip())) if KEY.exists() else None)


def previous():
    releases = json.loads(run("gh", "release", "list", "-R", REPO, "--exclude-drafts", "--exclude-pre-releases",
                              "--limit", "100", "--json", "tagName,isLatest"))
    if not releases:
        return None
    tag = next((r["tagName"] for r in releases if r["isLatest"]), "")
    check(re.fullmatch(r"lite-nightly-1\.0\.\d+", tag), "Latest must be a Lite release")
    record = json.loads(run("gh", "release", "download", tag, "-R", REPO, "-p", "source.json", "-O", "-"))
    check(PREFIX + record["version"] == tag and record["key_sha256"], "Invalid published source record")
    return record


def should_build(new, old, force=False):
    if not old:
        return True
    check(new["key_sha256"] == old["key_sha256"], "Updater key changed. Plan a manual migration.")
    if not force and all(new[k] == old[k] for k in ("lite", "upstream", "tree")):
        return False
    check(int(new["version"].split(".")[2]) > int(old["version"].split(".")[2]), "Stale workflow version")
    return True


def check_head():
    check(run("gh", "api", f"repos/{REPO}/commits/lite", "--jq", ".sha") == os.environ["GITHUB_SHA"],
          "Lite moved. Start a new run.")


def plan():
    check_head()
    run("git", "fetch", "--no-tags", UPSTREAM, "refs/heads/main")
    upstream = run("git", "rev-parse", "FETCH_HEAD")
    lite = os.environ["GITHUB_SHA"]
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"Lite `{lite}` + upstream `{upstream}`", file=summary)
        try:
            tree = candidate(lite, upstream)
        except SystemExit as error:
            print(f"\n{error}", file=summary)
            raise
        record = source(tree, upstream)
        check(os.environ["PUBLISH"] != "true" or record["key_sha256"], "Commit lite/updater.pub first")
        build = should_build(record, previous(), os.environ["FORCE"] == "true")
        print(f"\nTree `{tree}` · " + (version() if build else "already shipped"), file=summary)
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"upstream={upstream}\ntree={tree}\nbuild={str(build).lower()}", file=out)


def prepare():
    key = KEY.read_text().strip() if os.environ["PUBLISH"] == "true" else None
    config = overlay(key)
    subprocess.run(["node", "scripts/release-prepare.ts", version()], check=True)
    Path("target").mkdir(exist_ok=True)
    Path("target/lite.json").write_text(json.dumps(config))


def verify_signature(archive, signature, key, expected):
    sig = base64.b64decode(signature, validate=True)
    path = archive.with_suffix(".minisig")
    path.write_bytes(sig)
    run("minisign", "-Vm", archive, "-P", base64.b64encode(public_key(key)).decode(), "-x", path)
    path.unlink()
    comment = sig.decode().splitlines()[2].removeprefix("trusted comment: ")
    versions = [f for f in comment.split("\t") if f.startswith("version:")]
    check(versions == ["version:" + expected], "Missing or wrong signed version")


def manifest(ver, signature):
    url = f"{RELEASES}/download/{PREFIX}{ver}/{ARCHIVE}"
    return {"version": ver, "notes": f"OpenIDEA Lite nightly {ver}",
            "platforms": {"darwin-aarch64": {"url": url, "signature": signature}}}


def publish():
    check(os.environ["PUBLISH"] == "true", "Publishing is disabled")
    record = source(os.environ["TREE"], os.environ["UPSTREAM"])
    tag = PREFIX + version()
    signature = (OUT / (ARCHIVE + ".sig")).read_text().strip()
    verify_signature(OUT / ARCHIVE, signature, KEY.read_text().strip(), version())
    (OUT / "latest.json").write_text(json.dumps(manifest(version(), signature)) + "\n")
    (OUT / "source.json").write_text(json.dumps(record) + "\n")
    assets = [OUT / name for name in (ZIP, ARCHIVE, ARCHIVE + ".sig", "latest.json", "source.json")]
    hashes = {a.name: sha(a.read_bytes()) for a in assets}
    sums = OUT / "SHA256SUMS"
    sums.write_text("".join(f"{digest}  {name}\n" for name, digest in hashes.items()))
    hashes[sums.name] = sha(sums.read_bytes())
    check_head()
    should_build(record, previous(), force=True)
    check(not run("git", "ls-remote", f"https://github.com/{REPO}.git", f"refs/tags/{tag}"), "Tag already exists")
    api = f"repos/{REPO}/releases"
    draft = json.loads(run("gh", "api", api, "-F", "draft=true", "-f", f"tag_name={tag}",
                           "-f", f"target_commitish={record['lite']}", "-f", f"name=OpenIDEA Lite {version()}",
                           "-f", f"body=Apple Silicon macOS · Lite {record['lite']} · upstream {record['upstream']}"))
    url = f"{api}/{draft['id']}"
    run("gh", "release", "upload", tag, "-R", REPO, *assets, sums)
    staged = json.loads(run("gh", "api", url))
    check(staged["draft"] and staged["tag_name"] == tag and staged["target_commitish"] == record["lite"]
          and {a["name"]: a["digest"] for a in staged["assets"]} == {k: f"sha256:{v}" for k, v in hashes.items()},
          "Draft does not match the verified artifacts")
    should_build(record, previous(), force=True)
    check_head()
    run("gh", "api", url, "--method", "PATCH", "-F", "draft=false", "-f", "make_latest=true")
    return f"{RELEASES}/tag/{tag}"


if __name__ == "__main__":
    check(os.environ.get("GITHUB_REPOSITORY") == REPO and os.environ.get("GITHUB_REF") == "refs/heads/lite",
          "Only run the nightly workflow on the fork's lite branch")
    result = {"plan": plan, "prepare": prepare, "publish": publish}[sys.argv[1]]()
    if result:
        print(result)
