//! LITE-005 transaction for one verified direct installation.
use serde::{Deserialize, Serialize};
use std::ffi::CString;
use std::fs::{self, File};
use std::io::{Error, Result};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub(super) const APP: &str = "OpenIDEA Lite.app";
const STATE: &str = ".lite-update.noindex";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Bundle {
    dev: u64,
    inode: u64,
    pub(super) build: u64,
    pub(super) seal: String,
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

// A concurrently spawned subprocess can briefly retain an inherited descriptor.
struct Lock(File);

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

impl Install<'_> {
    pub(super) fn state(&self) -> PathBuf {
        self.applications.join(STATE)
    }

    fn lock(&self) -> Result<Lock> {
        let dir = self.state();
        require(
            self.owner == Owner::Direct
                && dir.canonicalize()? == dir
                && dir.metadata()?.is_dir()
                && dir.metadata()?.mode() & 0o077 == 0
                && dir.metadata()?.uid() == unsafe { libc::geteuid() },
        )?;
        let lock = File::options()
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW_ANY)
            .open(self.applications.join(".openidea-lite.lock"))?;
        lock.try_lock().map_err(Error::from)?;
        Ok(Lock(lock))
    }

    pub(super) fn inspect(&self, path: &Path) -> Result<Bundle> {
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

    // Only after checking the signed distribution marker and the running executable.
    pub fn enroll(&self, running: &Bundle) -> Result<()> {
        use std::os::unix::fs::DirBuilderExt;
        require(self.owner == Owner::Direct)?;
        let dir = self.state();
        match fs::DirBuilder::new().mode(0o700).create(&dir) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return self.enrolled(running),
            Err(e) => return Err(e),
        }
        let _lock = self.lock()?;
        let path = self.applications.join(APP);
        require(self.inspect(&path)? == *running && fs::read_dir(&dir)?.next().is_none())?;
        record(&dir.join("direct.json"), &Receipt { path, installed: running.clone() })
    }

    pub fn enrolled(&self, running: &Bundle) -> Result<()> {
        let _lock = self.lock()?;
        let live = self.receipt()?;
        require(!pending(&self.state())? && running == &live.installed && self.inspect(&live.path)? == *running)
    }

    /// Replace only a known inactive bundle. An interrupted rotation may leave an
    /// unrecognized file, which requires inspection instead of automatic deletion.
    pub fn stage(&self, incoming: &Path, approved: (u64, &str), running: &Bundle) -> Result<Exchange> {
        let _lock = self.lock()?;
        let dir = self.state();
        let path = dir.join(APP);
        let old = self.receipt()?;
        let candidate = self.inspect(incoming)?;
        require(
            !pending(&dir)?
                && &old.installed == running
                && self.inspect(&old.path)? == *running
                && candidate.dev == running.dev
                && candidate.build > running.build
                && (candidate.build, candidate.seal.as_str()) == approved,
        )?;
        let inactive = dir.join("inactive.json");
        if path.try_exists()? {
            let known: Bundle = serde_json::from_slice(&fs::read(&inactive)?)?;
            require(self.inspect(&path)? == known)?;
            let retired = tempfile::tempdir_in(&dir)?;
            let prior = retired.path().join(APP);
            fs::rename(&path, &prior)?;
            if self.inspect(&prior).ok() != Some(known) {
                let _ = retired.keep();
                return Err(Error::other("Conflicting inactive bundle"));
            }
        }
        let from = CString::new(incoming.as_os_str().as_encoded_bytes())?;
        let to = CString::new(path.as_os_str().as_encoded_bytes())?;
        // SAFETY: valid C strings, exclusive destination.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0 {
            return Err(Error::last_os_error());
        }
        require(self.inspect(&path)? == candidate)?;
        record(&inactive, &candidate)?;
        Ok(Exchange { old, candidate })
    }

    /// Bind the two verified bundles to the offer at staging. The caller retains this plan
    /// with its channel, signature and generation until an authorized exit consumes it.
    #[cfg(test)]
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
        // Check directory identities last. Authorization can take time and an external
        // installer does not participate in our lock.
        for (path, expected) in
            [(self.state().join(APP), &plan.candidate), (plan.old.path.clone(), &plan.old.installed)]
        {
            let meta = path.symlink_metadata()?;
            require(meta.is_dir() && (meta.dev(), meta.ino()) == (expected.dev, expected.inode))?;
        }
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
            record(&dir.join("inactive.json"), &plan.old.installed)?;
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
