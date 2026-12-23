use serde_json::{json, Value};

/// Headless MCP Tool Registry so external agents (Claude Code, Codex, etc.) can inspect
/// and mutate the same local Auteur workspace while respecting shot ownership locks.
pub fn list_mcp_tools() -> Value {
    json!({
        "protocolVersion": "2025-03-26",
        "serverInfo": { "name": "auteur-director-mcp", "version": "0.1.0" },
        "tools": [
            {
                "name": "workspace_get_state",
                "description": "Read active drama project metadata, episodes, shots, ownership locks, and assets."
            },
            {
                "name": "shot_update",
                "description": "Update a shot's framing, dialogue, or visual prompt. Refuses if shot ownership is `locked`."
            },
            {
                "name": "shot_import_media",
                "description": "Attach a local image/video asset to a shot slot and mark it `external_import`."
            },
            {
                "name": "job_enqueue",
                "description": "Enqueue an image, video, voice, or custom external job onto the unified Job Bus."
            },
            {
                "name": "timeline_export",
                "description": "Export current episode to JianYing draft JSON, Final Cut Pro FCPXML 1.11, or FFmpeg reel."
            }
        ]
    })
}
