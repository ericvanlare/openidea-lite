//! Default TypeScript SDK selection in trusted vs untrusted projects (#11261).

use ide_core::settings::Settings;
use ide_language::LanguageServerConfig;
use ide_sdk::apply::{WorkspaceTrust, configure_server, configure_server_with_trust, tsdk, tsdk_with_trust};
use std::path::Path;

fn server(name: &str) -> LanguageServerConfig {
    toml::from_str(&format!("name = {name:?}\ncommand = {name:?}")).unwrap()
}

fn install_project_ts(dir: &Path) -> std::path::PathBuf {
    let lib = dir.join("node_modules/typescript/lib");
    std::fs::create_dir_all(&lib).unwrap();
    std::fs::write(lib.join("tsserver.js"), "").unwrap();
    std::fs::write(lib.join("typescript.js"), "").unwrap();
    lib
}

fn install_native_ts7(dir: &Path) -> std::path::PathBuf {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        os => os,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        arch => arch,
    };
    let modules = dir.join("node_modules");
    std::fs::create_dir_all(modules.join("typescript/lib")).unwrap();
    std::fs::write(modules.join("typescript/package.json"), r#"{"name":"typescript","version":"7.0.2"}"#).unwrap();
    let exe = if cfg!(windows) { "tsc.exe" } else { "tsc" };
    let native = modules.join(format!("@typescript/typescript-{os}-{arch}/lib")).join(exe);
    std::fs::create_dir_all(native.parent().unwrap()).unwrap();
    std::fs::write(&native, "").unwrap();
    native
}

#[test]
fn default_settings_prefer_project_typescript_in_trusted_project() {
    let tmp = tempfile::tempdir().unwrap();
    let lib = install_project_ts(tmp.path());

    let s = Settings::default();
    assert_eq!(s.languages.typescript.version, "auto");
    assert_eq!(tsdk(tmp.path(), &s), Some(lib.clone()));

    let mut cfg = server("vtsls");
    configure_server(&mut cfg, tmp.path(), tmp.path(), &s);
    let opts = serde_json::to_value(cfg.initialization_options.expect("vtsls init options")).unwrap();
    assert_eq!(opts["typescript"]["tsdk"], lib.to_string_lossy().as_ref());

    let mut tsls = server("typescript-language-server");
    configure_server(&mut tsls, tmp.path(), tmp.path(), &s);
    let opts = serde_json::to_value(tsls.initialization_options.expect("tsls init options")).unwrap();
    assert_eq!(opts["tsserver"]["path"], lib.join("tsserver.js").to_string_lossy().as_ref());
}

#[test]
fn untrusted_projects_never_load_project_typescript() {
    let tmp = tempfile::tempdir().unwrap();
    let lib = install_project_ts(tmp.path());

    for version in ["auto", "", "workspace", lib.to_string_lossy().as_ref()] {
        let mut s = Settings::default();
        s.languages.typescript.version = version.into();
        assert_eq!(tsdk_with_trust(tmp.path(), &s, false), None, "version={version:?}");

        let mut cfg = server("vtsls");
        configure_server_with_trust(&mut cfg, tmp.path(), tmp.path(), &s, WorkspaceTrust::Untrusted);
        let opts = cfg.initialization_options.map(|v| serde_json::to_value(v).unwrap());
        assert!(opts.and_then(|v| v.pointer("/typescript/tsdk").cloned()).is_none(), "version={version:?}");
    }

    // Native TypeScript 7 binary is never executed in an untrusted project either.
    let ts7 = tempfile::tempdir().unwrap();
    let _native = install_native_ts7(ts7.path());
    let mut cfg = server("vtsls");
    configure_server_with_trust(&mut cfg, ts7.path(), ts7.path(), &Settings::default(), WorkspaceTrust::Untrusted);
    assert_eq!(cfg.command, "vtsls");

    // Project biome binary is never executed in an untrusted project either.
    let biome_bin = tmp.path().join("node_modules/.bin").join(if cfg!(windows) { "biome.cmd" } else { "biome" });
    std::fs::create_dir_all(biome_bin.parent().unwrap()).unwrap();
    std::fs::write(&biome_bin, "").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&biome_bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let mut biome = server("biome");
    configure_server_with_trust(&mut biome, tmp.path(), tmp.path(), &Settings::default(), WorkspaceTrust::Untrusted);
    assert_eq!(biome.command, "biome");
}

#[test]
fn explicit_bundled_and_custom_paths_win_over_project_typescript() {
    let tmp = tempfile::tempdir().unwrap();
    let _project_lib = install_project_ts(tmp.path());

    let mut bundled = Settings::default();
    bundled.languages.typescript.version = "bundled".into();
    assert_eq!(tsdk(tmp.path(), &bundled), None);
    let mut cfg = server("vtsls");
    configure_server(&mut cfg, tmp.path(), tmp.path(), &bundled);
    let opts = cfg.initialization_options.map(|v| serde_json::to_value(v).unwrap());
    assert!(opts.and_then(|v| v.pointer("/typescript/tsdk").cloned()).is_none());

    let custom_dir = tmp.path().join("custom-ts/lib");
    std::fs::create_dir_all(&custom_dir).unwrap();
    let mut custom = Settings::default();
    custom.languages.typescript.version = custom_dir.to_string_lossy().into_owned();
    assert_eq!(tsdk(tmp.path(), &custom), Some(custom_dir.clone()));
    let mut cfg = server("vtsls");
    configure_server(&mut cfg, tmp.path(), tmp.path(), &custom);
    let opts = serde_json::to_value(cfg.initialization_options.unwrap()).unwrap();
    assert_eq!(opts["typescript"]["tsdk"], custom_dir.to_string_lossy().as_ref());

    // A custom path pointing directly at `tsserver.js` resolves to its parent `lib` directory.
    let custom_file = custom_dir.join("tsserver.js");
    std::fs::write(&custom_file, "").unwrap();
    custom.languages.typescript.version = custom_file.to_string_lossy().into_owned();
    assert_eq!(tsdk(tmp.path(), &custom), Some(custom_dir));
}

#[test]
fn default_falls_back_to_bundled_when_project_has_missing_or_incomplete_typescript() {
    let tmp = tempfile::tempdir().unwrap();
    let s = Settings::default();
    assert_eq!(tsdk(tmp.path(), &s), None);

    // Partial/incompatible `node_modules/typescript` without `tsserver.js` or native TS 7.
    std::fs::create_dir_all(tmp.path().join("node_modules/typescript/lib")).unwrap();
    assert_eq!(tsdk(tmp.path(), &s), None);

    let mut cfg = server("vtsls");
    configure_server(&mut cfg, tmp.path(), tmp.path(), &s);
    let opts = cfg.initialization_options.map(|v| serde_json::to_value(v).unwrap());
    assert!(opts.and_then(|v| v.pointer("/typescript/tsdk").cloned()).is_none());
}

#[test]
fn monorepo_uses_nearest_workspace_typescript_without_cross_major_bleed() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let _root_ts7 = install_native_ts7(root);
    let sub = root.join("apps/web");
    let sub_ts6 = install_project_ts(&sub);

    // Sub-package with TS 6 keeps vtsls pointed at sub-package TS 6, not root TS 7.
    let mut cfg = server("vtsls");
    configure_server(&mut cfg, root, &sub, &Settings::default());
    assert_eq!(cfg.command, "vtsls");
    let opts = serde_json::to_value(cfg.initialization_options.unwrap()).unwrap();
    assert_eq!(opts["typescript"]["tsdk"], sub_ts6.to_string_lossy().as_ref());

    // Sibling sub-package without its own TypeScript walks up to root TS 7.
    let other = root.join("apps/cli");
    std::fs::create_dir_all(&other).unwrap();
    let mut cfg = server("vtsls");
    configure_server(&mut cfg, root, &other, &Settings::default());
    assert_eq!(cfg.display_name.as_deref(), Some("TypeScript 7"));

    // Resolution never walks above `root` into an enclosing parent directory's `node_modules`.
    let outer = tempfile::tempdir().unwrap();
    let _outer_ts = install_project_ts(outer.path());
    let inner = outer.path().join("project");
    std::fs::create_dir_all(&inner).unwrap();
    assert_eq!(tsdk(&inner, &Settings::default()), None);
}

#[test]
fn vue_and_mdx_honor_bundled_even_when_the_tools_lack_typescript() {
    use std::fs;

    for (name, package) in
        [("vue-language-server", "@vue/language-server"), ("mdx-language-server", "@mdx-js/language-server")]
    {
        let tmp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(tmp.path()).unwrap();
        let root = base.join("project");
        let project = install_project_ts(&root);
        let tools = base.join("tools");
        let configure = |dir: &Path, version: &str, trust, relative: bool| {
            let modules = dir.join("node_modules");
            let bin = modules.join(".bin");
            fs::create_dir_all(&bin).unwrap();
            fs::create_dir_all(modules.join(package)).unwrap();
            fs::write(modules.join(package).join("package.json"), "{}").unwrap();
            let command = bin.join(if cfg!(windows) { format!("{name}.cmd") } else { name.into() });
            fs::write(&command, "").unwrap();
            #[cfg(unix)]
            fs::set_permissions(&command, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();

            let mut s = Settings::default();
            s.languages.typescript.version = version.into();
            let ls = s.language_servers.entry(name.into()).or_default();
            if relative {
                ls.command = command.strip_prefix(&root).unwrap().to_string_lossy().into_owned();
            } else {
                ls.env.insert("PATH".into(), bin.to_string_lossy().into_owned());
            }
            let mut cfg = server(name);
            ide_sdk::apply::server_launch_overrides(&mut cfg, &s);
            configure_server_with_trust(&mut cfg, &root, &root, &s, trust);
            ide_sdk::apply::server_protocol_overrides(&mut cfg, &s);
            ide_sdk::apply::enforce_typescript_trust(&mut cfg, &root, &s, |_| true);
            let sdk = if name == "vue-language-server" {
                cfg.args.iter().find_map(|arg| arg.strip_prefix("--tsdk="))
            } else {
                cfg.initialization_options.as_ref().and_then(|o| o.get("typescript")?.get("tsdk")?.as_str())
            };
            (sdk.map(std::path::PathBuf::from), cfg.launch_error.is_some())
        };

        // Exercise both the final fallback and a project-local server resolving hoisted TypeScript.
        for (dir, relative) in [(&tools, false), (&root, false), (&root, true)] {
            assert_eq!(configure(dir, "bundled", WorkspaceTrust::Trusted, relative), (None, true), "{name}");
            assert_eq!(configure(dir, "auto", WorkspaceTrust::Untrusted, relative), (None, true), "{name}");
            assert_eq!(
                configure(dir, "auto", WorkspaceTrust::Trusted, relative),
                (Some(project.clone()), false),
                "{name}"
            );
        }
        #[cfg(unix)]
        {
            let link = tools.join("node_modules/typescript");
            std::os::unix::fs::symlink(root.join("node_modules/typescript"), &link).unwrap();
            assert_eq!(configure(&tools, "bundled", WorkspaceTrust::Trusted, false), (None, true), "{name}");
            fs::remove_file(link).unwrap();
        }
        // Vue uses require('typescript') for its own SDK. MDX needs an explicit path.
        let own = install_project_ts(&tools);
        let expected = (name == "mdx-language-server").then_some(own);
        assert_eq!(configure(&tools, "bundled", WorkspaceTrust::Trusted, false), (expected, false), "{name}");
    }
}
