"""Offline release checks. No network calls, signing identity or installed app needed."""

import base64
import io
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import nightly as n
import privacy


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

    def test_nightly_pin_and_channel(self):
        key = n.NIGHTLY_KEY
        key.parent.mkdir()
        self.assertFalse(n.update_pin())
        conf = self.tmp / n.CONFIG
        conf.parent.mkdir()
        conf.write_bytes(Path(n.CONFIG).read_bytes())
        key.write_text(json.loads(conf.read_bytes())["plugins"]["updater"]["pubkey"])
        self.assertRaisesRegex(SystemExit, "stock", n.update_pin)
        key.write_text(fake_key(1))
        self.assertEqual(n.update_pin(), {"nightly_key_sha256": n.sha(n.public_key(fake_key(1)))})
        with self.assertRaisesRegex(SystemExit, "Nightly key changed"):
            n.should_build(dict(key_sha256=None, **n.update_pin()), {"version":"1.0.1"}, True)
        key.with_name("updater.pub").write_text(fake_key(1))
        self.assertRaisesRegex(SystemExit, "Separate", n.update_pin)

    def test_only_exact_signed_nightly_offer_is_valid(self):
        key = n.NIGHTLY_KEY
        key.parent.mkdir()
        conf = self.tmp / n.CONFIG
        conf.parent.mkdir()
        conf.write_bytes(Path(n.CONFIG).read_bytes())
        key.write_text(fake_key(1))
        stamp = "version:1.0.10\tchannel:nightly\ttarget:darwin-aarch64"
        def raw(comment):
            signature = base64.b64encode(f"a\nb\ntrusted comment: {comment}\nc".encode()).decode()
            return n.offer("1.0.10", signature)
        manifest = self.tmp / n.MANIFEST
        valid = raw(stamp)
        with patch.object(n, "run") as run:
            manifest.write_text(valid)
            n.update_manifest(self.tmp, "1.0.10")
            run.assert_called_once()
            for invalid in (raw(stamp+"\tchannel:nightly"), raw(stamp.replace("nightly", "stable")),
                            raw(stamp.replace("darwin-aarch64", "other")), valid.replace("github.com","example.com"),
                            valid.replace("1.0.10", "1.0.11")):
                manifest.write_text(invalid)
                self.assertRaises(SystemExit, n.update_manifest, self.tmp, "1.0.10")
            run.assert_called_once()

    def test_only_published_inputs_suppress_builds(self):
        old = dict(lite="a", upstream="b", tree="c", key_sha256="key", version="1.0.3")
        new = dict(old, version="1.0.4")
        del new["upstream"]  # Prior releases also recorded the temporary merge input.
        self.assertTrue(n.should_build(new, None))
        self.assertFalse(n.should_build(new, old))
        self.assertTrue(n.should_build(new, old, force=True))
        for field in ("lite", "tree"):
            self.assertTrue(n.should_build(dict(new, **{field: "different"}), old))
        with self.assertRaisesRegex(SystemExit, "Stale"):
            n.should_build(old, new, force=True)
        with self.assertRaisesRegex(SystemExit, "key changed"):
            n.should_build(dict(new, key_sha256="another matching pair"), old, force=True)

    def test_direct_download_channel_is_numeric_and_separate(self):
        def release(number, **extra):
            return dict(tag_name=n.NIGHTLY + str(number), target_commitish="a", prerelease=True,
                        immutable=True, **extra)
        pages = [[dict(tag_name="lite-stable-1.0.99"), release(11, draft=True), release(9, draft=False)],
                 [release(10, draft=False)]]
        record = dict(lite="a", tree="b", version="1.0.10")
        with patch.object(n, "run", side_effect=[json.dumps(pages), json.dumps(record)]) as run:
            prior = n.previous_nightly()
            self.assertIn("--paginate", run.call_args_list[0].args)
            self.assertIn(n.NIGHTLY + "10", run.call_args.args)
        new = dict(record, key_sha256=None, version="1.0.12")
        self.assertFalse(n.should_build(new, prior))
        self.assertTrue(n.should_build(new, prior, True))
        with patch.object(n, "run", return_value=json.dumps([pages[1]] * 2)), self.assertRaisesRegex(SystemExit, "Ambiguous"):
            n.previous_nightly()
        with patch.object(n, "run", return_value=json.dumps([[pages[0][1]]])):
            self.assertIsNone(n.previous_nightly())
        with patch.object(n, "run", side_effect=[json.dumps(pages), json.dumps(dict(record, lite="wrong"))]), \
                self.assertRaisesRegex(SystemExit, "source"):
            n.previous_nightly()

    def test_published_metadata(self):
        with patch.object(n, "run", return_value="[]"):
            self.assertIsNone(n.previous())
        with patch.object(n, "run", return_value='[{"tagName":"v9","isLatest":true}]'):
            with self.assertRaisesRegex(SystemExit, "Latest"):
                n.previous()
        with patch.object(n, "run", side_effect=['[{"tagName":"lite-stable-1.0.1","isLatest":true}]',
                                                 '{"version":"1.0.2","key_sha256":"key"}']):
            with self.assertRaisesRegex(SystemExit, "Invalid published"):
                n.previous()

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.tmp = Path(scratch.name)
        self.enterContext(patch.object(n, "NIGHTLY_KEY", self.tmp / "lite/nightly.pub"))

    def isolate(self):
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.tmp)

    @patch.dict(os.environ, PUBLISH="false", FORCE="false", GITHUB_RUN_NUMBER="2")
    def test_plan_uses_only_the_pinned_lite_tree(self):
        self.isolate()
        n.run("git", "init", "-q", "-b", "lite")
        n.run("git", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
              "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "lite")
        head = n.run("git", "rev-parse", "HEAD")
        tree = n.run("git", "rev-parse", "HEAD^{tree}")
        # No upstream remote or network needed, even on a first build.
        with patch.dict(os.environ, GITHUB_SHA=head, GITHUB_OUTPUT="out", GITHUB_STEP_SUMMARY="summary"), \
                patch.object(n, "check_head") as check_head, patch.object(n, "previous", return_value=None), \
                patch.object(n, "previous_nightly", return_value=None):
            n.plan()
            check_head.assert_called_once()
            self.assertEqual(Path("out").read_text().splitlines(), [f"tree={tree}", "build=true"])
            os.environ["GITHUB_SHA"] = "stale"
            with self.assertRaisesRegex(SystemExit, "checkout"):
                n.plan()

    def test_missing_or_wrong_signed_version(self):
        for stamp in ("", "\tversion:1.0.1"):
            sig = base64.b64encode(f"a\nb\ntrusted comment: file:test{stamp}\nc".encode()).decode()
            with patch.object(n, "run"), self.assertRaisesRegex(SystemExit, "signed version"):
                n.verify_signature(self.tmp / "app", sig, fake_key(1), "1.0.2")

    def test_portable_build_flags(self):
        root = self.tmp / "checkout with spaces"
        env = {"RUSTFLAGS": "-C debuginfo=0", "CFLAGS": "-O2", "CARGO_HOME": str(self.tmp / "cache")}
        privacy.remap(env, root)
        rust = env["CARGO_ENCODED_RUSTFLAGS"].split("\x1f")
        self.assertEqual(rust[:2], ["-C", "debuginfo=0"])
        self.assertEqual(shlex.split(env["CFLAGS"])[0], "-O2")
        for path, dest in [(root, "source"), (Path(env["CARGO_HOME"]), "cargo"), (Path.home(), "host")]:
            mapping = f"{path.resolve()}=/build/{dest}"
            self.assertIn("--remap-path-prefix=" + mapping, rust)
            for key in ("CFLAGS", "CXXFLAGS"):
                self.assertIn("-ffile-prefix-map=" + mapping, shlex.split(env[key]))

    def test_privacy_rejects_sensitive_bytes_without_printing_them(self):
        privacy.check(b"file://\0-----BEGIN PRIVATE KEY-----\0/build/cargo/library/src/lib.rs")
        for data in (b"/Users/fixture/.cargo", b"/var/folders/fixture", b"/home/runner/work/fixture",
                     "/Users/fixture".encode("utf-16le"), rb"\/Users\/fixture", b"file:///fixture",
                     b"ghp_" + b"x" * 36, b"-----BEGIN PRIVATE KEY-----\n" + b"x" * 64,
                     base64.b64encode(b"untrusted comment: rsign encrypted secret key\nfixture")):
            with self.assertRaisesRegex(SystemExit, "privacy") as failure:
                privacy.check(data, metadata=True)
            self.assertNotIn("fixture", str(failure.exception))
        with self.assertRaisesRegex(SystemExit, "macOS home"):
            privacy.member("binary", io.BytesIO(b"x" * (4 * 1024 * 1024 - 2) + b"/Users/fixture"))

    def test_binary_file_url_boundaries(self):
        for boundary in (b"\0", b"\x01", b"\x7f", b"\xff"):
            privacy.check(b"file:///" + boundary + b"text/plain")
            privacy.check(b"file:///fixture" + boundary + b"/next")
        for encoding in ("utf-8", "utf-16le", "utf-16be", "utf-32le", "utf-32be"):
            privacy.check("file:///\0text/plain".encode(encoding))
            for url in ("file:///fixture/readme", "FILE:///文档/readme", r"file:\/\/\/fixture\/readme"):
                for offset in range(4):
                    with self.assertRaisesRegex(SystemExit, "file URL"):
                        privacy.check(b"x" * offset + url.encode(encoding))
        with self.assertRaisesRegex(SystemExit, "macOS home"):
            privacy.check(b"file:///\0text/plain\0/Users/fixture/project")
        with self.assertRaisesRegex(SystemExit, "file URL"):
            privacy.member("binary", io.BytesIO(b"x" * (4 * 1024 * 1024 - 4) + b"file:///fixture/leaf"))

    def test_path_diagnostics_use_only_fixed_labels(self):
        for data, labels in [
            (b"/Users/runner/work/fixture/repo", "macOS home, runner workspace"),
            (b"/Users/runner/work/_temp/fixture", "macOS home, runner workspace, runner temp"),
            (b"/Users/runner/.rustup/toolchains/fixture", "macOS home, Rust toolchain"),
            (b"/.cargo/git/checkouts/fixture", "Cargo Git checkout"),
            (b"/opt/hostedtoolcache/fixture", "hosted tool cache"),
            (b"/var/folders/fixture", "macOS temporary directory"),
            (b"/private/tmp/fixture", "macOS private temp"),
            (b"/tmp/fixture/data", "temporary directory"),
            (b"/home/fixture/data", "Linux home"),
            (b"/home/runner/fixture", "Linux runner, Linux home"),
            (rb"C:\Users\fixture", "Windows home"),
            (rb"\/Users\/fixture", "macOS home (normalized)"),
            ("/Users/fixture".encode("utf-16le"), "macOS home (normalized)"),
            (b"file://\0/fixture/data", "file URL (normalized)"),
            (b"FILE:/fixture", "file URL"),
        ]:
            with self.assertRaises(SystemExit) as failure:
                privacy.check(data, metadata=True)
            self.assertEqual(str(failure.exception), f"Release privacy check failed (local path or URL) [{labels}]")

    def test_public_scan_output(self):
        path = self.tmp / "private-filename"
        path.write_bytes(b"prefix/Users/fixture/.cargo/registry/src/private-crate\n::warning::secret\n"
                         b"/Users/fixture/src\0file:///fixture/private")
        result = subprocess.run([sys.executable, "-B", "-m", "lite.privacy", path], capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"Release privacy check failed (local path or URL) "
                                        b"[macOS home, Cargo registry, file URL]\n")

    def test_privacy_checks_compressed_entries(self):
        path = self.tmp / n.ZIP
        for name, data in [("app/.env", b""), ("app/._info", b""), ("app/binary", b"/Users/fixture")]:
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr(name, data)
            with self.assertRaisesRegex(SystemExit, "privacy"):
                privacy.scan(path)
        with tarfile.open(self.tmp / n.ARCHIVE, "w:gz") as tar:
            data = b"file:///fixture"
            item = tarfile.TarInfo("app/info.json")
            item.size = len(data)
            tar.addfile(item, io.BytesIO(data))
        with self.assertRaisesRegex(SystemExit, "privacy"):
            privacy.scan(self.tmp / n.ARCHIVE)

    def test_parallel_build_and_experiment(self):
        workflow = Path(".github/workflows/lite-nightly.yml").read_text()
        self.assertEqual(workflow.count("    needs: plan\n    if: needs.plan.outputs.build == 'true'"), 2)
        self.assertNotIn("needs.verify.", workflow)
        self.assertIn("inputs.fast_profile && 'compiler-experiment' || 'build'", workflow)
        self.assertIn("!inputs.fast_profile && inputs.candidate_recipient", workflow)
        self.assertIn("if: *candidate-only", workflow)
        retry = Path(".github/workflows/lite-retry.yml").read_text()
        self.assertIn('["plan","verify"]', retry)
        self.assertIn("runs?branch=lite&event=schedule&per_page=1", retry)
        self.assertIn('actions/runs/$run/rerun', retry)

    def test_build_has_no_publication_path(self):
        workflow = Path(".github/workflows/lite-nightly.yml").read_text()
        for forbidden in ("contents: write", "secrets.", "LITE_PUBLISH", "lite-binary-", "nightly.py publish"):
            self.assertNotIn(forbidden, workflow)
        self.assertIn('PUBLISH: "false"', workflow)
        self.assertIn("vars.LITE_CANDIDATE_RECIPIENT", workflow)
        self.assertIn("if: steps.seal.outputs.encrypted == 'true'", workflow)
        self.assertFalse(hasattr(n, "publish"))
        with patch.dict(os.environ, PUBLISH="true"), self.assertRaisesRegex(SystemExit, "disabled"):
            n.prepare()
