use crate::jobs::create_job;
use crate::models::{AgentMessage, Ownership, ToolTrace, WorkspaceState};
use chrono::Utc;
use serde_json::json;
use uuid::Uuid;

/// Runs one turn of the Personal Director Agent.
/// If `providers.llm_api_key` is present, calls the OpenAI-compatible Chat Completions endpoint
/// with hot-loaded `memory.md` and enabled `skills/*.md`. Otherwise executes deterministic local
/// director tooling so the workspace remains 100% interactive offline / zero-key.
pub async fn run_director_turn(
    state: &mut WorkspaceState,
    user_prompt: &str,
) -> AgentMessage {
    let now = Utc::now().to_rfc3339();
    state.messages.push(AgentMessage {
        id: format!("msg_{}", &Uuid::new_v4().to_string()[..8]),
        role: "user".into(),
        content: user_prompt.to_string(),
        traces: vec![],
        created_at: now.clone(),
    });

    let mut traces: Vec<ToolTrace> = Vec::new();
    let lower = user_prompt.to_lowercase();

    // Respect locked shots whenever bulk generation or rewrite is requested.
    if lower.contains("生成") || lower.contains("视频") || lower.contains("渲染") || lower.contains("render") {
        let active_id = state.project.active_episode_id.clone();
        let default_model = state.providers.default_video_model.clone();
        if let Some(ep) = state.episodes.iter().find(|e| e.id == active_id) {
            let mut queued_count = 0usize;
            for shot in &ep.shots {
                if shot.ownership == Ownership::Locked {
                    traces.push(ToolTrace {
                        tool: "queue_job".into(),
                        summary: format!("跳过已锁定镜头 {}（保护定稿）", shot.code),
                        status: "skipped_locked".into(),
                    });
                    continue;
                }
                let job = create_job(
                    format!("生成 {} 视频镜头", shot.code),
                    "video".into(),
                    "agent".into(),
                    Some(shot.id.clone()),
                    if shot.model.is_empty() { default_model.clone() } else { shot.model.clone() },
                    shot.video_prompt.clone(),
                    0.18,
                );
                state.jobs.insert(0, job);
                queued_count += 1;
            }
            traces.push(ToolTrace {
                tool: "dispatch_batch".into(),
                summary: format!("已向统一任务总线派发 {} 个生成任务", queued_count),
                status: "queued".into(),
            });
        }
    }

    let reply_text = if !state.providers.llm_api_key.trim().is_empty() {
        call_openai_compatible(state, user_prompt)
            .await
            .unwrap_or_else(|e| format!("模型网关返回异常（已保留本地工具执行记录）：{}", e))
    } else {
        format!(
            "已按你的个人导演记忆与启用的 {} 条 Skills 处理指令「{}」。你随时可以直接手改右侧任意镜头、拖入外部精修素材，或锁死定稿让我围绕它继续推进。",
            state.skills.iter().filter(|s| s.enabled).count(),
            user_prompt
        )
    };

    let assistant_msg = AgentMessage {
        id: format!("msg_{}", &Uuid::new_v4().to_string()[..8]),
        role: "assistant".into(),
        content: reply_text,
        traces,
        created_at: Utc::now().to_rfc3339(),
    };
    state.messages.push(assistant_msg.clone());
    assistant_msg
}

async fn call_openai_compatible(state: &WorkspaceState, user_prompt: &str) -> Result<String, String> {
    let skills_block = state
        .skills
        .iter()
        .filter(|s| s.enabled)
        .map(|s| format!("### Skill: {}\n{}", s.name, s.content))
        .collect::<Vec<_>>()
        .join("\n\n");

    let system_prompt = format!(
        "你是 Auteur，一位克制、专业的个人短剧导演 Agent。\n\
         当前项目：{} ({})\n风格圣经：{}\n\n\
         【个人记忆】\n{}\n\n\
         【启用技能】\n{}\n\n\
         原则：严格尊重用户标记为 locked 或 user_edited 的镜头，提出具体可执行的镜头调度与修改建议。",
        state.project.title,
        state.project.aspect_ratio,
        state.project.style_bible,
        state.memory_md,
        skills_block
    );

    let url = format!(
        "{}/chat/completions",
        state.providers.llm_base_url.trim_end_matches('/')
    );
    let client = reqwest::Client::new();
    let res = client
        .post(url)
        .bearer_auth(state.providers.llm_api_key.trim())
        .json(&json!({
            "model": state.providers.llm_model,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_prompt }
            ],
            "temperature": 0.7
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let body: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    body["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| format!("Unexpected response: {}", body))
}
