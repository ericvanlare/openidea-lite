//! Exercise the real desktop policy and command paths without a webview.
mod common;

use ide_host::{Host, ops};
use std::{
    fs,
    sync::{Arc, Mutex},
    time::Duration,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_mixed_project_keeps_git_documents_and_text_search_without_indexing() {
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
    let file = root.join("jvm/Dangling.kt");
    fs::write(&file, "class C {\n    @[Ann]\n}\n\n@[Ann]").unwrap();
    fs::write(root.join("jvm/pom.xml"), "<project/>").unwrap();
    fs::write(root.join("web/package.json"), "{}").unwrap();
    fs::write(root.join("web/query.txt"), "needle").unwrap();
    let cfg = common::host_config(&base);
    fs::create_dir_all(&cfg.config_dir).unwrap();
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
    let doc = ops::doc::doc_open(&host, "main", file.clone()).await.unwrap();
    assert_eq!(doc.language.as_str(), "kotlin");
    assert!(main.lsp.servers().is_empty());
    fs::write(&file, "class ExternalEdit {}").unwrap();
    fs::write(root.join("jvm/build.gradle"), "").unwrap();
    ops::doc::doc_sync_from_disk(&host, "main").await.unwrap();
    assert_eq!(main.documents.snapshot(doc.id).unwrap().text, "class ExternalEdit {}");
    let query = serde_json::from_value(serde_json::json!({
        "pattern": "needle", "isRegex": false, "caseSensitive": false, "wholeWord": false,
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
    assert!(ops::nav::find_files(&host, "main", "Dangling".into(), 10).await.unwrap().is_empty());
    assert!(main.index.wait_idle(Duration::from_secs(5)));
    assert!(!main.index.status().indexing && main.index.status().files == 0);
    host.close_project("main");
    let hits = ops::nav::search_file_names(&host, "second", "Dangling".into(), 10, false).await.unwrap();
    assert_eq!(hits[0].rel_path, "jvm/Dangling.kt");
    assert_eq!(main.index.status().symbols, 0);
    assert_eq!(unrelated.index.status().files, 0);
    assert!(main.lsp.servers().is_empty());
    assert!(!base.join("data/index").exists());
    assert!(!root.join(".openidea/settings.toml").exists());
    host.close_project("second");
    assert!(main.index.prepare_file_search().is_err());
    host.shutdown().await;
    assert!(unrelated.index.prepare_file_search().is_err());
}
