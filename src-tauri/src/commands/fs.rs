use crate::state::AppState;
use ide_command::desktop_command;
use ide_core::IdeResult;
use ide_host::ops::fs;
use std::path::PathBuf;
use tauri::{State, Window};

/// Opens a project file with its default application (Office, PDF readers). The checks run here,
/// in the backend, instead of widening the webview's opener permissions: the window must be a
/// trusted local project and the file must lie inside it.
#[desktop_command(trust = always)]
#[tauri::command]
#[specta::specta]
pub async fn fs_open_with_system(window: Window, state: State<'_, AppState>, path: PathBuf) -> IdeResult<()> {
    let target = local_target(&window, &state, path)?;
    state
        .host
        .blocking(move || {
            tauri_plugin_opener::open_path(&target, None::<&str>)
                .map_err(|e| ide_core::IdeError::internal(format!("cannot open with the system application: {e}")))
        })
        .await
}

fn local_target(window: &Window, state: &AppState, path: PathBuf) -> IdeResult<PathBuf> {
    if state.remote_dev.get(window.label()).is_some() {
        return Err(ide_core::IdeError::unavailable("files of a remote window open on their own machine"));
    }
    fs::system_open_target(&state.host, window.label(), path)
}

/// Explicit handoff from the reader, independent of the default PDF application.
#[desktop_command(trust = always)]
#[tauri::command]
#[specta::specta]
pub async fn fs_open_in_preview(window: Window, state: State<'_, AppState>, path: PathBuf) -> IdeResult<()> {
    let target = local_target(&window, &state, path)?;
    if !target.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("pdf")) {
        return Err(ide_core::IdeError::invalid("expected a PDF file"));
    }
    #[cfg(target_os = "macos")]
    return state
        .host
        .blocking(move || {
            let status = std::process::Command::new("/usr/bin/open")
                .args(["-b", "com.apple.Preview"])
                .arg(target)
                .status()
                .map_err(|e| ide_core::IdeError::internal(e.to_string()))?;
            if status.success() { Ok(()) } else { Err(ide_core::IdeError::unavailable("could not open in Preview")) }
        })
        .await;
    #[cfg(not(target_os = "macos"))]
    Err(ide_core::IdeError::unavailable("Preview requires macOS"))
}

ide_command::desktop_domain!(fs_open_with_system, fs_open_in_preview);
