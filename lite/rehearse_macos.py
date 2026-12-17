"""Run from the repo root on Apple Silicon with pnpm, cached Cargo dependencies and Minisign 2."""
import argparse
import base64
import http.server
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile
import tempfile
import uuid

APP = "OpenIDEA Lite.app"
CHANNELS = ("stable", "nightly")


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def encoded(path):
    return base64.b64encode(path.read_bytes()).decode()


def build(root, number, env):
    version = f"1.0.{number}"
    config = dict(version=version, identifier=env["LITE_FIXTURE_ID"],
                  app=dict(withGlobalTauri=True), build=dict(frontendDist=str(root / "ui")),
                  plugins=dict(updater=dict(requireSignedVersion=True, dangerousInsecureTransportProtocol=True)))
    run("cargo", "build", "--locked", "--offline", "-p", "openidea", "--features", "lite-rehearsal",
        "--bin", "openidea", env=dict(env, TAURI_CONFIG=json.dumps(config), OPENIDEA_BUILD=str(number)))
    path = root / str(number) / APP
    contents = path / "Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Resources").mkdir()
    plist = dict(CFBundleIdentifier=env["LITE_FIXTURE_ID"], CFBundleName="Lite Rehearsal",
                 CFBundleExecutable="openidea", CFBundlePackageType="APPL", CFBundleVersion=str(number),
                 CFBundleShortVersionString=version, CFBundleIconFile="icon.icns", NSHighResolutionCapable=True)
    (contents / "Info.plist").write_bytes(plistlib.dumps(plist))
    shutil.copy("src-tauri/icons/icon.icns", contents / "Resources")
    run("/usr/bin/strip", "-S", "-x", "-o", contents / "MacOS/openidea", "target/debug/openidea")
    run("/usr/bin/codesign", "--force", "--sign", "-", path)
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", path)
    return path


def enroll(root, original):
    live = root / "Applications" / APP
    state = live.parent / ".lite-update.noindex"
    state.mkdir(mode=0o700, parents=True)
    shutil.copytree(original, live)
    details = subprocess.run(["/usr/bin/codesign", "-dvvv", live], check=True, capture_output=True)
    seal = re.search(r"^CDHash=(.*)$", details.stderr.decode(), re.M).group(1)
    installed = dict(dev=live.stat().st_dev, inode=live.stat().st_ino, build=9, seal=seal)
    (state / "direct.json").write_text(json.dumps(dict(path=str(live), installed=installed)))
    (live.parent / "openidea.properties").write_text("".join(
        f"OPENIDEA_{key}_DIR={root}/profile/{key}\n" for key in ["CONFIG", "DATA", "LOCAL_DATA", "LOG"]))
    return live


class Feed(http.server.BaseHTTPRequestHandler):
    routes = {}

    def do_GET(self):
        path = self.routes.get(self.path)
        if not path:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        with path.open("rb") as source:
            shutil.copyfileobj(source, self.wfile)


def prepare(root, port):
    env = dict(os.environ, OPENIDEA_LITE_REHEARSAL=str(root), LITE_FEED_PORT=str(port),
               CARGO_TARGET_DIR=str(Path("target").resolve()),
               LITE_FIXTURE_ID="local.openidea.lite.rehearsal.x" + uuid.uuid4().hex[:12])
    for channel in CHANNELS:
        public = root / (channel + ".pub")
        run("minisign", "-G", "-E", "-W", "-s", root / (channel + ".key"), "-p", public)
        env["LITE_" + channel.upper() + "_KEY"] = encoded(public)
    run("pnpm", "exec", "vite", "build", "--outDir", root / "ui", env=dict(env, VITE_LITE_REHEARSAL="1"))
    original, updated = (build(root, n, env) for n in (9, 10))
    archive = root / "app.tar.gz"
    with tarfile.open(archive, "w:gz", compresslevel=1) as tar:
        for file in updated.rglob("*"):
            if file.is_file():
                tar.add(file, arcname=file.relative_to(updated.parent))
    for channel in CHANNELS:
        secret = root / (channel + ".key")
        signature = root / (channel + ".sig")
        run("minisign", "-S", "-W", "-s", secret, "-m", archive, "-x", signature,
            "-t", "version:1.0.10\tchannel:" + channel)
        secret.unlink()
        url = f"http://127.0.0.1:{port}/{channel}/app.tar.gz"
        manifest = root / (channel + ".json")
        platform = dict(signature=encoded(signature), url=url)
        manifest.write_text(json.dumps(dict(version="1.0.10", platforms={"darwin-aarch64": platform})))
        Feed.routes[f"/{channel}/latest.json"] = manifest
        Feed.routes[f"/{channel}/app.tar.gz"] = archive
    return enroll(root, original)


def verify(root):
    for channel in CHANNELS:
        route = f"/{channel}/latest.json"
        manifest = json.loads(Feed.routes[route].read_text())
        signature = root / (channel + ".sig")
        if encoded(signature) != manifest["platforms"]["darwin-aarch64"]["signature"]:
            raise ValueError("Unexpected signature in manifest")
        run("minisign", "-V", "-m", Feed.routes[f"/{channel}/app.tar.gz"], "-x", signature,
            "-p", root / (channel + ".pub"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build and verify two disposable macOS apps without opening windows.")
    parser.add_argument("--desktop", action="store_true", help="Also launch the test IDE and serve its updates")
    args = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(suffix=".noindex") as tmp, http.server.ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server:
        root = Path(tmp).resolve()
        app = prepare(root, server.server_port)
        verify(root)
        if not args.desktop:
            print("Both update signatures verified. No IDE was launched.")
            raise SystemExit(0)
        print("Test with disposable projects. Quit the test IDE before pressing Ctrl-C to remove", app, flush=True)
        run("/usr/bin/open", "-n", app)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
