use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

struct ServerChild(Mutex<Option<Child>>);

fn pick_available_port() -> u16 {
    if TcpListener::bind(("127.0.0.1", 4789)).is_ok() {
        return 4789;
    }
    for port in 4790..=4850 {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
    4789
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    let addr = format!("127.0.0.1:{}", port);
    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        port
    );

    while Instant::now() < deadline {
        if let Ok(mut stream) = TcpStream::connect(&addr) {
            let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
            let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
            if stream.write_all(req.as_bytes()).is_ok() {
                let mut buf = [0u8; 256];
                if let Ok(n) = stream.read(&mut buf) {
                    let head = String::from_utf8_lossy(&buf[..n]);
                    if head.contains("200 OK") {
                        return true;
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

fn resolve_runtime_paths(resource_dir: &PathBuf) -> (PathBuf, PathBuf, PathBuf) {
    let res_root = resource_dir.join("resources");
    let base = if res_root.exists() {
        res_root
    } else {
        resource_dir.clone()
    };

    #[cfg(target_os = "windows")]
    let node_bin = base.join("node").join("node.exe");
    #[cfg(not(target_os = "windows"))]
    let node_bin = base.join("node").join("bin").join("node");

    let app_dir = base.join("app");
    let server_entry = app_dir.join("server").join("index.mjs");
    let dist_dir = app_dir.join("dist");

    (node_bin, server_entry, dist_dir)
}

fn spawn_node_backend(
    node_bin: &PathBuf,
    server_entry: &PathBuf,
    dist_dir: &PathBuf,
    data_dir: &PathBuf,
    port: u16,
) -> Option<Child> {
    let _ = std::fs::create_dir_all(data_dir);
    let mut cmd = Command::new(node_bin);
    cmd.arg(server_entry)
        .env("OPENSTUDIO_PORT", port.to_string())
        .env("AUTEUR_PORT", port.to_string())
        .env("OPENSTUDIO_DATA_DIR", data_dir)
        .env("OPENSTUDIO_DIST_DIR", dist_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().ok()
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(ServerChild(Mutex::new(None)))
        .setup(|app| {
            let port = pick_available_port();
            let resource_dir = app
                .path()
                .resource_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .join("workspaces");

            let (node_bin, server_entry, dist_dir) = resolve_runtime_paths(&resource_dir);
            if node_bin.exists() && server_entry.exists() {
                if let Some(child) =
                    spawn_node_backend(&node_bin, &server_entry, &dist_dir, &data_dir, port)
                {
                    if let Ok(mut guard) = app.state::<ServerChild>().0.lock() {
                        *guard = Some(child);
                    }
                    let _ = wait_for_health(port, Duration::from_secs(15));
                    if let Some(win) = app.get_webview_window("main") {
                        if let Ok(url) = format!("http://127.0.0.1:{}/", port).parse() {
                            let _ = win.navigate(url);
                        }
                    }
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building OpenStudio desktop app");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = app_handle.state::<ServerChild>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}
