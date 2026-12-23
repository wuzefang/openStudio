use crate::models::{Episode, ProjectMeta};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

/// Exports a JianYing (CapCut) compatible `draft_content.json` skeleton directly from the episode timeline.
pub fn export_jianying_draft(
    workspace_dir: &Path,
    project: &ProjectMeta,
    episode: &Episode,
) -> Result<PathBuf, std::io::Error> {
    let out_dir = workspace_dir
        .join("exports")
        .join(format!("{}_{}_jianying", project.id, episode.code));
    fs::create_dir_all(&out_dir)?;

    let mut cursor_us: i64 = 0;
    let mut segments = Vec::new();
    let mut text_segments = Vec::new();

    for (idx, shot) in episode.shots.iter().enumerate() {
        let dur_us = (shot.duration_sec * 1_000_000.0) as i64;
        segments.push(json!({
            "id": format!("seg_v_{}", idx + 1),
            "material_id": shot.id,
            "target_timerange": { "start": cursor_us, "duration": dur_us },
            "source_timerange": { "start": 0, "duration": dur_us },
            "extra_info": { "code": shot.code, "framing": shot.framing, "camera": shot.camera_move }
        }));
        if !shot.dialogue.trim().is_empty() {
            text_segments.push(json!({
                "id": format!("seg_t_{}", idx + 1),
                "content": format!("{}: {}", shot.speaker, shot.dialogue),
                "target_timerange": { "start": cursor_us, "duration": dur_us }
            }));
        }
        cursor_us += dur_us;
    }

    let (w, h) = if project.aspect_ratio == "16:9" {
        (1920, 1080)
    } else {
        (1080, 1920)
    };

    let draft = json!({
        "canvas_config": { "width": w, "height": h, "ratio": project.aspect_ratio },
        "duration": cursor_us,
        "name": format!("{} - {}", project.title, episode.title),
        "tracks": [
            { "type": "video", "segments": segments },
            { "type": "text", "segments": text_segments }
        ]
    });

    let out_file = out_dir.join("draft_content.json");
    fs::write(&out_file, serde_json::to_string_pretty(&draft).unwrap_or_default())?;
    Ok(out_file)
}

/// Exports Final Cut Pro FCPXML 1.11 for seamless handoff to Apple Final Cut Pro / DaVinci Resolve.
pub fn export_fcpxml(
    workspace_dir: &Path,
    project: &ProjectMeta,
    episode: &Episode,
) -> Result<PathBuf, std::io::Error> {
    let out_dir = workspace_dir.join("exports");
    fs::create_dir_all(&out_dir)?;
    let out_file = out_dir.join(format!("{}_{}.fcpxml", project.id, episode.code));

    let total_sec: f32 = episode.shots.iter().map(|s| s.duration_sec).sum();
    let mut clips_xml = String::new();
    let mut offset_sec = 0.0f32;

    for shot in &episode.shots {
        clips_xml.push_str(&format!(
            "          <gap name=\"{} - {}\" offset=\"{:.2}s\" duration=\"{:.2}s\">\n            <note>{} | {}</note>\n          </gap>\n",
            shot.code, shot.title, offset_sec, shot.duration_sec, shot.framing, shot.dialogue
        ));
        offset_sec += shot.duration_sec;
    }

    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE fcpxml>\n<fcpxml version=\"1.11\">\n  <resources>\n    <format id=\"r1\" name=\"FFVideoFormat1080p24\" frameDuration=\"100/2400s\" width=\"1080\" height=\"1920\"/>\n  </resources>\n  <library>\n    <event name=\"{}\">\n      <project name=\"{}\">\n        <sequence format=\"r1\" duration=\"{:.2}s\">\n          <spine>\n{}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n",
        project.title, episode.title, total_sec, clips_xml
    );

    fs::write(&out_file, xml)?;
    Ok(out_file)
}
