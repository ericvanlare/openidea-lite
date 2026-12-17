//! One isolated trial. Run through lite/benchmark.py, which prepares a fresh home and repository.
mod common;

use ide_core::{ChangeSet, Pos, TextChange};
use ide_host::{Host, ops};
use ide_lsp::types::GotoKind;
use ide_workspace::{SettingsScope::Global, SettingsStore, memory, settings};
use serde_json::json;
use std::time::{Duration, Instant};
use std::{env, fs, sync::Arc};
use tokio::time::sleep;

fn ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs the isolated fixture and pinned server from lite/benchmark.py"]
async fn lite_perf() {
    let auto = env::var("LITE_AUTOMATIC").unwrap().parse::<bool>().unwrap();
    let idle = Duration::from_secs(env::var("LITE_IDLE").unwrap().parse().unwrap());
    let base = env::current_dir().unwrap();
    let root = base.join("repo");
    let cfg = common::host_config(&base);
    fs::create_dir(&cfg.config_dir).unwrap();
    settings::initialize_global_locale(&cfg.config_dir, || Some("en".into())).unwrap();
    let store = SettingsStore::load(&cfg.config_dir, None);
    store.set(Global, "languages.typescript.version", json!(env::var("LITE_TSDK").unwrap())).unwrap();
    if auto {
        store.set(Global, "lite.languageServers", json!(true)).unwrap();
    }
    settings::freeze_desktop_policy(&cfg.config_dir);
    let host = Arc::new(Host::new(cfg));
    host.trust.decide(&root, true, false).unwrap();

    let pid = std::process::id();
    let cpu = memory::cpu_time(pid);
    let start = Instant::now();
    let project = ops::project::open(&host, "main", &root).await.unwrap();
    let doc = ops::doc::doc_open(&host, "main", root.join("main.ts")).await.unwrap();
    let end = doc.text.encode_utf16().count() as u32;
    let edit = ChangeSet { changes: vec![TextChange { from: end, to: end, insert: "// edit".into() }] };
    ops::doc::doc_edit(&host, "main", doc.id, doc.version, edit).await.unwrap();
    let edit_ms = ms(start.elapsed());
    assert_eq!(project.documents.snapshot(doc.id).unwrap().text, doc.text + "// edit");

    let file_ms = loop {
        let hits = ops::nav::find_files(&host, "main", "file1789.ts".into(), 20).await.unwrap();
        if hits.iter().any(|hit| hit.rel_path == "file1789.ts") {
            break ms(start.elapsed());
        }
        assert!(start.elapsed() < Duration::from_secs(20), "missing filename");
        sleep(Duration::from_millis(10)).await;
    };
    assert!(project.index.wait_idle(Duration::from_secs(10)));
    let cpu_ms = cpu.and_then(|before| memory::cpu_time(pid)?.checked_sub(before)).map(ms);
    let index = project.index.status();
    assert!(index.files >= 2000 && index.symbols == 0 && !index.indexing);

    project.refresh_repositories();
    let git = Instant::now();
    let status = ops::vcs::vcs_status(&host, "main").await.unwrap();
    let git_ms = ms(git.elapsed());
    assert_eq!(status.len(), 1);
    assert!(status[0].rel_path == "file0.ts" && status[0].unstaged.is_some());

    let definition_ms = if auto {
        let want = root.join("target.ts");
        let request = Instant::now();
        loop {
            let result =
                ops::lsp::lsp_goto(&host, "main", doc.id, Pos::new(1, 2), GotoKind::Definition, Some(true)).await;
            if result.is_ok_and(|hits| hits.iter().any(|l| *l.path == *want && l.range.start.line == 0)) {
                break Some(ms(request.elapsed()));
            }
            assert!(request.elapsed() < Duration::from_secs(45), "missing declaration");
            sleep(Duration::from_millis(50)).await;
        }
    } else {
        None
    };

    sleep(idle).await;
    let tree = memory::ProcessTable::snapshot().tree(pid);
    let servers = project.lsp.servers();
    if auto {
        assert!(servers.iter().any(|s| s.name == "vtsls" && s.pid.is_some_and(|p| tree.contains(&p))));
    } else {
        assert!(servers.is_empty());
    }
    let bytes = tree.iter().try_fold(0u64, |total, p| Some(total + memory::footprint_bytes(*p)?));
    let mib = bytes.filter(|_| !tree.is_empty()).map(|n| n as f64 / 1048576.0);
    host.shutdown().await;
    let sample = json!({"edit_ms":edit_ms, "file_ms":file_ms, "cpu_ms":cpu_ms, "git_ms":git_ms,
                        "definition_ms":definition_ms, "memory_mib":mib});
    println!("\nLITE_PERF {sample}");
}
