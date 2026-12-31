"""Private Mac release controller. Print a request by default. Apply only a matching detached approval."""
import argparse
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lite import candidate as c, nightly
from lite.nightly import REPO, check, run

CONTROL = c.STORE.parent / "nightly"
NAMESPACE = "openidea-lite-nightly-v1"


def encode(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()


def policy(number):
    c.private_store(CONTROL)
    check(not os.path.lexists(CONTROL / "STOP"), "Nightly promotion paused")
    rules = json.loads((CONTROL / "policy.json").read_bytes())
    check(rules["controller"] == run("git", "rev-parse", "HEAD"), "Unapproved controller")
    check(type(rules["publisher"]) is int and rules["publisher"] > 0, "Expected publisher ID")
    now = time.time()
    check(0 < rules["minimum"] <= number and now < rules["expires"] <= now + c.WEEK,
          "Withdrawn candidate or expired trial")
    return rules


def verify(request, signature):
    result = subprocess.run(["/usr/bin/ssh-keygen", "-Y", "verify", "-f", CONTROL / "allowed_signers",
                             "-I", "reviewer", "-n", NAMESPACE, "-s", signature],
                            input=encode(request), capture_output=True)
    check(result.returncode == 0, "Missing or stale independent approval")


def snapshot(job, stage):
    sha, attempt, number = job["head_sha"], job["run_attempt"], job["run_number"]
    rules = policy(number)
    tip = c.api("commits/lite")["sha"]
    check(sha in run("git", "rev-list", "--first-parent", tip).splitlines(), "Detached release source")
    endpoint = f'actions/runs/{job["id"]}'
    jobs = c.api(f"{endpoint}/attempts/{attempt}/jobs?per_page=100")
    passed = [j["name"] for j in jobs["jobs"] if j["run_attempt"] == attempt and j["conclusion"] == "success"]
    check(jobs["total_count"] == 3 and sorted(passed) == ["build", "plan", "verify"], "Incomplete attempt")
    artifacts = c.api(endpoint + "/artifacts?per_page=100")
    matches = [a for a in artifacts["artifacts"] if a["name"] == f"lite-candidate-{attempt}"]
    check(artifacts["total_count"] <= 100 and len(matches) <= 1, "Ambiguous candidate")
    if stage.exists():
        # Expiry removes the original download. Continue only with the existing verified submission.
        receipt = stage / "artifact.sha256"
        check(not stage.is_symlink() and not receipt.is_symlink() and receipt.is_file(), "Missing artifact receipt")
        digest = receipt.read_text().strip()
        check(not matches or matches[0]["digest"] == digest, "Changed artifact receipt")
    else:
        check(matches and not matches[0]["expired"], "Missing or expired candidate")
        digest = matches[0]["digest"]
    check(re.fullmatch("sha256:[0-9a-f]{64}", digest), "Invalid artifact digest")
    return dict(policy=rules, repo=REPO, workflow=job["path"], event=job["event"], run=job["id"],
                attempt=attempt, number=number, lite=sha, tree=run("git", "rev-parse", sha + "^{tree}"),
                tip=tip, artifact=digest)


def inventory(stage, directory):
    packages = stage / "packages"
    paths = {name: packages / name for name in (c.DMG, c.ZIP, "source.json")}
    if nightly.update_pin():
        paths[nightly.MANIFEST] = packages / nightly.MANIFEST
    sums = directory / "SHA256SUMS"
    sums.write_text("".join(f"{c.sha256(p)}  {name}\n" for name, p in paths.items()))
    paths[sums.name] = sums
    return paths


def describe(paths):
    return {name: dict(size=p.stat().st_size, digest="sha256:" + c.sha256(p)) for name, p in paths.items()}


def release_info(source):
    version = "1.0." + str(source["number"])
    updates = ("Nightly updates install on normal quit. Choose automatic, notify only or manual in Settings."
               if nightly.update_pin() else "Install future Nightlies manually.")
    return dict(tag_name="lite-nightly-" + version, target_commitish=source["lite"], prerelease=True,
                name="OpenIDEA Lite Nightly " + version,
                body="Apple Silicon Mac. Open the DMG and drag OpenIDEA Lite to Applications. "
                     + updates + "\n\nSource: " + source["lite"])


def inspect_release(source, files):
    number = source["number"]
    expected = release_info(source)
    releases = nightly.nightlies()
    current = releases.pop(number, None)
    check(all(n < number and not r["draft"] for n, r in releases.items()), "Pending or newer Nightly")
    prior = releases[max(releases)] if releases else None
    if prior:
        check(prior["immutable"], "Prior Nightly is mutable")
        prior = {key: prior[key] for key in ("id", "tag_name", "target_commitish")}
    refs = c.api("git/matching-refs/tags/" + expected["tag_name"])
    tags = [r["object"] for r in refs if r["ref"] == "refs/tags/" + expected["tag_name"]]
    def integrity(valid, reason):
        if not valid and current and not current["draft"]:
            # A later version must not mask a confirmed public mismatch.
            (CONTROL / "STOP").touch(mode=0o600)
        check(valid, reason)

    uploaded = set()
    if current:
        integrity(current["author"]["id"] == source["policy"]["publisher"]
                  and all(current[k] == value for k, value in expected.items()), "Conflicting release metadata")
        for asset in current["assets"]:
            name = asset["name"]
            integrity(name in files and name not in uploaded and asset["state"] == "uploaded"
                      and all(asset[k] == v for k, v in files[name].items()), "Conflicting release asset")
            uploaded.add(name)
    if current and not current["draft"]:
        integrity(current["immutable"] and uploaded == files.keys() and len(tags) == 1
                  and tags[0]["type"] == "commit" and tags[0]["sha"] == source["lite"], "Published release mismatch")
    else:
        check(not tags, "Tag exists before publication")
    return prior, current, files.keys() - uploaded


def publish(request, paths, authorize):
    source, files = request["source"], request["files"]
    meta = release_info(source)
    cli = ["gh", "release"]
    repo = ["-R", "github.com/" + REPO]
    # A lost response is recoverable on the next invocation. Never repeat a write on a stale read.
    transitions = set()
    for _ in range(len(files) + 3):
        prior, current, missing = inspect_release(source, files)
        check(prior == request["previous"], "Previous release changed")
        if current and not current["draft"]:
            return current["id"]
        check(c.api("immutable-releases")["enabled"] is True, "Enable immutable releases first")
        step = "create" if not current else min(missing) if missing else "publish"
        check(step not in transitions, "Unconfirmed release write. Reconcile the draft.")
        transitions.add(step)
        check(int(run("gh", "api", "--hostname", "github.com", "user", "--jq", ".id"))
              == source["policy"]["publisher"], "Unexpected publisher")
        authorize()
        if not current:
            run(*cli, "create", meta["tag_name"], *repo, "--target", source["lite"], "--draft", "--prerelease",
                "--latest=false", "--title", meta["name"], "--notes", meta["body"])
        elif missing:
            check(describe({step: paths[step]})[step] == files[step], "Package changed during upload")
            run(*cli, "upload", meta["tag_name"], *repo, paths[step])
        else:
            run("gh", "api", "--hostname", "github.com", "-X", "PATCH", f'repos/{REPO}/releases/{current["id"]}',
                "-F", "draft=false", "-F", "prerelease=true", "-f", "make_latest=false")
    raise SystemExit("No confirmed publication. Reconcile the draft.")


def promote(args, stage):
    run_id, sha, attempt = args.run, args.sha, args.attempt
    check(not nightly.update_pin(), "Use the isolated signer and publisher for updater builds")
    request = {"purpose": args.action}
    approved = False

    def guard(job, artifact=None):
        live = snapshot(job, stage)
        check(request.setdefault("source", live) == live, "Release snapshot changed")
        if artifact is not None:
            check(artifact["digest"] == live["artifact"], "Reviewed artifact changed")
        if approved:
            verify(request, args.signature)

    def recheck():
        c.current_run(sha, run_id, attempt, guard)

    recheck()
    source = request["source"]
    with tempfile.TemporaryDirectory(dir=CONTROL) as tmp:
        if args.action == "publish":
            check(re.fullmatch("[0-9a-f]{64}", args.evidence or ""), "Expected independent test evidence digest")
            digest = (stage / "packages.sha256").read_text().strip()
            with redirect_stdout(sys.stderr):
                c.check_packages(stage, sha, run_id, digest, authorize=guard)
            paths = inventory(stage, Path(tmp))
            files = describe(paths)
            prior, _, _ = inspect_release(source, files)
            request.update(previous=prior, evidence=args.evidence, private=digest, files=files,
                           release=release_info(source))
        if not args.signature:
            sys.stdout.buffer.write(encode(request))
            return
        verify(request, args.signature)
        approved = True
        if args.action == "publish":
            release = publish(request, paths, recheck)
            recheck()
            print("Verified immutable Nightly", release)
        else:
            if not stage.exists():
                c.submit(stage.parent, stage, sha, run_id, attempt, authorize=guard,
                         reviewed_artifact=source["artifact"])
            recheck()
            if not (stage / "packages").exists():
                saved = c.saved_source(stage, sha, run_id)
                check(saved["attempt"] == attempt and saved["version"] == f'1.0.{source["number"]}',
                      "Wrong staged attempt. Reconcile the existing submission.")
                c.finish(stage, sha, run_id)
            digest = (stage / "packages.sha256").read_text().strip()
            c.check_packages(stage, sha, run_id, digest, authorize=guard)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["sign", "publish"])
    parser.add_argument("sha")
    parser.add_argument("run", type=int)
    parser.add_argument("attempt", type=int)
    parser.add_argument("--signature", type=Path)
    parser.add_argument("--evidence")
    args = parser.parse_args()
    check(sys.platform == "darwin" and not os.environ.get("CI") and not os.environ.get("GITHUB_ACTIONS"), "Mac only")
    check(re.fullmatch("[0-9a-f]{40}", args.sha) and args.run > 0 and args.attempt > 0, "Expected SHA, run, attempt")
    os.umask(0o077)
    os.chdir(c.ROOT)
    os.environ["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
    os.environ["GIT_NO_REPLACE_OBJECTS"] = "1"
    check(not run("git", "status", "--porcelain"), "Use an isolated clean controller")
    home = c.STORE / args.sha
    for directory in (CONTROL, home):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        c.private_store(directory)
    with c.exclusive(CONTROL / "nightly.lock"), c.exclusive(home / f"{args.run}.lock"):
        promote(args, home / str(args.run))


if __name__ == "__main__":
    main()
