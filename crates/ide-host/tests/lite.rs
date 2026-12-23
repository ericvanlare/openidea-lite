//! Exercise the real desktop policy and command paths without a webview.
mod common;
#[path = "integration/light_edit_trust.rs"]
mod light_edit_trust;

use ide_host::{Host, ops};
use ide_workspace::settings::SettingsScope;
use std::{
    fs,
    sync::{Arc, Mutex},
    time::Duration,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_mixed_project_warms_names_without_symbol_indexing() {
    ide_core::activity::enable(|| ide_workspace::memory::cpu_time(std::process::id()));
    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("workspace");
    let other = base.join("elsewhere");
    fs::create_dir_all(&other).unwrap();
    for name in ["web", "jvm"] {
        let repo = root.join(name);
        fs::create_dir_all(&repo).unwrap();
        assert!(std::process::Command::new("git").args(["init", "-q"]).arg(repo).status().unwrap().success());
    }
    assert!(
        std::process::Command::new("git")
            .args(["remote", "add", "origin"])
            .arg(root.join("jvm"))
            .current_dir(root.join("web"))
            .status()
            .unwrap()
            .success()
    );
    let file = root.join("jvm/Dangling.kt");
    fs::write(&file, "class C {\n    @[Ann]\n}\n\n@[Ann]").unwrap();
    fs::write(root.join("jvm/pom.xml"), "<project/>").unwrap();
    fs::write(root.join("web/package.json"), "{}").unwrap();
    fs::write(root.join("web/query.txt"), "needle").unwrap();
    let cfg = common::host_config(&base);
    fs::create_dir_all(&cfg.config_dir).unwrap();
    fs::write(
        cfg.config_dir.join("settings.toml"),
        "[lite]\nlanguageServers=true\nbackgroundIndexing=true\ndiagnostics=true\n",
    )
    .unwrap();
    ide_workspace::settings::freeze_desktop_policy(&cfg.config_dir);
    let host = Arc::new(Host::new(cfg));
    let main = ops::project::open(&host, "main", &root).await.unwrap();
    let second = ops::project::open(&host, "second", &root).await.unwrap();
    let unrelated = ops::project::open(&host, "third", &other).await.unwrap();
    assert!(Arc::ptr_eq(&main, &second));
    host.set_project_trust(&root, true, false).await.unwrap();
    main.refresh_repositories();
    assert_eq!(main.repos().roots().len(), 2);
    assert!(!ops::vcs::vcs_status(&host, "main").await.unwrap().is_empty());
    ops::vcs::vcs_branch_info(&host, "main", Some(root.join("web"))).await.unwrap();
    let doc = ops::doc::doc_open(&host, "main", file.clone()).await.unwrap();
    assert_eq!(doc.language.as_str(), "kotlin");
    assert!(main.lsp.servers().is_empty());
    fs::write(&file, "class ExternalEdit {}").unwrap();
    fs::write(root.join("jvm/build.gradle"), "").unwrap();
    ops::doc::doc_sync_from_disk(&host, "main").await.unwrap();
    assert_eq!(main.documents.snapshot(doc.id).unwrap().text, "class ExternalEdit {}");
    for (pattern, regex) in [("needle", false), ("^nee[d]le$", true)] {
        let query = serde_json::from_value(serde_json::json!({
            "pattern": pattern, "isRegex": regex, "caseSensitive": false, "wholeWord": false,
            "include": [], "exclude": [], "scope": ide_search::SearchScope::Project, "maxMatches": 100
        }))
        .unwrap();
        let hits = Arc::new(Mutex::new(Vec::new()));
        let out = hits.clone();
        let channel = ops::Channel::new(move |event| {
            if let ops::search::SearchEvent::File { file } = event {
                out.lock().unwrap().push(file.path.0);
            }
        });
        ops::search::search_start(&host, "main", ide_core::RequestId::next(), query, channel).await.unwrap();
        assert_eq!(*hits.lock().unwrap(), [root.join("web/query.txt")]);
    }
    assert!(main.index.wait_idle(Duration::from_secs(5)));
    assert!(!main.index.status().indexing && main.index.status().files >= 4);
    host.close_project("main");
    let hits = ops::nav::find_files(&host, "second", "Dangling".into(), 10).await.unwrap();
    assert_eq!(hits[0].rel_path, "jvm/Dangling.kt");
    assert_eq!(main.index.status().symbols, 0);
    assert_eq!(unrelated.index.status().files, 0);
    assert!(main.lsp.servers().is_empty());
    assert!(!base.join("data/index").exists());
    assert!(!root.join(".openidea/settings.toml").exists());
    let scoped = ops::vcs::vcs_status_paths(&host, "second", vec![file.clone()]).await.unwrap();
    assert!(!scoped.is_empty());
    for background in [true, false] {
        let op = ops::vcs::RemoteOp::Fetch { background, report: true, skip_remotes: vec![] };
        ops::vcs::vcs_remote(
            &host,
            "second",
            Some(root.join("web")),
            ide_core::RequestId::next(),
            op,
            ops::Channel::new(|_| {}),
            None,
        )
        .await
        .unwrap();
    }
    main.index.ignore_rules_changed(&[root.join("web")]);
    assert!(main.index.wait_idle(Duration::from_secs(5)));
    main.index.update(&[root.join("jvm")], &[]);
    assert!(main.index.wait_idle(Duration::from_secs(5)));
    let snapshot = ide_core::activity::snapshot().unwrap();
    let events = snapshot["events"].as_array().unwrap();
    for (operation, trigger) in [
        ("filename_walk", "project_open"),
        ("index_scan", "ignore_rules"),
        ("directory_walk", "watcher"),
        ("git_status", "unknown"),
        ("git_status_paths", "unknown"),
        ("git_branch_info", "unknown"),
        ("git_fetch", "background"),
        ("git_fetch", "other"),
    ] {
        assert!(
            events.iter().any(|e| e["operation"] == operation
                && e["trigger"] == trigger
                && e["running"] == false
                && e["count"].as_u64().is_some_and(|n| n > 0)),
            "{operation}: {snapshot}"
        );
    }
    for private in ["Dangling.kt", "needle", "origin", "jvm", "query.txt", "workspace"] {
        assert!(!snapshot.to_string().contains(private));
    }
    host.set_project_trust(&root, false, false).await.unwrap();
    host.set_project_trust(&root, true, false).await.unwrap();
    assert!(
        ops::project::set_settings(&host, "second", SettingsScope::Global, "lite.languageServers", "true").is_err()
    );
    for window in ["second", "third"] {
        let policy = ops::project::settings_get(&host, window).await.lite.unwrap();
        assert!(!policy.language_servers && !policy.background_indexing && !policy.diagnostics);
    }
    assert!(main.lsp.servers().is_empty());
    host.close_project("second");
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_maven_settings_require_project_trust() {
    use ide_host::{catalogue::TrustClass, ops::build, rpc::Dispatcher};

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    fs::create_dir_all(root.join(".mvn")).unwrap();
    fs::write(root.join(".mvn/maven.config"), "-s\nteam.xml\n").unwrap();
    let file = root.join("team.xml");
    fs::write(&file, "<settings><localRepository>team-repo</localRepository></settings>").unwrap();
    let host = Arc::new(Host::new(common::host_config(&base)));
    let project = ops::project::open(&host, "main", &root).await.unwrap();
    let commands = Dispatcher::standard();
    for name in ["maven_user_settings_file", "maven_local_repository"] {
        assert_eq!(commands.trust(name), Some(TrustClass::Trusted), "{name}");
    }
    for trusted in [false, true, false] {
        host.set_project_trust(&root, trusted, false).await.unwrap();
        assert_eq!(project.is_trusted(), trusted);
        let settings = build::maven_user_settings_file(&host, "main").await;
        let repo = build::maven_local_repository(&host, "main", None, None).await;
        if trusted {
            assert_eq!(settings.unwrap(), Some(ide_core::ipc_path::to_ipc(&file)));
            assert_eq!(repo.unwrap().as_deref(), Some("team-repo"));
        } else {
            for result in [settings, repo] {
                assert_eq!(result.unwrap_err().kind, ide_core::error::ErrorKind::Unavailable);
            }
        }
    }
    host.shutdown().await;
}

#[test]
fn lite_spreadsheets_open_internally_unless_associated_explicitly() {
    let defaults = ide_core::settings::FileSettings::default();
    for pattern in ["*.xls", "*.xlsx", "*.xlsb", "*.xlsm", "*.numbers", "*.ods"] {
        assert!(!defaults.associated_applications.iter().any(|p| p == pattern));
    }
    let saved: ide_core::settings::FileSettings =
        serde_json::from_str(r#"{"associatedApplications":["*.xlsx","*.numbers"]}"#).unwrap();
    assert_eq!(saved.associated_applications, ["*.xlsx", "*.numbers"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_pdf_opening_preserves_explicit_associations_and_checks_the_external_target() {
    let defaults = ide_core::settings::FileSettings::default();
    assert!(!defaults.associated_applications.iter().any(|p| p == "*.pdf"));
    assert!(defaults.associated_applications.iter().any(|p| p == "*.docx"));
    let saved: ide_core::settings::FileSettings =
        serde_json::from_str(r#"{"associatedApplications":["*.pdf","*.foo"]}"#).unwrap();
    assert_eq!(saved.associated_applications, ["*.pdf", "*.foo"]);

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    fs::create_dir_all(&root).unwrap();
    let inside = root.join("Field notes.PDF");
    let outside = base.join("other.pdf");
    fs::write(&inside, b"%PDF-1.7\n").unwrap();
    fs::write(&outside, b"%PDF-1.7\n").unwrap();
    let host = Arc::new(Host::new(common::host_config(&base)));
    ops::project::open(&host, "main", &root).await.unwrap();
    host.set_project_trust(&root, false, false).await.unwrap();
    assert!(ops::fs::system_open_target(&host, "main", inside.clone()).is_err());
    host.set_project_trust(&root, true, false).await.unwrap();
    assert_eq!(ops::fs::system_open_target(&host, "main", inside.clone()).unwrap(), inside);
    assert!(ops::fs::system_open_target(&host, "main", outside.clone()).is_err());
    #[cfg(unix)]
    {
        let link = root.join("linked.pdf");
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        assert!(ops::fs::system_open_target(&host, "main", link).is_err());
    }
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_revoking_nested_trust_restarts_vtsls_without_project_typescript() {
    check_sdk_revocation(false).await;
    check_sdk_revocation(true).await;
}

async fn check_sdk_revocation(parent_server: bool) {
    use ide_core::event::ServerStatus;
    use ide_jsonrpc::{Handler, Peer};
    use serde_json::{Value, json};
    use std::path::PathBuf;

    // Observe the SDK sent on the wire, without starting Node or loading any project code.
    #[derive(Default)]
    struct Probe(Mutex<Vec<Option<PathBuf>>>);
    impl Handler for Probe {
        fn on_notification(&self, _: &str, _: Value) {}
        fn on_request(&self, method: &str, params: Value) -> Result<Value, (i64, String)> {
            if method == "initialize" {
                let sdk = params.pointer("/initializationOptions/typescript/tsdk").and_then(Value::as_str);
                self.0.lock().unwrap().push(sdk.map(PathBuf::from));
                return Ok(json!({"capabilities":{"textDocumentSync":1}}));
            }
            Ok(Value::Null)
        }
    }

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    let web = root.join("web");
    let lib = web.join("node_modules/typescript/lib");
    fs::create_dir_all(&lib).unwrap();
    fs::write(lib.join("tsserver.js"), "").unwrap();
    fs::write(lib.join("typescript.js"), "").unwrap();
    let (server_root, version) =
        if parent_server { (&root, "web/node_modules/typescript/lib") } else { (&web, "auto") };
    fs::write(server_root.join("package.json"), "{}").unwrap();
    let file = web.join("main.ts");
    fs::write(&file, "").unwrap();
    let host = Arc::new(Host::new(common::host_config(&base)));
    host.set_project_trust(&root, true, false).await.unwrap();
    let main = ops::project::open(&host, "main", &root).await.unwrap();
    main.settings.set(SettingsScope::Project, "languages.typescript.version", json!(version)).unwrap();

    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
    let probe = Arc::new(Probe::default());
    let state = probe.clone();
    let task = tokio::spawn(async move {
        let mut peers = Vec::new();
        while let Ok((stream, _)) = listener.accept().await {
            let (r, w) = stream.into_split();
            peers.push(Peer::connect(r, w, state.clone()));
        }
    });
    let cfg: ide_language::LanguageServerConfig = toml::from_str(&format!(
        "name='vtsls'\ncommand='no-process-required'\nconnect='{addr}'\nroot-markers=['package.json']"
    ))
    .unwrap();
    main.lsp.set_servers_hook(Box::new(move |_, _| vec![cfg.clone()]));
    main.lsp.set_execution_allowed(true);
    main.lsp.did_open(ide_core::DocId::next(), &file, &ide_core::LanguageId::new("typescript"), 1, "");
    let ready = async |count: usize| {
        tokio::time::timeout(Duration::from_secs(15), async {
            while probe.0.lock().unwrap().len() < count
                || !main.lsp.servers().iter().any(|s| s.root.0 == *server_root && s.status == ServerStatus::Ready)
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("nested vtsls did not become ready");
    };
    ready(1).await;
    assert_eq!(probe.0.lock().unwrap().last(), Some(&Some(lib)));
    ops::project::project_trust_set(&host, web.clone(), false, false).await.unwrap();
    assert!(host.trust.window_trusted(&root).unwrap());
    ready(2).await;
    assert_eq!(probe.0.lock().unwrap().last(), Some(&None));
    host.shutdown().await;
    task.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_loose_files_never_gain_project_permissions() {
    use ide_core::{ChangeSet, TextChange, error::ErrorKind};
    use ide_host::{catalogue::TrustClass::*, rpc::Dispatcher};
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, Ordering};

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("parent");
    let nested = root.join("restricted");
    fs::create_dir_all(&nested).unwrap();
    let file = root.join("one.py");
    let other = nested.join("two.py");
    fs::write(&file, "x = 1\n").unwrap();
    fs::write(&other, "y = 2\n").unwrap();
    let cfg = common::host_config(&base.join("app"));
    fs::create_dir_all(&cfg.data_dir).unwrap();
    let state = cfg.data_dir.join("project-trust.json");
    let saved =
        json!({"projects": [], "locations": [root], "restricted": [nested], "files": [file, other]}).to_string();
    fs::write(&state, &saved).unwrap();
    let host = Arc::new(Host::new(cfg));
    let light = host.open_light("loose", &file).unwrap();
    let doc = ops::doc::doc_open(&host, "loose", file.clone()).await.unwrap();
    assert!(Arc::ptr_eq(&light, &host.open_light("loose", &other).unwrap()));
    let second = ops::doc::doc_open(&host, "loose", other.clone()).await.unwrap();
    #[cfg(unix)]
    {
        let link = base.join("link");
        std::os::unix::fs::symlink(&nested, &link).unwrap();
        let path = link.join("two.py");
        let alias = host.open_light("alias", &path).unwrap();
        let linked = ops::doc::doc_open(&host, "alias", path).await.unwrap();
        assert!(!alias.is_trusted());
        assert!(host.authorize_call("alias", TrustedFile, &json!({"doc": linked.id})).is_err());
    }
    assert!(host.open_project("trusted", &root).unwrap().is_trusted());
    assert!(!host.open_project("restricted", &nested).unwrap().is_trusted());
    for (class, welcome, loose) in [
        (Always, true, true),
        (OutsideRestricted, true, false),
        (OutsideProject, false, false),
        (TrustedFile, false, false),
        (Trusted, false, false),
    ] {
        assert_eq!(host.authorize("welcome", class).is_ok(), welcome);
        assert_eq!(host.authorize("restricted", class).is_ok(), loose);
        assert!(host.authorize("trusted", class).is_ok());
        for args in [json!(null), json!({"doc": doc.id}), json!({"doc": second.id}), json!({"doc": file})] {
            assert_eq!(host.authorize_call("loose", class, &args).is_ok(), loose);
        }
    }

    let rpc = Dispatcher::standard();
    for name in ["lsp_format", "lsp_stop"] {
        let err =
            rpc.invoke(host.clone(), "loose".into(), name, json!({"doc":doc.id}), Arc::new(|_| {})).await.unwrap_err();
        assert_eq!(err.kind, ErrorKind::Unavailable);
        assert!(err.message.contains("Restricted Mode"));
    }
    for (lsp_only, on_save) in [(true, false), (false, false), (false, true)] {
        let options = ide_lsp::types::FormatOptions { tab_size: 2, insert_spaces: true, on_save, tool: None, lsp_only };
        let error = ops::lsp::lsp_format(&host, "loose", doc.id, None, options).await.unwrap_err();
        assert!(error.message.contains("Restricted Mode"));
    }

    let changes = ChangeSet { changes: vec![TextChange { from: 0, to: 0, insert: "#\n".into() }] };
    let version = ops::doc::doc_edit(&host, "loose", doc.id, doc.version, changes).await.unwrap();
    ops::doc::doc_save(&host, "loose", doc.id).await.unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "#\nx = 1\n");
    assert_eq!(fs::read_to_string(&state).unwrap(), saved);

    // An empty server list alone would also pass on CI machines without installed servers.
    let selected = Arc::new(AtomicBool::new(false));
    let called = selected.clone();
    light.lsp.set_servers_hook(Box::new(move |_, _| {
        called.store(true, Ordering::Relaxed);
        Vec::new()
    }));
    for trusted in [false, true] {
        host.set_project_trust(&root, trusted, false).await.unwrap();
        assert_eq!(host.authorize("trusted", TrustedFile).is_ok(), trusted);
        assert!(host.authorize_call("loose", TrustedFile, &json!({"doc":doc.id})).is_err());
        light.lsp.did_open(doc.id, &file, &doc.language, version, "#\nx = 1\n");
        light.lsp.did_close(doc.id);
        assert!(!selected.load(Ordering::Relaxed));
        assert!(light.lsp.servers().is_empty());
        assert_eq!(light.index.status().files, 0);
    }
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_only_the_builtin_editor_can_mark_a_conflict_resolved() {
    use ide_host::plugins::{Consent, HostWorkspace, PluginEvent, PluginHost, commands::plugin_run_command};
    use std::path::Path;

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("repo");
    fs::create_dir(&root).unwrap();
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git")
            .current_dir(&root)
            .env("GIT_CONFIG_GLOBAL", "")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?} {}", String::from_utf8_lossy(&out.stderr));
        out.stdout
    };
    git(&["init", "-qb", "main"]);
    let file = root.join("a.txt");
    // Feed three distinct blobs to Git's three-way index merge without invoking a merge driver.
    for text in ["base", "theirs", "ours"] {
        fs::write(&file, text).unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-qm", text]);
    }
    git(&["read-tree", "-i", "-m", "HEAD^^", "HEAD", "HEAD^"]);
    let unmerged = || git(&["ls-files", "--unmerged"]);
    let conflict = unmerged();
    assert!(!conflict.is_empty());

    let host = Arc::new(Host::new(common::host_config(&base)));
    host.open_project("main", &root).unwrap();
    ops::project::project_trust_set(&host, root.clone(), true, false).await.unwrap();
    host.project("main").unwrap().refresh_repositories();

    // As soon as the plugin import lands, exercise its real guest with vcs.write already granted.
    if ide_extension::ENGINE_VERSION == "1.25.0" {
        assert!(!include_str!("../../../wit/workspace.wit").contains("mark-resolved"));
    } else {
        let events = Arc::new(Mutex::new(Vec::new()));
        let received = events.clone();
        let sink = move |_: Option<&str>, e: PluginEvent| {
            received.lock().unwrap().push(serde_json::to_value(e).unwrap()["type"].clone());
        };
        let plugins = Arc::new(PluginHost::new(base.join("plugins"), Arc::new(sink), Default::default()).unwrap());
        host.set_plugin_host(&plugins);
        plugins.set_workspace(Some(Arc::new(HostWorkspace(Arc::downgrade(&host)))));
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-plugin/tests/fixtures/merge-editor");
        plugins.install_from_dir(&fixture, &Consent::all()).unwrap();
        assert!(!plugins.list(None).ui.iter().any(|c| c.point == "mergeEditor"));
        let error = plugin_run_command(
            &host,
            &plugins,
            "main",
            "test.merge-editor".into(),
            "open".into(),
            Some(ide_core::ipc_path::to_ipc(&file)),
            None,
            Some(vec![file.clone()]),
            None,
            None,
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(error.kind, ide_core::error::ErrorKind::PermissionDenied);
        assert!(error.message.contains("vcs.mark-resolved"), "{error:?}");
        assert_eq!(unmerged(), conflict);
        assert!(!events.lock().unwrap().iter().any(|e| e == "conflictResolved"));
    }

    fs::write(&file, "resolved").unwrap();
    ops::vcs::vcs_mark_resolved(&host, "main", vec![file]).await.unwrap();
    assert!(unmerged().is_empty());
    assert_eq!(git(&["show", ":a.txt"]), b"resolved");
    host.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_run_import_skips_restricted_configuration_folders() {
    use ide_run::import::RunImportSource::Jetbrains;

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    let host = Host::new(common::host_config(&base.join("app")));
    let xml = |name: &str| {
        format!(
            r#"<component name="ProjectRunConfigurationManager">
                 <configuration name="{name}" type="JarApplication">
                   <option name="JAR_PATH" value="$PROJECT_DIR$/{name}.jar" />
                 </configuration>
               </component>"#
        )
    };
    for (folder, file) in [
        ("service/.run", "service.run.xml"),
        (".run/private", "one.run.xml"),
        (".idea/runConfigurations/team", "two.xml"),
    ] {
        let dir = root.join(folder);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(file), xml(file)).unwrap();
        host.set_project_trust(&dir, false, false).await.unwrap();
    }
    let workspace = root.join(".idea/workspace.xml");
    fs::write(&workspace, xml("Workspace").replace("ProjectRunConfigurationManager", "RunManager")).unwrap();
    host.trust.decide(&workspace, false, false).unwrap();
    host.set_project_trust(&root, true, false).await.unwrap();
    assert!(host.open_project("main", &root).unwrap().is_trusted());
    let discover = || ops::run::run_import_sources(&host, "main");
    let import = || ops::run::run_import_configs(&host, "main", Jetbrains, Vec::new());
    assert!(!discover().await.unwrap().contains(&Jetbrains));
    assert!(import().await.is_err());

    let shared = root.join(".run/shared");
    fs::create_dir_all(&shared).unwrap();
    fs::write(shared.join("nested.run.xml"), xml("Shared")).unwrap();
    assert!(discover().await.unwrap().contains(&Jetbrains));
    let result = import().await.unwrap();
    assert_eq!(result.imported.len(), 1);
    assert_eq!(result.imported[0].config.name, "Shared");
    assert!(result.skipped.is_empty());

    // A selection in the open import dialog cannot carry an earlier trust decision forward.
    host.set_project_trust(&shared, false, false).await.unwrap();
    assert!(import().await.is_err());
    assert!(!discover().await.unwrap().contains(&Jetbrains));

    let idea = root.join(".idea/runConfigurations/shared");
    fs::create_dir_all(&idea).unwrap();
    fs::write(idea.join("local.xml"), xml("Local")).unwrap();
    assert!(discover().await.unwrap().contains(&Jetbrains));
    assert_eq!(import().await.unwrap().imported[0].config.name, "Local");
    host.set_project_trust(&root, false, false).await.unwrap();
    assert!(discover().await.is_err());
    assert!(import().await.is_err());
    host.shutdown().await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_run_import_skips_linked_files_and_directories() {
    use ide_run::import::RunImportSource::{Jetbrains, Vscode};
    use std::os::unix::fs::symlink;

    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    let other = base.join("other");
    fs::create_dir_all(root.join(".run")).unwrap();
    fs::create_dir_all(other.join("runConfigurations")).unwrap();
    fs::write(other.join("runConfigurations/one.xml"), "<component/>").unwrap();
    fs::write(other.join("launch.json"), "{}").unwrap();
    symlink(other.join("runConfigurations/one.xml"), root.join(".run/one.run.xml")).unwrap();
    symlink(&other, root.join(".idea")).unwrap();
    symlink(&other, root.join(".vscode")).unwrap();
    let host = Host::new(common::host_config(&base.join("app")));
    host.set_project_trust(&root, true, false).await.unwrap();
    assert!(host.open_project("main", &root).unwrap().is_trusted());
    assert!(ops::run::run_import_sources(&host, "main").await.unwrap().is_empty());
    for source in [Jetbrains, Vscode] {
        assert!(ops::run::run_import_configs(&host, "main", source, Vec::new()).await.is_err());
    }

    // A previously discovered source now sits behind a replacement link at the project root.
    fs::remove_file(root.join(".vscode")).unwrap();
    fs::create_dir(root.join(".vscode")).unwrap();
    fs::write(root.join(".vscode/launch.json"), "{}").unwrap();
    assert_eq!(ops::run::run_import_sources(&host, "main").await.unwrap(), [Vscode]);
    let moved = base.join("moved");
    fs::rename(&root, &moved).unwrap();
    symlink(&moved, &root).unwrap();
    assert!(ops::run::run_import_sources(&host, "main").await.is_err());
    assert!(ops::run::run_import_configs(&host, "main", Vscode, Vec::new()).await.is_err());
    host.shutdown().await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_session_import_stays_inside_the_open_project() {
    use ide_core::error::ErrorKind;
    use std::{env, os::unix::fs::symlink, process::Command};

    // The host reads providers from HOME. Give it a private process, even under cargo test.
    let Some(home) = env::var_os("LITE_SESSION_FIXTURE") else {
        let tmp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(tmp.path()).unwrap();
        let status = Command::new(env::current_exe().unwrap())
            .args(["--exact", "lite_session_import_stays_inside_the_open_project"])
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", &base)
            .env("LITE_SESSION_FIXTURE", &base)
            .status()
            .unwrap();
        assert!(status.success() && base.join("checked").exists());
        return;
    };
    let base = std::path::PathBuf::from(home);
    let root = base.join("project");
    let allowed = root.join("src");
    let restricted = root.join("private");
    let other = base.join("other");
    let sessions = base.join(".codex/sessions");
    for dir in [&allowed, &restricted, &other, &sessions] {
        fs::create_dir_all(dir).unwrap();
    }
    symlink(&other, root.join("linked")).unwrap();
    let folders = [allowed.clone(), restricted.clone(), other.clone(), root.join("linked"), root.join("../other")];
    let ids: Vec<_> = folders
        .iter()
        .enumerate()
        .map(|(i, cwd)| {
            let id = format!("11111111-2222-4333-8444-{i:012}");
            let row = serde_json::json!({"type": "session_meta", "payload": {"id": id, "cwd": cwd}});
            fs::write(sessions.join(format!("{id}.jsonl")), row.to_string()).unwrap();
            id
        })
        .collect();

    let host = Host::new(common::host_config(&base.join("app")));
    host.set_project_trust(&root, true, false).await.unwrap();
    host.set_project_trust(&other, true, false).await.unwrap();
    host.set_project_trust(&restricted, false, false).await.unwrap();
    let project = host.open_project("main", &root).unwrap();
    let visible = project.agents.external_sessions();
    assert_eq!(visible.iter().map(|s| &s.session_id).collect::<Vec<_>>(), [&ids[0]]);

    // Trust can change after listing. A caller can also supply an ID without opening the list.
    host.set_project_trust(&allowed, false, false).await.unwrap();
    for (id, cwd) in ids.iter().zip(folders) {
        let imported = ops::agent::agent_import_session(&host, "main", "codex".into(), id.clone()).await;
        assert_eq!(imported.unwrap_err().kind, ErrorKind::NotFound);
        let forked = ops::agent::agent_fork_session(
            &host,
            "main",
            "codex".into(),
            id.clone(),
            cwd.to_string_lossy().into_owned(),
        )
        .await;
        assert_eq!(forked.unwrap_err().kind, ErrorKind::NotFound);
    }
    host.shutdown().await;
    fs::write(base.join("checked"), "").unwrap();
}
