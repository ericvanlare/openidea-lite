"""Fork-only nightly verification. Run from the repository root."""

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

REPO = "ericvanlare/openidea-lite"
RELEASES = f"https://github.com/{REPO}/releases"
FEED = f"{RELEASES}/latest/download/latest.json"
CONFIG = "src-tauri/tauri.conf.json"
KEY = Path("lite/updater.pub")
NIGHTLY_KEY = Path(__file__).with_name("nightly.pub")
MANIFEST = "latest.json"
TARGET = "darwin-aarch64"
ARCHIVE = "OpenIDEA-Lite.app.tar.gz"
ZIP = "OpenIDEA-Lite.zip"
PREFIX = "lite-stable-"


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


def nightly_key():
    if not NIGHTLY_KEY.exists():
        return None
    encoded = NIGHTLY_KEY.read_text().strip()
    raw = public_key(encoded)
    stock = json.loads((NIGHTLY_KEY.parents[1] / CONFIG).read_text())["plugins"]["updater"]["pubkey"]
    check(raw[10:] != public_key(stock)[10:], "Refusing stock key for Nightly")
    stable = NIGHTLY_KEY.with_name(KEY.name)
    if stable.exists():
        check(raw[10:] != public_key(stable.read_text().strip())[10:], "Separate updater keys required")
    return encoded


def update_pin():
    key = nightly_key()
    return {"nightly_key_sha256": sha(public_key(key))} if key else {}


def offer(version, signature):
    check(re.fullmatch(r"1[.]0[.][1-9][0-9]*", version), "Invalid Nightly version")
    url = f"{RELEASES}/download/lite-nightly-{version}/{ZIP}"
    return json.dumps(dict(version=version, platforms={TARGET: dict(url=url, signature=signature)})) + "\n"


def update_manifest(folder, version, *, secret=None):
    """Only the isolated signer may supply a key. The publisher verifies the same stapled ZIP."""
    key = nightly_key()
    check(key, "No pinned Nightly key")
    archive, manifest = folder / ZIP, folder / MANIFEST
    comment = f"version:{version}\tchannel:nightly\ttarget:{TARGET}"
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "signature"
        if secret is not None:
            run("minisign", "-S", "-W", "-s", secret, "-m", archive, "-x", path, "-t", comment,
                "-c", "OpenIDEA Lite Nightly")
            with manifest.open("x") as out:
                out.write(offer(version, base64.b64encode(path.read_bytes()).decode()))
        raw = manifest.read_bytes()
        signature = json.loads(raw)["platforms"][TARGET]["signature"]
        check(raw == offer(version, signature).encode(), "Unexpected Nightly manifest")
        sig = base64.b64decode(signature, validate=True)
        check(len(sig.splitlines()) == 4 and sig.decode().splitlines()[2] == "trusted comment: " + comment,
              "Unexpected signed Nightly fields")
        path.write_bytes(sig)
        run("minisign", "-Vm", archive, "-P", base64.b64encode(public_key(key)).decode(), "-x", path)


def version():
    return "1.0." + str(int(os.environ["GITHUB_RUN_NUMBER"]))


def source(tree):
    return dict(lite=os.environ["GITHUB_SHA"], tree=tree, version=version(),
                key_sha256=sha(public_key(KEY.read_text().strip())) if KEY.exists() else None, **update_pin())


def previous():
    releases = json.loads(run("gh", "release", "list", "-R", REPO, "--exclude-drafts", "--exclude-pre-releases",
                              "--limit", "100", "--json", "tagName,isLatest"))
    if not releases:
        return None
    tag = next((r["tagName"] for r in releases if r["isLatest"]), "")
    check(re.fullmatch(r"lite-stable-1\.0\.\d+", tag), "Latest must be a Lite release")
    record = json.loads(run("gh", "release", "download", tag, "-R", REPO, "-p", "source.json", "-O", "-"))
    check(PREFIX + record["version"] == tag and record["key_sha256"], "Invalid published source record")
    return record


NIGHTLY = "lite-nightly-1.0."


def nightlies():
    pages = json.loads(run("gh", "api", "--hostname", "github.com", "--paginate", "--slurp",
                           f"repos/{REPO}/releases?per_page=100"))
    releases = {}
    for page in pages:
        for item in page:
            tag = item["tag_name"]
            if not tag.startswith("lite-nightly-"):
                continue
            number = tag.removeprefix(NIGHTLY)
            check(re.fullmatch("[1-9][0-9]*", number) and item["prerelease"], "Unexpected Nightly release")
            check(int(number) not in releases, "Ambiguous Nightly release")
            releases[int(number)] = item
    return releases


def previous_nightly():
    published = {n: r for n, r in nightlies().items() if not r["draft"]}
    if not published:
        return None
    latest = published[max(published)]
    record = json.loads(run("gh", "release", "download", latest["tag_name"], "-R", REPO,
                            "-p", "source.json", "-O", "-"))
    check(latest["immutable"] and latest["tag_name"] == "lite-nightly-" + record["version"]
          and latest["target_commitish"] == record["lite"], "Unexpected Nightly source")
    return record


def should_build(new, old, force=False):
    if not old:
        return True
    check(new["key_sha256"] == old.get("key_sha256"), "Updater key changed. Plan a manual migration.")
    check(new.get("nightly_key_sha256") == old.get("nightly_key_sha256"), "Nightly key changed. Review migration.")
    if not force and all(new[k] == old[k] for k in ("lite", "tree")):
        return False
    check(int(new["version"].split(".")[2]) > int(old["version"].split(".")[2]), "Stale workflow version")
    return True


def check_head():
    check(run("gh", "api", f"repos/{REPO}/commits/lite", "--jq", ".sha") == os.environ["GITHUB_SHA"],
          "Lite moved. Start a new run.")


def plan():
    check_head()
    lite = os.environ["GITHUB_SHA"]
    check(run("git", "rev-parse", "HEAD") == lite, "Unexpected Lite checkout")
    tree = run("git", "rev-parse", "HEAD^{tree}")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"Lite `{lite}`", file=summary)
        record = source(tree)
        check(os.environ["PUBLISH"] == "false", "Publishing is disabled")
        force = os.environ["FORCE"] == "true"
        build = should_build(record, previous(), force) and should_build(record, previous_nightly(), force)
        print(f"\nTree `{tree}` · " + (version() if build else "already shipped"), file=summary)
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"tree={tree}\nbuild={str(build).lower()}", file=out)


def prepare():
    check(os.environ["PUBLISH"] == "false", "Publishing is disabled")
    config = overlay(None)
    subprocess.run(["node", "scripts/release-prepare.ts", version()], check=True)
    Path("target").mkdir(exist_ok=True)
    Path("target/lite.json").write_text(json.dumps(config))


def build():
    from privacy import remap

    env = os.environ.copy()
    features = []
    if key := nightly_key():
        env.update(OPENIDEA_LITE_NIGHTLY_KEY=key, VITE_LITE_UPDATES="1", VITE_LITE_NIGHTLY="1")
        features = ["--features", "lite-updates"]
    remap(env, Path.cwd())
    subprocess.run(["pnpm", "exec", "tauri", "build", *features, "--ci", "--no-bundle", "--target", "aarch64-apple-darwin",
                    "--config", str(Path("target/lite.json").resolve()), "--", "--locked"], env=env, check=True)


def verify_signature(archive, signature, key, expected):
    sig = base64.b64decode(signature, validate=True)
    path = archive.with_suffix(".minisig")
    path.write_bytes(sig)
    run("minisign", "-Vm", archive, "-P", base64.b64encode(public_key(key)).decode(), "-x", path)
    path.unlink()
    comment = sig.decode().splitlines()[2].removeprefix("trusted comment: ")
    versions = [f for f in comment.split("\t") if f.startswith("version:")]
    check(versions == ["version:" + expected], "Missing or wrong signed version")


if __name__ == "__main__":
    check(os.environ.get("GITHUB_REPOSITORY") == REPO and os.environ.get("GITHUB_REF") == "refs/heads/lite",
          "Only run the nightly workflow on the fork's lite branch")
    {"plan": plan, "prepare": prepare, "build": build}[sys.argv[1]]()
