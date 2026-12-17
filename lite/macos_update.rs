//! Private LITE-005 transaction. Only the offline rehearsal links this until release verification.
use serde::{Deserialize, Serialize};
use std::ffi::CString;
use std::fs::{self, File};
use std::io::{Error, Result};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

const APP: &str = "OpenIDEA Lite.app";
const STATE: &str = ".lite-update.noindex";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Bundle {
    dev: u64,
    inode: u64,
    build: u64,
    seal: String,
}

#[derive(Serialize, Deserialize, PartialEq)]
struct Receipt {
    path: PathBuf,
    installed: Bundle,
}

#[derive(Serialize, Deserialize)]
pub struct Exchange {
    old: Receipt,
    candidate: Bundle,
}

#[derive(Debug, PartialEq)]
pub enum Recovery {
    Clear,
    Unapplied,
    AwaitingLaunch,
    Confirmed,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Owner {
    Direct,
    Homebrew,
    Source,
    Unknown,
}

pub struct Install<'a> {
    // Only a trusted direct distribution can enroll an installation. A cask, a source build
    // or unknown ownership has no authority even if an old receipt is still present.
    pub owner: Owner,
    pub applications: &'a Path,
    pub verify: fn(&Path) -> Result<(u64, String)>,
}

fn require(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(Error::other("Conflicting installation. Preserve .lite-update.noindex for recovery.")) }
}

fn pending(dir: &Path) -> Result<bool> {
    match dir.join("pending.json").symlink_metadata() {
        Ok(meta) => {
            require(meta.is_file())?;
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn record(path: &Path, value: &impl Serialize) -> Result<()> {
    let dir = path.parent().unwrap();
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(tmp.as_file_mut(), value)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    File::open(dir)?.sync_all()
}

impl Install<'_> {
    fn state(&self) -> PathBuf {
        self.applications.join(STATE)
    }

    fn lock(&self) -> Result<File> {
        let dir = self.state();
        require(
            self.owner == Owner::Direct
                && dir.canonicalize()? == dir
                && dir.metadata()?.is_dir()
                && dir.metadata()?.mode() & 0o077 == 0,
        )?;
        let lock = File::options()
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW_ANY)
            .open(self.applications.join(".openidea-lite.lock"))?;
        lock.try_lock().map_err(Error::from)?;
        Ok(lock)
    }

    fn inspect(&self, path: &Path) -> Result<Bundle> {
        let meta = path.symlink_metadata()?;
        require(meta.is_dir() && path.canonicalize()? == path)?;
        let (build, seal) = (self.verify)(path)?;
        require(!seal.is_empty())?;
        Ok(Bundle { dev: meta.dev(), inode: meta.ino(), build, seal })
    }

    fn receipt(&self) -> Result<Receipt> {
        let path = self.state().join("direct.json");
        require(path.symlink_metadata()?.is_file())?;
        let receipt: Receipt = serde_json::from_slice(&fs::read(path)?)?;
        require(receipt.path == self.applications.join(APP))?;
        Ok(receipt)
    }

    fn matches(&self, plan: &Exchange, swapped: bool) -> Result<bool> {
        let (live, staged) =
            if swapped { (&plan.candidate, &plan.old.installed) } else { (&plan.old.installed, &plan.candidate) };
        Ok(self.inspect(&plan.old.path)? == *live && self.inspect(&self.state().join(APP))? == *staged)
    }

    /// Bind the two verified bundles to the offer at staging. The caller retains this plan
    /// with its channel, signature and generation until an authorized exit consumes it.
    pub fn prepare(&self, approved: (u64, &str)) -> Result<Exchange> {
        let _lock = self.lock()?;
        let old = self.receipt()?;
        let candidate = self.inspect(&self.state().join(APP))?;
        require(
            !pending(&self.state())?
                && self.inspect(&old.path)? == old.installed
                && candidate.dev == old.installed.dev
                && candidate.build > old.installed.build
                && (candidate.build, candidate.seal.as_str()) == approved,
        )?;
        Ok(Exchange { old, candidate })
    }

    pub fn apply(&self, plan: Exchange, authorized: impl FnOnce() -> bool) -> Result<()> {
        let _lock = self.lock()?;
        let journal = self.state().join("pending.json");
        require(!pending(&self.state())? && self.receipt()? == plan.old && self.matches(&plan, false)?)?;
        let from = CString::new(self.state().join(APP).as_os_str().as_encoded_bytes())?;
        let to = CString::new(plan.old.path.as_os_str().as_encoded_bytes())?;
        record(&journal, &plan)?;
        require(self.matches(&plan, false)? && self.receipt()? == plan.old && authorized())?;
        // SAFETY: both paths are live null-terminated strings. An external writer can
        // still race the exchange. Never discard or swap back an unexpected bundle.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } != 0 {
            return Err(Error::last_os_error());
        }
        require(self.matches(&plan, true)? && self.receipt()? == plan.old)
    }

    /// Only a matching healthy launch advances enrollment. Never authorize a swap from disk.
    pub fn recover(&self, healthy: Option<&Bundle>) -> Result<Recovery> {
        let _lock = self.lock()?;
        let dir = self.state();
        let journal = dir.join("pending.json");
        if !pending(&dir)? {
            return Ok(Recovery::Clear);
        }
        let plan: Exchange = serde_json::from_slice(&fs::read(&journal)?)?;
        let receipt = self.receipt()?;
        require(plan.old.path == receipt.path && plan.candidate.build > plan.old.installed.build)?;
        let result = if self.matches(&plan, false)? {
            require(receipt == plan.old)?;
            Recovery::Unapplied
        } else {
            require(self.matches(&plan, true)?)?;
            if receipt == plan.old {
                if healthy != Some(&plan.candidate) {
                    return Ok(Recovery::AwaitingLaunch);
                }
                record(&dir.join("direct.json"), &Receipt { path: receipt.path, installed: plan.candidate.clone() })?;
            } else {
                // Process stopped between updating the receipt and clearing the journal.
                require(receipt.installed == plan.candidate)?;
            }
            Recovery::Confirmed
        };
        fs::remove_file(journal)?;
        File::open(dir)?.sync_all()?;
        Ok(result)
    }
}

#[cfg(test)]
#[path = "test_macos_update.rs"]
mod tests;
