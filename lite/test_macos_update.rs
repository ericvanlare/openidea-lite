use super::*;
use std::os::unix::fs::DirBuilderExt;
use std::{
    env,
    process::{self, Command},
};

fn bundle(app: &Path, version: u64) -> Result<()> {
    let contents = app.join("Contents");
    fs::create_dir_all(contents.join("MacOS"))?;
    fs::copy("/usr/bin/true", contents.join("MacOS/openidea"))?;
    fs::write(
        contents.join("Info.plist"),
        format!(
            r#"<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>local.openidea.lite</string>
    <key>CFBundleExecutable</key><string>openidea</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleVersion</key><string>{version}</string></dict></plist>"#
        ),
    )?;
    require(Command::new("codesign").args(["-f", "-s", "-"]).arg(app).output()?.status.success())
}

// Fixture verifier only. Production needs the approved archive, team, architecture and notarization.
fn verify(app: &Path) -> Result<(u64, String)> {
    let sig = Command::new("codesign").args(["--verify", "--deep", "--strict", "-vvv"]).arg(app).output()?;
    require(sig.status.success())?;
    let desc = Command::new("codesign").arg("-dvvv").arg(app).output()?;
    let text = String::from_utf8_lossy(&desc.stderr);
    require(desc.status.success() && text.contains("Identifier=local.openidea.lite\n"))?;
    let seal = text.lines().find_map(|s| s.strip_prefix("CDHash=")).unwrap_or_default().to_owned();
    let version = Command::new("plutil")
        .args(["-extract", "CFBundleVersion", "raw"])
        .arg(app.join("Contents/Info.plist"))
        .output()?;
    require(version.status.success())?;
    Ok((String::from_utf8_lossy(&version.stdout).trim().parse().unwrap(), seal))
}

fn fixture(test: impl FnOnce(Install, Exchange) -> Result<()>) -> Result<()> {
    let tmp = tempfile::Builder::new().suffix(".noindex").tempdir()?;
    let root = tmp.path().canonicalize()?;
    let i = Install { applications: &root, owner: Owner::Direct, verify };
    let path = root.join(APP);
    let staged = i.state().join(APP);
    fs::DirBuilder::new().mode(0o700).create(i.state())?;
    bundle(&path, 9)?;
    bundle(&staged, 10)?;
    let seal = verify(&staged)?.1;
    assert!(i.prepare((10, &seal)).is_err());
    record(&i.state().join("direct.json"), &Receipt { installed: i.inspect(&path)?, path })?;
    let plan = i.prepare((10, &seal))?;
    test(i, plan)
}

#[test]
fn requires_owner_exact_approval_and_exclusive_lock() -> Result<()> {
    fixture(|mut i, plan| {
        let seal = &plan.candidate.seal;
        for owner in [Owner::Homebrew, Owner::Source, Owner::Unknown] {
            i.owner = owner;
            assert!(i.prepare((10, seal)).is_err());
        }
        i.owner = Owner::Direct;
        assert!(i.prepare((10, "wrong")).is_err());
        assert!(i.prepare((11, seal)).is_err());
        let _lock = i.lock()?;
        assert!(i.apply(plan, || true).is_err());
        assert_eq!(verify(&i.applications.join(APP))?.0, 9);
        Ok(())
    })
}

#[test]
fn stale_receipt_and_ambiguous_journal_fail_closed() -> Result<()> {
    fixture(|i, plan| {
        let seal = plan.candidate.seal.as_str();
        let journal = i.state().join("pending.json");
        fs::write(&journal, b"interrupted")?;
        assert!(i.recover(None).is_err());
        assert!(i.prepare((10, seal)).is_err());
        fs::remove_file(journal)?;
        fs::rename(&plan.old.path, i.applications.join("moved.app"))?;
        bundle(&plan.old.path, 9)?;
        assert!(i.prepare((10, seal)).is_err());
        assert!(i.apply(plan, || true).is_err());
        Ok(())
    })
}

#[test]
fn changed_or_cancelled_offer_never_replaces_the_app() -> Result<()> {
    fixture(|i, plan| {
        let mut reached = false;
        let result = i.apply(plan, || {
            reached = true;
            false
        });
        assert!(reached && result.is_err(), "unexpected cancellation result {result:?}");
        assert_eq!(i.recover(None)?, Recovery::Unapplied);
        let staged = i.state().join(APP);
        let plan = i.prepare((10, &verify(&staged)?.1))?;
        fs::write(staged.join("Contents/MacOS/openidea"), "changed")?;
        assert!(i.apply(plan, || true).is_err());
        assert_eq!(verify(&i.applications.join(APP))?.0, 9);
        Ok(())
    })
}

#[test]
fn external_replacement_before_or_during_exchange() -> Result<()> {
    for late in [false, true] {
        fixture(|i, plan| {
            let live = i.applications.join(APP);
            let other = i.applications.join("newer.app");
            bundle(&other, 11)?;
            let replace = || {
                fs::rename(&live, i.applications.join("previous.app")).unwrap();
                fs::rename(&other, &live).unwrap();
            };
            if !late {
                replace();
            }
            assert!(
                i.apply(plan, || {
                    if late {
                        replace();
                    }
                    true
                })
                .is_err()
            );
            assert_eq!(verify(&live)?.0, 11);
            assert_eq!(verify(&i.state().join(APP))?.0, 10);
            if late {
                assert!(i.recover(None).is_err());
                assert!(i.state().join("pending.json").exists());
            }
            Ok(())
        })?;
    }
    Ok(())
}

#[test]
fn interrupted_exchange() -> Result<()> {
    if let Some(phase) = env::var_os("LITE_FIXTURE_EXIT") {
        let root = env::current_dir()?;
        let i = Install { applications: &root, owner: Owner::Direct, verify };
        let plan = i.prepare((10, &verify(&i.state().join(APP))?.1))?;
        i.apply(plan, || {
            if phase == "before" {
                process::exit(42)
            }
            true
        })?;
        process::exit(42);
    }
    for phase in ["before", "after"] {
        fixture(|i, plan| {
            let child = Command::new(env::current_exe()?)
                .arg("interrupted_exchange")
                .current_dir(i.applications)
                .env("LITE_FIXTURE_EXIT", phase)
                .output()?;
            assert_eq!(child.status.code(), Some(42), "{child:?}");
            let actual = i.inspect(&plan.old.path)?;
            if phase == "before" {
                assert_eq!(actual, plan.old.installed);
                assert_eq!(i.recover(None)?, Recovery::Unapplied);
            } else {
                assert_eq!(actual, plan.candidate);
                assert_eq!(i.recover(Some(&plan.old.installed))?, Recovery::AwaitingLaunch);
                assert!(Command::new(plan.old.path.join("Contents/MacOS/openidea")).status()?.success());
                assert_eq!(i.recover(Some(&actual))?, Recovery::Confirmed);
                // Recreate a stop after persisting the new receipt but before unlinking the journal.
                record(&i.state().join("pending.json"), &plan)?;
                assert_eq!(i.recover(None)?, Recovery::Confirmed);
                assert_eq!(i.receipt()?.installed, actual);
                assert_eq!(i.inspect(&i.state().join(APP))?, plan.old.installed);
            }
            assert_eq!(i.recover(None)?, Recovery::Clear);
            Ok(())
        })?;
    }
    Ok(())
}

#[test]
fn only_rotate_recognized_bundles_after_healthy_launch() -> Result<()> {
    fixture(|i, plan| {
        let live = plan.old.path.clone();
        let first = plan.old.installed.clone();
        i.enrolled(&first)?;
        let next = i.state().join("incoming.app");
        bundle(&next, 11)?;
        let seal = verify(&next)?.1;
        assert!(i.stage(&next, (11, &seal), &first).is_err());
        i.apply(plan, || true)?;
        let second = i.inspect(&live)?;
        assert!(i.enrolled(&second).is_err());
        assert_eq!(i.recover(Some(&second))?, Recovery::Confirmed);
        assert!(i.enrolled(&first).is_err());
        let third = i.stage(&next, (11, &seal), &second)?;
        i.apply(third, || true)?;
        assert_eq!(i.inspect(&live)?.build, 11);
        assert_eq!(i.inspect(&i.state().join(APP))?, second);
        Ok(())
    })
}

#[test]
fn direct_enrollment_preserves_previous_identity_and_incomplete_recovery() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path().canonicalize()?;
    let mut i = Install { applications: &root, owner: Owner::Homebrew, verify };
    let path = root.join(APP);
    bundle(&path, 9)?;
    let live = i.inspect(&path)?;
    assert!(i.enroll(&live).is_err());
    assert!(!i.state().exists());
    i.owner = Owner::Direct;
    i.enroll(&live)?;
    i.enroll(&live)?;
    let before = fs::read(i.state().join("direct.json"))?;
    let mut different = live.clone();
    different.inode += 1;
    assert!(i.enroll(&different).is_err());
    fs::write(i.state().join("pending.json"), b"interrupted")?;
    assert!(i.enroll(&live).is_err());
    assert_eq!(fs::read(i.state().join("direct.json"))?, before);
    Ok(())
}
