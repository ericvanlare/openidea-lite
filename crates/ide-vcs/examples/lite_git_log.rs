//! Opt-in Git Log benchmark for LITE-001. Exposes only generated roots over stdin/stdout.
use ide_vcs::Repo;
use serde_json::{Value, json};
use std::io::{BufRead, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Instant;

fn fixture(root: &Path) -> Vec<Repo> {
    for n in 0..15 {
        let dir = root.join(n.to_string());
        std::fs::create_dir(&dir).unwrap();
        let git = |args: &[&str], data: &str| {
            let mut child = Command::new("git")
                .env_clear()
                .env("PATH", std::env::var_os("PATH").unwrap_or_default())
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .current_dir(&dir)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(data.as_bytes()).unwrap();
            assert!(child.wait().unwrap().success());
        };
        git(&["init", "-q", "-b", "main"], "");
        git(&["config", "user.name", "Test"], "");
        git(&["config", "user.email", &format!("test{n}@example.invalid")], "");
        let mut history = String::new();
        for i in 0..96 {
            let time = 1_700_000_000 + 16 * i + n;
            let msg = format!("Commit {i} repository {n}");
            let len = msg.len();
            history.push_str(&format!(
                "commit refs/heads/main\ncommitter Test <test{n}@example.invalid> {time} +0000\ndata {len}\n{msg}\nM 100644 inline file.txt\ndata {len}\n{msg}\n\n"
            ));
        }
        git(&["fast-import", "--quiet"], &history);
        git(&["branch", "review", "main~2"], "");
        git(&["tag", "v1", "main~7"], "");
        if n == 0 {
            git(&["worktree", "add", "-q", "-b", "linked", "../15"], "");
        }
    }
    (0..16)
        .map(|n| {
            let dir = root.join(n.to_string()).canonicalize().unwrap();
            let repo = Repo::discover(&dir).unwrap().unwrap();
            assert_eq!(repo.root(), dir);
            repo.set_execution_allowed(true);
            repo
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn cpu_ms() -> (f64, f64) {
    let cpu = |who| {
        let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
        // SAFETY: getrusage initializes the writable buffer on success.
        let usage = unsafe {
            assert_eq!(libc::getrusage(who, usage.as_mut_ptr()), 0);
            usage.assume_init()
        };
        let ms = |t: libc::timeval| t.tv_sec as f64 * 1000. + t.tv_usec as f64 / 1000.;
        ms(usage.ru_stime) + ms(usage.ru_utime)
    };
    (cpu(libc::RUSAGE_SELF), cpu(libc::RUSAGE_CHILDREN))
}

#[cfg(not(target_os = "macos"))]
fn cpu_ms() -> (f64, f64) {
    panic!("The CPU benchmark requires macOS")
}

fn main() {
    assert_eq!(std::env::consts::OS, "macos", "The CPU benchmark requires macOS");
    let tmp = tempfile::tempdir().unwrap();
    let repos = fixture(tmp.path());
    let cache = tmp.path().join("cache");
    let mut start = Instant::now();
    let mut before = cpu_ms();
    // Each interval ends only after the view has consumed all replies.
    std::thread::scope(|scope| {
        let mut work: Vec<std::thread::ScopedJoinHandle<()>> = Vec::new();
        for line in std::io::stdin().lock().lines() {
            let (id, op, n, arg): (usize, String, usize, Value) = serde_json::from_str(&line.unwrap()).unwrap();
            if op == "start" || op == "end" {
                for task in work.drain(..) {
                    task.join().unwrap();
                }
                let (backend, git) = cpu_ms();
                let ms = start.elapsed().as_secs_f64() * 1000.;
                println!("{}", json!([id, {"ms":ms,"backend":backend-before.0,"git":git-before.1}]));
                before = (backend, git);
                start = Instant::now();
                continue;
            }
            let repo = &repos[n];
            let cache = &cache;
            work.push(scope.spawn(move || {
                let result = match op.as_str() {
                    "branches" => json!(repo.branches().unwrap()),
                    "worktrees" => json!(repo.worktrees().unwrap()),
                    "tags" => json!(repo.tags().unwrap()),
                    "refs" => json!(repo.log_refs().unwrap()),
                    "config" => json!(repo.config_get(arg.as_str().unwrap()).unwrap()),
                    "log" => {
                        repo.enable_log_index(cache);
                        json!(repo.log(&serde_json::from_value(arg).unwrap()).unwrap())
                    }
                    _ => unreachable!(),
                };
                println!("{}", json!([id, result]));
            }));
        }
    });
}
