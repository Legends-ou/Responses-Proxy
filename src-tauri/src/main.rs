#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State,
};

#[derive(Default)]
struct ProxyState {
    child: Mutex<Option<Child>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProxyConfig {
    #[serde(default)]
    upstream_responses_url: String,
    #[serde(default)]
    upstream_models_url: String,
    #[serde(default)]
    default_model: String,
    #[serde(default)]
    upstream_api_key: String,
    #[serde(default)]
    local_api_key: String,
    #[serde(default)]
    upstream_stream: bool,
    #[serde(default = "empty_object")]
    upstream_headers: serde_json::Value,
    #[serde(default = "default_port")]
    port: u16,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            upstream_responses_url: String::new(),
            upstream_models_url: String::new(),
            default_model: String::new(),
            upstream_api_key: String::new(),
            local_api_key: String::new(),
            upstream_stream: false,
            upstream_headers: empty_object(),
            port: default_port(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientConfig {
    relay_url: String,
    model: String,
    base_url: String,
    local_api_key: String,
    has_upstream_key: bool,
    running: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveInput {
    relay_url: String,
    #[serde(default)]
    upstream_api_key: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    local_api_key: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoadModelsInput {
    relay_url: String,
    #[serde(default)]
    upstream_api_key: String,
}

fn default_port() -> u16 {
    8787
}

fn empty_object() -> serde_json::Value {
    serde_json::json!({})
}

fn new_local_key() -> String {
    let token: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect();
    format!("sk-local-{token}")
}

fn normalize_endpoint_url(input: &str, endpoint: &str) -> String {
    let clean = input.trim().trim_end_matches('/').to_string();
    if clean.is_empty() {
        return String::new();
    }

    let lower = clean.to_lowercase();
    if lower.ends_with(&format!("/{endpoint}")) {
        return clean;
    }

    if lower.ends_with("/responses") {
        return format!("{}/{}", &clean[..clean.len() - "/responses".len()], endpoint);
    }

    if lower.ends_with("/models") {
        return format!("{}/{}", &clean[..clean.len() - "/models".len()], endpoint);
    }

    if lower.ends_with("/v1") {
        return format!("{clean}/{endpoint}");
    }

    format!("{clean}/v1/{endpoint}")
}

fn base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/v1")
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(path) = std::env::var("CONFIG_FILE") {
        return Ok(PathBuf::from(path));
    }

    #[cfg(debug_assertions)]
    {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .ok_or("Could not resolve project root.")?
            .join("config.local.json"));
    }

    #[cfg(not(debug_assertions))]
    {
        let dir = app
            .path()
            .app_config_dir()
            .map_err(|error| error.to_string())?;
        fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        Ok(dir.join("config.local.json"))
    }
}

fn proxy_root(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .ok_or("Could not resolve project root.")?
            .to_path_buf());
    }

    #[cfg(not(debug_assertions))]
    {
        let resource_dir = app.path().resource_dir().map_err(|error| error.to_string())?;
        let mut candidates = vec![
            resource_dir.clone(),
            resource_dir.join("_up_"),
            resource_dir.join("resources"),
            resource_dir.join("resources").join("_up_"),
        ];

        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                candidates.push(exe_dir.to_path_buf());
                candidates.push(exe_dir.join("_up_"));
                candidates.push(exe_dir.join("resources"));
                candidates.push(exe_dir.join("resources").join("_up_"));
            }
        }

        for candidate in &candidates {
            if candidate.join("src").join("server.js").exists() {
                return Ok(candidate.clone());
            }
        }

        let checked = candidates
            .iter()
            .map(|path| path.display().to_string())
            .collect::<Vec<_>>()
            .join(", ");
        Err(format!(
            "Proxy server was not found in bundled resources. Checked: {checked}"
        ))
    }
}

fn read_config(app: &AppHandle) -> Result<ProxyConfig, String> {
    let path = config_path(app)?;
    if !path.exists() {
        return Ok(ProxyConfig::default());
    }

    let text = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let trimmed = text.trim_start_matches('\u{feff}');
    serde_json::from_str(trimmed).map_err(|error| error.to_string())
}

fn write_config(app: &AppHandle, config: &ProxyConfig) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }

    let json = serde_json::to_string_pretty(config).map_err(|error| error.to_string())?;
    fs::write(path, format!("{json}\n")).map_err(|error| error.to_string())
}

fn ensure_local_key(app: &AppHandle) -> Result<String, String> {
    let mut config = read_config(app)?;
    if !config.local_api_key.trim().is_empty() {
        return Ok(config.local_api_key);
    }

    config.local_api_key = new_local_key();
    let key = config.local_api_key.clone();
    write_config(app, &config)?;
    Ok(key)
}

fn process_running(slot: &mut Option<Child>) -> bool {
    if let Some(child) = slot.as_mut() {
        match child.try_wait() {
            Ok(Some(_)) => {
                *slot = None;
                false
            }
            Ok(None) => true,
            Err(_) => false,
        }
    } else {
        false
    }
}

fn save_input(app: &AppHandle, input: SaveInput) -> Result<ProxyConfig, String> {
    let existing = read_config(app)?;
    let upstream_key = if input.upstream_api_key.trim().is_empty() {
        existing.upstream_api_key
    } else {
        input.upstream_api_key.trim().to_string()
    };

    let local_key = if input.local_api_key.trim().is_empty() {
        ensure_local_key(app)?
    } else {
        input.local_api_key.trim().to_string()
    };

    let responses_url = normalize_endpoint_url(&input.relay_url, "responses");
    let models_url = normalize_endpoint_url(&input.relay_url, "models");

    if responses_url.is_empty() {
        return Err("Relay URL is required.".to_string());
    }
    if upstream_key.is_empty() {
        return Err("Upstream API key is required.".to_string());
    }
    if input.model.trim().is_empty() {
        return Err("Model is required.".to_string());
    }

    let config = ProxyConfig {
        upstream_responses_url: responses_url,
        upstream_models_url: models_url,
        default_model: input.model.trim().to_string(),
        upstream_api_key: upstream_key,
        local_api_key: local_key,
        upstream_stream: false,
        upstream_headers: empty_object(),
        port: default_port(),
    };

    write_config(app, &config)?;
    Ok(config)
}

#[tauri::command]
fn load_config(app: AppHandle, state: State<ProxyState>) -> Result<ClientConfig, String> {
    let mut config = read_config(&app)?;
    if config.local_api_key.trim().is_empty() {
        config.local_api_key = ensure_local_key(&app)?;
    }

    let mut child = state.child.lock().map_err(|error| error.to_string())?;
    let running = process_running(&mut child);

    Ok(ClientConfig {
        relay_url: config.upstream_responses_url,
        model: config.default_model,
        base_url: base_url(config.port),
        local_api_key: config.local_api_key,
        has_upstream_key: !config.upstream_api_key.trim().is_empty(),
        running,
    })
}

#[tauri::command]
fn reset_local_key(app: AppHandle) -> Result<String, String> {
    let mut config = read_config(&app)?;
    config.local_api_key = new_local_key();
    let key = config.local_api_key.clone();
    write_config(&app, &config)?;
    Ok(key)
}

#[tauri::command]
fn load_models(app: AppHandle, input: LoadModelsInput) -> Result<Vec<String>, String> {
    let existing = read_config(&app)?;
    let upstream_key = if input.upstream_api_key.trim().is_empty() {
        existing.upstream_api_key
    } else {
        input.upstream_api_key.trim().to_string()
    };

    if upstream_key.is_empty() {
        return Err("Upstream API key is required.".to_string());
    }

    let models_url = normalize_endpoint_url(&input.relay_url, "models");
    if models_url.is_empty() {
        return Err("Relay URL is required.".to_string());
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;

    let value: serde_json::Value = client
        .get(models_url)
        .bearer_auth(upstream_key)
        .send()
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .map_err(|error| error.to_string())?;

    let mut models = Vec::new();
    if let Some(data) = value.get("data").and_then(|data| data.as_array()) {
        for item in data {
            if let Some(id) = item.get("id").and_then(|id| id.as_str()) {
                models.push(id.to_string());
            }
        }
    } else if let Some(array) = value.as_array() {
        for item in array {
            if let Some(id) = item.get("id").and_then(|id| id.as_str()) {
                models.push(id.to_string());
            }
        }
    }

    if models.is_empty() {
        return Err("No models were found in the upstream response.".to_string());
    }

    Ok(models)
}

#[tauri::command]
fn start_proxy(app: AppHandle, state: State<ProxyState>, input: SaveInput) -> Result<(), String> {
    let config = save_input(&app, input)?;
    let mut child_slot = state.child.lock().map_err(|error| error.to_string())?;
    if process_running(&mut child_slot) {
        return Ok(());
    }

    let root = proxy_root(&app)?;
    let server = root.join("src").join("server.js");
    if !server.exists() {
        return Err(format!("Proxy server was not found: {}", server.display()));
    }

    let mut command = Command::new("node.exe");
    command
        .arg(server)
        .current_dir(root)
        .env("CONFIG_FILE", config_path(&app)?)
        .env("PORT", config.port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let child = command.spawn().map_err(|error| error.to_string())?;
    *child_slot = Some(child);
    Ok(())
}

#[tauri::command]
fn stop_proxy(state: State<ProxyState>) -> Result<(), String> {
    stop_proxy_child(&state.child)
}

fn stop_proxy_child(child: &Mutex<Option<Child>>) -> Result<(), String> {
    let mut child_slot = child.lock().map_err(|error| error.to_string())?;
    if let Some(mut child) = child_slot.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(())
}

#[tauri::command]
fn proxy_status(state: State<ProxyState>) -> Result<bool, String> {
    let mut child_slot = state.child.lock().map_err(|error| error.to_string())?;
    Ok(process_running(&mut child_slot))
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("show", "显示窗口")
        .separator()
        .text("quit", "退出")
        .build()?;

    let mut tray = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("响应代理")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => {
                let state = app.state::<ProxyState>();
                let _ = stop_proxy_child(&state.child);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => show_main_window(tray.app_handle()),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }

    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(ProxyState::default())
        .setup(|app| {
            setup_tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            load_models,
            proxy_status,
            reset_local_key,
            start_proxy,
            stop_proxy
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
