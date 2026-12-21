"""Run with python3 -B -m unittest lite.test_install_macos on macOS."""

import fcntl
import json
import os
import plistlib
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from lite import install_macos as installer, package_macos


class BuildTests(unittest.TestCase):
    def test_local_build_scopes_revision_to_desktop(self):
        with (
            patch.dict(os.environ, {"OPENIDEA_BUILD": "inherited", "PATH": os.defpath}, clear=True),
            patch.object(subprocess, "check_output", return_value="abc123\n"),
            patch.object(subprocess, "run") as run,
        ):
            installer.build()
        env = run.call_args.kwargs["env"]
        self.assertNotIn("OPENIDEA_BUILD", env)
        self.assertEqual(env["OPENIDEA_LITE_LOCAL_BUILD"], "abc123")
        self.assertEqual(env["CARGO_PROFILE_RELEASE_INCREMENTAL"], "true")
        self.assertEqual(env["OPENIDEA_LITE_DEV"], "1")
        args = run.call_args.args[0]
        config = json.loads((installer.ROOT / args[args.index("--config") + 1]).read_text())
        self.assertEqual(config["productName"] + ".app", installer.APP)
        self.assertEqual(config["identifier"], installer.DEV_ID)
        self.assertIn("icons/dev.icns", config["bundle"]["icon"])


class InstallerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(suffix=".noindex")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.apps = self.root / "Applications"
        self.installed = self.apps / installer.APP
        self.system = self.root / "system" / installer.APP
        self.enterContext(patch.object(installer, "SYSTEM_APP", self.system))
        self.output = self.root / "build directory" / installer.APP
        for key, value in (("OUTPUT", self.output), ("LSREGISTER", self.root / "unused")):
            self.enterContext(patch.object(installer, key, value))
        self.build = self.enterContext(patch.object(installer, "build", side_effect=self.bundle))

    def bundle(self):
        # Use a tiny Mach-O to exercise real signing, the launcher and renamex_np.
        contents = self.output / "Contents"
        (contents / "MacOS").mkdir(parents=True)
        (contents / "Resources/bin").mkdir(parents=True)
        info = dict(
            CFBundleIdentifier="local.openidea.lite.dev", CFBundleExecutable="openidea", CFBundlePackageType="APPL"
        )
        (contents / "Info.plist").write_bytes(plistlib.dumps(info))
        shutil.copy("/usr/bin/true", contents / "MacOS/openidea")
        shutil.copy(installer.ROOT / "src-tauri/cli/openidea", contents / "Resources/bin/openidea")

    def assert_preserved(self, previous):
        self.assertEqual(previous, self.installed.stat().st_ino)
        self.assertEqual(list(self.root.rglob("*.app")), [self.installed])

    def test_fresh_install_and_update_consume_the_output(self):
        installer.install(self.apps)
        previous = self.installed.stat().st_ino
        self.bundle()  # A leftover from a manual Tauri build.
        installer.install(self.apps)
        self.assertNotEqual(previous, self.installed.stat().st_ino)
        self.assertEqual(list(self.root.rglob("*.app")), [self.installed])

    def test_system_copy_blocks_a_second_install_before_and_during_build(self):
        self.system.mkdir(parents=True)
        with self.assertRaisesRegex(SystemExit, "one copy"):
            installer.install(self.apps)
        self.build.assert_not_called()
        self.system.rmdir()

        def competing_install():
            self.bundle()
            self.system.mkdir()

        self.build.side_effect = competing_install
        with self.assertRaisesRegex(SystemExit, "one copy"):
            installer.install(self.apps)
        self.assertTrue(self.system.is_dir())
        self.assertFalse(self.installed.exists())

    def test_dev_install_preserves_release_and_rejects_swapped_identities(self):
        self.assertEqual(package_macos.APP, "OpenIDEA Lite.app")
        self.bundle()
        self.apps.mkdir()
        release = self.output.rename(self.apps / package_macos.APP)
        plist = release / "Contents/Info.plist"
        info = plistlib.loads(plist.read_bytes())
        info["CFBundleIdentifier"] = "local.openidea.lite"
        plist.write_bytes(plistlib.dumps(info))
        before = release.stat().st_ino
        installer.install(self.apps)
        self.assertEqual(release.stat().st_ino, before)
        self.assertEqual(self.installed.name, "OpenIDEA Lite Dev.app")
        with self.assertRaisesRegex(SystemExit, "Unexpected app identity"):
            package_macos.inspect_app(self.installed)
        shutil.rmtree(self.installed)
        release.rename(self.installed)
        with self.assertRaisesRegex(SystemExit, "Unexpected app identity"):
            installer.install(self.apps)
        self.assert_preserved(before)

    def test_rebuild_leaves_direct_install_and_recovery_alone(self):
        installer.install(self.apps)
        previous = self.installed.stat().st_ino
        private = self.apps / ".lite-update.noindex"
        private.mkdir()
        for name in ("pending.json", "direct.json"):
            (private / name).write_text(name)
        before = {p: (p.stat().st_ino, p.read_bytes()) for p in private.iterdir()}
        with (self.apps / ".openidea-lite.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            installer.install(self.apps)
        self.assertNotEqual(self.installed.stat().st_ino, previous)
        self.assertEqual({p: (p.stat().st_ino, p.read_bytes()) for p in private.iterdir()}, before)

    def test_dev_lock_blocks_competing_dev_build(self):
        self.apps.mkdir()
        with (self.apps / ".openidea-lite-dev.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaisesRegex(SystemExit, "Another Lite Dev install"):
                installer.install(self.apps)
            self.build.assert_not_called()

    def test_partial_build_failure_preserves_install(self):
        installer.install(self.apps)
        previous = self.installed.stat().st_ino

        def fail():
            self.output.mkdir(parents=True)
            raise subprocess.CalledProcessError(1, "tauri")

        self.build.side_effect = fail
        with self.assertRaises(subprocess.CalledProcessError):
            installer.install(self.apps)
        self.assert_preserved(previous)

    def test_opening_lite_during_build_cancels_the_swap(self):
        installer.install(self.apps)
        previous = self.installed.stat().st_ino
        running = str(self.installed.resolve() / "Contents/MacOS/openidea")
        with patch.object(subprocess, "check_output", side_effect=["", running]):
            with self.assertRaisesRegex(SystemExit, "Quit OpenIDEA Lite"):
                installer.install(self.apps)
        self.assert_preserved(previous)

    def test_concurrent_install_wins_during_build(self):
        def competing_build():
            self.bundle()
            shutil.copytree(self.output, self.installed)
            (self.installed / "other").touch()

        self.build.side_effect = competing_build
        with self.assertRaisesRegex(SystemExit, "changed"):
            installer.install(self.apps)
        self.assertTrue((self.installed / "other").exists())

    def test_late_fresh_install_never_replaces_a_competitor(self):
        original = installer.publish

        def competing_publish(staged, installed, replace):
            shutil.copytree(staged, installed)
            (installed / "other").touch()
            original(staged, installed, replace)

        with patch.object(installer, "publish", competing_publish), self.assertRaises(FileExistsError):
            installer.install(self.apps)
        self.assertTrue((self.installed / "other").exists())

    def test_late_competitor_survives_cleanup(self):
        installer.install(self.apps)
        original = installer.publish

        def competing_publish(staged, installed, replace):
            installed.rename(self.root / "retired")
            shutil.copytree(staged, installed)
            (installed / "other").touch()
            original(staged, installed, replace)

        with patch.object(installer, "publish", competing_publish), self.assertRaisesRegex(SystemExit, "preserved"):
            installer.install(self.apps)
        self.assertEqual(len(list(self.apps.rglob("other"))), 1)

    def test_partial_competitor_reports_recovery_path(self):
        installer.install(self.apps)
        original = installer.publish

        def competing_publish(staged, installed, replace):
            (installed / "Contents/Info.plist").write_bytes(b"<plist><dict>")
            original(staged, installed, replace)

        with patch.object(installer, "publish", competing_publish), self.assertRaises(SystemExit) as error:
            installer.install(self.apps)
        recovered, = self.apps.glob(".lite-*.noindex")
        self.assertIn(str(recovered), str(error.exception))
        self.assertEqual((recovered / installer.APP / "Contents/Info.plist").read_bytes(), b"<plist><dict>")

    def test_refuses_a_symlink_to_another_application(self):
        self.apps.mkdir()
        self.installed.symlink_to(self.apps / "OpenIDEA.app")
        with self.assertRaisesRegex(SystemExit, "Refusing"):
            installer.install(self.apps)
        self.build.assert_not_called()
        self.assertTrue(self.installed.is_symlink())

    def test_broken_launcher_cannot_replace_the_installed_app(self):
        installer.install(self.apps)
        previous = self.installed.stat().st_ino

        def broken():
            self.bundle()
            shutil.copy("/usr/bin/false", self.output / "Contents/MacOS/openidea")

        self.build.side_effect = broken
        with self.assertRaises(subprocess.CalledProcessError):
            installer.install(self.apps)
        self.assert_preserved(previous)
