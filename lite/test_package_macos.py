"""macOS integration tests for the private packaging rehearsal."""

import hashlib
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from lite import package_macos as mac
from lite.privacy import scan


@unittest.skipUnless(sys.platform == "darwin", "requires macOS disk images")
class PackagingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="Lite rehearsal ", suffix=".noindex")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.app = self.root / mac.APP
        self.output = self.root / "test #1"
        self.contents = self.app / "Contents"
        self.binary = self.contents / "MacOS/openidea"
        self.launcher = self.contents / "Resources/bin/openidea"
        self.binary.parent.mkdir(parents=True)
        self.launcher.parent.mkdir(parents=True)
        subprocess.run(["xcrun", "clang", "-arch", "arm64", "-x", "c", "-", "-o", self.binary],
                       input=b"int main(void) {return 1;}", check=True)
        self.launcher.write_text("#!/bin/sh\nexit 1\n")
        self.launcher.chmod(0o755)
        (self.contents / "Resources/icon.icns").write_bytes(b"test")
        self.plist = self.contents / "Info.plist"
        self.plist.write_bytes(plistlib.dumps(dict(
            CFBundleName="OpenIDEA Lite", CFBundleExecutable="openidea", CFBundleIconFile="icon.icns",
            CFBundleIdentifier="local.openidea.lite", CFBundleShortVersionString="1.2.3", CFBundlePackageType="APPL",
        )))
        self.sign()

    def sign(self):
        subprocess.run(["codesign", "--force", "--sign", "-", self.app], check=True)

    def test_round_trip_and_cask(self):
        before = mac.inspect_app(self.app)
        mac.package(self.app, self.output)
        self.assertEqual(before, mac.inspect_app(self.app))
        self.assertEqual(set(self.root.iterdir()), {self.output, self.app})
        subprocess.run(["shasum", "-a", "256", "-c", "SHA256SUMS"], cwd=self.output, check=True)
        cask = (self.output / "openidea-lite.rb").read_text()
        dmg = self.output / mac.DMG
        scan(dmg)
        with self.assertRaisesRegex(SystemExit, "local path"):
            scan(self.output / "openidea-lite.rb")
        subprocess.run(["hdiutil", "verify", "-quiet", dmg], check=True)
        archive = self.output / mac.ZIP
        self.assertIn(f'url "{archive.resolve().as_uri()}"', cask)
        self.assertIn(f'sha256 "{hashlib.sha256(archive.read_bytes()).hexdigest()}"', cask)
        self.assertIn('version "1.2.3"', cask)
        self.assertIn('depends_on arch: :arm64', cask)
        self.assertNotIn("binary ", cask)
        self.assertNotIn("auto_updates", cask)
        if shutil.which("brew"):
            subprocess.run(["brew", "ruby", "-e", """
require "cask/cask_loader"
require "uri"
require "digest"
cask = Cask::CaskLoader.from_content(File.read("openidea-lite.rb"))
path = URI::DEFAULT_PARSER.unescape(URI.parse(cask.url.to_s).path)
abort unless cask.token == "openidea-lite" && cask.version.to_s == "1.2.3"
abort unless File.identical?(path, "OpenIDEA-Lite-Preview.zip")
abort unless Digest::SHA256.file(path).hexdigest == cask.sha256.to_s
"""], cwd=self.output, env=dict(os.environ, HOMEBREW_NO_AUTO_UPDATE="1", HOMEBREW_NO_ANALYTICS="1"), check=True)

    def test_refuses_output_collisions_and_symlinks(self):
        self.output.mkdir()
        with self.assertRaises(FileExistsError):
            mac.package(self.app, self.output)
        with self.assertRaises(ValueError):
            mac.package(self.app, self.app / "preview")
        alias = self.root / "alias"
        alias.symlink_to(self.app)
        with self.assertRaises(SystemExit):
            mac.package(alias, self.root / "other")

    def test_rejects_invalid_input(self):
        self.launcher.chmod(0o644)
        with self.assertRaisesRegex(ValueError, "executable"):
            mac.package(self.app, self.output)
        self.launcher.chmod(0o755)
        self.launcher.write_text("changed")
        with self.assertRaises(subprocess.CalledProcessError):
            mac.package(self.app, self.output)
        self.sign()
        with patch.object(subprocess, "check_output", return_value="x86_64"):
            with self.assertRaisesRegex(ValueError, "arm64"):
                mac.package(self.app, self.output)
        self.plist.write_bytes(self.plist.read_bytes().replace(b"local.openidea.lite", b"other.openidea.lite"))
        with self.assertRaises(SystemExit):
            mac.package(self.app, self.output)
        self.assertFalse(self.output.exists())

    def test_verification_failure_detaches_and_drops_output(self):
        original = mac.verify_layout
        points = []

        def check(root, expected, *, disk):
            if disk:
                self.assertTrue(root.is_mount())
                points.append(root)
                expected = ("wrong", {})
            original(root, expected, disk=disk)

        with patch.object(mac, "verify_layout", check):
            with self.assertRaisesRegex(ValueError, "differs"):
                mac.package(self.app, self.output)
        self.assertEqual(len(points), 1)
        self.assertFalse(points[0].exists())
        self.assertEqual(list(self.root.iterdir()), [self.app])

    def test_detach_failure_keeps_mount_and_reports_path(self):
        run = subprocess.run
        points = []

        def simulate(args, **kwargs):
            if args[:2] == ["hdiutil", "create"]:
                return
            if args[:2] == ["hdiutil", "attach"]:
                point = args[args.index("-mountpoint") + 1]
                points.append(point)
                self.addCleanup(shutil.rmtree, point)
                run(["ditto", self.app, point / mac.APP], check=True)
                (point / "Applications").symlink_to("/Applications")
                return
            if args[:2] == ["hdiutil", "detach"]:
                self.assertEqual(args[-1], points[0])
                raise subprocess.CalledProcessError(1, "detach")
            return run(args, **kwargs)

        with patch.object(subprocess, "run", simulate), patch.object(Path, "is_mount", return_value=True):
            with self.assertRaisesRegex(RuntimeError, "Could not detach") as caught:
                mac.package(self.app, self.output)
        self.assertIn(str(points[0]), str(caught.exception))
        self.assertTrue((points[0] / mac.APP).is_dir())
        self.assertEqual(list(self.root.iterdir()), [self.app])
