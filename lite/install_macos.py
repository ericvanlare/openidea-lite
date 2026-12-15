#!/usr/bin/env python3
"""Rebuild OpenIDEA Lite and install it for the current macOS user."""

import ctypes
import fcntl
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = "OpenIDEA Lite.app"
OUTPUT = ROOT / "target/release/bundle/macos" / APP
LSREGISTER = Path(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/"
    "LaunchServices.framework/Support/lsregister"
)


def check_bundle(app):
    if app.is_symlink() or not app.is_dir():
        raise SystemExit(f"Refusing to replace {app}")
    with (app / "Contents/Info.plist").open("rb") as file:
        info = plistlib.load(file)
    if info.get("CFBundleIdentifier") != "local.openidea.lite" or info.get("CFBundleExecutable") != "openidea":
        raise SystemExit(f"Unexpected app identity at {app}")


def check_destination(app):
    if app.exists() or app.is_symlink():
        check_bundle(app)
    processes = subprocess.check_output(["/bin/ps", "-axww", "-o", "comm="], text=True)
    if str(app.resolve() / "Contents/MacOS/openidea") in processes.splitlines():
        raise SystemExit("Quit OpenIDEA Lite and rerun the installer. Your app is unchanged.")


def build():
    tools = tomllib.loads((ROOT / "mise.toml").read_text())["tools"]
    env = dict(os.environ, CARGO_TARGET_DIR=str(ROOT / "target"), RUSTUP_TOOLCHAIN=tools["rust"]["version"])
    # Keep local rebuilds responsive without changing upstream's distribution profile.
    env.setdefault("CARGO_BUILD_JOBS", "2")
    env.setdefault("CARGO_PROFILE_RELEASE_OPT_LEVEL", "1")
    env.setdefault("CARGO_PROFILE_RELEASE_LTO", "false")
    env.setdefault("CARGO_PROFILE_RELEASE_CODEGEN_UNITS", "16")
    local_bin = ROOT / "target/lite-tools/node_modules/.bin"
    if (local_bin / "pnpm").exists():
        env["PATH"] = f"{local_bin}:{env['PATH']}"

    def run(*args):
        subprocess.run(args, cwd=ROOT, env=env, check=True)

    run("pnpm", "install", "--frozen-lockfile")
    run("pnpm", "exec", "vitest", "run", "src/features/lite.test.ts", "src/features/todo/store.test.ts")
    run("cargo", "test", "--locked", "-p", "ide-host", "-p", "ide-workspace", "--test", "lite")
    env["OPENIDEA_BUILD"] = subprocess.check_output(
        ["git", "describe", "--always", "--dirty", "--exclude", "*"], cwd=ROOT, text=True
    ).strip()
    run("pnpm", "exec", "tauri", "build", "--bundles", "app", "--ci", "--", "--locked")


def stage(directory):
    staged = directory / APP
    if OUTPUT.exists() or OUTPUT.is_symlink():
        check_destination(OUTPUT)
        shutil.move(OUTPUT, directory / "previous-build")
    try:
        build()
    finally:
        # Tauri can leave a partial bundle even when packaging fails.
        if OUTPUT.exists():
            shutil.move(OUTPUT, staged)
        if LSREGISTER.exists():
            # A fresh build usually moves before Spotlight ever registers it.
            subprocess.run([LSREGISTER, "-u", OUTPUT], capture_output=True, check=False)
    check_bundle(staged)
    subprocess.run(["codesign", "--force", "--sign", "-", staged], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", staged], check=True)
    subprocess.run([staged / "Contents/Resources/bin/openidea", "--version"], check=True)
    return staged


def publish(staged, installed):
    # macOS renamex_np atomically exchanges nonempty directories on one volume.
    # The old app becomes the temporary directory's responsibility on success.
    rename = ctypes.CDLL(None, use_errno=True).renamex_np
    flags = 0x02 if installed.exists() else 0x04  # RENAME_SWAP or RENAME_EXCL
    if rename(os.fsencode(staged), os.fsencode(installed), flags) != 0:
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err), installed)


def install(applications):
    applications.mkdir(parents=True, exist_ok=True)
    installed = applications / APP
    if OUTPUT.resolve() == installed.resolve():
        raise SystemExit("Build and install paths must be separate.")
    with (applications / ".openidea-lite.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another Lite install is in progress.")
        check_destination(installed)
        with tempfile.TemporaryDirectory(dir=applications, prefix=".lite-", suffix=".noindex") as tmp:
            staged = stage(Path(tmp))
            check_destination(installed)
            publish(staged, installed)
        print(f"Installed {installed}")
        if LSREGISTER.exists() and subprocess.run([LSREGISTER, "-f", installed]).returncode:
            print("Launch Services refresh failed. Open the installed app from Finder.", file=sys.stderr)


if __name__ == "__main__":
    if sys.platform != "darwin" or len(sys.argv) != 1:
        raise SystemExit("Run ./lite/install_macos.py on macOS without arguments.")
    try:
        install(Path.home() / "Applications")
    except (OSError, subprocess.CalledProcessError, plistlib.InvalidFileException) as error:
        raise SystemExit(f"Lite installer: {error}")
