//! Validate the live installation and each staged replacement before allowing the exchange.
use super::macos_update::{APP, Bundle, Exchange, Install, Owner};
use base64::{Engine, engine::general_purpose::STANDARD};
#[cfg(lite_fixture)]
use std::fs;
#[cfg(lite_fixture)]
use std::io::Read;
use std::io::{Error, Result};
#[cfg(lite_fixture)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri_plugin_updater::Update;

fn invalid(_: impl std::fmt::Display) -> Error {
    Error::other("Invalid Lite bundle")
}

fn require(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(invalid("")) }
}

pub fn destination() -> PathBuf {
    install().applications.join(APP)
}

#[cfg(not(lite_fixture))]
fn applications() -> &'static Path {
    static ROOT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    ROOT.get_or_init(|| {
        let local = dirs::home_dir().map(|home| home.join("Applications"));
        local
            .filter(|dir| std::env::current_exe().ok() == Some(dir.join(APP).join("Contents/MacOS/openidea")))
            .unwrap_or_else(|| PathBuf::from("/Applications"))
    })
}

pub fn install() -> Install<'static> {
    Install {
        owner: Owner::Direct,
        #[cfg(not(lite_fixture))]
        applications: applications(),
        #[cfg(lite_fixture)]
        applications: Path::new(concat!(env!("OPENIDEA_LITE_REHEARSAL"), "/Applications")),
        verify,
    }
}

fn verify(path: &Path) -> Result<(u64, String)> {
    let plist = plist::Value::from_file(path.join("Contents/Info.plist")).map_err(invalid)?;
    let fields = plist.as_dictionary().ok_or_else(|| invalid(""))?;
    let field = |key: &str| fields.get(key).and_then(plist::Value::as_string).ok_or_else(|| invalid(key));
    #[cfg(lite_fixture)]
    let (id, build) = (env!("LITE_FIXTURE_ID"), field("CFBundleVersion")?);
    #[cfg(not(lite_fixture))]
    let (id, build) = {
        require(
            field("OpenIDEALiteDistribution")? == "direct-nightly"
                && field("CFBundleVersion")? == field("CFBundleShortVersionString")?,
        )?;
        ("local.openidea.lite", field("CFBundleVersion")?.strip_prefix("1.0.").ok_or_else(|| invalid(""))?)
    };
    let build: u64 = build.parse().map_err(invalid)?;
    require(
        field("CFBundleIdentifier")? == id
            && field("CFBundleExecutable")? == "openidea"
            && field("CFBundleShortVersionString")? == format!("1.0.{build}"),
    )?;
    let codesign = || Command::new("/usr/bin/codesign");
    let mut check = codesign();
    #[cfg(not(lite_fixture))]
    {
        // Resolve the live team once, before checking the running CDHash at enrollment.
        static TEAM: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        if TEAM.get().is_none() {
            let live = codesign().arg("-dvv").arg(destination()).output()?;
            let details = String::from_utf8_lossy(&live.stderr);
            let team = details.lines().find_map(|s| s.strip_prefix("TeamIdentifier=")).ok_or_else(|| invalid(""))?;
            require(live.status.success() && team.len() == 10 && team.bytes().all(|c| c.is_ascii_alphanumeric()))?;
            let _ = TEAM.set(team.into());
        }
        let team = TEAM.get().ok_or_else(|| invalid(""))?;
        check.arg(format!(r#"-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "{team}""#));
    }
    require(check.args(["--verify", "--strict", "--deep"]).arg(path).output()?.status.success())?;
    let sig = codesign().arg("-dvvv").arg(path).output()?;
    let details = String::from_utf8_lossy(&sig.stderr);
    let hash = details.lines().find_map(|s| s.strip_prefix("CDHash=")).ok_or_else(|| invalid(""))?;
    require(
        sig.status.success()
            && hash.len() == 40
            && details.contains("Mach-O thin (arm64)")
            && details.lines().any(|s| s == format!("Identifier={id}")),
    )?;
    Ok((build, hash.into()))
}

pub fn still_direct() -> bool {
    let absent = |path: PathBuf| matches!(path.symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound);
    #[cfg(lite_fixture)]
    return absent(install().applications.join("OpenIDEA Lite"));
    #[cfg(not(lite_fixture))]
    {
        let Some(home) = dirs::home_dir() else { return false };
        [home.join("Applications"), PathBuf::from("/Applications")]
            .iter()
            .all(|dir| absent(dir.join("OpenIDEA Lite")) && (dir == applications() || absent(dir.join(APP))))
    }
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
    #[cfg(lite_fixture)]
    let version_matches = actual.build.to_string() == env!("OPENIDEA_BUILD");
    #[cfg(not(lite_fixture))]
    let version_matches = format!("1.0.{}", actual.build) == env!("CARGO_PKG_VERSION");
    require(actual.seal == digest.iter().map(|b| format!("{b:02x}")).collect::<String>() && version_matches)?;
    Ok(actual)
}

pub fn ready() -> Result<Bundle> {
    let bundle = running()?;
    #[cfg(not(lite_fixture))]
    if !install().state().try_exists()? {
        install().enroll(&bundle)?;
        return Ok(bundle);
    }
    install().recover(Some(&bundle))?;
    install().enrolled(&bundle)?;
    Ok(bundle)
}

pub fn stage(update: Update, channel: &str, bytes: Vec<u8>, live: Bundle) -> Result<Exchange> {
    update.verify(&bytes).map_err(invalid)?;
    let proof = STANDARD.decode(&update.signature).map_err(invalid)?;
    let signature =
        minisign_verify::Signature::decode(std::str::from_utf8(&proof).map_err(invalid)?).map_err(invalid)?;
    let comment = format!("version:{}\tchannel:{channel}", update.version);
    #[cfg(not(lite_fixture))]
    let comment = format!("{comment}\ttarget:{}", super::TARGET);
    require(signature.trusted_comment() == comment && running()? == live)?;
    let scratch = tempfile::tempdir_in(install().state())?;
    let root = scratch.path().join(APP);
    #[cfg(lite_fixture)]
    extract(&root, &bytes)?;
    #[cfg(not(lite_fixture))]
    super::nightly_feed::extract(&root, &bytes)?;
    #[cfg(not(lite_fixture))]
    require(
        Command::new("/usr/sbin/spctl").args(["--assess", "--type", "execute"]).arg(&root).output()?.status.success(),
    )?;
    let (build, seal) = verify(&root)?;
    require(update.version == format!("1.0.{build}"))?;
    install().stage(&root, (build, &seal), &live)
}

#[cfg(lite_fixture)]
fn extract(root: &Path, bytes: &[u8]) -> Result<()> {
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
    Ok(())
}
