//! Bounded Lite desktop activity. Never accept paths, command arguments or free-form text.
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const WINDOW: Duration = Duration::from_secs(15 * 60);
const HISTORY: usize = 512;
const ACTIVE: usize = 64;

#[derive(Clone, Copy)]
pub enum Work {
    FilenameWarmup,
    ScopeChange,
    IgnoreRules,
    DirectoryWalk,
    GitStatus,
    GitStatusPaths,
    GitBranchInfo,
    BackgroundFetch,
    OtherFetch,
}

#[derive(Clone, Copy)]
struct Mark {
    time: Instant,
    cpu: Option<Duration>,
}

#[derive(Clone, Copy)]
struct Event {
    id: u64,
    work: Work,
    count: Option<usize>,
    start: Mark,
    end: Option<Mark>,
}

impl Event {
    fn describe(self, now: Mark) -> Value {
        let (operation, trigger, unit) = match self.work {
            Work::FilenameWarmup => ("filename_walk", "project_open", "files_published"),
            Work::ScopeChange => ("index_scan", "scope_change", "files_discovered"),
            Work::IgnoreRules => ("index_scan", "ignore_rules", "files_discovered"),
            Work::DirectoryWalk => ("directory_walk", "watcher", "files_discovered"),
            Work::GitStatus => ("git_status", "unknown", "repositories"),
            Work::GitStatusPaths => ("git_status_paths", "unknown", "paths_requested"),
            Work::GitBranchInfo => ("git_branch_info", "unknown", "repository_requests"),
            Work::BackgroundFetch => ("git_fetch", "background", "repository_requests"),
            Work::OtherFetch => ("git_fetch", "other", "repository_requests"),
        };
        let end = self.end.unwrap_or(now);
        let cpu = self.start.cpu.zip(end.cpu).and_then(|(a, b)| b.checked_sub(a));
        json!({
            "id": self.id, "operation": operation, "trigger": trigger, "unit": unit, "count": self.count,
            "running": self.end.is_none(), "startAgoMs": now.time.duration_since(self.start.time).as_millis(),
            "elapsedMs": end.time.duration_since(self.start.time).as_millis(),
            "processCpuMs": cpu.map(|d| d.as_millis()),
        })
    }
}

#[derive(Default)]
struct History {
    next: u64,
    dropped: u64,
    active: Vec<Event>,
    completed: VecDeque<Event>,
}

impl History {
    fn expire(&mut self, now: Instant) {
        while self.completed.front().and_then(|e| e.end).is_some_and(|end| now.duration_since(end.time) >= WINDOW) {
            self.completed.pop_front();
        }
    }

    fn begin(&mut self, work: Work, count: Option<usize>, now: Mark) -> Option<u64> {
        self.expire(now.time);
        if self.active.len() == ACTIVE {
            self.dropped += 1;
            return None;
        }
        self.next += 1;
        self.active.push(Event { id: self.next, work, count, start: now, end: None });
        Some(self.next)
    }

    fn finish(&mut self, id: u64, count: Option<usize>, now: Mark) {
        let Some(index) = self.active.iter().position(|e| e.id == id) else { return };
        let mut event = self.active.swap_remove(index);
        event.end = Some(now);
        event.count = count;
        self.expire(now.time);
        if self.completed.len() == HISTORY {
            self.completed.pop_front();
            self.dropped += 1;
        }
        self.completed.push_back(event);
    }
}

struct Recorder {
    cpu: fn() -> Option<Duration>,
    history: Mutex<History>,
}

impl Recorder {
    fn with_history<T>(&self, f: impl FnOnce(&mut History, Mark) -> T) -> T {
        let mut history = self.history.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut history, Mark { time: Instant::now(), cpu: (self.cpu)() })
    }

    fn snapshot(&self) -> Value {
        let (now, dropped, mut events) = self.with_history(|history, now| {
            history.expire(now.time);
            let events: Vec<_> = history.completed.iter().chain(&history.active).copied().collect();
            (now, history.dropped, events)
        });
        events.sort_unstable_by_key(|event| event.id);
        let events: Vec<_> = events.into_iter().map(|event| event.describe(now)).collect();
        json!({ "windowMs": WINDOW.as_millis(), "dropped": dropped, "events": events })
    }
}

static RECORDER: OnceLock<Recorder> = OnceLock::new();

/// Enable once in the GUI process. The counter reads process CPU time, including overlapping work.
pub fn enable(cpu: fn() -> Option<Duration>) {
    RECORDER.get_or_init(|| Recorder { cpu, history: Mutex::default() });
}

pub fn snapshot() -> Option<Value> {
    RECORDER.get().map(Recorder::snapshot)
}

#[must_use = "keep the interval alive for the duration of the work"]
pub struct Interval {
    id: Option<u64>,
    pub count: Option<usize>,
}

pub fn start(work: Work, count: Option<usize>) -> Interval {
    let id = RECORDER.get().and_then(|r| r.with_history(|h, now| h.begin(work, count, now)));
    Interval { id, count }
}

impl Drop for Interval {
    fn drop(&mut self) {
        if let (Some(id), Some(recorder)) = (self.id, RECORDER.get()) {
            recorder.with_history(|h, now| h.finish(id, self.count, now));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlapping_intervals_and_expiry_use_completion_time() {
        let start = Instant::now();
        let mark = |s, cpu| Mark { time: start + Duration::from_secs(s), cpu: Some(Duration::from_millis(cpu)) };
        let mut h = History::default();
        let first = h.begin(Work::BackgroundFetch, Some(1), mark(0, 2)).unwrap();
        let second = h.begin(Work::ScopeChange, None, mark(1, 4)).unwrap();
        h.finish(second, Some(73), mark(2, 7));
        let row = h.completed[0].describe(mark(5, 12));
        assert_eq!((row["count"].as_u64(), row["processCpuMs"].as_u64()), (Some(73), Some(3)));
        assert_eq!(row["elapsedMs"], 1000);
        assert_eq!(h.active[0].describe(mark(5, 12))["processCpuMs"], 10);
        h.expire(mark(902, 20).time);
        assert!(h.completed.is_empty());
        h.finish(first, Some(1), Mark { time: mark(903, 21).time, cpu: None });
        let row = h.completed[0].describe(mark(904, 23));
        assert!(row["processCpuMs"].is_null());
        assert_eq!(row["startAgoMs"], 904000);
    }

    #[test]
    fn bounded_snapshot_preserves_active_work_and_reports_loss() {
        let recorder = Recorder { cpu: || None, history: Mutex::default() };
        recorder.with_history(|h, now| {
            for _ in 0..=HISTORY {
                let id = h.begin(Work::IgnoreRules, None, now).unwrap();
                h.finish(id, Some(usize::MAX), now);
            }
            for _ in 0..ACTIVE {
                assert!(h.begin(Work::DirectoryWalk, None, now).is_some());
            }
            assert!(h.begin(Work::GitStatus, None, now).is_none());
        });
        let snapshot = recorder.snapshot();
        assert_eq!(snapshot["dropped"], 2);
        let rows = snapshot["events"].as_array().unwrap();
        assert_eq!(rows.len(), HISTORY + ACTIVE);
        assert_eq!(rows[0]["id"], 2);
        assert_eq!(rows[HISTORY]["running"], true);
        assert!(snapshot.to_string().len() < 512 * 1024);
    }
}
