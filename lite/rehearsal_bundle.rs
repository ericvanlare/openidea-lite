//! Private ad hoc fixtures only. Public distribution needs Developer ID and Gatekeeper.
use super::macos_update::{APP, Bundle, Exchange, Install, Owner};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::fs;
use std::io::{Error, Read, Result};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri_plugin_updater::Update;

fn invalid(_: impl std::fmt::Display) -> Error {
    Error::other("Invalid rehearsal bundle")
}

fn require(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(invalid("")) }
}

pub fn destination() -> PathBuf {
    install().applications.join(APP)
}

pub fn install() -> Install<'static> {
    Install {
        owner: Owner::Direct,
        applications: Path::new(concat!(env!("OPENIDEA_LITE_REHEARSAL"), "/Applications")),
        verify,
    }
}

fn verify(path: &Path) -> Result<(u64, String)> {
    let plist = plist::Value::from_file(path.join("Contents/Info.plist")).map_err(invalid)?;
    let fields = plist.as_dictionary().ok_or_else(|| invalid(""))?;
    let field = |key: &str| fields.get(key).and_then(plist::Value::as_string).ok_or_else(|| invalid(key));
    let build: u64 = field("CFBundleVersion")?.parse().map_err(invalid)?;
    require(
        field("CFBundleIdentifier")? == env!("LITE_FIXTURE_ID")
            && field("CFBundleExecutable")? == "openidea"
            && field("CFBundleShortVersionString")? == format!("1.0.{build}"),
    )?;
    let codesign = || Command::new("/usr/bin/codesign");
    require(codesign().args(["--verify", "--strict", "--deep"]).arg(path).output()?.status.success())?;
    let sig = codesign().arg("-dvvv").arg(path).output()?;
    let details = String::from_utf8_lossy(&sig.stderr);
    let hash = details.lines().find_map(|s| s.strip_prefix("CDHash=")).ok_or_else(|| invalid(""))?;
    require(
        sig.status.success()
            && hash.len() == 40
            && details.contains("Mach-O thin (arm64)")
            && details.lines().any(|s| s == concat!("Identifier=", env!("LITE_FIXTURE_ID"))),
    )?;
    Ok((build, hash.into()))
}

pub fn still_direct() -> bool {
    matches!(install().applications.join("OpenIDEA Lite").symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
}

fn running() -> Result<Bundle> {
    let live = destination();
    require(std::env::current_exe()? == live.join("Contents/MacOS/openidea") && still_direct())?;
    let actual = install().inspect(&live)?;
    unsafe extern "C" {
        fn csops(pid: libc::pid_t, op: u32, address: *mut u8, length: usize) -> i32;
    }
    let mut digest = [0u8; 20];
    // SAFETY: CS_OPS_CDHASH reads this process's 20-byte cdhash into a live buffer.
    require(unsafe { csops(libc::getpid(), 5, digest.as_mut_ptr(), digest.len()) } == 0)?;
    require(
        actual.seal == digest.iter().map(|b| format!("{b:02x}")).collect::<String>()
            && actual.build.to_string() == env!("OPENIDEA_BUILD"),
    )?;
    Ok(actual)
}

pub fn ready() -> Result<Bundle> {
    let bundle = running()?;
    install().recover(Some(&bundle))?;
    install().enrolled(&bundle)?;
    Ok(bundle)
}

pub fn stage(update: Update, channel: &str, bytes: Vec<u8>, live: Bundle) -> Result<Exchange> {
    update.verify(&bytes).map_err(invalid)?;
    let proof = STANDARD.decode(&update.signature).map_err(invalid)?;
    let signature =
        minisign_verify::Signature::decode(std::str::from_utf8(&proof).map_err(invalid)?).map_err(invalid)?;
    require(
        signature.trusted_comment() == format!("version:{}\tchannel:{channel}", update.version) && running()? == live,
    )?;
    let scratch = tempfile::tempdir_in(install().state())?;
    let root = scratch.path().join(APP);
    let stream = flate2::read::GzDecoder::new(bytes.as_slice()).take(1 << 30);
    let mut archive = tar::Archive::new(stream);
    for entry in archive.entries()? {
        let mut entry = entry?;
        let relative = entry.path()?.strip_prefix(APP).map_err(invalid)?.to_owned();
        let name = relative.to_str().ok_or_else(|| invalid(""))?;
        let executable = name == "Contents/MacOS/openidea";
        require(
            entry.header().entry_type().is_file()
                && (executable
                    || matches!(
                        name,
                        "Contents/Info.plist"
                            | "Contents/Resources/icon.icns"
                            | "Contents/_CodeSignature/CodeResources"
                    )),
        )?;
        let output = root.join(relative);
        fs::create_dir_all(output.parent().unwrap())?;
        let mut file = fs::File::options()
            .write(true)
            .create_new(true)
            .mode(if executable { 0o755 } else { 0o644 })
            .open(output)?;
        require(std::io::copy(&mut entry, &mut file)? == entry.size())?;
    }
    let (build, seal) = verify(&root)?;
    require(update.version == format!("1.0.{build}"))?;
    install().stage(&root, (build, &seal), &live)
}
