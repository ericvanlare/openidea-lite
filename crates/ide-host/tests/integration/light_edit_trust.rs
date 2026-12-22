//! Loose-file RPC calls must never turn a restricted folder into a trusted location.
use ide_core::error::ErrorKind;
use ide_host::{Host, rpc::Dispatcher};
use serde_json::json;
use std::{fs, sync::Arc};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lite_rpc_has_no_loose_file_grant_even_for_a_trusted_caller() {
    let tmp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(tmp.path()).unwrap();
    let root = base.join("project");
    let other = base.join("other");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&other).unwrap();
    let file = other.join("example.py");
    fs::write(&file, "x = 1\n").unwrap();
    let cfg = crate::common::host_config(&base.join("app"));
    let decisions = cfg.data_dir.join("project-trust.json");
    let host = Arc::new(Host::new(cfg));
    host.set_project_trust(&root, true, false).await.unwrap();
    host.set_project_trust(&other, false, false).await.unwrap();
    assert!(host.open_project("project", &root).unwrap().is_trusted());
    assert!(!host.open_light("loose", &file).unwrap().is_trusted());
    let before = fs::read(&decisions).unwrap();
    let rpc = Dispatcher::standard();
    for window in ["loose", "project"] {
        let status = rpc
            .invoke(host.clone(), window.into(), "project_trust_status", json!({"path": root}), Arc::new(|_| {}))
            .await
            .unwrap();
        assert_eq!(status["trusted"], true);
        for (name, args) in [
            ("file_trust_status", json!({"path": file})),
            ("file_trust_set", json!({"path": file, "trusted": true, "folder": false})),
            ("file_trust_set", json!({"path": file, "trusted": true, "folder": true})),
        ] {
            let err = rpc.invoke(host.clone(), window.into(), name, args, Arc::new(|_| {})).await.unwrap_err();
            assert_eq!(err.kind, ErrorKind::Unavailable);
            assert_eq!(rpc.trust(name), None);
        }
    }
    assert_eq!(fs::read(&decisions).unwrap(), before);
    let after = host.trust.status(&other).unwrap();
    assert!(after.decided && !after.trusted);
    assert!(!host.project("loose").unwrap().is_trusted());
    host.shutdown().await;
}

#[test]
fn lite_trusted_file_bindings_name_the_document() {
    use ide_host::catalogue::TrustClass;
    let bindings =
        fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/bindings.ts")).unwrap();
    let rpc = Dispatcher::standard();
    let commands: Vec<_> =
        rpc.commands().into_iter().filter(|name| rpc.trust(name) == Some(TrustClass::TrustedFile)).collect();
    assert!(commands.contains(&"lsp_format") && commands.contains(&"lsp_completion"));
    for command in commands {
        let invocation = format!("(\"{command}\",");
        let args = bindings.lines().find_map(|line| line.split_once(&invocation)).unwrap().1;
        assert!(args.split(|c: char| !c.is_alphanumeric() && c != '_').any(|key| key == "doc"), "{command}");
    }
}
