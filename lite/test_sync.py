"""Local Git fixtures for the upstream sync assistant. No network, pushes or app."""

import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import sync
from nightly import CONFIG, run


def git(*args):
    return run("git", *args)


def change(**files):
    for name, content in files.items():
        path = Path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content + "\n")
    git("add", ".")
    git("commit", "-qm", "fixture")
    return git("rev-parse", "HEAD")


ICON = "src-tauri/icons/icon.png"
BASE = '{\n  "version": "0.1.0", "product": "stock"}'
LOCAL = BASE.replace("stock", "lite")
BUMP = BASE.replace("0.1.0", "0.1.1")


class Sync(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.output = self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(patch.multiple(sync, FORK=temp.name, UPSTREAM=temp.name))
        git("init", "-q", "-b", "lite")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgSign", "false")
        change(**{CONFIG: BASE, ICON: "old", "editor": "old"})
        git("branch", "main")
        self.lite = change(**{CONFIG: LOCAL, ICON: "blink", "editor": "lite"})
        git("switch", "-q", "main")

    def detach(self):
        self.upstream = git("rev-parse", "HEAD")
        git("switch", "-q", "--detach", self.lite)

    def test_clean_repeated_and_stale(self):
        change(extra="new")
        self.detach()
        sync.sync()
        self.assertEqual(git("rev-parse", "HEAD"), self.lite)
        sync.sync(True)
        self.assertEqual(git("show", ":extra"), "new")
        git("commit", "-qm", "reviewed merge")
        sync.sync(verify="HEAD")
        sync.sync(verify=git("rev-parse", "HEAD"), auto=True)
        sync.sync(True)
        self.assertIn("Already prepared", self.output.getvalue())
        Path("extra").write_text("different")
        git("commit", "--amend", "--no-edit", "-qa")
        with self.assertRaisesRegex(SystemExit, "differs from the clean"):
            sync.sync(verify="HEAD")
        git("branch", "-f", "main", "HEAD")
        with self.assertRaisesRegex(SystemExit, "Stale"):
            sync.sync(verify="HEAD")
        self.assertEqual(git("rev-parse", "lite"), self.lite)

    def test_brand_and_version_only(self):
        change(**{CONFIG: BUMP, ICON: "upstream", "editor": "other"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve upstream conflicts"):
            sync.sync()
        sync.sync(report=True)
        with self.assertRaisesRegex(SystemExit, "Resolve manually.*\neditor"):
            sync.sync(True)
        self.assertEqual(git("show", ":" + ICON), "blink")
        self.assertEqual(git("show", ":" + CONFIG), LOCAL.replace("0.1.0", "0.1.1"))
        self.assertEqual(git("diff", "--name-only", "--diff-filter=U"), "editor")
        self.assertEqual(git("rev-parse", "HEAD"), self.lite)
        with self.assertRaisesRegex(SystemExit, "Unfinished"):
            sync.sync(True)
        # The editor resolution is eligible, including the retained icon and version bump.
        merge = change(editor="resolved")
        sync.sync(verify=merge, auto=True)
        Path("unrelated").write_text("also changed")
        git("add", ".")
        git("commit", "--amend", "--no-edit", "-q")
        with self.assertRaisesRegex(SystemExit, "outside conflicted paths"):
            sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_auto_blocks_sensitive_inputs_even_if_resolved_away(self):
        change(**{".github/workflows/build.yml": "sensitive", "editor": "other"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.sync(verify=change(editor="resolved"), auto=True)
        git("rm", ".github/workflows/build.yml")
        git("commit", "--amend", "--no-edit", "-q")
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.check_auto(git("merge-base", self.lite, self.upstream), self.upstream, self.lite, "HEAD")

    def test_auto_blocks_packaging_drift_and_renames(self):
        git("mv", ICON, "moved")
        change(**{CONFIG: BUMP.replace("stock", "other")})
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.check_auto("main^", "main", "lite", "lite")
        self.assertFalse(sync.version_only("main^", "main", CONFIG))
        for path in ("lite/nightly.py", "src-tauri/Info.plist", "src-tauri/capabilities/default.json",
                     "scripts/release-prepare.ts", "crates/ide-host/src/trust.rs", "src/platform/updateSource.ts"):
            self.assertRegex(path, sync.REVIEW)

    def test_rename_to_brand_path_is_manual(self):
        destination = "src-tauri/icons/StoreLogo.png"
        git("mv", ICON, destination)
        change(**{destination: "old\nnew"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertNotIn("Resolved " + destination, self.output.getvalue())
        self.assertTrue(git("ls-files", "-u"))

    def test_invalid_config_does_not_hide_other_conflicts(self):
        change(**{CONFIG: "{}", "src/platform/updateSource.ts": "changed"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertIn("Review 'src/platform/updateSource.ts'", self.output.getvalue())
        self.assertEqual(git("diff", "--name-only", "--diff-filter=U"), CONFIG)

    def test_packaging_and_delete_require_review(self):
        git("rm", ICON)
        change(**{CONFIG: BUMP.replace("stock", "other")})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertEqual(set(git("diff", "--name-only", "--diff-filter=U").splitlines()), {ICON, CONFIG})

    def test_noop_and_dirty_or_attached_checkout(self):
        sync.sync(True)
        self.assertIn("Already integrated", self.output.getvalue())
        change(extra="new")
        with self.assertRaisesRegex(SystemExit, "detached"):
            sync.sync(True)
        self.detach()
        Path("editor").write_text("unsaved")
        with self.assertRaisesRegex(SystemExit, "detached"):
            sync.sync(True)
        self.assertEqual(Path("editor").read_text(), "unsaved")

    def test_remote_moved_during_planning(self):
        change(extra="new")
        self.detach()
        pair = self.lite, self.upstream
        with patch.object(sync, "heads", side_effect=[pair, pair[::-1]]):
            with self.assertRaisesRegex(SystemExit, "Stale"):
                sync.sync(True)
        self.assertFalse(git("branch", "--list", "sync/*"))
