"""Offline Nightly promotion with disposable approvals and a simulated release API."""
from argparse import Namespace
from contextlib import redirect_stdout
from copy import deepcopy
import io
import json
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

from lite import promote as p
from lite import nightly as n


class Promotion(unittest.TestCase):
    def setUp(self):
        enter = self.enterContext
        self.tmp = Path(enter(tempfile.TemporaryDirectory()))
        enter(patch.object(n, "NIGHTLY_KEY", self.tmp / "missing.pub"))
        self.sha = n.run("git", "rev-parse", "HEAD")
        self.tip = self.sha
        self.policy = dict(minimum=9, expires=int(time.time()) + 900, controller=self.sha, publisher=123)
        (self.tmp / "policy.json").write_bytes(p.encode(self.policy))
        self.job = dict(id=10, head_sha=self.sha, head_branch="lite", run_attempt=2, run_number=10,
                        status="completed", conclusion="success", event="schedule", path=p.c.WORKFLOW,
                        repository={"full_name": n.REPO}, head_repository={"full_name": n.REPO})
        self.jobs = [dict(name=key, run_attempt=2, conclusion="success") for key in ("plan", "build", "verify")]
        self.artifact = dict(name="lite-candidate-2", digest="sha256:" + "b" * 64, expired=False)
        self.releases, self.refs, self.writes = {}, [], []
        self.enabled = True
        self.publisher = "123"
        self.drop = None
        enter(patch.object(p, "CONTROL", self.tmp))
        enter(patch.object(p.c, "api", side_effect=self.api))
        enter(patch.object(n, "nightlies", side_effect=lambda: deepcopy(self.releases)))
        self.real_run = p.run
        enter(patch.object(p, "run", side_effect=self.github))
        self.data = self.tmp / "stage"
        self.packages = self.data / "packages"
        self.packages.mkdir(parents=True)
        for name in (p.c.DMG, p.c.ZIP, "source.json", "openidea-lite.rb"):
            (self.packages / name).write_text(name)
        (self.data / "packages.sha256").write_text("d" * 64)
        (self.data / "artifact.sha256").write_text(self.artifact["digest"])
        enter(patch.object(p.c, "check_packages"))
        self.args = Namespace(sha=self.sha, attempt=2, run=10, action="publish", evidence="e" * 64, signature=None)

    def api(self, path):
        return {"commits/lite": {"sha": self.tip}, "actions/runs/10": self.job,
                "actions/runs/10/attempts/2/jobs?per_page=100": {"total_count": len(self.jobs), "jobs": self.jobs},
                "actions/runs/10/artifacts?per_page=100": {"total_count": 1, "artifacts": [self.artifact]},
                "git/matching-refs/tags/lite-nightly-1.0.10": self.refs,
                "immutable-releases": {"enabled": self.enabled}}[path]

    def github(self, *cmd):
        if cmd[0] == "git":
            return self.real_run(*cmd)
        self.assertEqual(cmd[0], "gh")
        if cmd[-3:] == ("user", "--jq", ".id"):
            return self.publisher
        action = cmd[2] if cmd[1] == "release" else "publish"
        self.writes.append(action)
        if action == "create":
            self.assertIn("--draft", cmd)
            self.assertIn("--latest=false", cmd)
            self.assertIn("--prerelease", cmd)
            self.releases[10] = dict(id=8, author={"id": 123}, draft=True, assets=[], prerelease=True, tag_name=cmd[3],
                name=cmd[cmd.index("--title") + 1], body=cmd[cmd.index("--notes") + 1],
                target_commitish=cmd[cmd.index("--target") + 1])
        elif action == "upload":
            path = cmd[-1]
            self.releases[10]["assets"].append(dict(name=path.name, state="uploaded",
                size=path.stat().st_size, digest="sha256:" + p.c.sha256(path)))
        else:
            self.assertIn("make_latest=false", cmd)
            self.assertIn("prerelease=true", cmd)
            self.assertIn("draft=false", cmd)
            self.releases[10].update(draft=False, immutable=True)
            self.refs.append(dict(ref="refs/tags/lite-nightly-1.0.10", object=dict(type="commit", sha=self.sha)))
        if self.drop == action:
            self.drop = None
            raise ConnectionError("response lost")

    def issue(self):
        with redirect_stdout(io.TextIOWrapper(io.BytesIO())) as f:
            p.promote(self.args, self.data)
            request = f.buffer.getvalue()
        self.assertFalse(self.writes)
        key = self.tmp / "review"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key], check=True)
        (self.tmp / "allowed_signers").write_text("reviewer " + key.with_suffix(".pub").read_text())
        self.args.signature = self.tmp / "grant.sig"
        self.args.signature.write_bytes(subprocess.check_output(
            ["ssh-keygen", "-Y", "sign", "-q", "-n", p.NAMESPACE, "-f", key], input=request))
        return json.loads(request)

    def apply(self):
        p.promote(self.args, self.data)

    def test_rehearsal_cannot_process_updater_builds(self):
        with patch.object(n, "update_pin", return_value={"nightly_key_sha256": "0"*64}):
            for action in ("sign", "publish"):
                self.args.action = action
                self.assertRaisesRegex(SystemExit, "isolated signer", self.apply)
        self.assertEqual(self.writes, [])

    def test_resume_each_transition_and_verify_noop(self):
        request = self.issue()
        self.assertIsNone(request["previous"])
        self.assertEqual(set(request["files"]), {p.c.DMG, p.c.ZIP, "source.json", "SHA256SUMS"})
        for action in ["create", "upload", "publish"]:
            self.drop = action
            with self.assertRaises(ConnectionError):
                self.apply()
        self.apply()
        self.assertEqual(self.writes, ["create"] + ["upload"] * 4 + ["publish"])
        self.refs[0]["object"]["sha"] = "c" * 40
        with self.assertRaisesRegex(SystemExit, "Published release mismatch"):
            self.apply()
        with self.assertRaisesRegex(SystemExit, "paused"):
            p.policy(11)

    def test_expiry_and_changed_writer_after_draft(self):
        self.issue()
        self.drop = "create"
        with self.assertRaises(ConnectionError):
            self.apply()
        with patch.object(self, "publisher", "42"), self.assertRaisesRegex(SystemExit, "publisher"):
            self.apply()
        self.assertEqual(self.writes, ["create"])
        self.artifact["expired"] = True
        self.apply()
        self.assertEqual(self.writes.count("publish"), 1)
        self.data = self.tmp / "fresh"
        self.args.action = "sign"
        self.args.signature = None
        with self.assertRaisesRegex(SystemExit, "expired"):
            self.apply()

    def test_approval_is_bound_to_attempt_policy_evidence_and_bytes(self):
        self.issue()
        for changed in [patch.dict(self.job, run_attempt=3), patch.dict(self.job, conclusion="failure"),
                        patch.dict(self.jobs[2], run_attempt=1), patch.dict(self.jobs[1], name="compiler-experiment"),
                        patch.dict(self.jobs[2], conclusion="failure"),
                        patch.dict(self.artifact, digest="sha256:" + "1" * 64), patch.object(self, "enabled", False),
                        patch.object(self.args, "evidence", "1" * 64), patch.object(self.args, "action", "sign"),
                        patch.dict(self.releases, {11: dict(draft=False)}),
                        patch.dict(self.releases, {9: dict(draft=False, immutable=True, tag_name="old", id=1, target_commitish="a")})]:
            with changed, self.assertRaises(SystemExit):
                self.apply()
        for rules in [dict(minimum=11), dict(expires=1), dict(controller="b"*40)]:
            (self.tmp / "policy.json").write_bytes(p.encode({**self.policy, **rules}))
            with self.assertRaises(SystemExit):
                self.apply()
        (self.tmp / "policy.json").write_bytes(p.encode(self.policy))
        (self.packages / p.c.DMG).write_text("changed")
        with self.assertRaises(SystemExit):
            self.apply()
        self.assertEqual(self.writes, [])

    def test_mismatched_upload_or_stop_switch_halts_retry(self):
        self.issue()
        self.drop = "upload"
        with self.assertRaises(ConnectionError):
            self.apply()
        stop = self.tmp / "STOP"
        stop.touch()
        with self.assertRaises(SystemExit):
            self.apply()
        stop.unlink()
        with patch.dict(self.releases[10]["author"], id=321), self.assertRaisesRegex(SystemExit, "metadata"):
            self.apply()
        self.releases[10]["assets"][0]["digest"] = "sha256:" + "a" * 64
        with self.assertRaises(SystemExit):
            self.apply()
        self.assertEqual(self.writes, ["create", "upload"])

    def test_unconfirmed_creation_stops_without_a_second_write(self):
        self.issue()
        with patch.object(self, "publisher", "42"), self.assertRaisesRegex(SystemExit, "publisher"):
            self.apply()
        with patch.object(n, "nightlies", return_value={}), self.assertRaisesRegex(SystemExit, "Unconfirmed"):
            self.apply()
        self.assertEqual(self.writes, ["create"])

    def test_resume_only_the_reviewed_apple_submission(self):
        self.args.action = "sign"
        self.issue()
        self.data = self.tmp / "new"
        def stage(*args, **kwargs):
            self.data.mkdir()
            (self.data / "artifact.sha256").write_text(kwargs["reviewed_artifact"])
            raise ConnectionError("Apple response lost")
        with patch.object(p.c, "submit", side_effect=stage) as submit, patch.object(p.c, "finish") as finish, \
                patch.object(p.c, "saved_source", return_value=dict(attempt=1, version="1.0.10")) as saved:
            with self.assertRaises(ConnectionError):
                self.apply()
            with self.assertRaisesRegex(SystemExit, "staged attempt"):
                self.apply()
            finish.assert_not_called()
            saved.return_value["attempt"] = 2
            (self.data / "packages.sha256").write_text("d" * 64)
            self.apply()
            finish.assert_called_once_with(self.data, self.sha, 10)
            submit.assert_called_once()

    def test_unrelated_source_held_and_new_tip_needs_fresh_review(self):
        self.args.action = "sign"
        self.job["head_sha"] = self.args.sha = "0" * 40
        with self.assertRaisesRegex(SystemExit, "Detached"):
            self.apply()
        # Model a reviewed ancestor independently of checkout depth in CI.
        self.job["head_sha"] = self.args.sha = self.sha
        self.issue()
        with patch.object(p.c, "submit") as submit, patch.object(p.c, "finish") as finish:
            self.apply()
            submit.assert_not_called()
            finish.assert_not_called()
            self.tip = "f" * 40
            with patch.object(p, "run", side_effect=lambda *cmd: self.sha if cmd[1] == "rev-list" else self.real_run(*cmd)):
                with self.assertRaisesRegex(SystemExit, "approval"):
                    self.apply()
