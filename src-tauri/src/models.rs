use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Ownership {
    AgentDraft,
    UserEdited,
    ExternalImport,
    Locked,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DirectorMode {
    Auto,
    Copilot,
    Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub id: String,
    pub code: String,
    pub scene: String,
    pub title: String,
    pub duration_sec: f32,
    pub framing: String,
    pub camera_move: String,
    pub dialogue: String,
    pub speaker: String,
    pub visual_prompt: String,
    pub video_prompt: String,
    pub audio_note: String,
    pub model: String,
    pub cast_ids: Vec<String>,
    pub ownership: Ownership,
    pub preview_url: String,
    pub media_type: String,
    pub updated_at: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCard {
    pub id: String,
    pub kind: String, // character | scene | prop | voice
    pub name: String,
    pub role: String,
    pub summary: String,
    pub visual_anchor: String,
    pub voice_profile: String,
    pub ownership: Ownership,
    pub preview_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDoc {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub enabled: bool,
    pub description: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub id: String,
    pub code: String,
    pub title: String,
    pub logline: String,
    pub script_md: String,
    pub shots: Vec<Shot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub llm_base_url: String,
    pub llm_model: String,
    pub llm_api_key: String,
    pub default_image_model: String,
    pub default_video_model: String,
    pub default_tts_model: String,
    pub budget_cap_usd: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub aspect_ratio: String,
    pub genre: String,
    pub style_bible: String,
    pub mode: DirectorMode,
    pub active_episode_id: String,
    pub workspace_dir: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobItem {
    pub id: String,
    pub title: String,
    pub kind: String,   // image | video | voice | script | export | custom
    pub origin: String, // agent | manual | external
    pub shot_id: Option<String>,
    pub model: String,
    pub status: String, // queued | running | waiting_external | done | failed | cancelled
    pub progress: u8,
    pub cost_usd: f32,
    pub detail: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolTrace {
    pub tool: String,
    pub summary: String,
    pub status: String, // ok | skipped_locked | queued
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessage {
    pub id: String,
    pub role: String, // user | assistant
    pub content: String,
    pub traces: Vec<ToolTrace>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub project: ProjectMeta,
    pub episodes: Vec<Episode>,
    pub assets: Vec<AssetCard>,
    pub skills: Vec<SkillDoc>,
    pub memory_md: String,
    pub providers: ProviderConfig,
    pub jobs: Vec<JobItem>,
    pub messages: Vec<AgentMessage>,
    pub can_undo: bool,
}
