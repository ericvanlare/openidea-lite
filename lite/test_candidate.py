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

    def prepare(self, extra=False):
        real = subprocess.run

        def simulate(cmd, **kwargs):
            if cmd[0] != "gh":
                return real(cmd, **kwargs)
            if cmd[1] == "workflow":
                self.assertIn("verify_only=true", cmd)
                self.assertIn("github.com/" + c.REPO, cmd)
                os.environ["RECIPIENT"] = cmd[-1].split("=", 1)[1]
            else:
                self.assertEqual(cmd[-1], f"repos/{c.REPO}/actions/artifacts/12/zip")
                kwargs["stdout"].write(self.z.read_bytes())

        self.enterContext(patch.object(subprocess, "run", simulate))
        c.request(self.home, self.sha)
        self.assertFalse((self.home / "transfer.key").stat().st_mode & 0o077)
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
        for field, value in (("PUBLISH", "true"), ("GITHUB_EVENT_NAME", "schedule"), ("GITHUB_REF", "refs/heads/topic")):
            with patch.dict(os.environ, {field: value}), self.assertRaisesRegex(SystemExit, "candidate mode"):
                c.seal(self.binary, self.home / "sealed")
        with patch.dict(os.environ, GITHUB_ACTIONS="true"), patch.object(sys, "argv", ["candidate.py", "sign"]), \
                self.assertRaisesRegex(SystemExit, "Local Mac only"):
            c.main()

    def test_transport_and_provenance(self):
        self.prepare()
        for field, value in (("status", "in_progress"), ("conclusion", "failure"), ("event", "pull_request"), ("head_branch", "other"),
                             ("path", "other.yml"), ("head_sha", "0" * 40), ("head_repository", {"full_name": "fork"}),
                             ("run_attempt", 3), ("run_number", 12)):
            with patch.dict(self.job, {field: value}), tempfile.TemporaryDirectory() as tmp, self.assertRaises(SystemExit):
                c.download(self.home, Path(tmp), self.sha, 42)
        with patch.dict(self.artifact, digest="sha256:wrong"), tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(
                SystemExit, "artifact digest"):
            c.download(self.home, Path(tmp), self.sha, 42)
        with tempfile.TemporaryDirectory() as tmp:
            source = c.download(self.home, Path(tmp), self.sha, 42)
            self.assertEqual(source["version"], "1.0.9")
            self.assertEqual((Path(tmp) / "openidea").read_bytes(), self.binary.read_bytes())
        sealed = bytearray((self.home / "sealed/openidea.cms").read_bytes())
        sealed[-1] ^= 1
        with zipfile.ZipFile(self.z, "w") as z:
            z.writestr("openidea.cms", sealed)
            z.write(self.home / "sealed/source.json", "source.json")
        self.artifact["digest"] = "sha256:" + c.sha256(self.z)
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(subprocess.CalledProcessError):
            c.download(self.home, Path(tmp), self.sha, 42)

    def test_private_payload_refused(self):
        self.binary.write_bytes(self.binary.read_bytes() + b"/home/runner/work/code")
        self.prepare()
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "privacy"):
            c.download(self.home, Path(tmp), self.sha, 42)

    def test_extra_entry_refused(self):
        self.prepare(extra=True)
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "contents"):
            c.download(self.home, Path(tmp), self.sha, 42)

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
        with patch.object(c, "notary", side_effect=SystemExit("interrupted")), self.assertRaises(SystemExit):
            c.submit(self.home, stage, self.sha, 42)
        digest = c.sha256(stage / c.DMG)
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
        c.finish(stage, self.sha, 42)
        result = stage / "packages"
        self.assertEqual(json.loads((result / "source.json").read_bytes())["lite"], self.sha)
        cask = (result / "openidea-lite.rb").read_text()
        self.assertIn(f'url "{c.nightly.RELEASES}/download/lite-stable-1.0.9/OpenIDEA-Lite.zip"', cask)
        self.assertIn(f'sha256 "{c.sha256(result / c.ZIP)}"', cask)
        subprocess.run(["shasum", "-a", "256", "-c", "SHA256SUMS"], cwd=result, check=True)
