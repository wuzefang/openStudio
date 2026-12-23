mod agent;
mod jobs;
mod mcp;
mod media;
mod models;
mod workspace;

use crate::models::*;
use crate::workspace::WorkspaceStore;
use base64::Engine;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

pub struct AppState {
    pub store: Mutex<WorkspaceStore>,
}

#[tauri::command]
fn get_workspace(state: State<'_, AppState>) -> Result<WorkspaceState, String> {
    let guard = state.store.lock().map_err(|e| e.to_string())?;
    Ok(guard.state.clone())
}

#[tauri::command]
fn update_shot(state: State<'_, AppState>, shot: Shot) -> Result<Shot, String> {
    let mut guard = state.store.lock().map_err(|e| e.to_string())?;
    guard
        .update_shot(&shot.id.clone(), shot, false)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_shot_media(
    state: State<'_, AppState>,
    shot_id: String,
    file_name: String,
    data_base64: String,
    media_type: String,
) -> Result<Shot, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|e| e.to_string())?;
    let mut guard = state.store.lock().map_err(|e| e.to_string())?;
    guard
        .import_media_to_shot(&shot_id, &file_name, &bytes, &media_type)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn undo_workspace(state: State<'_, AppState>) -> Result<WorkspaceState, String> {
    let mut guard = state.store.lock().map_err(|e| e.to_string())?;
    guard.undo().map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_agent_prompt(
    state: State<'_, AppState>,
    prompt: String,
) -> Result<WorkspaceState, String> {
    let mut cloned = {
        let mut guard = state.store.lock().map_err(|e| e.to_string())?;
        guard.push_undo();
        guard.state.clone()
    };

    agent::run_director_turn(&mut cloned, &prompt).await;

    let mut guard = state.store.lock().map_err(|e| e.to_string())?;
    guard.state = cloned;
    guard.flush_to_disk().map_err(|e| e.to_string())?;
    Ok(guard.state.clone())
}

#[tauri::command]
fn enqueue_manual_job(
    state: State<'_, AppState>,
    title: String,
    kind: String,
    origin: String,
    shot_id: Option<String>,
    model: String,
    detail: String,
) -> Result<WorkspaceState, String> {
    let mut guard = state.store.lock().map_err(|e| e.to_string())?;
    let job = jobs::create_job(title, kind, origin, shot_id, model, detail, 0.08);
    guard.state.jobs.insert(0, job);
    guard.flush_to_disk().map_err(|e| e.to_string())?;
    Ok(guard.state.clone())
}

#[tauri::command]
fn export_episode(state: State<'_, AppState>, format: String) -> Result<String, String> {
    let guard = state.store.lock().map_err(|e| e.to_string())?;
    let active_id = &guard.state.project.active_episode_id;
    let ep = guard
        .state
        .episodes
        .iter()
        .find(|e| &e.id == active_id)
        .ok_or_else(|| "Active episode not found".to_string())?;

    let path = match format.as_str() {
        "jianying" => media::export_jianying_draft(&guard.root_dir, &guard.state.project, ep),
        "fcpxml" => media::export_fcpxml(&guard.root_dir, &guard.state.project, ep),
        _ => return Err(format!("Unsupported export format: {}", format)),
    }
    .map_err(|e| e.to_string())?;

    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn get_mcp_manifest() -> serde_json::Value {
    mcp::list_mcp_tools()
}

pub fn run() {
    let workspace_root = PathBuf::from("workspaces").join("fog-harbor");
    let store = WorkspaceStore::open_or_init(workspace_root)
        .expect("failed to initialize Auteur workspace");

    tauri::Builder::default()
        .manage(AppState {
            store: Mutex::new(store),
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace,
            update_shot,
            import_shot_media,
            undo_workspace,
            send_agent_prompt,
            enqueue_manual_job,
            export_episode,
            get_mcp_manifest
        ])
        .run(tauri::generate_context!())
        .expect("error while running Auteur desktop app");
}
