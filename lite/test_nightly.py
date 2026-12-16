"""Offline release checks. No network calls, signing identity or installed app needed."""

import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import nightly as n


def fake_key(byte):
    line = base64.b64encode(b"Ed" + bytes([byte]) * 40)
    return base64.b64encode(b"untrusted comment: test\n" + line + b"\n").decode()


class Nightly(unittest.TestCase):
    def test_configuration(self):
        stock = json.loads(Path(n.CONFIG).read_text())["plugins"]["updater"]["pubkey"]
        self.assertEqual(n.overlay(None), {})
        with self.assertRaisesRegex(SystemExit, "stock"):
            n.overlay(stock)
        config = n.overlay(fake_key(1))
        self.assertTrue(config["bundle"]["createUpdaterArtifacts"])
        self.assertEqual(config["plugins"]["updater"], {
            "endpoints": [n.FEED], "requireSignedVersion": True, "pubkey": fake_key(1),
        })
        self.assertIn(n.FEED, Path("src-tauri/src/commands/window.rs").read_text())

    def test_only_published_inputs_suppress_builds(self):
        old = dict(lite="a", upstream="b", tree="c", key_sha256="key", version="1.0.3")
        new = dict(old, version="1.0.4")
        self.assertTrue(n.should_build(new, None))
        self.assertFalse(n.should_build(new, old))
        self.assertTrue(n.should_build(new, old, force=True))
        for field in ("lite", "upstream", "tree"):
            self.assertTrue(n.should_build(dict(new, **{field: "different"}), old))
        with self.assertRaisesRegex(SystemExit, "Stale"):
            n.should_build(old, new, force=True)
        with self.assertRaisesRegex(SystemExit, "key changed"):
            n.should_build(dict(new, key_sha256="another matching pair"), old, force=True)

    def test_published_metadata(self):
        with patch.object(n, "run", return_value="[]"):
            self.assertIsNone(n.previous())
        with patch.object(n, "run", return_value='[{"tagName":"v9","isLatest":true}]'):
            with self.assertRaisesRegex(SystemExit, "Latest"):
                n.previous()
        with patch.object(n, "run", side_effect=['[{"tagName":"lite-nightly-1.0.1","isLatest":true}]',
                                                 '{"version":"1.0.2","key_sha256":"key"}']):
            with self.assertRaisesRegex(SystemExit, "Invalid published"):
                n.previous()

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.tmp = Path(scratch.name)

    def isolate(self):
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.tmp)

    def test_real_git_merge_conflict_and_packaging_drift(self):
        self.isolate()
        n.run("git", "init", "-q", "-b", "lite")
        n.run("git", "config", "user.name", "Fixture")
        n.run("git", "config", "user.email", "test@example.invalid")

        def commit(path, text):
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            Path(path).write_text(text)
            n.run("git", "add", path)
            n.run("git", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture")

        commit(n.CONFIG, '{"version":"0.1.0"}')
        commit("common", "base")
        n.run("git", "branch", "main")
        commit("common", "local")
        n.run("git", "switch", "-q", "main")
        commit(n.CONFIG, '{"version":"0.1.1"}')
        tree = n.candidate("lite", "main")
        self.assertEqual(n.run("git", "show", f"{tree}:common"), "local")
        commit("src-tauri/Info.plist", "changed")
        with self.assertRaisesRegex(SystemExit, "packaging"):
            n.candidate("lite", "main")
        commit("common", "remote")
        with self.assertRaisesRegex(SystemExit, "    common"):
            n.candidate("lite", "main")

    def test_missing_or_wrong_signed_version(self):
        for stamp in ("", "\tversion:1.0.1"):
            sig = base64.b64encode(f"a\nb\ntrusted comment: file:test{stamp}\nc".encode()).decode()
            with patch.object(n, "run"), self.assertRaisesRegex(SystemExit, "signed version"):
                n.verify_signature(self.tmp / "app", sig, fake_key(1), "1.0.2")

    @patch.dict(os.environ, PUBLISH="true", GITHUB_SHA="abcdef", GITHUB_RUN_NUMBER="2", UPSTREAM="123", TREE="456")
    @patch.object(n, "verify_signature")
    def test_publish_only_after_draft_verified_and_head_rechecked(self, verify):
        self.isolate()
        n.KEY.parent.mkdir()
        n.KEY.write_text(fake_key(1))
        n.OUT.mkdir(parents=True)
        for name in (n.ARCHIVE, n.ARCHIVE + ".sig", n.ZIP):
            (n.OUT / name).write_text("test")
        for failure in ("upload", "digest", "branch", None):
            calls = []

            def fake(*args):
                calls.append(args)
                if "list" in args:
                    return "[]"
                if "ls-remote" in args or "PATCH" in args:
                    return ""
                if "--jq" in args:
                    return "moved" if failure == "branch" and len(calls) > 5 else "abcdef"
                if "draft=true" in args:
                    return '{"id":1}'
                if "upload" in args:
                    if failure == "upload":
                        raise subprocess.CalledProcessError(1, "upload")
                    return ""
                self.assertEqual(args, ("gh", "api", f"repos/{n.REPO}/releases/1"))
                assets = [{"name": f.name, "digest": "sha256:" + n.sha(f.read_bytes())} for f in n.OUT.iterdir()]
                if failure == "digest":
                    assets.pop()
                return json.dumps(dict(draft=True, tag_name="lite-nightly-1.0.2", target_commitish="abcdef", assets=assets))

            with patch.object(n, "run", side_effect=fake):
                if failure:
                    with self.assertRaises((SystemExit, subprocess.CalledProcessError)):
                        n.publish()
                else:
                    n.publish()
            self.assertEqual(sum("PATCH" in call for call in calls), int(not failure))
            verify.assert_called_with(n.OUT / n.ARCHIVE, "test", fake_key(1), "1.0.2")
        feed = json.loads((n.OUT / "latest.json").read_text())
        self.assertEqual(feed["platforms"]["darwin-aarch64"]["url"],
                         f"{n.RELEASES}/download/lite-nightly-1.0.2/{n.ARCHIVE}")
