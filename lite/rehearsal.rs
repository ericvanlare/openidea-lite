//! LITE-005. Only linked by the isolated macOS debug rehearsal.
#[path = "rehearsal_bundle.rs"]
mod bundle;
#[cfg(not(debug_assertions))]
compile_error!("The private rehearsal requires debug assertions");
#[path = "macos_update.rs"]
mod macos_update;

use crate::{state::AppState, windows::WindowsState};
use ide_core::{
    DocId, IdeError, IdeResult,
    updates::{UpdateCheck, UpdateInfo},
};
use macos_update::{Bundle, Exchange};
use parking_lot::Mutex;
use std::{
    collections::BTreeMap,
    sync::LazyLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

const TARGET: &str = "darwin-aarch64";
static OWNER: LazyLock<Mutex<Owner>> = LazyLock::new(Default::default);
static STAGING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Default)]
struct Owner {
    live: Option<Bundle>,
    prefs: Option<Preferences>,
    serial: u64,
    offer: Option<Update>,
    plan: Option<Exchange>,
    on_quit: bool,
    exit: Option<(String, bool)>,
    system: bool,
    attempt: Option<Attempt>,
}

#[derive(Clone, Copy, PartialEq)]
struct Preferences {
    mode: &'static str,
    channel: &'static str,
}

fn prefs(state: &AppState) -> Preferences {
    let settings = state.global_settings.effective();
    let mode = match settings.general.update_mode.as_str() {
        "automatic" => "automatic",
        "notify" => "notify",
        "" if settings.general.auto_check_updates => "automatic",
        _ => "manual",
    };
    Preferences { mode, channel: crate::updates::configured_channel(state).as_str() }
}

pub fn automatic(state: &AppState) -> bool {
    prefs(state).mode != "manual"
}

fn stale() -> IdeError {
    IdeError::unavailable("Update no longer authorized")
}

fn ensure(ok: bool) -> IdeResult<()> {
    if ok { Ok(()) } else { Err(stale()) }
}

impl Owner {
    fn current(&self, token: &str) -> bool {
        self.serial.to_string() == token && self.offer.is_some() && self.live.is_some()
    }
    fn ready(&self, token: &str) -> bool {
        !self.system && self.current(token) && self.plan.is_some()
    }
    fn invalidate(&mut self) {
        self.serial += 1;
        self.offer = None;
        self.plan = None;
        self.on_quit = false;
        self.attempt = None;
    }
}

pub fn changed(state: &AppState) {
    let next = prefs(state);
    let mut owner = OWNER.lock();
    if owner.prefs != Some(next) {
        owner.invalidate();
        owner.prefs = Some(next);
    }
}

pub async fn startup(app: &AppHandle) {
    changed(&app.state::<AppState>());
    // The first manual check can arrive while codesign is still verifying enrollment.
    static RECOVERY: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
    RECOVERY
        .get_or_init(|| async {
            match tauri::async_runtime::spawn_blocking(bundle::ready).await {
                Ok(Ok(live)) => OWNER.lock().live = Some(live),
                _ => tracing::warn!("Rehearsal installation not enrolled"),
            }
        })
        .await;
}

async fn get(url: &str, limit: usize) -> IdeResult<Vec<u8>> {
    let mut response = reqwest::Client::builder()
        .tls_backend_preconfigured(ide_http::client::tls_config()?)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| stale())?
        .get(url)
        .send()
        .await
        .map_err(|_| stale())?;
    ensure(response.status() == reqwest::StatusCode::OK)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| stale())? {
        ensure(bytes.len() + chunk.len() <= limit)?;
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub async fn check(app: &AppHandle, auto: bool) -> IdeResult<UpdateCheck> {
    startup(app).await;
    let (serial, choice) = {
        let owner = OWNER.lock();
        (owner.serial, owner.prefs.ok_or_else(stale)?)
    };
    ensure(!auto || choice.mode != "manual")?;
    let port = env!("LITE_FEED_PORT").parse::<u16>().map_err(|_| stale())?;
    let base = format!("http://127.0.0.1:{port}/{}", choice.channel);
    let url = format!("{base}/latest.json");
    let manifest: serde_json::Value = serde_json::from_slice(&get(&url, 65536).await?).map_err(|_| stale())?;
    let key = if choice.channel == "stable" { env!("LITE_STABLE_KEY") } else { env!("LITE_NIGHTLY_KEY") };
    let updater = app
        .updater_builder()
        .pubkey(key)
        .target(TARGET)
        .endpoints(vec![url.parse().map_err(|_| stale())?])
        .map_err(|_| stale())?
        .build()
        .map_err(|_| stale())?;
    let update = updater.restore_update(manifest.clone()).map_err(|_| stale())?;
    let token = {
        let mut owner = OWNER.lock();
        ensure(owner.serial == serial && owner.prefs == Some(choice))?;
        let Some(update) = update else {
            owner.invalidate();
            return Ok(UpdateCheck { enabled: true, update: None });
        };
        ensure(
            update.target == TARGET
                && manifest["version"] == update.version
                && manifest["platforms"][TARGET]["signature"] == update.signature
                && update.download_url.as_str() == format!("{base}/app.tar.gz"),
        )?;
        // A repeated manual check of exactly the same offer keeps an existing ready plan.
        if owner.offer.as_ref().is_none_or(|u| u.version != update.version || u.signature != update.signature) {
            owner.invalidate();
            owner.offer = Some(update);
        }
        owner.serial.to_string()
    };
    if auto && choice.mode == "automatic" {
        stage(&token, true).await?;
    }
    let owner = OWNER.lock();
    ensure(owner.serial.to_string() == token)?;
    let u = owner.offer.as_ref().ok_or_else(stale)?;
    Ok(UpdateCheck {
        enabled: true,
        update: Some(UpdateInfo {
            version: u.version.clone(),
            current_version: u.current_version.clone(),
            offer_id: owner.live.as_ref().map(|_| token),
            notes: None,
            date: None,
        }),
    })
}

async fn stage(token: &str, on_quit: bool) -> IdeResult<()> {
    let _one = STAGING.lock().await;
    let (update, channel, live) = {
        let mut owner = OWNER.lock();
        ensure(owner.current(token) && !owner.system && owner.exit.is_none())?;
        if owner.plan.is_some() {
            owner.on_quit |= on_quit;
            return Ok(());
        }
        (owner.offer.clone().unwrap(), owner.prefs.unwrap().channel, owner.live.clone().unwrap())
    };
    let bytes = get(update.download_url.as_str(), 256 << 20).await?;
    ensure(OWNER.lock().current(token))?;
    let plan = tauri::async_runtime::spawn_blocking(move || bundle::stage(update, channel, bytes, live))
        .await
        .map_err(|_| stale())??;
    let mut owner = OWNER.lock();
    ensure(owner.current(token) && owner.exit.is_none())?;
    owner.plan = Some(plan);
    owner.on_quit = on_quit;
    Ok(())
}

pub fn cancel() {
    let mut owner = OWNER.lock();
    owner.exit = None;
    owner.system = false;
}

pub fn system() {
    let mut owner = OWNER.lock();
    owner.system = true;
    // Keep the consumed restart marker so the ordinary restart fallback cannot run.
    owner.attempt = None;
}

pub fn windowless() {
    let mut owner = OWNER.lock();
    let token = owner.serial.to_string();
    owner.exit = (owner.on_quit && owner.ready(&token)).then_some((token, false));
}

pub fn finish(app: &AppHandle, restart: bool) -> bool {
    let (token, explicit, plan) = {
        let mut owner = OWNER.lock();
        let Some((token, explicit)) = owner.exit.take() else { return false };
        if restart != explicit || !owner.ready(&token) {
            return explicit;
        }
        (token, explicit, owner.plan.take().unwrap())
    };
    if !bundle::still_direct() {
        return true;
    }
    let result = bundle::install().apply(plan, || {
        let choice = prefs(&app.state::<AppState>());
        let owner = OWNER.lock();
        !owner.system && owner.current(&token) && owner.prefs == Some(choice) && bundle::still_direct()
    });
    if result.is_err() {
        tracing::error!("Update deferred, inspect installation before retrying");
    } else if explicit {
        let _ = crate::relaunch::wait_then_open(
            std::process::id(),
            std::path::Path::new("/usr/bin/open"),
            &bundle::destination(),
            &[],
        )
        .spawn();
    }
    true
}

type Peers = BTreeMap<String, String>;

struct Attempt {
    id: String,
    owner: String,
    token: String,
    start: Instant,
    peers: Peers,
    votes: BTreeMap<String, Vote>,
}

#[derive(Clone, serde::Deserialize)]
struct Vote {
    id: String,
    root: std::path::PathBuf,
    runs: Vec<serde_json::Value>,
    docs: BTreeMap<DocId, (u32, bool)>,
}

pub fn membership_changed() {
    OWNER.lock().attempt = None;
}

fn labels(app: &AppHandle) -> Vec<String> {
    let mut labels: Vec<_> = app.webview_windows().into_keys().collect();
    labels.sort();
    labels
}

async fn commit(app: &AppHandle, label: &str, id: &str) -> IdeResult<()> {
    let votes = {
        let owner = OWNER.lock();
        let a = owner.attempt.as_ref().ok_or_else(stale)?;
        ensure(a.owner == label && a.id == id && a.votes.len() == a.peers.len())?;
        a.votes.clone()
    };
    let state = app.state::<AppState>();
    let host = &state.host;
    crate::window_groups::persist(app).await?;
    for label in votes.keys() {
        ensure(ide_host::ops::term::term_list(host, label).await.is_empty())?;
    }
    let windows = app.state::<WindowsState>();
    let mut runs = ide_host::ops::run::run_list(host);
    runs.sort_by_key(|r| r.id);
    let runs: Vec<_> = runs
        .into_iter()
        .filter(|r| r.running)
        .map(|r| serde_json::json!({"id": r.id, "pid": r.pid, "name": r.name}))
        .collect();
    for (peer, vote) in &votes {
        ensure(vote.runs == runs && ide_host::ops::debug::debug_sessions(host, peer)?.is_empty())?;
        let project = state.project(peer)?;
        ensure(vote.root == project.root && !project.agents.has_live_work())?;
        let docs = &project.documents;
        let open = docs.open_documents();
        ensure(open.len() == vote.docs.len())?;
        for doc in open {
            ensure(vote.docs.get(&doc) == Some(&(docs.version(doc)?, docs.is_dirty(doc)?)))?;
        }
    }
    let live = labels(app);
    let choice = prefs(&state);
    {
        let mut owner = OWNER.lock();
        let a = owner.attempt.take().ok_or_else(stale)?;
        ensure(
            a.id == id
                && a.owner == label
                && a.start.elapsed() < Duration::from_secs(120)
                && a.peers.keys().eq(live.iter())
                && owner.ready(&a.token)
                && owner.prefs == Some(choice)
                && owner.exit.is_none()
                && !windows.quitting()
                && !windows.restart_requested(),
        )?;
        owner.exit = Some((a.token, true));
        windows.set_quitting(true);
        windows.set_restart();
    }
    app.exit(0);
    Ok(())
}

pub async fn command(window: WebviewWindow, action: &str, token: String, data: String) -> IdeResult<String> {
    let app = window.app_handle();
    let label = window.label();
    let windows = app.state::<WindowsState>();
    match action {
        "stage" => stage(&token, data == "quit").await?,
        "intent" => {
            let owner = OWNER.lock();
            let token = owner.serial.to_string();
            if owner.on_quit && owner.ready(&token) {
                return Ok(token);
            }
        }
        "veto" if !windows.quitting() => cancel(),
        "quit" => {
            if !windows.quitting() {
                {
                    let mut owner = OWNER.lock();
                    owner.attempt = None;
                    owner.exit = (owner.on_quit && owner.ready(&token)).then_some((token, false));
                }
                crate::commands::window::app_quit(app.clone(), windows);
            }
        }
        "begin" => {
            let peers: Peers = serde_json::from_str(&data).map_err(|_| stale())?;
            ensure(peers.contains_key(label) && peers.keys().eq(labels(app).iter()))?;
            let mut owner = OWNER.lock();
            ensure(
                owner.ready(&token)
                    && owner.exit.is_none()
                    && !windows.quitting()
                    && owner.attempt.as_ref().is_none_or(|a| a.start.elapsed() >= Duration::from_secs(125)),
            )?;
            let id = format!("{token}-{:?}", Instant::now());
            owner.attempt = Some(Attempt {
                owner: label.into(),
                id: id.clone(),
                start: Instant::now(),
                token,
                peers,
                votes: BTreeMap::new(),
            });
            return Ok(id);
        }
        "valid" => {
            let (from, peer): (String, String) = serde_json::from_str(&data).map_err(|_| stale())?;
            let live = labels(app);
            let choice = prefs(&app.state::<AppState>());
            let owner = OWNER.lock();
            let a = owner.attempt.as_ref().ok_or_else(stale)?;
            ensure(
                a.id == token
                    && a.owner == from
                    && a.peers.get(label) == Some(&peer)
                    && a.peers.keys().eq(live.iter())
                    && a.start.elapsed() < Duration::from_secs(120)
                    && !windows.quitting()
                    && !windows.restart_requested()
                    && owner.prefs == Some(choice)
                    && owner.ready(&a.token),
            )?;
        }
        "vote" => {
            let vote: Vote = serde_json::from_str(&data).map_err(|_| stale())?;
            let mut owner = OWNER.lock();
            let a = owner.attempt.as_mut().ok_or_else(stale)?;
            ensure(a.id == token && a.peers.get(label) == Some(&vote.id) && !a.votes.contains_key(label))?;
            a.votes.insert(label.into(), vote);
        }
        "abort" => {
            let mut owner = OWNER.lock();
            if owner.attempt.as_ref().is_some_and(|a| a.id == token) {
                owner.attempt = None;
            }
        }
        "commit" => commit(app, label, &token).await?,
        _ => return Err(stale()),
    }
    Ok(String::new())
}
