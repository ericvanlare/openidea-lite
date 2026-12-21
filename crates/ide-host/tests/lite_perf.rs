//! One isolated trial. Run through lite/benchmark.py, which prepares a fresh home and repository.
mod common;

use ide_core::{ChangeSet, TextChange};
use ide_host::{Host, ops};
use ide_workspace::{memory, settings};
use serde_json::json;
use std::time::{Duration, Instant};
use std::{env, fs, sync::Arc};
use tokio::time::sleep;

fn ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs the isolated fixture from lite/benchmark.py"]
async fn lite_perf() {
    let idle = Duration::from_secs(env::var("LITE_IDLE").unwrap().parse().unwrap());
    let base = env::current_dir().unwrap();
    let root = base.join("repo");
    let cfg = common::host_config(&base);
    fs::create_dir(&cfg.config_dir).unwrap();
    settings::initialize_global_locale(&cfg.config_dir, || Some("en".into())).unwrap();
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

    sleep(idle).await;
    let tree = memory::ProcessTable::snapshot().tree(pid);
    assert!(project.lsp.servers().is_empty());
    let bytes = tree.iter().try_fold(0u64, |total, p| Some(total + memory::footprint_bytes(*p)?));
    let mib = bytes.filter(|_| !tree.is_empty()).map(|n| n as f64 / 1048576.0);
    host.shutdown().await;
    let sample = json!({"edit_ms":edit_ms, "file_ms":file_ms, "cpu_ms":cpu_ms, "git_ms":git_ms,
                        "memory_mib":mib});
    println!("\nLITE_PERF {sample}");
}
