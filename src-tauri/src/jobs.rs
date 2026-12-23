use crate::models::JobItem;
use chrono::Utc;
use uuid::Uuid;

pub fn create_job(
    title: String,
    kind: String,
    origin: String,
    shot_id: Option<String>,
    model: String,
    detail: String,
    cost_usd: f32,
) -> JobItem {
    let now = Utc::now().to_rfc3339();
    let status = if origin == "external" {
        "waiting_external".to_string()
    } else {
        "queued".to_string()
    };

    JobItem {
        id: format!("job_{}", &Uuid::new_v4().to_string()[..8]),
        title,
        kind,
        origin,
        shot_id,
        model,
        status,
        progress: 0,
        cost_usd,
        detail,
        created_at: now.clone(),
        updated_at: now,
    }
}
