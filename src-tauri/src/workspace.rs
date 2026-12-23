use crate::models::*;
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum WorkspaceError {
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Entity not found: {0}")]
    NotFound(String),
    #[error("Shot is locked by user and protected from Agent overwrite: {0}")]
    LockedByUser(String),
}

pub struct WorkspaceStore {
    pub root_dir: PathBuf,
    pub state: WorkspaceState,
    undo_stack: Vec<WorkspaceState>,
}

impl WorkspaceStore {
    pub fn open_or_init(root_dir: PathBuf) -> Result<Self, WorkspaceError> {
        fs::create_dir_all(&root_dir)?;
        fs::create_dir_all(root_dir.join("media"))?;
        fs::create_dir_all(root_dir.join("skills"))?;
        fs::create_dir_all(root_dir.join("exports"))?;

        let state_file = root_dir.join("workspace.json");
        let state = if state_file.exists() {
            let raw = fs::read_to_string(&state_file)?;
            serde_json::from_str::<WorkspaceState>(&raw)?
        } else {
            let seeded = Self::seed_default_state(&root_dir);
            let store = Self {
                root_dir: root_dir.clone(),
                state: seeded,
                undo_stack: Vec::new(),
            };
            store.flush_to_disk()?;
            return Ok(store);
        };

        Ok(Self {
            root_dir,
            state,
            undo_stack: Vec::new(),
        })
    }

    pub fn push_undo(&mut self) {
        if self.undo_stack.len() >= 25 {
            self.undo_stack.remove(0);
        }
        self.undo_stack.push(self.state.clone());
        self.state.can_undo = !self.undo_stack.is_empty();
    }

    pub fn undo(&mut self) -> Result<WorkspaceState, WorkspaceError> {
        if let Some(prev) = self.undo_stack.pop() {
            self.state = prev;
            self.state.can_undo = !self.undo_stack.is_empty();
            self.flush_to_disk()?;
            Ok(self.state.clone())
        } else {
            Ok(self.state.clone())
        }
    }

    /// Workspace-First: mirror human-readable Markdown scripts, skills, and memory.md onto disk
    /// alongside workspace.json so external editors or coding agents can inspect and edit directly.
    pub fn flush_to_disk(&self) -> Result<(), WorkspaceError> {
        let json = serde_json::to_string_pretty(&self.state)?;
        fs::write(self.root_dir.join("workspace.json"), json)?;
        fs::write(self.root_dir.join("memory.md"), &self.state.memory_md)?;

        for ep in &self.state.episodes {
            let ep_dir = self.root_dir.join("episodes").join(&ep.code);
            fs::create_dir_all(&ep_dir)?;
            fs::write(ep_dir.join("script.md"), &ep.script_md)?;
            fs::write(
                ep_dir.join("shots.json"),
                serde_json::to_string_pretty(&ep.shots)?,
            )?;
        }

        for skill in &self.state.skills {
            let file_path = self.root_dir.join("skills").join(format!("{}.md", skill.id));
            fs::write(file_path, &skill.content)?;
        }
        Ok(())
    }

    /// Enforce Ownership Lock: Agent mutations MUST refuse to overwrite Locked shots.
    pub fn update_shot(
        &mut self,
        shot_id: &str,
        mut patch: Shot,
        by_agent: bool,
    ) -> Result<Shot, WorkspaceError> {
        let active_ep_id = self.state.project.active_episode_id.clone();
        let existing_locked = self
            .state
            .episodes
            .iter()
            .find(|e| e.id == active_ep_id)
            .and_then(|e| e.shots.iter().find(|s| s.id == shot_id))
            .map(|s| s.ownership == Ownership::Locked)
            .ok_or_else(|| WorkspaceError::NotFound(shot_id.to_string()))?;

        if by_agent && existing_locked {
            return Err(WorkspaceError::LockedByUser(shot_id.to_string()));
        }

        self.push_undo();
        patch.updated_at = Utc::now().to_rfc3339();
        if !by_agent && patch.ownership == Ownership::AgentDraft {
            patch.ownership = Ownership::UserEdited;
        }

        if let Some(ep) = self.state.episodes.iter_mut().find(|e| e.id == active_ep_id) {
            if let Some(slot) = ep.shots.iter_mut().find(|s| s.id == shot_id) {
                *slot = patch.clone();
            }
        }
        self.state.project.updated_at = Utc::now().to_rfc3339();
        self.flush_to_disk()?;
        Ok(patch)
    }

    pub fn import_media_to_shot(
        &mut self,
        shot_id: &str,
        file_name: &str,
        bytes: &[u8],
        media_type: &str,
    ) -> Result<Shot, WorkspaceError> {
        self.push_undo();
        let safe_name = format!("{}_{}", shot_id, file_name.replace(['\\', '/', ':'], "_"));
        let target_path = self.root_dir.join("media").join(&safe_name);
        fs::write(&target_path, bytes)?;

        let active_ep_id = self.state.project.active_episode_id.clone();
        let mut updated: Option<Shot> = None;
        if let Some(ep) = self.state.episodes.iter_mut().find(|e| e.id == active_ep_id) {
            if let Some(shot) = ep.shots.iter_mut().find(|s| s.id == shot_id) {
                shot.preview_url = format!("/media/{}", safe_name);
                shot.media_type = media_type.to_string();
                shot.ownership = Ownership::ExternalImport;
                shot.updated_at = Utc::now().to_rfc3339();
                updated = Some(shot.clone());
            }
        }

        let shot = updated.ok_or_else(|| WorkspaceError::NotFound(shot_id.to_string()))?;
        self.flush_to_disk()?;
        Ok(shot)
    }

    fn seed_default_state(root: &Path) -> WorkspaceState {
        let now = Utc::now().to_rfc3339();
        WorkspaceState {
            project: ProjectMeta {
                id: "proj_fog_harbor".into(),
                title: "雾港回声".into(),
                subtitle: "Echoes of Fog Harbor · 9:16 竖屏都市悬疑短剧".into(),
                aspect_ratio: "9:16".into(),
                genre: "新黑色都市悬疑 · 银幕写实".into(),
                style_bible: "低饱和蓝灰海雾、湿润沥青反光、35mm 变形宽银幕质感、克制冷暖对撞（钠灯琥珀 vs 港湾冷蓝）".into(),
                mode: DirectorMode::Copilot,
                active_episode_id: "ep_01".into(),
                workspace_dir: root.to_string_lossy().to_string(),
                updated_at: now.clone(),
            },
            episodes: vec![Episode {
                id: "ep_01".into(),
                code: "EP01".into(),
                title: "第 1 集 · 凌晨三点的来电".into(),
                logline: "失踪三年的声学修复师林雾，在暴雨夜收到一通来自已沉没渡轮号码的 17 秒录音。".into(),
                script_md: "# EP01 凌晨三点的来电\n\n## 场 1 · 雾港老码头 · 夜 / 暴雨\n\n海雾压低了防波堤的钠灯，潮湿的镜头里只有远处航标一明一灭。\n\n**林雾（画外，冷静）**：三年前沉掉的船，不该在今天给我拨号。\n".into(),
                shots: vec![],
            }],
            assets: vec![],
            skills: vec![],
            memory_md: "# Personal Director Memory\n\n- 偏好画面质感：自然光影、克制对比度、拒绝廉价赛博霓虹。\n- 保护人工成果：凡标记 `locked` 的镜头一律跳过覆写。\n".into(),
            providers: ProviderConfig {
                llm_base_url: "https://api.openai.com/v1".into(),
                llm_model: "gpt-4o-mini".into(),
                llm_api_key: String::new(),
                default_image_model: "Seedream 3.0".into(),
                default_video_model: "Seedance 1.5 Pro".into(),
                default_tts_model: "MiniMax Speech-02".into(),
                budget_cap_usd: 15.0,
            },
            jobs: vec![],
            messages: vec![],
            can_undo: false,
        }
    }
}
