fn main() {
    // Stamp local installs here so a new revision doesn't recompile ide-host's web server.
    println!("cargo:rerun-if-env-changed=OPENIDEA_LITE_LOCAL_BUILD");
    if let Ok(build) = std::env::var("OPENIDEA_LITE_LOCAL_BUILD") {
        println!("cargo:rerun-if-env-changed=OPENIDEA_BUILD");
        if std::env::var_os("OPENIDEA_BUILD").is_none() {
            println!("cargo:rustc-env=OPENIDEA_BUILD={build}");
        }
    }
    println!("cargo:rustc-check-cfg=cfg(lite_updates)");
    println!("cargo:rustc-check-cfg=cfg(lite_fixture)");
    println!("cargo:rerun-if-env-changed=OPENIDEA_LITE_NIGHTLY_KEY");
    println!("cargo:rerun-if-env-changed=OPENIDEA_LITE_REHEARSAL");
    if cfg!(feature = "lite-rehearsal") && std::env::var_os("OPENIDEA_LITE_REHEARSAL").is_some() {
        assert_eq!(std::env::var("PROFILE").unwrap(), "debug");
        assert_eq!(std::env::var("TARGET").unwrap(), "aarch64-apple-darwin");
        println!("cargo:rustc-cfg=lite_fixture");
        println!("cargo:rustc-cfg=lite_updates");
    } else if std::env::var_os("OPENIDEA_LITE_NIGHTLY_KEY").is_some() {
        assert!(cfg!(feature = "lite-updates") && !cfg!(feature = "lite-rehearsal"));
        assert_eq!(std::env::var("PROFILE").unwrap(), "release");
        assert_eq!(std::env::var("TARGET").unwrap(), "aarch64-apple-darwin");
        println!("cargo:rustc-cfg=lite_updates");
    }
    // Read when the script runs: a path compiled into the script would outlive a move of the checkout.
    let manifest_dir =
        std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"));
    let root = dunce::canonicalize(manifest_dir.parent().unwrap()).expect("worktree root");
    println!("cargo:rustc-env=OPENIDEA_WORKTREE_ROOT={}", root.display());
    // Windows (MSVC): link the Common-Controls v6 manifest into every binary of
    // this package, not only the app's resources, so test executables such as
    // `export_bindings` can load comctl32 and don't exit with
    // STATUS_ENTRYPOINT_NOT_FOUND.
    let mut windows = tauri_build::WindowsAttributes::new();
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let manifest = manifest_dir.join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        // Windows gives the main thread a 1 MB stack by default (macOS and Linux: 8 MB), which
        // unoptimized debug frames overflow (STATUS_STACK_OVERFLOW). Match the 8 MB elsewhere.
        println!("cargo:rustc-link-arg=/STACK:8388608");
    }
    // Tauri embeds the development Dock icon and the default window icon in the binary.
    println!("cargo:rerun-if-changed=icons/icon.icns");
    println!("cargo:rerun-if-changed=icons/32x32.png");
    println!("cargo:rerun-if-changed=icons/dev.icns");
    println!("cargo:rerun-if-changed=icons/dev.png");
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("tauri build");
}
