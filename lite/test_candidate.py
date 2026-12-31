"""Offline candidate round trip. No production keys, network, or application launch."""

import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
import zipfile

from lite import candidate as c


class Candidate(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory(prefix="Lite test ", suffix=".noindex"))
        self.addCleanup(os.umask, os.umask(0o077))
        self.home = Path(tmp)
        self.enterContext(patch.object(c.nightly, "NIGHTLY_KEY", self.home / "lite/nightly.pub"))
        self.sha = c.run("git", "rev-parse", "HEAD")
        self.job = dict(id=42, path=c.WORKFLOW, event="workflow_dispatch", head_sha=self.sha, head_branch="lite",
                        status="completed", conclusion="success", run_number=9, run_attempt=2, repository={"full_name": c.REPO},
                        head_repository={"full_name": c.REPO})
        self.artifact = dict(id=12, name="lite-candidate-2", expired=False, size_in_bytes=100)
        self.enterContext(patch.object(c, "api", side_effect=self.api))
        self.enterContext(patch.dict(os.environ, PUBLISH="false", LITE_NOTARY_API="0", GITHUB_EVENT_NAME="workflow_dispatch",
                                    GITHUB_REPOSITORY=c.REPO, GITHUB_REF="refs/heads/lite", GITHUB_SHA=self.sha,
                                    GITHUB_RUN_NUMBER="9", GITHUB_RUN_ATTEMPT="2", GITHUB_RUN_ID="42",
                                    OPENIDEA_BUILD=c.run("git", "rev-parse", "HEAD^{tree}")))
        self.z = self.home / "artifact.zip"
        self.binary = self.home / "fixture"
        self.binary.write_bytes(bytes.fromhex("cffaedfe0c0000010000000002000000") + b"fixture")

    def api(self, path):
        return {"commits/lite": {"sha": self.sha}, "actions/runs/42": self.job,
                "actions/runs/42/artifacts?per_page=100": {"artifacts": [self.artifact]}}[path]

    def prepare(self, extra=False, scheduled=False, ongoing=False):
        real = subprocess.run

        def simulate(cmd, **kwargs):
            if cmd[0] != "gh":
                return real(cmd, **kwargs)
            if cmd[1] == "workflow":
                self.assertNotIn("verify_only=true", cmd)
                self.assertIn("github.com/" + c.REPO, cmd)
                os.environ["RECIPIENT"] = cmd[-1].split("=", 1)[1]
            else:
                self.assertEqual(cmd[-1], f"repos/{c.REPO}/actions/artifacts/12/zip")
                kwargs["stdout"].write(self.z.read_bytes())

        self.enterContext(patch.object(subprocess, "run", simulate))
        if scheduled:
            self.job["event"] = os.environ["GITHUB_EVENT_NAME"] = "schedule"
            self.enterContext(patch.object(c, "STORE", self.home))
            (self.home / "scheduled").mkdir()
            cert = c.recipient(self.home / "scheduled", 90)
            now = int(c.time.time())
            os.environ["RECIPIENT"] = f"ongoing-v1:{now + 80*86400}:{cert}" if ongoing else f"{now + c.WEEK}:{cert}"
        else:
            c.request(self.home, self.sha)
        keys = self.home / "scheduled" if scheduled else self.home
        self.assertFalse((keys / "transfer.key").stat().st_mode & 0o077)
        output = self.home / "sealed"
        c.seal(self.binary, output)
        with zipfile.ZipFile(self.z, "w") as z:
            for name in ("source.json", "openidea.cms"):
                z.write(output / name, name)
            if extra:
                z.writestr("../untrusted", "bad")
        self.artifact["digest"] = "sha256:" + c.sha256(self.z)
        self.assertNotIn(self.binary.read_bytes(), self.z.read_bytes())

    def test_modes_are_exclusive(self):
        for field, value in (("PUBLISH", "true"), ("GITHUB_EVENT_NAME", "pull_request"), ("GITHUB_REF", "refs/heads/topic")):
            with patch.dict(os.environ, {field: value}), self.assertRaisesRegex(SystemExit, "candidate mode"):
                c.seal(self.binary, self.home / "sealed")
        with patch.dict(os.environ, GITHUB_ACTIONS="true"), patch.object(sys, "argv", ["candidate.py", "sign"]), \
                self.assertRaisesRegex(SystemExit, "Local Mac only"):
            c.main()

    def test_recipient_creation_serializes_before_key_generation(self):
        with c.exclusive(self.home / "recipient.lock"), self.assertRaisesRegex(SystemExit, "already running"):
            c.recipient(self.home, 90)
        self.assertFalse((self.home / "transfer.key").exists())
        self.assertEqual(c.recipient(self.home, 90), c.recipient(self.home, 90))

    def test_expired_recipient_refused(self):
        cert = c.recipient(self.home, 7)
        openssl = c.openssl

        def after_expiry(*args):
            self.assertEqual(args[-2:], ("-checkend", "0"))
            return openssl(*args[:-1], str(8 * 86400))

        with patch.dict(os.environ, RECIPIENT=cert), patch.object(c, "openssl", side_effect=after_expiry), \
                self.assertRaises(subprocess.CalledProcessError):
            c.seal(self.binary, self.home / "sealed")
        self.assertFalse((self.home / "sealed/openidea.cms").exists())

    @patch.dict(os.environ, GITHUB_EVENT_NAME="schedule")
    def test_scheduled_cutoff_is_absolute_across_retries(self):
        output = self.home / "sealed"
        deadline = 1800000000
        with patch.object(c.time, "time", return_value=deadline):
            for invalid in ("missing", "1800000000000:cert", "1900000000:cert", ":cert"):
                with patch.dict(os.environ, RECIPIENT=invalid), self.assertRaisesRegex(SystemExit, "deadline"):
                    c.seal(self.binary, output)
            for cutoff in (deadline, deadline - 1):
                with patch.dict(os.environ, RECIPIENT=f"{cutoff}:cert", GITHUB_RUN_ATTEMPT="4"):
                    self.assertFalse(c.seal(self.binary, output))
                    self.assertFalse(output.exists())

    def test_ongoing_uses_separate_policy_and_reserves_artifact_lifetime(self):
        self.prepare(scheduled=True, ongoing=True)
        _, deadline, cert = os.environ["RECIPIENT"].split(":")
        for wrong in (None, int(deadline) + 1):
            with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "enrollment"):
                c.download(self.home, Path(tmp), self.sha, 42, 2, ongoing_until=wrong)
        with tempfile.TemporaryDirectory() as tmp:
            source = c.download(self.home, Path(tmp), self.sha, 42, 2, ongoing_until=int(deadline))
            self.assertEqual(source["attempt"], 2)
            self.assertNotIn("handoff_sha256", source)
        now = int(c.time.time())
        for i, value in enumerate((f"{deadline}:{cert}", f"ongoing-v2:{deadline}:{cert}",
                                   f"ongoing-v1:{now + 366*86400}:{cert}", f"ongoing-v1:{now + 89*86400}:{cert}")):
            with patch.dict(os.environ, RECIPIENT=value), self.assertRaises((SystemExit, subprocess.CalledProcessError)):
                c.seal(self.binary, self.home / str(i))
        end = c.openssl("x509", "-in", self.home / "scheduled/recipient.pem", "-enddate", "-noout").decode().strip()
        cutoff = int(c.ssl.cert_time_to_seconds(end.removeprefix("notAfter="))) - 3*86400
        for offset in (0, 1):
            with patch.dict(os.environ, RECIPIENT=f"ongoing-v1:{cutoff+offset}:{cert}"):
                self.assertRaisesRegex(SystemExit, "lifetime", c.seal, self.binary, self.home / f"short-{offset}")
        with patch.dict(os.environ, RECIPIENT=f"ongoing-v1:{cutoff-1}:{cert}"):
            self.assertTrue(c.seal(self.binary, self.home / "sufficient"))
        with patch.object(c.time, "time", return_value=int(deadline)):
            self.assertFalse(c.seal(self.binary, self.home / "late"))

    def test_scheduled_handoff_is_separate_and_pins_review(self):
        self.prepare(scheduled=True)
        self.assertFalse((self.home / "transfer.key").exists())
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "enrollment"):
            c.download(self.home, Path(tmp), self.sha, 42, 2, ongoing_until=int(os.environ["RECIPIENT"].split(":")[0]))
        with tempfile.TemporaryDirectory() as tmp:
            source = c.download(self.home, Path(tmp), self.sha, 42, 2)
            self.assertEqual(source["attempt"], 2)
        with self.assertRaisesRegex(SystemExit, "attempt changed"):
            c.download(self.home, self.home, self.sha, 42, 1)
        with patch.dict(self.artifact, expired=True), self.assertRaisesRegex(SystemExit, "unexpired"):
            c.download(self.home, self.home, self.sha, 42, 2)
        with patch.object(c, "api", side_effect=[self.job, {"sha": "moved"}]), self.assertRaisesRegex(SystemExit, "moved"):
            c.download(self.home, self.home, self.sha, 42, 2)
        c.recipient(self.home, 7)
        with patch.dict(self.job, event="workflow_dispatch"), tempfile.TemporaryDirectory() as tmp, \
                self.assertRaises(subprocess.CalledProcessError):
            c.download(self.home, Path(tmp), self.sha, 42, 2)

    @patch.dict(os.environ, LITE_SIGN_IDENTITY="0" * 40)
    def test_rerun_after_download_stops_before_signing(self):
        self.prepare()
        real = c.download

        def rerun(*args, **kwargs):
            result = real(*args, **kwargs)
            self.job["run_attempt"] += 1
            return result

        with patch.object(c, "download", side_effect=rerun), patch.object(c, "signed") as signed, \
                self.assertRaisesRegex(SystemExit, "attempt changed"):
            c.submit(self.home, self.home / "42", self.sha, 42, 2)
        signed.assert_not_called()
        self.assertFalse((self.home / "42").exists())

    def test_transport_and_provenance(self):
        self.prepare()
        for field, value in (("status", "in_progress"), ("conclusion", "failure"), ("event", "pull_request"), ("head_branch", "other"),
                             ("path", "other.yml"), ("head_sha", "0" * 40), ("head_repository", {"full_name": "fork"}),
                             ("run_attempt", 3), ("run_number", 12)):
            with patch.dict(self.job, {field: value}), tempfile.TemporaryDirectory() as tmp, self.assertRaises(SystemExit):
                c.download(self.home, Path(tmp), self.sha, 42, 2)
        with patch.dict(self.artifact, digest="sha256:wrong"), tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(
                SystemExit, "artifact digest"):
            c.download(self.home, Path(tmp), self.sha, 42, 2)
        with tempfile.TemporaryDirectory() as tmp:
            source = c.download(self.home, Path(tmp), self.sha, 42, 2)
            self.assertEqual(source["version"], "1.0.9")
            self.assertEqual((Path(tmp) / "openidea").read_bytes(), self.binary.read_bytes())
        sealed = bytearray((self.home / "sealed/openidea.cms").read_bytes())
        sealed[-1] ^= 1
        with zipfile.ZipFile(self.z, "w") as z:
            z.writestr("openidea.cms", sealed)
            z.write(self.home / "sealed/source.json", "source.json")
        self.artifact["digest"] = "sha256:" + c.sha256(self.z)
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(subprocess.CalledProcessError):
            c.download(self.home, Path(tmp), self.sha, 42, 2)

    def test_private_payload_refused(self):
        self.binary.write_bytes(self.binary.read_bytes() + b"/home/runner/work/code")
        self.prepare()
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "privacy"):
            c.download(self.home, Path(tmp), self.sha, 42, 2)

    def test_extra_entry_refused(self):
        self.prepare(extra=True)
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "contents"):
            c.download(self.home, Path(tmp), self.sha, 42, 2)

    @patch.dict(os.environ, LITE_NOTARY_API="1")
    def test_single_upload(self):
        directory = self.home / "notary-api"
        directory.mkdir()
        sid = "00000000-0000-4000-8000-000000000001"
        (directory / "issuer.txt").write_text(sid)
        key = directory / "AuthKey_FIXTURE001.p8"
        key.write_text("fixture only")
        (self.home / "source.json").write_text("{}")
        self.binary.rename(self.home / c.DMG)
        digest = c.sha256(self.home / c.DMG)
        checksum = base64.b64encode(bytes.fromhex(digest)).decode()
        apple, aws, jwt = MagicMock(), MagicMock(), MagicMock()
        reply = apple.return_value.getresponse.return_value
        reply.status = 200
        attrs = dict(bucket="fixture", object="test.dmg", awsAccessKeyId="sample",
                     awsSecretAccessKey="private", awsSessionToken="temporary")
        reply.read.return_value = json.dumps(dict(data=dict(id=sid, attributes=attrs)))
        s3 = aws.client.return_value
        result = dict(ResponseMetadata=dict(HTTPStatusCode=200), ChecksumSHA256="wrong")
        s3.put_object.return_value = result
        self.enterContext(patch.dict(sys.modules, {"jwt": jwt, "boto3": aws, "botocore.config": MagicMock()}))
        self.enterContext(patch("http.client.HTTPSConnection", apple))
        self.enterContext(patch.object(c, "STORE", self.home / "candidates"))
        info = self.enterContext(patch.object(c, "notary", return_value={"id": sid, "name": c.DMG}))
        receipt = self.home / "submission.json"
        pending = self.home / "api-reservation.json"
        key.chmod(0o644)
        with self.assertRaises(SystemExit):
            c.upload(self.home)
        apple.assert_not_called()
        key.chmod(0o600)
        # Apple may have opened a submission even if its reply never arrives.
        with patch.object(apple.return_value, "getresponse", side_effect=TimeoutError), self.assertRaises(SystemExit):
            c.upload(self.home)
        for mode in ("1", "0"):
            with patch.dict(os.environ, LITE_NOTARY_API=mode), self.assertRaisesRegex(SystemExit, "API request"):
                c.upload(self.home)
        apple.return_value.request.assert_called_once()
        info.assert_not_called()
        intent = self.home / "api-pending"
        self.assertEqual(intent.read_text().strip(), digest)
        intent.unlink()  # operator confirmed the failed request
        with patch.object(c, "notary", return_value={"id": "other"}), self.assertRaises(SystemExit):
            c.upload(self.home)
        s3.put_object.assert_not_called()
        pending.unlink()
        with self.assertRaises(SystemExit):
            c.upload(self.home)
        self.assertFalse(receipt.exists())
        self.assertEqual(json.loads(pending.read_text()), {"id": sid, "sha256": digest})
        info.assert_called_once_with("info", sid)
        self.assertEqual(s3.put_object.call_args.kwargs["ChecksumSHA256"], checksum)
        with self.assertRaises(SystemExit):
            c.upload(self.home)
        s3.put_object.assert_called_once()
        pending.unlink()
        result["ChecksumSHA256"] = checksum
        c.upload(self.home)
        self.assertEqual(json.loads(receipt.read_text()), {"id": sid})

    @patch.dict(os.environ, LITE_NOTARY_PROFILE="fixture", LITE_NOTARY_API="0")
    @patch.object(c, "run", return_value="notarytool")
    @patch.object(c.subprocess, "run")
    @patch("time.sleep")
    def test_confirmed_upload_only(self, sleep, tool, _):
        failed = subprocess.CompletedProcess([], 1, b"", b"abortedUpload: Connection reset by peer (private)")
        ok = subprocess.CompletedProcess([], 0, b'{"id":"sample","message":"Successfully uploaded file"}', b"")
        receipt = self.home / "submission.json"
        (self.home / "source.json").write_text("{}")
        with (self.home / "source.json").open("rb") as lock:
            c.fcntl.flock(lock, c.fcntl.LOCK_EX)
            with self.assertRaisesRegex(SystemExit, "already running"):
                c.upload(self.home)
            tool.assert_not_called()
        for response in (subprocess.CompletedProcess([], -10, b"", b"private"),
                         subprocess.CompletedProcess([], 1, b"", b"401 private"),
                         subprocess.CompletedProcess([], 0, b"private", b""),
                         subprocess.CompletedProcess([], 0, b'{"id":"reserved"}', b"")):
            tool.reset_mock()
            tool.return_value = response
            with self.assertRaises(SystemExit) as error:
                c.upload(self.home)
            self.assertNotIn("private", str(error.exception))
            self.assertEqual(tool.call_count, 1)
            self.assertFalse(receipt.exists())
            with self.assertRaisesRegex(SystemExit, "Reconcile"):
                c.upload(self.home)
            self.assertEqual(tool.call_count, 1)
            (self.home / "native-pending").unlink()  # operator confirmed the failed transfer
        tool.reset_mock()
        tool.return_value = failed
        with self.assertRaises(SystemExit):
            c.upload(self.home)
        self.assertEqual(tool.call_count, 2)
        sleep.assert_called_once_with(10)
        self.assertFalse(receipt.exists())
        tool.reset_mock()
        tool.side_effect = [failed, ok]
        c.upload(self.home)
        self.assertEqual(json.loads(receipt.read_text())["id"], "sample")
        with self.assertRaises(SystemExit):
            c.upload(self.home)
        self.assertEqual(tool.call_count, 2)
        self.assertIn("--no-s3-acceleration", tool.call_args_list[0].args[0])
        self.assertIn("--s3-acceleration", tool.call_args_list[1].args[0])
        for call in tool.call_args_list:
            self.assertIn(self.home / c.DMG, call.args[0])

    @unittest.skipUnless(sys.platform == "darwin", "macOS packaging tools required")
    def test_local_packages(self):
        subprocess.run(["xcrun", "clang", "-arch", "arm64", "-x", "c", "-", "-o", self.binary],
                       input=b"int main(void) {return 1;}", check=True)
        self.prepare()
        stage = self.home / "42"
        real = c.run

        def local(*cmd):
            if cmd[0] == "/usr/bin/codesign":
                return real(cmd[0], "--force", "--sign", "-", cmd[-1])
            if cmd[0] in ("/usr/bin/xcrun", "/usr/sbin/spctl"):
                return ""
            return real(*cmd)

        def notary(mode, *args):
            if mode == "submit":
                return {"id": "test", "message": "Successfully uploaded file"}
            return dict(status="Accepted", jobId="test", sha256=c.sha256(stage / c.DMG),
                        ticketContents=[dict(cdhash="fixture")])

        self.enterContext(patch.dict(os.environ, LITE_SIGN_IDENTITY="0" * 40))
        self.enterContext(patch.object(c, "run", local))
        self.enterContext(patch.object(c, "signed", return_value="fixture"))
        self.enterContext(patch.object(c, "notary", side_effect=notary))
        with patch.object(c.os, "link", side_effect=InterruptedError), self.assertRaises(InterruptedError):
            c.submit(self.home, stage, self.sha, 42, 2)
        self.assertFalse((stage / "submission.json").exists())
        digest = c.sha256(stage / c.DMG)
        # A recovered native ID still needs a matching accepted ticket.
        recovered = "8cea1c44-d82a-4954-8139-81e65ec9f911"
        with self.assertRaisesRegex(SystemExit, "ticket mismatch"):
            c.finish(stage, self.sha, 42, recovered)
        with self.assertRaisesRegex(SystemExit, "Reconcile"):
            c.retry(stage, self.sha, 42)
        (stage / "native-pending").unlink()
        original = (stage / "source.json").read_bytes()
        (stage / "source.json").write_text(json.dumps(dict(json.loads(original), attempt=3)))
        with self.assertRaisesRegex(SystemExit, "changed"):
            c.finish(stage, self.sha, 42)
        (stage / "source.json").write_bytes(original)
        with patch.object(c, "sha256", return_value="changed"), self.assertRaisesRegex(SystemExit, "changed"):
            c.retry(stage, self.sha, 42)
        with patch.object(c, "submit", side_effect=AssertionError), patch.object(c, "download", side_effect=AssertionError):
            with self.assertRaises(SystemExit):
                c.retry(stage, self.sha, 43)
            with patch.object(c, "verify_layout", side_effect=SystemExit("wrong app")), self.assertRaises(SystemExit):
                c.retry(stage, self.sha, 42)
            self.assertFalse((stage / "submission.json").exists())
            c.retry(stage, self.sha, 42)
            self.assertEqual(c.sha256(stage / c.DMG), digest)
        with patch.object(c, "notary", return_value={"status": "Invalid"}), self.assertRaises(SystemExit):
            c.finish(stage, self.sha, 42)
        wrong = dict(notary("log"), sha256="0" * 64)
        with patch.object(c, "notary", return_value=wrong), self.assertRaisesRegex(SystemExit, "ticket mismatch"):
            c.finish(stage, self.sha, 42)
        self.assertFalse((stage / "packages").exists())
        (stage / "submission.json").unlink()
        pending = stage / "api-reservation.json"
        pending.write_text(json.dumps({"id": "test", "sha256": "0" * 64}))
        with self.assertRaisesRegex(SystemExit, "matching API reservation"):
            c.finish(stage, self.sha, 42)
        pending.write_text(json.dumps({"id": "test", "sha256": digest}))
        with patch.object(c, "api", side_effect=AssertionError("no GitHub dependency during recovery")):
            c.finish(stage, self.sha, 42)
        result = stage / "packages"
        self.assertEqual(json.loads((result / "source.json").read_bytes())["lite"], self.sha)
        cask = (result / "openidea-lite.rb").read_text()
        self.assertIn(f'url "{c.nightly.RELEASES}/download/lite-stable-1.0.9/OpenIDEA-Lite.zip"', cask)
        self.assertIn(f'sha256 "{c.sha256(result / c.ZIP)}"', cask)
        subprocess.run(["shasum", "-a", "256", "-c", "SHA256SUMS"], cwd=result, check=True)

        fingerprint = c.sha256(result / "SHA256SUMS")
        c.check_packages(stage, self.sha, 42, fingerprint)
        with patch.dict(self.job, run_attempt=3), self.assertRaisesRegex(SystemExit, "attempt changed"):
            c.check_packages(stage, self.sha, 42, fingerprint)
        (result / "extra").touch()
        with self.assertRaisesRegex(SystemExit, "package set"):
            c.check_packages(stage, self.sha, 42, fingerprint)
        (result / "extra").unlink()
        (result / "openidea-lite.rb").write_text(cask + "# changed")
        with self.assertRaisesRegex(SystemExit, "digest"):
            c.check_packages(stage, self.sha, 42, fingerprint)
        names = (c.DMG, c.ZIP, "openidea-lite.rb", "source.json")
        (result / "SHA256SUMS").write_text("".join(f"{c.sha256(result / f)}  {f}\n" for f in names))
        with self.assertRaisesRegex(SystemExit, "digest"):
            c.check_packages(stage, self.sha, 42, fingerprint)
        changed = c.sha256(result / "SHA256SUMS")
        with self.assertRaisesRegex(SystemExit, "digest"):
            c.check_packages(stage, self.sha, 42, changed)
        (stage / "packages.sha256").write_text(changed)
        with self.assertRaisesRegex(SystemExit, "metadata"):
            c.check_packages(stage, self.sha, 42, changed)
