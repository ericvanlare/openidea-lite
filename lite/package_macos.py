"""Private LITE-004 rehearsal. Run python3 -B -m lite.package_macos APP NEW_DIRECTORY."""

import ctypes
import hashlib
import os
import plistlib
import re
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

from lite.install_macos import check_bundle
from lite.privacy import member, scan

APP = "OpenIDEA Lite.app"
DMG = "OpenIDEA-Lite-Preview.dmg"
ZIP = "OpenIDEA-Lite-Preview.zip"


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def inspect_app(app):
    check_bundle(app, "local.openidea.lite")
    contents = app / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    version = info.get("CFBundleShortVersionString", "")
    if app.name != APP or info.get("CFBundleName") != APP[:-4]:
        raise ValueError("Unexpected Lite name")
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Unexpected Lite version")
    if info.get("CFBundleIconFile") != "icon.icns" or not (contents / "Resources/icon.icns").is_file():
        raise ValueError("Missing Lite icon")
    binary = contents / "MacOS/openidea"
    for path in (binary, contents / "Resources/bin/openidea"):
        if not path.is_file() or not os.access(path, os.X_OK):
            raise ValueError(f"Missing executable {path}")
    if subprocess.check_output(["lipo", "-archs", binary], text=True).strip() != "arm64":
        raise ValueError("Expected an arm64 executable")
    subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    files = {}
    for path in app.rglob("*"):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ValueError(f"Unexpected bundle entry {path}")
        if path.is_file():
            files[path.relative_to(app)] = (sha256(path), path.stat().st_mode & 0o111)
    return version, files


@contextmanager
def mounted(dmg):
    # Keep the mount outside the staging tree. Never recursively remove a mount point.
    point = Path(tempfile.mkdtemp(suffix=".noindex"))
    try:
        subprocess.run(["hdiutil", "attach", "-quiet", "-readonly", "-nobrowse", "-noautoopen",
                        "-mountpoint", point, dmg], check=True)
        yield point
    finally:
        if point.is_mount():
            try:
                subprocess.run(["hdiutil", "detach", "-quiet", point], check=True)
            except (OSError, subprocess.CalledProcessError) as error:
                raise RuntimeError(f"Could not detach disk image at {point}") from error
        if point.exists():
            point.rmdir()


def verify_layout(root, expected=None, *, disk):
    entries = {p.name for p in root.iterdir()}
    if entries != ({APP, "Applications"} if disk else {APP}):
        raise ValueError("Unexpected package layout")
    if disk and (root / "Applications").readlink() != Path("/Applications"):
        raise ValueError("Invalid Applications shortcut")
    actual = inspect_app(root / APP)
    if expected is not None and actual != expected:
        raise ValueError("Packaged app differs from input")
    if disk:
        for name in actual[1]:
            with (root / APP / name).open("rb") as stream:
                member(name.as_posix(), stream)


def preview_cask(version, url, digest):
    return f'''cask "openidea-lite" do
  version "{version}"
  sha256 "{digest}"

  url "{url}"
  name "OpenIDEA Lite"
  desc "Lightweight macOS fork of OpenIDEA"
  homepage "https://github.com/ericvanlare/openidea-lite"

  depends_on :macos
  depends_on arch: :arm64

  app "{APP}"
end
'''


def make_image(app, folder, dmg):
    folder.mkdir()
    subprocess.run(["ditto", "--norsrc", app, folder / APP], check=True)
    (folder / "Applications").symlink_to("/Applications")
    subprocess.run(["hdiutil", "create", "-quiet", "-format", "UDZO", "-fs", "HFS+",
                    "-volname", "OpenIDEA Lite", "-srcfolder", folder, dmg], check=True)


def make_zip(app, archive, extracted, expected):
    subprocess.run(["ditto", "-c", "-k", "--norsrc", "--keepParent", app, archive], check=True)
    scan(archive)
    subprocess.run(["ditto", "-x", "-k", archive, extracted], check=True)
    verify_layout(extracted, expected, disk=False)


def package(app, output):
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    if output.resolve().is_relative_to(app.resolve()):
        raise ValueError("Output must be outside the app")
    expected = inspect_app(app)
    with tempfile.TemporaryDirectory(dir=output.parent, suffix=".noindex") as tmp:
        work = Path(tmp)
        result = work / "packages"
        result.mkdir(mode=0o700)
        dmg, archive = result / DMG, result / ZIP
        make_image(app, work / "image", dmg)
        make_zip(app, archive, work / "zip", expected)
        with mounted(dmg) as volume:
            verify_layout(volume, expected, disk=True)

        digest = sha256(archive)
        (result / "SHA256SUMS").write_text(f"{sha256(dmg)}  {DMG}\n{digest}  {ZIP}\n")
        (result / "openidea-lite.rb").write_text(preview_cask(expected[0], (output.resolve() / ZIP).as_uri(), digest))
        # RENAME_EXCL prevents a racing install from replacing even an empty directory.
        rename = ctypes.CDLL(None, use_errno=True).renamex_np
        if rename(os.fsencode(result), os.fsencode(output), 0x04):
            err = ctypes.get_errno()
            raise OSError(err, os.strerror(err), output)


if __name__ == "__main__":
    if sys.platform != "darwin" or len(sys.argv) != 3:
        raise SystemExit(__doc__)
    try:
        package(Path(sys.argv[1]).absolute(), Path(sys.argv[2]).absolute())
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError, plistlib.InvalidFileException) as error:
        raise SystemExit(f"Packaging failed: {error}")
    print("Private preview only. Keep both archives and the local cask off public releases.")
