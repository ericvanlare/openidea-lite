"""Private Lite candidates. Run python3 -I -B lite/candidate.py from a reviewed checkout."""

import argparse
import base64
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
import zipfile
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from lite import nightly, privacy
from lite.nightly import REPO, check, run
from lite.package_macos import APP, inspect_app, make_image, make_zip, mounted, preview_cask, sha256, verify_layout

WORKFLOW = ".github/workflows/lite-nightly.yml"
STORE = Path.home() / "Library/Application Support/OpenIDEA Lite Release.noindex/candidates"
LIMIT = 768 * 1024 * 1024
WEEK = 7 * 86400
DMG = "OpenIDEA-Lite.dmg"
ZIP = "OpenIDEA-Lite.zip"


def openssl(*args):
    tool = Path(run("brew", "--prefix", "openssl@3")) / "bin/openssl" if sys.platform == "darwin" else "openssl"
    return subprocess.check_output([tool, *args], stderr=subprocess.PIPE if args[0] == "req" else None)


def api(path):
    return json.loads(run("gh", "api", "--hostname", "github.com", f"repos/{REPO}/{path}"))


@contextmanager
def exclusive(path):
    with path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Candidate operation already running.") from None
        yield


def recipient(home, days):
    private_store(home)
    with exclusive(home / "recipient.lock"):
        return transfer_certificate(home, days)


def transfer_certificate(home, days):
    key, cert = home / "transfer.key", home / "recipient.pem"
    if not key.exists() and not cert.exists():
        openssl("req", "-x509", "-newkey", "rsa:3072", "-noenc", "-keyout", key, "-out", cert,
                "-subj", "/CN=Lite candidate", "-days", str(days))
    check(key.is_file() and cert.is_file(), "Incomplete transfer pair")
    openssl("x509", "-in", cert, "-noout", "-checkend", "0")
    check(openssl("x509", "-in", cert, "-pubkey", "-noout") == openssl("pkey", "-in", key, "-pubout"),
          "Transfer key mismatch")
    return base64.b64encode(openssl("x509", "-in", cert, "-outform", "DER")).decode()


def request(home, sha):
    check(api("commits/lite")["sha"] == sha, "Review the current lite commit before dispatch")
    public = recipient(home, 7)
    subprocess.run(["gh", "workflow", "run", Path(WORKFLOW).name, "-R", "github.com/" + REPO, "--ref", "lite",
                    "-f", "force=true",
                    "-f", "candidate_recipient=" + public], check=True)


def record(sha, tree, number, attempt, run_id, binary):
    return dict(lite=sha, tree=tree, version=f"1.0.{number}", attempt=attempt, run_id=run_id,
                binary_sha256=sha256(binary), **nightly.update_pin())


def seal(binary, output):
    env = os.environ
    check(env["PUBLISH"] == "false" and env["GITHUB_EVENT_NAME"] in ("workflow_dispatch", "schedule")
          and env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_REF"] == "refs/heads/lite", "Wrong candidate mode")
    public = env["RECIPIENT"]
    valid_through = None
    if env["GITHUB_EVENT_NAME"] == "schedule":
        # The original seven-day pilot cannot silently become a rotating enrollment.
        ongoing = public.startswith("ongoing-v1:")
        deadline, _, public = public.removeprefix("ongoing-v1:").partition(":")
        now = int(time.time())
        check(public and re.fullmatch(r"[1-9][0-9]{9}", deadline) and int(deadline) <= now + (365 * 86400 if ongoing else WEEK),
              "Invalid scheduled retention deadline")
        if now >= int(deadline):
            print("Scheduled retention expired. Verification only.")
            return False
        if ongoing:
            valid_through = int(deadline) + 3 * 86400  # Include the entire artifact retention window.
    output.mkdir()
    cert = output / "recipient.pem"
    cert.write_text(ssl.DER_cert_to_PEM_cert(base64.b64decode(public, validate=True)))
    if valid_through is None:
        openssl("x509", "-in", cert, "-noout", "-checkend", "0")
    else:
        end = openssl("x509", "-in", cert, "-enddate", "-noout").decode().strip()
        check(ssl.cert_time_to_seconds(end.removeprefix("notAfter=")) > valid_through,
              "Insufficient certificate lifetime")
    openssl("cms", "-encrypt", "-binary", "-aes-256-gcm", "-in", binary, "-outform", "DER",
            "-out", output / "openidea.cms", "-recip", cert, "-keyopt", "rsa_padding_mode:oaep",
            "-keyopt", "rsa_oaep_md:sha256")
    source = record(env["GITHUB_SHA"], env["OPENIDEA_BUILD"], int(env["GITHUB_RUN_NUMBER"]),
                    int(env["GITHUB_RUN_ATTEMPT"]), int(env["GITHUB_RUN_ID"]), binary)
    if valid_through is not None:
        source["handoff_sha256"] = nightly.sha(env["RECIPIENT"].encode("ascii"))
    (output / "source.json").write_text(json.dumps(source) + "\n")
    return True


def current_run(sha, run_id, attempt, authorize=None):
    endpoint = f"actions/runs/{run_id}"
    job = api(endpoint)
    check(job["id"] == run_id and job["status"] == "completed"
          and job["repository"]["full_name"] == job["head_repository"]["full_name"] == REPO
          and job["path"] == WORKFLOW and job["event"] in ("workflow_dispatch", "schedule") and job["conclusion"] == "success"
          and job["head_branch"] == "lite" and job["head_sha"] == sha, "Unexpected candidate run")
    check(job["run_attempt"] == attempt, "Run attempt changed since review")
    if authorize is None:
        check(api("commits/lite")["sha"] == sha, "Lite moved since review")
    else:
        authorize(job)
    return job


def download(home, work, sha, run_id, attempt, *, authorize=None, ongoing_until=None):
    job = current_run(sha, run_id, attempt, authorize)
    endpoint = f"actions/runs/{run_id}"
    if job["event"] == "schedule":
        home = STORE / "scheduled"
    private_store(home)
    matches = [a for a in api(endpoint + "/artifacts?per_page=100")["artifacts"]
               if a["name"] == f"lite-candidate-{attempt}"]
    check(len(matches) == 1 and not matches[0]["expired"] and matches[0]["size_in_bytes"] <= LIMIT,
          "Expected one unexpired candidate from the current attempt")
    artifact = matches[0]
    if authorize:
        authorize(job, artifact)
    archive = work / "candidate.zip"
    with archive.open("xb") as f:
        subprocess.run(["gh", "api", "--hostname", "github.com",
                        f"repos/{REPO}/actions/artifacts/{int(artifact['id'])}/zip"], stdout=f, check=True)
    check(artifact["digest"] == "sha256:" + sha256(archive), "GitHub artifact digest mismatch")
    # Never extract a supplied path, app, script, plist or signing policy.
    with zipfile.ZipFile(archive) as z:
        check(sorted(z.namelist()) == ["openidea.cms", "source.json"]
              and z.getinfo("source.json").file_size < 2048 and z.getinfo("openidea.cms").file_size <= LIMIT,
              "Unexpected candidate contents")
        source = json.loads(z.read("source.json"))
        # This binds the encrypted artifact to the approved enrollment. Keep it out of public package metadata.
        if ongoing_until is not None:
            der = ssl.PEM_cert_to_DER_cert((home / "recipient.pem").read_text())
            recipient = f"ongoing-v1:{ongoing_until}:" + base64.b64encode(der).decode()
            check(job["event"] == "schedule" and source.pop("handoff_sha256", None) == nightly.sha(recipient.encode()),
                  "Wrong scheduled enrollment")
        else:
            check("handoff_sha256" not in source, "Unexpected ongoing enrollment")
        with z.open("openidea.cms") as src, (work / "sealed").open("xb") as dst:
            shutil.copyfileobj(src, dst)
    binary = work / "openidea"
    openssl("cms", "-decrypt", "-binary", "-inform", "DER", "-in", work / "sealed",
            "-recip", home / "recipient.pem", "-inkey", home / "transfer.key", "-out", binary)
    expected = record(sha, run("git", "rev-parse", sha + "^{tree}"), job["run_number"], attempt, run_id, binary)
    check(source == expected, "Candidate revision, tree, version or binary digest mismatch")
    # Little-endian 64-bit Mach-O, ARM64 CPU, MH_EXECUTE.
    with binary.open("rb") as f:
        header = f.read(16)
    check(header[:8] == bytes.fromhex("cffaedfe0c000001") and header[12:] == bytes.fromhex("02000000"),
          "Expected thin Apple Silicon executable")
    privacy.scan(binary)
    return expected


def asset(sha, name):
    return subprocess.check_output(["git", "cat-file", "blob", f"{sha}:src-tauri/{name}"])


def assemble(binary, app, version, sha):
    # Only the executable comes from Actions. No dependency install, bundle hooks or app launch.
    contents = app / "Contents"
    resources = contents / "Resources"
    (resources / "bin").mkdir(parents=True)
    (contents / "MacOS").mkdir()
    binary.rename(contents / "MacOS/openidea")
    (contents / "MacOS/openidea").chmod(0o755)
    (resources / "icon.icns").write_bytes(asset(sha, "icons/icon.icns"))
    (resources / "bin/openidea").write_bytes(asset(sha, "cli/openidea"))
    (resources / "bin/openidea").chmod(0o755)
    config = json.loads(asset(sha, "tauri.conf.json"))
    types = json.loads(asset(sha, "tauri.macos.conf.json"))["bundle"]["fileAssociations"]
    docs = [dict(CFBundleTypeName=t["name"], CFBundleTypeRole=t["role"], LSHandlerRank=t["rank"],
                 **({"LSItemContentTypes": t["contentTypes"]} if "contentTypes" in t else
                    {"CFBundleTypeExtensions": t["ext"]})) for t in types]
    info = plistlib.loads(asset(sha, "Info.plist"))
    info.update(CFBundleName=APP[:-4], CFBundleDisplayName=APP[:-4], CFBundleIdentifier="local.openidea.lite",
                CFBundleExecutable="openidea", CFBundleIconFile="icon.icns", CFBundlePackageType="APPL",
                CFBundleShortVersionString=version, CFBundleVersion=version, CFBundleDocumentTypes=docs,
                CFBundleDevelopmentRegion="English", CFBundleInfoDictionaryVersion="6.0",
                NSHighResolutionCapable=True, LSRequiresCarbon=True, CSResourcesFileMapped=True,
                LSApplicationCategoryType="public.app-category.developer-tools",
                NSHumanReadableCopyright=config["bundle"]["copyright"],
                LSMinimumSystemVersion=config["bundle"]["macOS"]["minimumSystemVersion"])
    if nightly.nightly_key():
        info["OpenIDEALiteDistribution"] = "direct-nightly"
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))


def signed(path):
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", path)
    details = subprocess.check_output(["/usr/bin/codesign", "-dv", "--verbose=4", path],
                                      stderr=subprocess.STDOUT, text=True).splitlines()
    check("TeamIdentifier=" + os.environ["LITE_TEAM_ID"] in details
          and any(line.startswith("Authority=Developer ID Application:") for line in details)
          and any(line.startswith("Timestamp=") for line in details), "Wrong signing identity or missing timestamp")
    return next(line.split("=")[1] for line in details if line.startswith("CDHash="))


def notary(*args):
    tool = run("/usr/bin/xcrun", "--find", "notarytool")
    prefix = ["/usr/bin/arch", "-x86_64"] if os.environ.get("LITE_NOTARY_ROSETTA") == "1" else []
    cmd = [*prefix, tool, *args, "--keychain-profile", os.environ["LITE_NOTARY_PROFILE"],
           "--keychain", Path.home() / "Library/Keychains/login.keychain-db", "-f", "json"]
    # Errors can include private multipart upload data. Never forward the tool's output.
    result = subprocess.run(cmd, capture_output=True)
    if args[0] == "submit" and result.returncode > 0 and b"abortedUpload" in result.stderr and any(
            reason in result.stderr for reason in (b"Connection reset by peer", b"timed out")):
        raise ConnectionError("Transfer aborted")
    check(result.returncode == 0, f"Apple {args[0]} failed ({result.returncode}). Check submission history.")
    try:
        return json.loads(result.stdout)
    except ValueError:
        raise SystemExit("Unrecognized Apple response. Check submission history.") from None


def transfer(stage):
    intent = stage / "native-pending"
    check(not intent.exists() and not intent.is_symlink(), "Unconfirmed native upload. Reconcile Apple history.")
    reservation = stage / "api-reservation.json"
    check(not os.path.lexists(stage / "api-pending") and not os.path.lexists(reservation),
          "Existing API request. Check Apple history.")
    if os.environ.get("LITE_NOTARY_API") == "1":
        from lite import notary_api
        try:
            return notary_api.send(stage / DMG, STORE.parent / "notary-api", reservation, notary)
        except ImportError:
            raise SystemExit("Install the optional Notary API dependencies in the signer environment.") from None
        except Exception:
            # SDK exceptions can include private upload details.
            raise SystemExit("Notary API transfer failed. Check local configuration and Apple history.") from None
    intent.touch(exist_ok=False)
    for route in ("--no-s3-acceleration", "--s3-acceleration"):
        try:
            result = notary("submit", stage / DMG, "--no-wait", "--no-progress", route)
            break
        except ConnectionError:
            if route == "--s3-acceleration":
                intent.unlink()
                raise SystemExit("Both Apple uploads aborted. Signed DMG preserved.") from None
            print("Upload aborted. Retrying the same DMG with S3 acceleration.", flush=True)
            time.sleep(10)
    check(result.get("id") and result.get("message") in ("Successfully uploaded file", "Successfully uploaded file."),
          "Upload unconfirmed. Check submission history before retrying.")
    return result["id"]


def upload(stage):
    receipt = stage / "submission.json"
    with (stage / "source.json").open("rb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Upload already running.") from None
        check(not receipt.exists() and not receipt.is_symlink(), "Receipt already saved. Use finish.")
        sid = transfer(stage)
        with tempfile.NamedTemporaryFile(mode="w", dir=stage) as f:
            json.dump({"id": sid}, f)
            f.flush()
            os.fsync(f.fileno())
            os.link(f.name, receipt)  # Expose the complete receipt without overwriting another.
        print("Apple upload confirmed. Use finish with the same commit and run to resume.", flush=True)


def saved_source(stage, sha, run_id):
    proof = stage / "verified.json"
    names = (stage, proof, stage / APP, stage / DMG, stage / "source.json")
    check(not any(p.is_symlink() for p in names) and proof.is_file(), "Missing or unsafe signing record")
    source = json.loads((stage / "source.json").read_bytes())
    check(source["lite"] == sha and source["run_id"] == run_id and
          source["tree"] == run("git", "rev-parse", sha + "^{tree}"), "Wrong saved candidate")
    check(json.loads(proof.read_bytes()) == dict(source=source, app=signed(stage / APP), dmg=sha256(stage / DMG)),
          "Signed candidate changed")
    return source


def retry(stage, sha, run_id):
    app, dmg = stage / APP, stage / DMG
    source = saved_source(stage, sha, run_id)
    current_run(sha, run_id, source["attempt"])
    signed(dmg)
    expected = inspect_app(app)
    check(expected[0] == source["version"], "Candidate version mismatch")
    with mounted(dmg) as volume:
        verify_layout(volume, expected, disk=True)
    upload(stage)


def submit(home, stage, sha, run_id, attempt, *, authorize=None, reviewed_artifact=None, ongoing_until=None):
    identity = os.environ["LITE_SIGN_IDENTITY"]
    check(re.fullmatch("[0-9A-Fa-f]{40}", identity), "Expected Developer ID certificate fingerprint")
    check(not stage.exists(), "Submission already staged. Inspect it before retrying or use finish")
    sign = ["/usr/bin/codesign", "--force", "--sign", identity, "--timestamp"]
    with tempfile.TemporaryDirectory(dir=home, suffix=".noindex") as tmp:
        work = Path(tmp)
        source = download(home, work, sha, run_id, attempt, authorize=authorize, ongoing_until=ongoing_until)
        ready = work / "ready"
        ready.mkdir()
        app, dmg = ready / APP, ready / DMG
        # Normal bundle permissions inside private staging directories.
        os.umask(0o022)
        assemble(work / "openidea", app, source["version"], sha)
        entitlements = work / "Entitlements.plist"
        entitlements.write_bytes(asset(sha, "Entitlements.plist"))
        current_run(sha, run_id, attempt, authorize)
        run(*sign, "--options", "runtime", "--entitlements", entitlements, app)
        cdhash = signed(app)
        expected = inspect_app(app)
        make_image(app, work / "image", dmg)
        if authorize:
            current_run(sha, run_id, attempt, authorize)
        run(*sign, "--identifier", "local.openidea.lite.dmg", dmg)
        signed(dmg)
        with mounted(dmg) as volume:
            verify_layout(volume, expected, disk=True)
        os.umask(0o077)
        (ready / "source.json").write_text(json.dumps(source) + "\n")
        proof = dict(source=source, app=cdhash, dmg=sha256(dmg))
        (ready / "verified.json").write_text(json.dumps(proof))
        if authorize:
            current_run(sha, run_id, attempt, authorize)
            (ready / "artifact.sha256").write_text(reviewed_artifact + "\n")
        ready.rename(stage)
    upload(stage)


def stable_cask(version, archive):
    url = f"{nightly.RELEASES}/download/lite-stable-{version}/{ZIP}"
    return preview_cask(version, url, sha256(archive))


def finish(stage, sha, run_id, recovered=None, *, update_key=None, guard=None):
    app, original = stage / APP, stage / DMG
    source = saved_source(stage, sha, run_id)
    receipt = stage / "submission.json"
    check(not receipt.is_symlink(), "Unsafe receipt")
    if recovered:
        check(not receipt.exists() and (stage / "native-pending").is_file(), "No ambiguous native submission")
        submission = str(UUID(recovered))
    elif not receipt.exists():
        # A transfer interrupted before confirmation may still have reached Apple.
        receipt = stage / "api-reservation.json"
        check(receipt.is_file() and not receipt.is_symlink() and
              json.loads(receipt.read_text())["sha256"] == sha256(original), "No matching API reservation")
    if not recovered:
        submission = json.loads(receipt.read_text())["id"]
    status = notary("wait", submission, "--timeout", "1h", "--no-progress")
    check(status["status"] == "Accepted", "Apple has not accepted this submission")
    log = notary("log", submission)
    check(log["jobId"].lower() == submission.lower() and log["status"] == "Accepted"
          and log["sha256"].lower() == sha256(original)
          and {signed(app), signed(original)} <= {t["cdhash"].lower() for t in log["ticketContents"]},
          "Apple ticket mismatch")
    expected = inspect_app(app)
    check(expected[0] == source["version"], "Candidate version mismatch")
    with tempfile.TemporaryDirectory(dir=stage, suffix=".noindex") as tmp:
        work = Path(tmp)
        result = work / "packages"
        result.mkdir()
        dmg, archive = result / DMG, result / ZIP
        run("/usr/bin/ditto", original, dmg)
        run("/usr/bin/ditto", app, work / APP)
        for item in (dmg, work / APP):
            run("/usr/bin/xcrun", "stapler", "staple", item)
            run("/usr/bin/xcrun", "stapler", "validate", item)
            signed(item)
        run("/usr/bin/hdiutil", "verify", "-quiet", dmg)
        run("/usr/sbin/spctl", "--assess", "--type", "open", "--context", "context:primary-signature", dmg)
        with mounted(dmg) as volume:
            verify_layout(volume, expected, disk=True)
            run("/usr/sbin/spctl", "--assess", "--type", "execute", volume / APP)
        make_zip(work / APP, archive, work / "zip", inspect_app(work / APP))
        run("/usr/bin/xcrun", "stapler", "validate", work / "zip" / APP)
        run("/usr/sbin/spctl", "--assess", "--type", "execute", work / "zip" / APP)
        cask = result / "openidea-lite.rb"
        cask.write_text(stable_cask(expected[0], archive))
        record_file = result / "source.json"
        record_file.write_text(json.dumps(source) + "\n")
        contents = [dmg, archive, cask, record_file]
        if pin := nightly.update_pin():
            check(update_key is not None and guard and source["nightly_key_sha256"] == pin["nightly_key_sha256"],
                  "Missing signer authorization or changed updater key")
            guard()
            nightly.update_manifest(result, source["version"], secret=update_key)
            contents.append(result / nightly.MANIFEST)
            privacy.scan(contents[-1])
        sums = result / "SHA256SUMS"
        sums.write_text("".join(f"{sha256(p)}  {p.name}\n" for p in contents))
        for file in (cask, record_file, sums):
            privacy.scan(file)
        fingerprint = sha256(sums)
        (stage / "packages.sha256").write_text(fingerprint + "\n")
        result.rename(stage / "packages")
    print("Private SHA256SUMS digest:", fingerprint)


def check_packages(stage, sha, run_id, digest, *, authorize=None):
    source = saved_source(stage, sha, run_id)
    job = current_run(sha, run_id, source["attempt"], authorize)
    packages = stage / "packages"
    names = (DMG, ZIP, "openidea-lite.rb", "source.json")
    pin = nightly.update_pin()
    if pin:
        names += (nightly.MANIFEST,)
    check(not packages.is_symlink() and {p.name for p in packages.iterdir()} == {*names, "SHA256SUMS"}
          and all(p.is_file() and not p.is_symlink() and p.stat().st_nlink == 1 for p in packages.iterdir()),
          "Unexpected package set")
    sums = packages / "SHA256SUMS"
    check(sha256(sums) == digest == (stage / "packages.sha256").read_text().strip() and sums.read_bytes() ==
          "".join(f"{sha256(packages / name)}  {name}\n" for name in names).encode(), "Package digest mismatch")
    check(source["version"] == f'1.0.{job["run_number"]}' and json.loads((packages / "source.json").read_bytes()) == source
          and (packages / "openidea-lite.rb").read_bytes() == stable_cask(source["version"], packages / ZIP).encode(),
          "Package metadata mismatch")
    check(source.get("nightly_key_sha256") == pin.get("nightly_key_sha256"), "Updater pin changed")
    if pin:
        nightly.update_manifest(packages, source["version"])
    print("Verified private handoff", source["version"], digest)


def private_store(home):
    for path in (home, home / "transfer.key", home / "recipient.pem"):
        check(not path.is_symlink() and (not path.exists() or
              (path.stat().st_uid == os.getuid() and not path.stat().st_mode & 0o077)), "Unsafe candidate storage")


def main():
    os.umask(0o077)
    os.chdir(ROOT)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["seal", "recipient", "request", "sign", "retry", "finish", "check"])
    parser.add_argument("sha", nargs="?")
    parser.add_argument("run_id", nargs="?", type=int)
    parser.add_argument("attempt", nargs="?", type=int)
    parser.add_argument("--digest")
    parser.add_argument("--submission")
    args = parser.parse_args()
    check(not args.submission or args.mode == "finish", "Use --submission only with finish")
    if args.mode == "seal":
        if seal(Path("target/aarch64-apple-darwin/release/openidea"), Path(os.environ["RUNNER_TEMP"]) / "candidate"):
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                print("encrypted=true", file=output)
        return
    check(sys.platform == "darwin" and not os.environ.get("CI") and not os.environ.get("GITHUB_ACTIONS"), "Local Mac only")
    os.environ["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
    os.environ["GIT_NO_REPLACE_OBJECTS"] = "1"
    check(re.fullmatch("[0-9a-f]{40}", args.sha or "") and not run("git", "status", "--porcelain"),
          "Use a clean checkout and the full reviewed SHA")
    if args.mode in ("retry", "finish"):
        # A newer reviewed uploader can resume a candidate already signed from an earlier revision.
        run("git", "merge-base", "--is-ancestor", args.sha, "HEAD")
    else:
        check(args.sha == run("git", "rev-parse", "HEAD"), "Check out the reviewed SHA")
    home = STORE / ("scheduled" if args.mode == "recipient" else args.sha)
    home.mkdir(parents=True, mode=0o700, exist_ok=True)
    private_store(home)
    if args.mode == "recipient":
        return print(f"{int(time.time()) + WEEK}:{recipient(home, 90)}")
    if args.mode == "request":
        return request(home, args.sha)
    check(args.run_id and args.run_id > 0, "Expected a GitHub run ID")
    stage = home / str(args.run_id)
    with exclusive(home / f"{args.run_id}.lock"):
        check(re.fullmatch("[A-Z0-9]{10}", os.environ.get("LITE_TEAM_ID", "")), "Configure the local signing team")
        if args.mode == "check":
            check(re.fullmatch("[0-9a-f]{64}", args.digest or ""), "Expected independent SHA256SUMS digest")
            return check_packages(stage, args.sha, args.run_id, args.digest)
        check(not nightly.update_pin(), "Use the isolated Nightly signer for updater builds")
        check(os.environ.get("LITE_NOTARY_PROFILE"), "Configure the Keychain profile")
        check(not (stage / "packages").exists(), "Already packaged")
        if args.mode == "sign":
            check(args.attempt and args.attempt > 0, "Provide the reviewed attempt")
            submit(home, stage, args.sha, args.run_id, args.attempt)
        elif args.mode == "retry":
            retry(stage, args.sha, args.run_id)
        finish(stage, args.sha, args.run_id, args.submission)


if __name__ == "__main__":
    main()
