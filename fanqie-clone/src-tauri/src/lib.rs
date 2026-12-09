#![recursion_limit = "512"]

mod client;
mod official_client;
#[cfg(feature = "re-tools")]
#[allow(dead_code)]
mod metasec_emu;
#[cfg(feature = "re-tools")]
#[allow(dead_code)]
mod metasec_vm;
mod epub;
mod signing;
mod store;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::io::Write as IoWrite;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use store::Store;
use tauri::{AppHandle, Emitter, Manager, State};

static JOB_SEQ: AtomicU64 = AtomicU64::new(1);
static MINI_ON: AtomicBool = AtomicBool::new(false);
static MINI_SAVED: OnceLock<Mutex<Option<(i32, i32, u32, u32)>>> = OnceLock::new();

fn mini_saved() -> &'static Mutex<Option<(i32, i32, u32, u32)>> {
    MINI_SAVED.get_or_init(|| Mutex::new(None))
}

fn mini_window(app: &AppHandle, payload: &Value) -> Result<Value, String> {
    let win = app.get_webview_window("main").ok_or("主窗口不存在")?;
    let want = payload.get("mini").and_then(|v| v.as_bool());
    let on_top = payload.get("on_top").and_then(|v| v.as_bool()).unwrap_or(false);
    let cur = MINI_ON.load(Ordering::SeqCst);
    let target = want.unwrap_or(!cur);
    if target && !cur {
        if let (Ok(p), Ok(sz)) = (win.outer_position(), win.outer_size()) {
            *mini_saved().lock().unwrap() = Some((p.x, p.y, sz.width, sz.height));
        }
        let mut x = 0i32;
        let mut y = 0i32;
        if let Ok(Some(m)) = win.current_monitor() {
            let ms = m.size();
            let mp = m.position();
            x = mp.x + ms.width as i32 - 420 - 16;
            y = mp.y + ms.height as i32 - 640 - 48;
        }
        let _ = win.set_size(tauri::PhysicalSize::new(420u32, 640u32));
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        #[cfg(desktop)]
        let _ = win.set_always_on_top(on_top);
        MINI_ON.store(true, Ordering::SeqCst);
    } else if !target && cur {
        if let Some((x, y, w, h)) = mini_saved().lock().unwrap().take() {
            let _ = win.set_size(tauri::PhysicalSize::new(w, h));
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        }
        #[cfg(desktop)]
        let _ = win.set_always_on_top(false);
        MINI_ON.store(false, Ordering::SeqCst);
    } else if cur {
        #[cfg(desktop)]
        let _ = win.set_always_on_top(on_top);
    }
    Ok(json!({
        "mini": MINI_ON.load(Ordering::SeqCst),
        "on_top": on_top,
        "supported": true
    }))
}

static COVER_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn cover_cache() -> &'static Mutex<HashMap<String, String>> {
    COVER_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn looks_heic(bytes: &[u8]) -> bool {
    if bytes.len() < 12 {
        return false;
    }
    let brand = &bytes[4..12];
    brand == b"ftypheic" || brand == b"ftypheix" || brand == b"ftypmif1" || brand == b"ftyphevc"
}

async fn cover_to_data_uri(url: &str) -> Option<String> {
    if url.is_empty() {
        return None;
    }
    if let Ok(cache) = cover_cache().lock() {
        if let Some(hit) = cache.get(url) {
            return Some(hit.clone());
        }
    }
    let url = client::normalize_cover_url(url);
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .header("accept", "image/*")
        .header("referer", "https://fanqienovel.com/")
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .ok()?;
    let bytes = resp.bytes().await.ok()?;
    if looks_heic(&bytes) {
        // No external converter on mobile; keep the remote URL instead.
        return None;
    }
    let (mime, data) = {
        let mime = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
            "image/png"
        } else if bytes.starts_with(&[0xff, 0xd8]) {
            "image/jpeg"
        } else {
            "image/jpeg"
        };
        (mime, bytes.to_vec())
    };
    let uri = format!("data:{};base64,{}", mime, B64.encode(data));
    if let Ok(mut cache) = cover_cache().lock() {
        if cache.len() > 300 {
            cache.clear();
        }
        cache.insert(url.to_string(), uri.clone());
    }
    Some(uri)
}

async fn inline_covers(items: &mut [Value], key: &str) {
    let mut jobs: Vec<(usize, String)> = Vec::new();
    for (idx, item) in items.iter_mut().enumerate() {
        if let Some(url) = item.get(key).and_then(|v| v.as_str()) {
            if url.starts_with("http") {
                let norm = client::normalize_cover_url(url);
                item[key] = Value::String(norm.clone());
                jobs.push((idx, norm));
            }
        }
    }
    if jobs.is_empty() {
        return;
    }
    let mut set = tokio::task::JoinSet::new();
    for (idx, url) in jobs {
        set.spawn(async move {
            let uri = cover_to_data_uri(&url).await;
            (idx, uri)
        });
    }
    while let Some(res) = set.join_next().await {
        if let Ok((idx, Some(uri))) = res {
            if let Some(item) = items.get_mut(idx) {
                item[key] = Value::String(uri);
            }
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct Job {
    id: String,
    kind: String,
    book_id: String,
    book_name: String,
    author: String,
    status: String,
    progress: f64,
    progress_done: u64,
    progress_total: u64,
    progress_groups: u64,
    progress_groups_done: u64,
    total_chapters: u64,
    file_format: String,
    save_dir: String,
    output_path: String,
    error: String,
    message: String,
    warning: String,
    created_at: u64,
    updated_at: u64,
    cached_chapters: u64,
    missing_chapters: u64,
    bookshelf: bool,
    parent_id: String,
    result: String,
}

struct AppState {
    jobs: Mutex<Vec<Job>>,
    store: Mutex<Store>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

static SAVE_DIR: OnceLock<String> = OnceLock::new();

/// Cache the platform document directory (set from Tauri at startup).
pub fn set_save_dir_from_app(app: &AppHandle) {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = SAVE_DIR.set(base.join("FanqieNovels").to_string_lossy().to_string());
}

fn default_save_dir() -> String {
    if let Some(v) = SAVE_DIR.get() {
        return v.clone();
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home)
        .join("Documents")
        .join("FanqieNovels")
        .to_string_lossy()
        .to_string()
}
fn jobs_snapshot(state: &AppState) -> Vec<Job> {
    state.jobs.lock().unwrap().clone()
}

fn emit_reading_state(app: &AppHandle, state: &AppState) {
    let s = state.store.lock().unwrap();
    let _ = app.emit(
        "state",
        json!({
            "reading_history": s.reading_history,
            "reading_progress": s.reading_progress,
            "bookshelf": s.bookshelf,
        }),
    );
}

fn emit_jobs(app: &AppHandle) {
    let state = app.state::<AppState>();
    let _ = app.emit("state", json!({ "jobs": jobs_snapshot(&state) }));
}

fn update_job(app: &AppHandle, id: &str, f: impl FnOnce(&mut Job)) {
    {
        let state = app.state::<AppState>();
        let mut jobs = state.jobs.lock().unwrap();
        if let Some(job) = jobs.iter_mut().find(|j| j.id == id) {
            f(job);
            job.updated_at = now_ms();
        }
    }
    emit_jobs(app);
}

/// 媒体下载载荷归一化：comic_id/drama_id → book_id（保留下载管线所需字段）。
fn normalize_media_download_payload(payload: Value) -> Value {
    let mut p = payload;
    if p.get("book_id").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
        let id = p
            .get("comic_id")
            .or_else(|| p.get("drama_id"))
            .or_else(|| p.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if !id.is_empty() {
            p["book_id"] = json!(id);
        }
    }
    p
}

fn unsupported_official(feature: &str) -> String {
    format!("官方接口暂不可用（unsupported）：{}", feature)
}

/// 封面取图命令只允许官方图片 CDN（防 SSRF）。
fn cover_host_allowed(raw: &str) -> bool {
    let u = match reqwest::Url::parse(raw) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if u.scheme() != "https" && u.scheme() != "http" {
        return false;
    }
    let host = match u.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    ["fqnovelpic.com", "byteimg.com", "bytecdn.cn", "snssdk.com"]
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{}", d)))
}

#[tauri::command]
async fn dispatch(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    payload: Value,
) -> Result<Value, String> {
    eprintln!("[dispatch] action={} payload={}", action, payload);
    match action.as_str() {
        "bootstrap" => {
            store_update(state.inner(), |s| {
                if !s.preferences.is_object() {
                    s.preferences = json!({});
                }
                if s.preferences.get("download_preferences").is_none() {
                    s.preferences["download_preferences"] = json!({});
                }
                if !s.reading_history_index_v2 {
                    for h in s.reading_history.iter_mut() {
                        let kind = entry_kind(h).to_string();
                        if kind == "drama" || kind == "comic" {
                            if let Some(ci) = h.get("chapter_index").and_then(|v| v.as_u64()) {
                                if ci > 0 {
                                    h["chapter_index"] = json!(ci - 1);
                                }
                            }
                        }
                    }
                    s.reading_history_index_v2 = true;
                }
            });
            let s = state.store.lock().unwrap();
            let mut b = bootstrap();
            b["jobs"] = serde_json::to_value(jobs_snapshot(&state)).unwrap_or(json!([]));
            b["bookshelf"] = json!(s.bookshelf);
            let mut hist = s.history.clone();
            for h in hist.iter_mut() {
                if h.get("file_exists").is_none() {
                    if let Some(p) = h.get("save_path").and_then(|v| v.as_str()) {
                        h["file_exists"] = json!(std::path::Path::new(p).exists());
                    }
                }
                if h.get("download_time").is_none() {
                    h["download_time"] = h.get("added_at").cloned().unwrap_or(json!(0));
                }
            }
            b["history"] = json!({ "items": hist });
            b["preferences"] = s.preferences.clone();
            b["reading_progress"] = s.reading_progress.clone();
            b["reading_daily"] = s.reading_daily.clone();
            b["reading_time"] = s.reading_time.clone();
            b["reader_positions"] = s.reader_positions.clone();
            b["reading_history"] = json!(s.reading_history);
            b["custom_synopses"] = s.custom_synopses.clone();
            b["offline_books"] = s.offline_books.clone();
            Ok(b)
        }
        "search" => search(payload).await,
        "author_search" => {
            let q = payload
                .get("q")
                .or_else(|| payload.get("author"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if q.is_empty() {
                return Ok(json!({ "books": [], "items": [], "source": "none" }));
            }
            // No official author endpoint (author/* probes 404); use official
            // keyword search and keep the items whose author matches.
            if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
                if let Ok(v) = official_client::search_page(&q, 0, 20, "").await {
                    if official_search_usable(&v) {
                        let all: Vec<Value> = v
                            .get("items")
                            .and_then(|i| i.as_array())
                            .cloned()
                            .unwrap_or_default();
                        let mut items = filter_author_items(&all, &q);
                        if !items.is_empty() {
                            inline_covers(&mut items, "cover_url").await;
                            return Ok(json!({ "books": items, "items": items, "source": "official" }));
                        }
                    }
                }
            }
            if !web_fallback_allowed() {
                return Ok(json!({ "books": [], "items": [], "source": "none" }));
            }
            match client::web_search(&q, 0, 20).await {
                Ok(v) => {
                    let all: Vec<Value> = v
                        .get("items")
                        .and_then(|i| i.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let mut items = filter_author_items(&all, &q);
                    if items.is_empty() {
                        items = all;
                    }
                    inline_covers(&mut items, "cover_url").await;
                    Ok(json!({ "books": items, "items": items, "source": "web" }))
                }
                Err(_) => Ok(json!({ "books": [], "items": [], "source": "none" })),
            }
        }
        "book_detail" => book_detail(payload).await,
        "chapters" => chapters(payload).await,
        "chapter_content" => chapter_content(payload).await,
        "create_download" => create_download(app, payload).await,
        "list_jobs" => Ok(json!({ "items": jobs_snapshot(&state) })),
        "cancel_job" => {
            let id = job_id_of(&payload);
            update_job(&app, &id, |j| {
                if j.status != "done" {
                    j.status = "cancelled".into();
                    j.message = "已取消".into();
                }
            });
            Ok(Value::Null)
        }
        "pause_job" => {
            let id = job_id_of(&payload);
            update_job(&app, &id, |j| {
                if j.status == "running" {
                    j.status = "paused".into();
                }
            });
            Ok(Value::Null)
        }
        "resume_job" => {
            let id = job_id_of(&payload);
            update_job(&app, &id, |j| {
                if j.status == "paused" {
                    j.status = "running".into();
                }
            });
            Ok(Value::Null)
        }
        "remove_job" => {
            let id = job_id_of(&payload);
            {
                let mut jobs = state.jobs.lock().unwrap();
                jobs.retain(|j| j.id != id);
            }
            emit_jobs(&app);
            Ok(Value::Null)
        }
        "retry_download" => {
            let id = job_id_of(&payload);
            update_job(&app, &id, |j| {
                j.status = "queued".into();
                j.error.clear();
                j.message.clear();
            });
            Ok(Value::Null)
        }
        "pick_directory" => Ok(json!({ "selected": true, "path": default_save_dir() })),
        "discover" => {
            let r = discover(payload).await;
            match &r {
                Ok(v) => eprintln!(
                    "[discover] sections={} books0={} channels={}",
                    v.get("sections").and_then(|s| s.as_array()).map(|a| a.len()).unwrap_or(0),
                    v.pointer("/sections/0/books").and_then(|b| b.as_array()).map(|a| a.len()).unwrap_or(0),
                    v.get("channels").and_then(|c| c.as_array()).map(|a| a.len()).unwrap_or(0)
                ),
                Err(e) => eprintln!("[discover] error={}", e),
            }
            r
        }
        "history" => {
            let s = state.store.lock().unwrap();
            Ok(json!({ "items": s.history }))
        }
        "remove_history" => {
            let ids = str_ids(&payload, "record_ids");
            store_update(state.inner(), |s| {
                s.history.retain(|h| {
                    let rid = h.get("record_id").and_then(|v| v.as_str()).unwrap_or("");
                    !ids.iter().any(|id| id == rid)
                })
            });
            Ok(Value::Null)
        }
        "clear_history" => {
            store_update(state.inner(), |s| s.history.clear());
            Ok(Value::Null)
        }
        "remove_history_documents" => {
            let ids = str_ids(&payload, "record_ids");
            store_update(state.inner(), |s| {
                s.history.retain(|h| {
                    let rid = h.get("record_id").and_then(|v| v.as_str()).unwrap_or("");
                    !ids.iter().any(|id| id == rid)
                })
            });
            Ok(Value::Null)
        }
        "rename_history_document" => {
            let id = payload
                .get("record_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let name = payload
                .get("new_name")
                .or_else(|| payload.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            store_update(state.inner(), |s| {
                for h in s.history.iter_mut() {
                    if h.get("record_id").and_then(|v| v.as_str()) == Some(id.as_str()) {
                        h["book_name"] = json!(name);
                    }
                }
            });
            Ok(Value::Null)
        }
        "redownload_history" => Ok(Value::Null),
        "bookshelf_list" => {
            let s = state.store.lock().unwrap();
            Ok(json!({ "items": s.bookshelf }))
        }
        "bookshelf_add" => {
            let book_id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut entry = payload.get("book").cloned().unwrap_or_else(|| payload.clone());
            if entry.get("book_id").is_none() && !book_id.is_empty() {
                entry["book_id"] = json!(book_id);
            }
            entry["added_at"] = json!(now_ms());
            store_update(state.inner(), |s| {
                if !book_id.is_empty() {
                    s.bookshelf.retain(|b| {
                        b.get("book_id").and_then(|v| v.as_str()) != Some(book_id.as_str())
                    });
                }
                s.bookshelf.insert(0, entry);
            });
            let s = state.store.lock().unwrap();
            Ok(json!({ "items": s.bookshelf }))
        }
        "bookshelf_remove" => {
            let id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            store_update(state.inner(), |s| {
                s.bookshelf
                    .retain(|b| b.get("book_id").and_then(|v| v.as_str()) != Some(id.as_str()))
            });
            let s = state.store.lock().unwrap();
            Ok(json!({ "items": s.bookshelf }))
        }
        "bookshelf_set_group" => {
            let id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let group = payload
                .get("group_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            store_update(state.inner(), |s| {
                for b in s.bookshelf.iter_mut() {
                    if b.get("book_id").and_then(|v| v.as_str()) == Some(id.as_str()) {
                        b["group_name"] = json!(group);
                    }
                }
            });
            Ok(Value::Null)
        }
        "bookshelf_progress" => {
            store_update(state.inner(), |s| apply_bookshelf_progress(s, &payload));
            emit_reading_state(&app, state.inner());
            Ok(Value::Null)
        }
        "bookshelf_touch" => {
            let id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            store_update(state.inner(), |s| {
                for b in s.bookshelf.iter_mut() {
                    if b.get("book_id").and_then(|v| v.as_str()) == Some(id.as_str()) {
                        b["added_at"] = json!(now_ms());
                    }
                }
            });
            Ok(Value::Null)
        }
        "bookshelf_check_updates" => {
            let ids = str_ids(&payload, "book_ids");
            Ok(json!({ "updates": [], "checked": ids.len() }))
        }
        "bookshelf_import_ids" => {
            let content = payload
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut added = 0u64;
            for id in content
                .split(|c: char| c.is_whitespace() || c == ',' || c == ';')
                .filter(|s| s.len() >= 5 && s.chars().all(|c| c.is_ascii_digit()))
                .take(60)
            {
                let exists = state
                    .store
                    .lock()
                    .unwrap()
                    .bookshelf
                    .iter()
                    .any(|b| b.get("book_id").and_then(|v| v.as_str()) == Some(id));
                if exists {
                    continue;
                }
                if let Ok(d) = book_detail(json!({ "book_id": id })).await {
                    let entry = json!({
                        "book_id": id,
                        "book_name": d.get("book_name").cloned().unwrap_or(Value::Null),
                        "author": d.get("author").cloned().unwrap_or(Value::Null),
                        "category": d.get("category").cloned().unwrap_or(Value::Null),
                        "description": d.get("description").cloned().unwrap_or(Value::Null),
                        "cover_url": "",
                        "added_at": now_ms()
                    });
                    store_update(state.inner(), |s| s.bookshelf.insert(0, entry));
                    added += 1;
                }
            }
            let s = state.store.lock().unwrap();
            Ok(json!({ "added": added, "items": s.bookshelf }))
        }
        "bookshelf_export_ids_file" => {
            let s = state.store.lock().unwrap();
            let ids: Vec<String> = s
                .bookshelf
                .iter()
                .filter_map(|b| b.get("book_id").and_then(|v| v.as_str()).map(String::from))
                .collect();
            drop(s);
            let path = store::data_dir().join("bookshelf_ids.txt");
            let _ = std::fs::create_dir_all(store::data_dir());
            let _ = std::fs::write(&path, ids.join("\n"));
            Ok(json!({ "path": path.to_string_lossy(), "count": ids.len() }))
        }
        "save_download_preferences" => {
            let prefs = payload.get("preferences").cloned().unwrap_or(payload);
            store_update(state.inner(), |s| s.preferences = prefs.clone());
            Ok(prefs)
        }
        "reading_time_sync" | "reading_time_refresh" => {
            let s = state.store.lock().unwrap();
            Ok(s.reading_time.clone())
        }
        "reading_time_add" => {
            let ms = payload
                .get("ms")
                .or_else(|| payload.get("duration_ms"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            store_update(state.inner(), |s| {
                let total = s
                    .reading_time
                    .get("total_ms")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                s.reading_time["total_ms"] = json!(total + ms);
            });
            let s = state.store.lock().unwrap();
            Ok(s.reading_time.clone())
        }
        "reading_history_record" => {
            store_update(state.inner(), |s| record_reading_history(s, &payload));
            emit_reading_state(&app, state.inner());
            let s = state.store.lock().unwrap();
            Ok(json!({ "reading_history": s.reading_history }))
        }
        "reading_history_clear" => {
            store_update(state.inner(), |s| s.reading_history.clear());
            emit_reading_state(&app, state.inner());
            Ok(json!({ "reading_history": [] }))
        }
        "reading_history_remove" => {
            let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let kind = history_kind(&payload);
            store_update(state.inner(), |s| remove_reading_history(s, &book_id, &kind));
            emit_reading_state(&app, state.inner());
            let s = state.store.lock().unwrap();
            Ok(json!({ "reading_history": s.reading_history }))
        }
        "reading_history_fill" => {
            store_update(state.inner(), |s| {
                let mut seen: Vec<(String, String)> = Vec::new();
                s.reading_history.retain(|h| {
                    let kind = entry_kind(h).to_string();
                    let bid = h.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    if bid.is_empty() {
                        return true;
                    }
                    let key = (kind, bid);
                    if seen.contains(&key) {
                        return false;
                    }
                    seen.push(key);
                    true
                });
                for h in s.reading_history.iter_mut() {
                    let has_name = h
                        .get("book_name")
                        .and_then(|v| v.as_str())
                        .map(|x| !x.trim().is_empty())
                        .unwrap_or(false);
                    if !has_name {
                        if let Some(t) = h.get("title").and_then(|v| v.as_str()) {
                            if !t.trim().is_empty() {
                                h["book_name"] = json!(t);
                            }
                        }
                    }
                }
            });
            let pending: Vec<String> = {
                let s = state.store.lock().unwrap();
                s.reading_history
                    .iter()
                    .filter_map(|h| {
                        if entry_kind(h) != "book" {
                            return None;
                        }
                        let bid = h.get("book_id").and_then(|v| v.as_str())?.to_string();
                        let has_name = h
                            .get("book_name")
                            .and_then(|v| v.as_str())
                            .map(|x| !x.trim().is_empty())
                            .unwrap_or(false);
                        if has_name { None } else { Some(bid) }
                    })
                    .take(12)
                    .collect()
            };
            for bid in pending {
                if let Ok(d) = official_client::fetch_detail(&bid).await {
                    store_update(state.inner(), |s| {
                        for h in s.reading_history.iter_mut() {
                            if entry_kind(h) == "book"
                                && h.get("book_id").and_then(|v| v.as_str()) == Some(bid.as_str())
                            {
                                for key in ["book_name", "author", "cover_url"] {
                                    if let Some(v) = d.get(key) {
                                        if !v.is_null() {
                                            h[key] = v.clone();
                                        }
                                    }
                                }
                            }
                        }
                    });
                }
            }
            emit_reading_state(&app, state.inner());
            let s = state.store.lock().unwrap();
            Ok(json!({ "reading_history": s.reading_history }))
        }
        "log_directory_info" => {
            Ok(json!({ "path": store::data_dir().to_string_lossy() }))
        }
        "export_diagnostic_log" => {
            let dir = store::data_dir();
            let _ = std::fs::create_dir_all(&dir);
            let path = dir.join("diagnostic.log");
            let _ = std::fs::write(
                &path,
                format!(
                    "FanqieClone diagnostic log\ncreated_at_ms={}\njobs={}\nsave_dir={}\n",
                    now_ms(),
                    jobs_snapshot(&state).len(),
                    default_save_dir()
                ),
            );
            Ok(json!({ "path": path.to_string_lossy() }))
        }
        "storage_overview" => Ok(json!({
            "save_dir": default_save_dir(),
            "state_path": store::store_path().to_string_lossy(),
            "total_size": 0
        })),
        "open_path" => {
            let path = payload
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if !path.is_empty() {
                use tauri_plugin_opener::OpenerExt;
                let _ = app.opener().open_path(path, None::<&str>);
            }
            Ok(Value::Null)
        }
        "window_mini_get" => Ok(json!({ "mini": MINI_ON.load(Ordering::SeqCst), "supported": true })),
        "window_mini_set" => mini_window(&app, &payload),
        "browse_directories" => {
            let path = payload
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut entries: Vec<Value> = Vec::new();
            let root = if path.is_empty() {
                "C:\\".to_string()
            } else {
                path.clone()
            };
            if let Ok(rd) = std::fs::read_dir(&root) {
                for e in rd.flatten().take(300) {
                    if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                        entries.push(json!({
                            "name": e.file_name().to_string_lossy(),
                            "path": e.path().to_string_lossy()
                        }));
                    }
                }
            }
            Ok(json!({ "path": root, "entries": entries }))
        }
        "content_uri_exists" => {
            let uri = payload
                .get("uri")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            Ok(json!({
                "exists": !uri.is_empty() && std::path::Path::new(&uri).exists()
            }))
        }
        "import_local_txt" => import_local(state.inner(), &payload, false),
        "import_local_epub" => import_local(state.inner(), &payload, true),
        "download_cover" => download_cover_action(payload).await,
        "check_download_updates" => {
            let ids = str_ids(&payload, "record_ids");
            let mut updates: Vec<Value> = Vec::new();
            let books: Vec<(String, Option<u64>)> = {
                let s = state.store.lock().unwrap();
                if ids.is_empty() {
                    s.history
                        .iter()
                        .filter_map(|h| {
                            let bid = h.get("book_id").and_then(|v| v.as_str())?.to_string();
                            let cnt = h.get("chapter_count").and_then(|v| v.as_u64());
                            Some((bid, cnt))
                        })
                        .collect()
                } else {
                    ids.iter()
                        .filter_map(|id| {
                            state
                                .store
                                .lock()
                                .unwrap()
                                .history
                                .iter()
                                .find(|h| {
                                    h.get("record_id").and_then(|v| v.as_str()) == Some(id.as_str())
                                })
                                .and_then(|h| {
                                    let bid = h.get("book_id").and_then(|v| v.as_str())?.to_string();
                                    Some((bid, h.get("chapter_count").and_then(|v| v.as_u64())))
                                })
                        })
                        .collect()
                }
            };
            let official_on = std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0");
            for (bid, old) in books {
                let mut dir: Option<Value> = None;
                if official_on {
                    if let Ok(v) = official_client::fetch_directory(&bid).await {
                        if official_dir_usable(&v) {
                            dir = Some(v);
                        }
                    }
                }
                if dir.is_none() && web_fallback_allowed() {
                    dir = client::web_directory(&bid).await.ok();
                }
                if let Some(v) = dir {
                    let now = v
                        .get("chapters")
                        .and_then(|c| c.as_array())
                        .map(|a| a.len() as u64)
                        .unwrap_or(0);
                    if now > 0 && old.map(|o| now > o).unwrap_or(true) {
                        updates.push(json!({
                            "book_id": bid,
                            "chapter_count": now,
                            "new_chapters": now.saturating_sub(old.unwrap_or(0)),
                            "last_chapter_title": v.pointer("/chapters").and_then(|c| c.as_array()).and_then(|a| a.last()).and_then(|c| c.get("title")).cloned().unwrap_or(Value::Null)
                        }));
                    }
                }
            }
            Ok(json!({ "updates": updates, "checked": updates.len() }))
        }
        "drama_feed_page" => {
            let cell_id = payload
                .get("cell_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let offset = payload
                .get("offset")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let session_id = payload
                .get("session_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            official_client::fetch_drama_feed(&cell_id, offset, &session_id).await
        }
        "drama_detail" => {
            let drama_id = payload
                .get("drama_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if drama_id.is_empty() {
                return Err("缺少 drama_id".into());
            }
            official_client::fetch_drama_detail(&drama_id).await
        }
        "drama_search" => {
            let q = payload.get("q").or_else(|| payload.get("query")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            if q.is_empty() {
                return Ok(json!({ "items": [] }));
            }
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            official_client::fetch_drama_search(&q, offset, count).await
        }
        "comic_search" => {
            let q = payload.get("q").or_else(|| payload.get("query")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            if q.is_empty() {
                return Ok(json!({ "items": [] }));
            }
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            official_client::fetch_comic_search(&q, offset, count).await
        }
        "media_categories" => {
            let kind = payload
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("drama");
            official_client::fetch_media_categories(kind).await
        }
        "media_category_page" => {
            let category_id = payload.get("category_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if category_id.is_empty() {
                return Err("缺少 category_id".into());
            }
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            let kind = payload.get("kind").and_then(|v| v.as_str()).unwrap_or("drama");
            let gender = payload.get("gender").and_then(|v| v.as_str()).unwrap_or("");
            official_client::fetch_media_category_page(kind, &category_id, gender, offset, count).await
        }
        "comic_detail" => {
            let comic_id = payload.get("comic_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if comic_id.is_empty() {
                return Err("缺少 comic_id".into());
            }
            official_client::fetch_comic_detail(&comic_id).await
        }
        "comic_last_page_recommend" => {
            let book_id = payload
                .get("book_id")
                .or_else(|| payload.get("comic_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if book_id.is_empty() {
                return Err("缺少 book_id".into());
            }
            official_client::fetch_comic_last_page(&book_id).await
        }
        "comic_chapter" => {
            let comic_id = payload.get("comic_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let chapter_id = payload.get("chapter_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if comic_id.is_empty() || chapter_id.is_empty() {
                return Err("缺少 comic_id/chapter_id".into());
            }
            official_client::fetch_comic_chapter(&comic_id, &chapter_id).await
        }
        "comic_page" => {
            let comic_id = payload.get("comic_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let chapter_id = payload.get("chapter_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let page = payload.get("page").and_then(|v| v.as_u64()).unwrap_or(0);
            if comic_id.is_empty() || chapter_id.is_empty() {
                return Err("缺少 comic_id/chapter_id".into());
            }
            official_client::fetch_comic_page(&comic_id, &chapter_id, page).await
        }
        "drama_rank" => {
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            official_client::fetch_drama_rank(offset).await
        }
        "drama_related" => {
            let mid = payload.get("drama_id").or_else(|| payload.get("comic_id")).or_else(|| payload.get("id"))
                .and_then(|v| v.as_str()).unwrap_or("").to_string();
            if mid.is_empty() {
                return Ok(json!({ "items": [] }));
            }
            official_client::fetch_media_related(&mid).await
        }
        "comment_replies" => {
            let comment_id = payload.get("comment_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if comment_id.is_empty() {
                return Err("缺少 comment_id".into());
            }
            let group_id = payload.get("group_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let group_type = payload.get("group_type").and_then(|v| v.as_u64());
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            let cursor = payload.get("cursor").and_then(|v| v.as_str()).unwrap_or("").to_string();
            official_client::fetch_comment_replies(&comment_id, &group_id, group_type, count, &cursor).await
        }
        "drama_play" => {
            // 官方 video_tab 播放门（novel 身份，无需凤凰 V5 身份）；
            // item_id 即剧集 video_id（原版 payload 契约）。
            let video_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if video_id.is_empty() {
                return Err("缺少剧集 item_id".into());
            }
            official_client::fetch_drama_play(&video_id).await
        }
        "drama_comments" => {
            let media_id = payload
                .get("drama_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if media_id.is_empty() {
                return Err("缺少媒体 id".into());
            }
            let offset = payload
                .get("cursor")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| payload.get("offset").and_then(|v| v.as_u64()))
                .unwrap_or(0);
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            official_client::fetch_media_comments(&media_id, offset, count).await
        }
        "comic_comments" => {
            let comic_id = payload
                .get("comic_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if comic_id.is_empty() {
                return Err("缺少 comic_id".into());
            }
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            let cursor = payload
                .get("cursor")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let sort = match payload.get("sort") {
                Some(serde_json::Value::String(s)) => match s.as_str() {
                    "latest" | "new" | "time" => 0,
                    _ => 1,
                },
                Some(serde_json::Value::Number(n)) => n.as_u64().unwrap_or(1),
                _ => 1,
            };
            official_client::fetch_comic_comments(&comic_id, count, cursor, sort).await
        }
        "audio_book" => {
            let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if book_id.is_empty() {
                return Err("缺少 book_id".into());
            }
            official_client::fetch_audio_book(&book_id).await
        }
        "audio_tones" => {
            let book_id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if book_id.is_empty() {
                return Err("缺少 book_id".into());
            }
            official_client::fetch_audio_tones(&book_id).await
        }
        "audio_timeline" => {
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if item_id.is_empty() {
                return Err("缺少 item_id".into());
            }
            let tone_id = payload
                .get("tone_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let genre = payload
                .get("genre")
                .and_then(|v| v.as_str())
                .unwrap_or("1")
                .to_string();
            official_client::fetch_audio_timeline(&item_id, &tone_id, &genre).await
        }
        "audio_chapter" => {
            let book_id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if book_id.is_empty() || item_id.is_empty() {
                return Err("缺少 book_id/item_id".into());
            }
            let tone_id = payload
                .get("tone_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            official_client::fetch_audio_chapter(&book_id, &item_id, &tone_id).await
        }
        "paragraph_comment_counts" => {
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if item_id.is_empty() {
                return Err("缺少 item_id".into());
            }
            official_client::fetch_paragraph_comment_counts(&item_id).await
        }
        "paragraph_comments" => {
            let book_id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if item_id.is_empty() {
                return Err("缺少 item_id".into());
            }
            let para_index = payload
                .get("para_index")
                .and_then(|v| {
                    v.as_u64()
                        .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
                })
                .unwrap_or(0);
            let item_version = payload
                .get("item_version")
                .and_then(|v| match v {
                    serde_json::Value::String(s) => Some(s.clone()),
                    serde_json::Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .unwrap_or_default();
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            let cursor = payload
                .get("cursor")
                .and_then(|v| v.as_str())
                .unwrap_or("0");
            let sort = match payload.get("sort") {
                Some(serde_json::Value::String(s)) => match s.as_str() {
                    "latest" | "new" | "time" => 0,
                    _ => 1,
                },
                Some(serde_json::Value::Number(n)) => n.as_u64().unwrap_or(1),
                _ => 1,
            };
            official_client::fetch_paragraph_comments(
                &book_id,
                &item_id,
                para_index,
                &item_version,
                count,
                cursor,
                sort,
            )
            .await
        }
        "book_comments" => {
            let book_id = payload
                .get("book_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if book_id.is_empty() {
                return Err("缺少 book_id".into());
            }
            let offset = payload
                .get("cursor")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| payload.get("offset").and_then(|v| v.as_u64()))
                .unwrap_or(0);
            let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
            official_client::fetch_book_comments(&book_id, offset, count).await
        }
        "emoticon_list" => Ok(json!([])),
        "backup_preview" => {
            let path = store::store_path();
            let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let s = state.store.lock().unwrap();
            Ok(json!({
                "path": path.to_string_lossy(),
                "items": [{ "name": "state.json", "size": size }],
                "bookshelf": s.bookshelf.len(),
                "history": s.history.len()
            }))
        }
        "backup_export" => {
            Ok(json!({ "path": store::store_path().to_string_lossy() }))
        }
        "backup_restore" => {
            let content = payload
                .get("content")
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| {
                    payload
                        .get("path")
                        .and_then(|v| v.as_str())
                        .and_then(|p| std::fs::read_to_string(p).ok())
                });
            match content.and_then(|c| serde_json::from_str::<Store>(&c).ok()) {
                Some(mut restored) => {
                    if restored.preferences.is_null() {
                        restored.preferences = json!({});
                    }
                    {
                        let mut s = state.store.lock().unwrap();
                        s.bookshelf = restored.bookshelf;
                        s.history = restored.history;
                        s.preferences = restored.preferences;
                        s.reading_progress = restored.reading_progress;
                        s.reading_time = restored.reading_time;
                        s.reader_positions = restored.reader_positions;
                        s.reading_history = restored.reading_history;
                        s.custom_synopses = restored.custom_synopses;
                        s.save();
                    }
                    Ok(json!({ "restored": true }))
                }
                None => Ok(json!({ "restored": false, "message": "备份内容无效" })),
            }
        }
        "webdav_get_config" => {
            let s = state.store.lock().unwrap();
            let cfg = s
                .preferences
                .get("webdav")
                .cloned()
                .unwrap_or_else(|| json!({}));
            Ok(json!({
                "enabled": cfg.get("enabled").cloned().unwrap_or(json!(false)),
                "url": cfg.get("url").cloned().unwrap_or(json!("")),
                "username": cfg.get("username").cloned().unwrap_or(json!("")),
                "password": cfg.get("password").cloned().unwrap_or(json!("")),
                "folder": cfg.get("folder").cloned().unwrap_or(json!("FanqieNovelDownloader")),
                "auto_backup": cfg.get("auto_backup").cloned().unwrap_or(json!(false)),
                "upload_novels": cfg.get("upload_novels").cloned().unwrap_or(json!(false)),
                "linked": cfg.get("linked").cloned().unwrap_or(json!(false))
            }))
        }
        "webdav_save_config" => {
            let cfg = payload.get("config").cloned().unwrap_or_else(|| payload.clone());
            store_update(state.inner(), |s| {
                s.preferences["webdav"] = cfg.clone();
            });
            Ok(json!({ "ok": true }))
        }
        "webdav_test" => {
            let cfg = {
                let s = state.store.lock().unwrap();
                s.preferences.get("webdav").cloned().unwrap_or(json!({}))
            };
            let url = cfg.get("url").and_then(|v| v.as_str()).unwrap_or("");
            if url.is_empty() {
                return Ok(json!({ "ok": false, "message": "未配置WebDAV" }));
            }
            let user = cfg.get("username").and_then(|v| v.as_str()).unwrap_or("");
            let pass = cfg.get("password").and_then(|v| v.as_str()).unwrap_or("");
            let client = reqwest::Client::new();
            let resp = client
                .request(reqwest::Method::from_bytes(b"PROPFIND").unwrap(), url)
                .basic_auth(user, Some(pass))
                .header("Depth", "0")
                .timeout(std::time::Duration::from_secs(10))
                .send()
                .await;
            match resp {
                Ok(r) if r.status().is_success() || r.status().as_u16() == 207 => {
                    Ok(json!({ "ok": true, "message": "连接成功" }))
                }
                Ok(r) => Ok(json!({ "ok": false, "message": format!("HTTP {}", r.status()) })),
                Err(e) => Ok(json!({ "ok": false, "message": format!("连接失败: {}", e) })),
            }
        }
        "account_login" => {
            let raw = payload
                .get("cookie")
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| {
                    payload
                        .get("cookies")
                        .map(|c| serde_json::to_string(c).unwrap_or_default())
                });
            if let Some(raw) = raw {
                client::save_web_cookie(&raw).map_err(|e| e.to_string())?;
            }
            let logged = client::load_web_cookie().is_some();
            let names = client::cookie_names();
            Ok(json!({
                "ok": logged,
                "passport": {
                    "logged_in": logged,
                    "token_present": names.iter().any(|n| n.to_lowercase().contains("token") || n.to_lowercase().contains("session")),
                    "session_key_present": names.iter().any(|n| n.to_lowercase().contains("sessionid")),
                    "user_id": "",
                    "cookie_names": names,
                    "updated_at": now_ms()
                }
            }))
        }
        "account_refresh" | "passport_refresh" => {
            let logged = client::load_web_cookie().is_some();
            let names = client::cookie_names();
            Ok(json!({
                "logged_in": logged,
                "token_present": names.iter().any(|n| n.to_lowercase().contains("token") || n.to_lowercase().contains("session")),
                "session_key_present": names.iter().any(|n| n.to_lowercase().contains("sessionid")),
                "user_id": "",
                "cookie_names": names,
                "updated_at": now_ms()
            }))
        }
        "account_logout" | "passport_clear" => {
            let _ = client::clear_web_cookie();
            Ok(json!({ "ok": true, "logged_in": false }))
        }
        "official_call" => {
            let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or("");
            match name {
                "read_history_list" => match client::web_reader_progress().await {
                    Ok(v) => Ok(json!({ "ok": true, "data": v })),
                    Err(e) => Ok(json!({ "ok": false, "login_required": e.contains("login_required"), "message": e })),
                },
                "chase_book_list" => match client::web_bookshelf_info().await {
                    Ok(v) => Ok(json!({ "ok": true, "data": v })),
                    Err(e) => Ok(json!({ "ok": false, "login_required": e.contains("login_required"), "message": e })),
                },
                "reader_font_types" => match official_client::fetch_font_types().await {
                    Ok(v) => Ok(json!({ "ok": true, "data": v["items"] })),
                    Err(e) => Ok(json!({ "ok": false, "message": e })),
                },
                _ => Ok(json!({
                    "ok": false,
                    "login_required": client::load_web_cookie().is_none(),
                    "message": "该官方接口依赖 App 侧签名请求（服务端当前仅接受 metasec 头族），已按原版协议实现但服务端拒绝"
                })),
            }
        }
        "official_bookshelf_refresh" => match client::web_bookshelf_info().await {
            Ok(v) => Ok(json!({ "ok": true, "data": v })),
            Err(e) => Ok(json!({ "ok": false, "login_required": e.contains("login_required"), "message": e })),
        },
        "ai_search_stream" => {
            let q = payload.get("query").or_else(|| payload.get("q")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            if q.is_empty() {
                return Err("缺少 query".into());
            }
            official_client::fetch_ai_search_stream(&q).await
        }
        "official_ai_search" => {
            // No official AI-search endpoint: official keyword search is the
            // closest substitute; no Web fallback for this optional feature.
            let q = payload
                .get("q")
                .or_else(|| payload.get("query"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if q.is_empty() {
                return Ok(json!({ "ok": true, "data": { "books": [] }, "source": "none" }));
            }
            let books = match official_client::search_page(&q, 0, 10, "").await {
                Ok(v) => ai_search_books(
                    v.get("items")
                        .and_then(|i| i.as_array())
                        .map(|a| a.as_slice())
                        .unwrap_or(&[]),
                ),
                Err(_) => Vec::new(),
            };
            Ok(json!({
                "ok": true,
                "data": { "books": books },
                "source": if books.is_empty() { "none" } else { "official" }
            }))
        }
        "novel_recommend" => {
            // No passport personalization: serve the app's guest home feed
            // (unsigned bookmall cells), never Web.
            let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            let refresh = payload.get("refresh").and_then(|v| v.as_bool()).unwrap_or(false);
            let feed = discover_home_v2(&json!({
                "tab_type": 2,
                "offset": offset,
                "refresh": refresh
            }))
            .await
            .unwrap_or_else(|_| json!({ "books": [], "next_offset": 0, "has_more": false }));
            Ok(json!({
                "books": feed.get("books").cloned().unwrap_or(json!([])),
                "next_offset": feed.get("next_offset").cloned().unwrap_or(json!(0)),
                "session_id": feed.get("session_id").cloned().unwrap_or(Value::Null),
                "has_more": feed.get("has_more").cloned().unwrap_or(json!(false)),
                "source": "guest",
                "fallback_reason": "no_passport_personalization"
            }))
        }
        "client_log" => Ok(Value::Null),
        "notify_download_failure" => Ok(Value::Null),
        "set_task_description" | "clear_task_description" | "set_launcher_disguise"
        | "set_reader_fullscreen" | "set_screen_orientation" | "set_system_bars_immersive"
        | "open_app_settings" => Ok(Value::Null),
        "get_mobile_status" => Ok(json!({ "is_mobile": false, "supported": false })),
        "get_update_status" => {
            let cur = payload.get("current_version").cloned().unwrap_or(Value::Null);
            Ok(json!({ "available": false, "current": cur, "latest": cur }))
        }
        "recreate_save_dir" => {
            if let Some(dir) = payload.get("path").and_then(|v| v.as_str()) {
                let _ = std::fs::create_dir_all(dir);
            }
            Ok(Value::Null)
        }
        "reader_local_font_list" => Ok(json!({ "fonts": list_local_fonts() })),
        "reader_local_font_import" => import_local_font(&payload),
        "reader_local_font_remove" => remove_local_font(&payload),
        "reader_local_font_data" => read_font_data(&payload, true),
        "reader_font_install" => install_online_font(&payload).await,
        "reader_font_remove" => remove_online_font(&payload),
        "reader_font_installed" => Ok(json!({ "ids": list_online_font_ids() })),
        "reader_font_data" => read_font_data(&payload, false),
        "audio_save_chapter" => audio_save_chapter_action(&payload).await,
        "audio_offline_remove_book" => remove_offline_audio(&payload),
        "audio_offline_book_status" => Ok(json!({ "chapters": count_offline_audio(&payload) })),
        "offline_book_cache" => cache_offline_book_action(app, &payload).await,
        "drama_offline_status" => drama_offline_status(&payload),
        "media_report_progress" | "media_cloud_progress" => Ok(json!({})),
        "set_book_synopsis" => {
            let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let text = payload.get("synopsis").or_else(|| payload.get("text")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            if !book_id.is_empty() {
                let mut st = state.store.lock().unwrap();
                if !st.custom_synopses.is_object() {
                    st.custom_synopses = json!({});
                }
                st.custom_synopses[book_id] = json!(text);
                st.save();
            }
            Ok(Value::Null)
        }
        "comment_add_book" | "comment_add_paragraph" | "comment_delete" | "comment_reply_add"
        | "comment_action" | "drama_comment_add" | "comic_comment_add" | "drama_danmaku_digg"
        | "drama_episode_like" | "official_bookshelf_add" | "official_bookshelf_remove"
        | "official_bookshelf_update" | "official_bookshelf_move" => {
            Err(unsupported_official("写操作（未开放）"))
        }
        "drama_decrypt" => {
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if item_id.is_empty() {
                return Err("缺少剧集 item_id".into());
            }
            let drama_id = payload
                .get("drama_id")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let prefetch = payload
                .get("prefetch")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            official_client::fetch_drama_decrypt(drama_id, &item_id, prefetch).await
        }
        "cover_fetch" => {
            let url = payload
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !cover_host_allowed(url) {
                return Err("cover_fetch: 仅允许官方图片域名".into());
            }
            let c = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(20))
                .build()
                .map_err(|e| e.to_string())?;
            let resp = c
                .get(url)
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36")
                .header("Accept", "image/*")
                .send()
                .await
                .map_err(|e| format!("cover_fetch 请求失败: {}", e))?;
            if !resp.status().is_success() {
                return Err(format!("cover_fetch HTTP {}", resp.status()));
            }
            let bytes = resp
                .bytes()
                .await
                .map_err(|e| format!("cover_fetch 读取失败: {}", e))?;
            if bytes.len() > 8 * 1024 * 1024 {
                return Err("cover_fetch: 图片过大".into());
            }
            let mime = if looks_heic(&bytes) {
                "image/heic"
            } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
                "image/png"
            } else {
                "image/jpeg"
            };
            Ok(json!({
                "data": B64.encode(&bytes),
                "mime": mime,
                "size": bytes.len()
            }))
        }

        "drama_download" => drama_download_action(&payload).await,
        "comic_download" => comic_download_action(payload).await,
        "drama_danmaku" => {
            let drama_id = payload
                .get("drama_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let item_id = payload
                .get("item_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if drama_id.is_empty() || item_id.is_empty() {
                return Err("短剧弹幕缺少 drama_id/item_id".into());
            }
            let start_ms = payload
                .get("start_ms")
                .and_then(|v| {
                    v.as_u64()
                        .or_else(|| v.as_f64().map(|f| f.max(0.0) as u64))
                })
                .unwrap_or(0);
            let duration = payload
                .get("duration")
                .and_then(|v| {
                    v.as_u64()
                        .or_else(|| v.as_f64().map(|f| f.max(0.0) as u64))
                })
                .unwrap_or(0);
            let cursor = payload
                .get("cursor")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            official_client::fetch_drama_danmaku(&drama_id, &item_id, start_ms, duration, cursor)
                .await
        }
        "drama_stream_open" => drama_stream_open(&payload).await,
        "drama_stream_read" => drama_stream_read(&payload),
        "drama_stream_close" => drama_stream_close(&payload),
        _ => Ok(Value::Null),
    }
}

fn history_kind(payload: &Value) -> String {
    match payload.get("kind").and_then(|v| v.as_str()).unwrap_or("") {
        "drama" => "drama".to_string(),
        "comic" => "comic".to_string(),
        _ => "book".to_string(),
    }
}

fn entry_kind(e: &Value) -> &str {
    match e.get("kind").and_then(|v| v.as_str()).unwrap_or("") {
        "" => "book",
        k => k,
    }
}

fn history_position(s: &Store, kind: &str, book_id: &str) -> Option<usize> {
    s.reading_history.iter().position(|h| {
        entry_kind(h) == kind
            && h.get("book_id").and_then(|v| v.as_str()) == Some(book_id)
    })
}

/// Reader progress: persist per-book progress and (unless disabled) upsert the
/// reading-history entry so the history page has something to show.
fn apply_bookshelf_progress(s: &mut Store, payload: &Value) {
    let id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let chapter_id = payload
        .get("chapter_id")
        .or_else(|| payload.get("item_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let chapter_title = payload
        .get("chapter_title")
        .or_else(|| payload.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let progress = payload.get("progress").cloned().unwrap_or(json!(0));
    let chapter_index = payload.get("chapter_index").and_then(|v| v.as_u64());
    let read_progress = payload
        .get("read_progress")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let chapter_total = payload.get("chapter_total").and_then(|v| v.as_u64());
    let book_name = payload
        .get("book_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let record_history = payload
        .get("record_history")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let reader_position = payload.get("reader_position").cloned();
    let now = now_ms();

    for b in s.bookshelf.iter_mut() {
        if b.get("book_id").and_then(|v| v.as_str()) == Some(id.as_str()) {
            b["last_read_chapter_id"] = json!(chapter_id.clone());
            b["last_read_chapter_title"] = json!(chapter_title.clone());
            b["local_progress"] = progress.clone();
        }
    }
    if id.is_empty() || chapter_id.is_empty() {
        return;
    }

    if !s.reading_progress.is_object() {
        s.reading_progress = json!({});
    }
    if let Some(map) = s.reading_progress.as_object_mut() {
        let mut entry = map
            .get(&id)
            .cloned()
            .filter(|v| v.is_object())
            .unwrap_or_else(|| json!({}));
        entry["chapter_id"] = json!(chapter_id.clone());
        entry["chapter_title"] = json!(chapter_title.clone());
        if let Some(ci) = chapter_index {
            entry["chapter_index"] = json!(ci);
        }
        entry["read_progress"] = json!(read_progress);
        if let Some(t) = chapter_total {
            entry["chapter_total"] = json!(t);
        }
        if let Some(p) = reader_position.clone() {
            entry["reader_position"] = p;
        }
        entry["updated_at"] = json!(now);
        map.insert(id.clone(), entry);
    }

    if !record_history {
        return;
    }
    let mut e = history_position(s, "book", &id)
        .and_then(|i| s.reading_history.get(i).cloned())
        .unwrap_or_else(|| json!({}));
    while let Some(i) = history_position(s, "book", &id) {
        s.reading_history.remove(i);
    }
    e["kind"] = json!("book");
    e["book_id"] = json!(id);
    if !book_name.is_empty() {
        e["book_name"] = json!(book_name);
    }
    e["chapter_id"] = json!(chapter_id);
    e["chapter_title"] = json!(chapter_title);
    if let Some(ci) = chapter_index {
        e["chapter_index"] = json!(ci);
    }
    if let Some(t) = chapter_total {
        e["chapter_total"] = json!(t);
    }
    e["read_progress"] = json!(read_progress);
    e["last_read_at"] = json!(now);
    s.reading_history.insert(0, e);
    if s.reading_history.len() > 500 {
        s.reading_history.truncate(500);
    }
}

/// Explicit history records from drama/comic players; normalize `title` into
/// `book_name` and dedupe per (kind, book_id).
fn record_reading_history(s: &mut Store, payload: &Value) {
    let kind = history_kind(payload);
    let book_id = payload
        .get("book_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if book_id.is_empty() {
        return;
    }
    let now = now_ms();
    let mut e = history_position(s, &kind, &book_id)
        .and_then(|i| s.reading_history.get(i).cloned())
        .unwrap_or_else(|| json!({}));
    while let Some(i) = history_position(s, &kind, &book_id) {
        s.reading_history.remove(i);
    }
    e["kind"] = json!(kind);
    e["book_id"] = json!(book_id);
    for key in [
        "author",
        "cover_url",
        "chapter_id",
        "chapter_title",
        "chapter_total",
        "read_progress",
    ] {
        if let Some(v) = payload.get(key) {
            if !v.is_null() {
                e[key] = v.clone();
            }
        }
    }
    for key in ["book_name", "title"] {
        if let Some(t) = payload.get(key).and_then(|v| v.as_str()) {
            if !t.trim().is_empty() {
                e["book_name"] = json!(t);
            }
        }
    }
    // Drama/comic listings are 1-based; the history view model adds 1 again.
    if let Some(ci) = payload.get("chapter_index").and_then(|v| v.as_u64()) {
        e["chapter_index"] = json!(ci.saturating_sub(1));
    }
    e["last_read_at"] = json!(now);
    s.reading_history.insert(0, e);
    if s.reading_history.len() > 500 {
        s.reading_history.truncate(500);
    }
}

fn remove_reading_history(s: &mut Store, book_id: &str, kind: &str) {
    s.reading_history.retain(|h| {
        !(entry_kind(h) == kind
            && h.get("book_id").and_then(|v| v.as_str()) == Some(book_id))
    });
}

fn job_id_of(payload: &Value) -> String {
    payload
        .get("job_id")
        .or_else(|| payload.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn str_ids(payload: &Value, key: &str) -> Vec<String> {
    payload
        .get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn store_update(state: &AppState, f: impl FnOnce(&mut Store)) {
    let mut s = state.store.lock().unwrap();
    f(&mut s);
    s.save();
}

fn import_local(state: &AppState, payload: &Value, is_epub: bool) -> Result<Value, String> {
    let filename = payload
        .get("filename")
        .and_then(|v| v.as_str())
        .unwrap_or("未命名.txt")
        .to_string();
    let book_name = filename
        .rsplit_once('.')
        .map(|(n, _)| n.to_string())
        .unwrap_or_else(|| filename.clone());
    let book_id = format!("local-{}", now_ms());
    let record_id = format!("rec-{}", now_ms());
    let entry = json!({
        "record_id": record_id,
        "book_id": book_id,
        "book_name": book_name,
        "author": "",
        "file_format": if is_epub { "epub" } else { "txt" },
        "save_path": filename,
        "source": "local",
        "status": "done",
        "message": "",
        "file_exists": true,
        "download_time": now_ms(),
        "added_at": now_ms()
    });
    store_update(state, |s| s.history.insert(0, entry));
    Ok(json!({
        "book_id": book_id,
        "offline_book": {
            "book_id": book_id,
            "book_name": book_name,
            "kind": if is_epub { "epub" } else { "txt" }
        },
        "bookshelf": state.store.lock().unwrap().bookshelf
    }))
}

async fn download_cover_action(payload: Value) -> Result<Value, String> {
    let book_id = payload
        .get("book_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let save_dir = payload
        .get("save_dir")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let save_dir = if save_dir.is_empty() {
        default_save_dir()
    } else {
        save_dir
    };
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    let info = match official_client::fetch_detail(&book_id)
        .await
        .ok()
        .filter(official_detail_usable)
    {
        Some(d) => d,
        None if web_fallback_allowed() => client::page_info(&book_id).await?,
        None => return Err("封面获取失败（官方不可用且已禁用 Web 兜底）".into()),
    };
    let url = info
        .get("cover_url")
        .and_then(|u| u.as_str())
        .unwrap_or("")
        .to_string();
    if url.is_empty() {
        return Err("没有封面地址".into());
    }
    let url = client::normalize_cover_url(&url);
    let bytes = reqwest::Client::new()
        .get(&url)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?;
    let is_heic = looks_heic(&bytes);
    let image = bytes.to_vec();
    let dir = PathBuf::from(&save_dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = info
        .get("book_name")
        .and_then(|n| n.as_str())
        .unwrap_or("封面");
    let ext = if is_heic { "heic" } else { "jpg" };
    let path = dir.join(format!("{}.{}", sanitize_filename(name), ext));
    std::fs::write(&path, image).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy() }))
}

fn jpeg_dims(b: &[u8]) -> Option<(u32, u32, u8)> {
    if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    while i + 4 <= b.len() {
        if b[i] != 0xFF {
            i += 1;
            continue;
        }
        let m = b[i + 1];
        i += 2;
        if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) {
            continue;
        }
        if i + 2 > b.len() {
            return None;
        }
        let len = ((b[i] as usize) << 8) | (b[i + 1] as usize);
        if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
            if i + len > b.len() || len < 8 {
                return None;
            }
            let h = ((b[i + 3] as u32) << 8) | (b[i + 4] as u32);
            let w = ((b[i + 5] as u32) << 8) | (b[i + 6] as u32);
            let comps = b[i + 7];
            return Some((w, h, comps));
        }
        if len < 2 {
            return None;
        }
        i += len;
    }
    None
}

fn pdf_push(out: &mut Vec<u8>, offsets: &mut Vec<usize>, id: usize, body: &[u8]) {
    offsets.push(out.len());
    out.extend_from_slice(format!("{} 0 obj\n", id).as_bytes());
    out.extend_from_slice(body);
    out.extend_from_slice(b"\nendobj\n");
}

/// 纯 Rust 生成最小 PDF：每页内嵌一张 JPEG（/DCTDecode）。
fn build_jpeg_pdf(images: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    if images.is_empty() {
        return Err("没有图片".into());
    }
    let mut dims = Vec::new();
    for (i, img) in images.iter().enumerate() {
        let d = jpeg_dims(img).ok_or_else(|| format!("第 {} 张不是 JPEG，无法生成 PDF（请用 images/cbz）", i + 1))?;
        dims.push(d);
    }
    let n = images.len();
    let total = 2 + 3 * n;
    let mut out: Vec<u8> = Vec::new();
    let mut offsets: Vec<usize> = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    pdf_push(&mut out, &mut offsets, 1, b"<< /Type /Catalog /Pages 2 0 R >>");
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", 3 + 3 * i)).collect();
    let pages = format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), n);
    pdf_push(&mut out, &mut offsets, 2, pages.as_bytes());

    for (i, img) in images.iter().enumerate() {
        let (w, h, comps) = dims[i];
        let page_id = 3 + 3 * i;
        let img_id = 4 + 3 * i;
        let cont_id = 5 + 3 * i;
        let page = format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /XObject << /Im0 {} 0 R >> >> /Contents {} 0 R >>",
            w, h, img_id, cont_id
        );
        pdf_push(&mut out, &mut offsets, page_id, page.as_bytes());
        let cs = if comps == 1 { "/DeviceGray" } else { "/DeviceRGB" };
        let img_head = format!(
            "<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace {} /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            w, h, cs, img.len()
        );
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n", img_id).as_bytes());
        out.extend_from_slice(img_head.as_bytes());
        out.extend_from_slice(img);
        out.extend_from_slice(b"\nendstream\nendobj\n");
        let content = format!("q {} 0 0 {} 0 0 cm /Im0 Do Q", w, h);
        let cont = format!("<< /Length {} >>\nstream\n{}\nendstream", content.len(), content);
        pdf_push(&mut out, &mut offsets, cont_id, cont.as_bytes());
    }

    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n", total + 1).as_bytes());
    out.extend_from_slice(b"0000000000 65535 f \n");
    for off in &offsets {
        out.extend_from_slice(format!("{:010} 00000 n \n", off).as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n", total + 1, xref).as_bytes(),
    );
    Ok(out)
}

async fn comic_download_action(payload: Value) -> Result<Value, String> {
    let comic_id = payload.get("comic_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let chapter_id = payload.get("chapter_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if comic_id.is_empty() || chapter_id.is_empty() {
        return Err("缺少 comic_id/chapter_id".into());
    }
    let save_dir = payload
        .get("save_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(default_save_dir);
    let format = payload
        .get("format")
        .and_then(|v| v.as_str())
        .unwrap_or("images")
        .to_string();
    let overwrite = payload
        .get("overwrite_existing")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let detail = official_client::fetch_comic_detail(&comic_id).await?;
    let comic_title = detail["comic"]["title"].as_str().unwrap_or("漫画").to_string();
    let chapters = detail["chapters"].as_array().cloned().unwrap_or_default();
    let chapter = chapters
        .iter()
        .find(|c| c.get("id").and_then(|x| x.as_str()) == Some(chapter_id.as_str()))
        .cloned()
        .unwrap_or(Value::Null);
    let idx = chapter.get("index").and_then(|x| x.as_u64()).unwrap_or(0);
    let ch_title = chapter
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("chapter_{}", idx + 1));

    let ch = official_client::fetch_comic_chapter(&comic_id, &chapter_id).await?;
    let urls: Vec<String> = ch["pages"]
        .as_array()
        .or_else(|| ch["images"].as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("url").and_then(|u| u.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    if urls.is_empty() {
        return Err("该章节没有图片".into());
    }

    let mut images: Vec<Vec<u8>> = Vec::with_capacity(urls.len());
    for u in &urls {
        let (b, _mime) = official_client::fetch_comic_image_bytes(u).await?;
        images.push(b);
    }

    let dir = PathBuf::from(&save_dir).join(sanitize_filename(&comic_title));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let base = format!("{:03}_{}", idx + 1, sanitize_filename(&ch_title));

    let output_path = match format.as_str() {
        "cbz" => {
            let path = dir.join(format!("{}.cbz", base));
            if path.exists() && !overwrite {
                path
            } else {
                let f = std::fs::File::create(&path).map_err(|e| e.to_string())?;
                let mut zw = zip::ZipWriter::new(f);
                let opts = zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated);
                for (i, b) in images.iter().enumerate() {
                    zw.start_file(format!("{:04}.jpg", i + 1), opts)
                        .map_err(|e| e.to_string())?;
                    IoWrite::write_all(&mut zw, b).map_err(|e| e.to_string())?;
                }
                zw.finish().map_err(|e| e.to_string())?;
                path
            }
        }
        "pdf" => {
            let path = dir.join(format!("{}.pdf", base));
            if path.exists() && !overwrite {
                path
            } else {
                let pdf = build_jpeg_pdf(&images)?;
                std::fs::write(&path, pdf).map_err(|e| e.to_string())?;
                path
            }
        }
        _ => {
            let d = dir.join(&base);
            std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            for (i, b) in images.iter().enumerate() {
                let p = d.join(format!("{:04}.jpg", i + 1));
                if !p.exists() || overwrite {
                    std::fs::write(&p, b).map_err(|e| e.to_string())?;
                }
            }
            d
        }
    };

    Ok(json!({
        "output_path": output_path.to_string_lossy(),
        "images": images.len(),
        "format": format,
        "source": "official"
    }))
}

struct StreamEntry {
    bytes: Arc<Vec<u8>>,
    codec: String,
}

static DRAMA_STREAM_CACHE: OnceLock<Mutex<HashMap<String, StreamEntry>>> = OnceLock::new();

fn drama_stream_cache() -> &'static Mutex<HashMap<String, StreamEntry>> {
    DRAMA_STREAM_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

async fn drama_stream_open(payload: &Value) -> Result<Value, String> {
    let item_id = payload.get("item_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if item_id.is_empty() {
        return Err("缺少 item_id".into());
    }
    if let Ok(m) = drama_stream_cache().lock() {
        if let Some(e) = m.get(&item_id) {
            return Ok(json!({ "codec": e.codec, "total": e.bytes.len() as u64 }));
        }
    }
    let v = official_client::fetch_drama_decrypt("", &item_id, false).await?;
    let b64 = v.get("data").and_then(|x| x.as_str()).ok_or("解密数据为空")?;
    let bytes = B64.decode(b64).map_err(|e| format!("解密数据解码失败: {}", e))?;
    let codec = v.get("codec").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let total = bytes.len() as u64;
    if let Ok(mut m) = drama_stream_cache().lock() {
        if m.len() >= 2 {
            m.clear();
        }
        m.insert(item_id.clone(), StreamEntry { bytes: Arc::new(bytes), codec: codec.clone() });
    }
    Ok(json!({ "codec": codec, "total": total }))
}

pub(crate) fn slice_stream(chunk: Option<&[u8]>, from: u64, max: u64) -> (String, bool) {
    match chunk {
        Some(bytes) => {
            let total = bytes.len() as u64;
            let start = from.min(total) as usize;
            let want = max.clamp(1, 4 * 1024 * 1024) as usize;
            let end = (start + want).min(bytes.len());
            let done = end as u64 >= total;
            (B64.encode(&bytes[start..end]), done)
        }
        None => (String::new(), true),
    }
}

fn drama_stream_read(payload: &Value) -> Result<Value, String> {
    let item_id = payload.get("item_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let from = payload.get("from").and_then(|v| v.as_u64()).unwrap_or(0);
    let max = payload.get("max").and_then(|v| v.as_u64()).unwrap_or(2 * 1024 * 1024);
    let (codec, total, data, done) = {
        let m = drama_stream_cache().lock().map_err(|_| "stream cache locked")?;
        let entry = m.get(&item_id).ok_or("流未打开")?;
        let (data, done) = slice_stream(Some(entry.bytes.as_slice()), from, max);
        (entry.codec.clone(), entry.bytes.len() as u64, data, done)
    };
    Ok(json!({ "codec": codec, "total": total, "data": data, "done": done }))
}

fn drama_stream_close(payload: &Value) -> Result<Value, String> {
    let item_id = payload.get("item_id").and_then(|v| v.as_str()).unwrap_or("");
    if let Ok(mut m) = drama_stream_cache().lock() {
        m.remove(item_id);
    }
    Ok(json!({ "ok": true }))
}

pub(crate) fn drama_file_name(index: u64, title: &str, item_id: &str) -> String {
    let t = sanitize_filename(title);
    if title.trim().is_empty() || t == "未命名" {
        format!("{:03}_{}.mp4", index.max(1), sanitize_filename(item_id))
    } else {
        format!("{:03}_{}.mp4", index.max(1), t)
    }
}

static DRAMA_TITLE_CACHE: OnceLock<Mutex<HashMap<String, (String, std::time::Instant)>>> = OnceLock::new();

async fn drama_title(drama_id: &str) -> String {
    let cache = DRAMA_TITLE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(m) = cache.lock() {
        if let Some((t, at)) = m.get(drama_id) {
            if at.elapsed().as_secs() < 600 {
                return t.clone();
            }
        }
    }
    let title = match official_client::fetch_drama_detail(drama_id).await {
        Ok(v) => v["drama"]["title"].as_str().unwrap_or("").to_string(),
        Err(_) => String::new(),
    };
    if let Ok(mut m) = cache.lock() {
        if m.len() > 32 {
            m.clear();
        }
        m.insert(drama_id.to_string(), (title.clone(), std::time::Instant::now()));
    }
    title
}

async fn drama_download_action(payload: &Value) -> Result<Value, String> {
    let drama_id = payload.get("drama_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let item_id = payload.get("item_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if drama_id.is_empty() || item_id.is_empty() {
        return Err("缺少 drama_id/item_id".into());
    }
    let save_dir = payload
        .get("save_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(default_save_dir);
    let index = payload.get("index").and_then(|v| v.as_u64()).unwrap_or(1);
    let overwrite = payload.get("overwrite_existing").and_then(|v| v.as_bool()).unwrap_or(false);
    let dir = PathBuf::from(&save_dir).join(sanitize_filename(&drama_id));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let title = drama_title(&drama_id).await;
    let path = dir.join(drama_file_name(index, &title, &item_id));
    if path.exists() && !overwrite {
        record_drama_download(&item_id, &path);
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        return Ok(json!({
            "output_path": path.to_string_lossy(),
            "size": size,
            "cached": true,
            "source": "official"
        }));
    }
    let v = official_client::fetch_drama_decrypt(&drama_id, &item_id, false).await?;
    let b64 = v.get("data").and_then(|x| x.as_str()).ok_or("解密数据为空")?;
    let bytes = B64.decode(b64).map_err(|e| format!("解密数据解码失败: {}", e))?;
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    record_drama_download(&item_id, &path);
    Ok(json!({
        "output_path": path.to_string_lossy(),
        "size": bytes.len() as u64,
        "codec": v.get("codec").cloned().unwrap_or(Value::Null),
        "cached": false,
        "source": "official"
    }))
}

fn offline_cache_root() -> PathBuf {
    store::data_dir().join("offline-books")
}

fn offline_cache_dir(book_id: &str) -> PathBuf {
    offline_cache_root().join(sanitize_filename(book_id))
}

pub(crate) fn count_offline_files(dir: &std::path::Path) -> u64 {
    let mut n = 0u64;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                n += count_offline_files(&p);
            } else {
                n += 1;
            }
        }
    }
    n
}

pub(crate) fn build_offline_summary(
    book_id: &str,
    name: &str,
    author: &str,
    total: u64,
    cached: u64,
    complete: bool,
    save_path: Option<String>,
) -> Value {
    json!({
        "book_id": book_id,
        "book_name": name,
        "author": author,
        "dir": offline_cache_dir(book_id).to_string_lossy(),
        "cached_chapters": cached,
        "total_chapters": total,
        "complete": complete,
        "save_path": save_path.unwrap_or_default(),
        "updated_at": now_ms()
    })
}

async fn cache_offline_book_action(app: AppHandle, payload: &Value) -> Result<Value, String> {
    let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    let name = payload.get("book_name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let author = payload.get("author").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let force = payload.get("force_refresh").and_then(|v| v.as_bool()).unwrap_or(false);
    let dir = offline_cache_dir(&book_id);
    let cached = count_offline_files(&dir);
    let (stored_total, stored_path) = {
        let st = app.state::<AppState>();
        let s = st.store.lock().unwrap();
        let entry = s.offline_books.get(&book_id).cloned().unwrap_or(Value::Null);
        (
            entry.get("total_chapters").and_then(|x| x.as_u64()).unwrap_or(0),
            entry.get("save_path").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        )
    };
    let total = stored_total.max(cached);
    let complete = total > 0 && cached >= total;
    let summary = build_offline_summary(
        &book_id,
        &name,
        &author,
        total,
        cached,
        complete,
        if stored_path.is_empty() { None } else { Some(stored_path) },
    );
    let shelf = {
        let st = app.state::<AppState>();
        let s = st.store.lock().unwrap();
        json!(s.bookshelf)
    };
    if complete && !force {
        return Ok(json!({ "job": Value::Null, "offline_book": summary, "bookshelf": shelf }));
    }
    let job = create_download(
        app.clone(),
        json!({
            "book_id": book_id,
            "book_name": name,
            "author": author,
            "save_dir": dir.to_string_lossy(),
            "file_format": "txt",
            "output_filename": sanitize_filename(&name)
        }),
    )
    .await?;
    {
        let st = app.state::<AppState>();
        let mut s = st.store.lock().unwrap();
        match s.offline_books.as_object_mut() {
            Some(m) => {
                m.insert(book_id.clone(), summary.clone());
            }
            None => {
                let mut m = serde_json::Map::new();
                m.insert(book_id.clone(), summary.clone());
                s.offline_books = Value::Object(m);
            }
        }
        s.save();
    }
    Ok(json!({ "job": job, "offline_book": summary, "bookshelf": shelf }))
}

fn drama_manifest_path() -> PathBuf {
    store::data_dir().join("drama-offline.json")
}

fn record_drama_download(item_id: &str, path: &std::path::Path) {
    let p = drama_manifest_path();
    let mut map = std::fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    map.insert(item_id.to_string(), json!(path.to_string_lossy()));
    let _ = std::fs::write(&p, Value::Object(map).to_string());
}

pub(crate) fn filter_downloaded_drama(manifest: &Value, ids: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for id in ids {
        let hit = manifest
            .get(id)
            .and_then(|x| x.as_str())
            .map(|p| std::path::Path::new(p).exists())
            .unwrap_or(false);
        if hit {
            out.push(id.clone());
        }
    }
    out
}

fn drama_offline_status(payload: &Value) -> Result<Value, String> {
    let ids: Vec<String> = payload
        .get("item_ids")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    if ids.is_empty() {
        return Ok(json!({ "downloaded": [] }));
    }
    let manifest = std::fs::read_to_string(drama_manifest_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null);
    Ok(json!({ "downloaded": filter_downloaded_drama(&manifest, &ids) }))
}

fn offline_audio_root() -> PathBuf {
    store::data_dir().join("audio-offline")
}

fn audio_book_dir(book_id: &str) -> PathBuf {
    offline_audio_root().join(sanitize_filename(book_id))
}

pub(crate) fn audio_file_name(index: u64, chapter_title: &str, item_id: &str, include_title: bool) -> String {
    let mut base = format!("{:04}", index.max(1));
    if include_title {
        let t = sanitize_filename(chapter_title);
        if !t.is_empty() && t != "未命名" {
            base.push('_');
            base.push_str(&t);
        }
    }
    base.push('_');
    base.push_str(&sanitize_filename(item_id));
    base.push_str(".m4a");
    base
}

pub(crate) fn audio_name_matches(name: &str, item_id: &str) -> bool {
    name.ends_with(&format!("_{}.m4a", sanitize_filename(item_id)))
}

fn count_audio_in(dir: &std::path::Path) -> u64 {
    let mut n = 0u64;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                n += count_audio_in(&p);
            } else if p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("m4a")).unwrap_or(false) {
                n += 1;
            }
        }
    }
    n
}

fn count_offline_audio(payload: &Value) -> u64 {
    let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("");
    if book_id.is_empty() {
        return 0;
    }
    count_audio_in(&audio_book_dir(book_id))
}

async fn audio_save_chapter_action(payload: &Value) -> Result<Value, String> {
    let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let item_id = payload.get("item_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if book_id.is_empty() || item_id.is_empty() {
        return Err("缺少 book_id/item_id".into());
    }
    let tone_id = payload.get("tone_id").and_then(|v| v.as_str()).unwrap_or("");
    let book_title = payload.get("book_title").and_then(|v| v.as_str()).unwrap_or("");
    let save_name = payload.get("save_name").and_then(|v| v.as_str()).unwrap_or("");
    let chapter_title = payload.get("chapter_title").and_then(|v| v.as_str()).unwrap_or("");
    let include_title = payload.get("chapter_title_in_name").and_then(|v| v.as_bool()).unwrap_or(false);
    let index = payload.get("index").and_then(|v| v.as_u64()).unwrap_or(1);
    let folder = if !save_name.trim().is_empty() { save_name } else if !book_title.trim().is_empty() { book_title } else { &book_id };
    let dir = audio_book_dir(&book_id).join(sanitize_filename(folder));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = audio_file_name(index, chapter_title, &item_id, include_title);
    let path = dir.join(&name);
    let timeline_path = path.with_extension("timeline.json");
    if path.exists() {
        return Ok(json!({
            "output_path": path.to_string_lossy(),
            "cached": true,
            "skipped": true,
            "timeline_fetched": timeline_path.exists()
        }));
    }
    let v = official_client::fetch_audio_chapter(&book_id, &item_id, tone_id).await?;
    let b64 = v.get("data").and_then(|x| x.as_str()).ok_or("音频数据为空")?;
    let bytes = B64.decode(b64).map_err(|e| format!("音频解码失败: {}", e))?;
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    let timeline_fetched = match official_client::fetch_audio_timeline(&item_id, tone_id, "1").await {
        Ok(tl) => {
            let _ = std::fs::write(&timeline_path, tl.to_string());
            true
        }
        Err(_) => false,
    };
    Ok(json!({
        "output_path": path.to_string_lossy(),
        "cached": false,
        "skipped": false,
        "timeline_fetched": timeline_fetched,
        "size": bytes.len() as u64,
        "duration": v.get("duration").cloned().unwrap_or(Value::Null)
    }))
}

fn remove_offline_audio(payload: &Value) -> Result<Value, String> {
    let book_id = payload.get("book_id").and_then(|v| v.as_str()).unwrap_or("");
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    let root = offline_audio_root();
    let dir = audio_book_dir(book_id);
    let canon_root = match root.canonicalize() {
        Ok(p) => p,
        Err(_) => return Ok(json!({ "deleted": 0, "missing": 0, "failed": 0, "error": "" })),
    };
    let canon_dir = match dir.canonicalize() {
        Ok(p) => p,
        Err(_) => return Ok(json!({ "deleted": 0, "missing": 0, "failed": 0, "error": "" })),
    };
    if !canon_dir.starts_with(&canon_root) {
        return Err("拒绝删除：路径越界".into());
    }
    let item_ids: Vec<String> = payload
        .get("item_ids")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let mut deleted = 0u64;
    let mut failed = 0u64;
    if item_ids.is_empty() {
        let n = count_audio_in(&canon_dir);
        if n == 0 {
            return Ok(json!({ "deleted": 0, "missing": 0, "failed": 0, "error": "" }));
        }
        match std::fs::remove_dir_all(&canon_dir) {
            Ok(_) => deleted = n,
            Err(e) => return Ok(json!({ "deleted": 0, "missing": 0, "failed": n, "error": e.to_string() })),
        }
        return Ok(json!({ "deleted": deleted, "missing": 0, "failed": failed, "error": "" }));
    }
    let mut stack = vec![canon_dir.clone()];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = std::fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                    continue;
                }
                let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
                if item_ids.iter().any(|id| audio_name_matches(name, id)) {
                    if std::fs::remove_file(&p).is_ok() { deleted += 1; } else { failed += 1; }
                }
            }
        }
    }
    let missing = (item_ids.len() as u64).saturating_sub(deleted + failed);
    Ok(json!({ "deleted": deleted, "missing": missing, "failed": failed, "error": "" }))
}

fn fonts_root() -> PathBuf {
    store::data_dir().join("fonts")
}

fn online_fonts_dir() -> PathBuf {
    fonts_root().join("online")
}

fn local_fonts_dir() -> PathBuf {
    fonts_root().join("local")
}

fn list_online_font_ids() -> Vec<String> {
    let mut ids = Vec::new();
    if let Ok(rd) = std::fs::read_dir(online_fonts_dir()) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_file() {
                if let Some(stem) = p.file_stem().and_then(|x| x.to_str()) {
                    ids.push(stem.to_string());
                }
            }
        }
    }
    ids.sort();
    ids
}

pub(crate) fn parse_local_font_file(name: &str) -> Option<(String, String)> {
    let mut parts = name.splitn(2, '_');
    let id = parts.next().unwrap_or("");
    let display = parts.next().unwrap_or("").trim_end_matches(".font").to_string();
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((id.to_string(), display))
}

pub(crate) fn local_font_entries() -> Vec<Value> {
    let dir = local_fonts_dir();
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let p = e.path();
            if !p.is_file() {
                continue;
            }
            let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
            if let Some((id, display)) = parse_local_font_file(name) {
                let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                out.push(json!({ "id": id, "name": if display.is_empty() { format!("字体 {}", id) } else { display }, "size": size }));
            }
        }
    }
    out.sort_by(|a, b| {
        a["id"].as_str().unwrap_or("").parse::<u64>().unwrap_or(0)
            .cmp(&b["id"].as_str().unwrap_or("").parse::<u64>().unwrap_or(0))
    });
    out
}

fn list_local_fonts() -> Vec<Value> {
    local_font_entries()
}

fn local_font_file(id: &str) -> Option<PathBuf> {
    if !id.chars().all(|c| c.is_ascii_digit()) || id.is_empty() {
        return None;
    }
    let rd = std::fs::read_dir(local_fonts_dir()).ok()?;
    for e in rd.flatten() {
        let p = e.path();
        let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
        if name.starts_with(&format!("{}_", id)) {
            return Some(p);
        }
    }
    None
}

fn read_font_data(payload: &Value, local: bool) -> Result<Value, String> {
    let id = payload.get("id").map(|v| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }).unwrap_or_default();
    if id.is_empty() {
        return Err("缺少字体 id".into());
    }
    let path = if local {
        local_font_file(&id).ok_or("本地字体不存在")?
    } else {
        let p = online_fonts_dir().join(format!("{}.bin", sanitize_filename(&id)));
        if !p.exists() {
            return Err("在线字体未安装".into());
        }
        p
    };
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "data": B64.encode(&bytes), "size": bytes.len() as u64 }))
}

fn import_local_font(payload: &Value) -> Result<Value, String> {
    let filename = payload.get("filename").and_then(|v| v.as_str()).unwrap_or("");
    let b64 = payload.get("data_base64").and_then(|v| v.as_str()).unwrap_or("");
    if b64.is_empty() {
        return Err("缺少字体数据".into());
    }
    let ext = filename.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !["ttf", "otf", "woff", "woff2"].contains(&ext.as_str()) {
        return Err("仅支持 ttf/otf/woff/woff2 字体".into());
    }
    let bytes = B64.decode(b64).map_err(|e| format!("字体解码失败: {}", e))?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("字体文件超过 32MB".into());
    }
    let dir = local_fonts_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let next_id = local_font_entries()
        .iter()
        .filter_map(|x| x["id"].as_str().and_then(|s| s.parse::<u64>().ok()))
        .max()
        .unwrap_or(0)
        + 1;
    let display_name = if ext.is_empty() {
        filename.to_string()
    } else {
        filename[..filename.len() - ext.len() - 1].to_string()
    };
    let name = format!("{}_{}.font", next_id, sanitize_filename(&display_name));
    let path = dir.join(&name);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(json!({
        "fonts": local_font_entries(),
        "font": { "id": next_id.to_string(), "name": display_name, "size": bytes.len() as u64 }
    }))
}

fn remove_local_font(payload: &Value) -> Result<Value, String> {
    let id = payload.get("id").map(|v| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }).unwrap_or_default();
    if let Some(path) = local_font_file(&id) {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "fonts": local_font_entries() }))
}

pub(crate) fn extract_font_payload(bytes: &[u8], file_name: &str) -> Result<Vec<u8>, String> {
    if !bytes.starts_with(b"PK") {
        return Ok(bytes.to_vec());
    }
    let reader = std::io::Cursor::new(bytes);
    let mut zip = zip::ZipArchive::new(reader).map_err(|e| format!("字体压缩包解析失败: {}", e))?;
    let target = if !file_name.is_empty() && zip.by_name(file_name).is_ok() {
        Some(file_name.to_string())
    } else {
        (0..zip.len()).find_map(|i| {
            let n = zip.by_index(i).ok()?.name().to_string();
            let lower = n.to_ascii_lowercase();
            if lower.ends_with(".ttf") || lower.ends_with(".otf") || lower.ends_with(".woff2") || lower.ends_with(".woff") {
                Some(n)
            } else {
                None
            }
        })
    };
    let name = target.ok_or("字体压缩包内未找到字体文件")?;
    let mut f = zip.by_name(&name).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    std::io::Read::read_to_end(&mut f, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

async fn install_online_font(payload: &Value) -> Result<Value, String> {
    let id = payload.get("id").map(|v| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }).unwrap_or_default();
    let url = payload.get("url").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() || url.is_empty() {
        return Err("缺少字体 id/url".into());
    }
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("字体 url 非法".into());
    }
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await
        .map_err(|e| format!("字体下载失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("字体下载 HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("字体文件超过 32MB".into());
    }
    let file_name = payload.get("file_name").and_then(|v| v.as_str()).unwrap_or("");
    let data = extract_font_payload(&bytes, file_name)?;
    let dir = online_fonts_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.bin", sanitize_filename(&id)));
    std::fs::write(&path, &data).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "id": id, "size": data.len() as u64 }))
}

fn remove_online_font(payload: &Value) -> Result<Value, String> {
    let id = payload.get("id").map(|v| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }).unwrap_or_default();
    if id.is_empty() {
        return Err("缺少字体 id".into());
    }
    let path = online_fonts_dir().join(format!("{}.bin", sanitize_filename(&id)));
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "ok": true }))
}



#[tauri::command]
async fn haptic_tick() -> Result<(), String> {
    Ok(())
}

#[tauri::command]
async fn boss_key_get() -> Result<Value, String> {
    Ok(json!({ "enabled": false, "combination": "", "registered": false }))
}

#[tauri::command]
async fn boss_key_tray_labels(_labels: Value) -> Result<(), String> {
    Ok(())
}

fn bootstrap() -> Value {
    json!({
        "app": {
            "version": "2026.11.28-430",
            "platform": if cfg!(target_os = "windows") { "windows" }
                else if cfg!(target_os = "macos") { "macos" }
                else if cfg!(target_os = "ios") { "ios" }
                else if cfg!(target_os = "android") { "android" }
                else { "linux" },
            "platform_label": if cfg!(target_os = "windows") { "Windows" }
                else if cfg!(target_os = "macos") { "macOS" }
                else if cfg!(target_os = "ios") { "iOS" }
                else if cfg!(target_os = "android") { "Android" }
                else { "Linux" },
            "is_mobile": cfg!(any(target_os = "ios", target_os = "android")),
            "is_android": cfg!(target_os = "android"),
            "is_ios": cfg!(target_os = "ios"),
            "default_download_path": default_save_dir()
        },
        "jobs": [],
        "history": { "items": [] },
        "history_summary": {},
        "update_status": { "checking": false, "checked": false, "has_update": false, "available": false },
        "bookshelf": [],
        "offline_books": {},
        "reading_time": {},
        "reading_daily": {},
        "reading_progress": {},
        "reader_positions": {},
        "account": {},
        "passport": {},
        "official_progress": {},
        "pending_progress": {},
        "pending_reading_time": {},
        "provider_status": [],
        "preferences": {},
        "official_bookshelf": null
    })
}

fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn map_book(b: &Value) -> Value {
    let cover_url = b
        .get("coverUrl")
        .or_else(|| b.get("thumbUrl"))
        .or_else(|| b.get("thumb_url"))
        .or_else(|| b.get("detail_page_thumb_url"))
        .or_else(|| b.get("cover_url"))
        .and_then(|v| v.as_str())
        .map(client::normalize_cover_url)
        .map(Value::String)
        .unwrap_or(Value::Null);
    json!({
        "book_id": b.get("bookId").or_else(|| b.get("book_id")).cloned().unwrap_or(Value::Null),
        "book_name": b.get("bookName").or_else(|| b.get("book_name")).or_else(|| b.get("title")).cloned().unwrap_or(Value::Null),
        "author": b.get("author").or_else(|| b.get("authorName")).cloned().unwrap_or(Value::Null),
        "cover_url": cover_url,
        "description": b.get("description").or_else(|| b.get("abstract")).or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(Value::Null),
        "abstract": b.get("description").or_else(|| b.get("abstract")).or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(Value::Null),
        "word_count": b.get("wordCount").or_else(|| b.get("word_count")).or_else(|| b.get("word_number")).cloned().unwrap_or(Value::Null),
        "chapter_count": b.get("serialCount").or_else(|| b.get("chapter_count")).or_else(|| b.get("serial_count")).cloned().unwrap_or(Value::Null),
        "score": b.get("score").cloned().unwrap_or(Value::Null),
        "category": b.get("category").or_else(|| b.get("categoryName")).cloned().unwrap_or(Value::Null),
        "status": b.get("creationStatus").or_else(|| b.get("status")).cloned().unwrap_or(Value::Null),
        "read_count": b.get("readCount").or_else(|| b.get("read_count")).cloned().unwrap_or(Value::Null),
        "last_chapter_title": b.get("lastChapterTitle").cloned().unwrap_or(Value::Null),
        "raw": b
    })
}

const BOOKMALL_UA: &str =
    "com.dragon.read/7.2.5.32 Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36";

/// App 书城/榜单接口（无需签名，需 app 参数）。
async fn bookmall_tab(tab_type: u64, offset: u64, count: u64) -> Result<Value, String> {
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/tab/v?tab_type={}&offset={}&count={}&aid=1967&device_platform=android&version_code=72532&os=android&channel=googleplay",
        tab_type, offset, count
    );
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .user_agent(BOOKMALL_UA)
        .build()
        .map_err(|e| e.to_string())?
        .get(&url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("bookmall 请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("bookmall 解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "bookmall 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(v)
}

async fn app_json_get(url: &str) -> Result<Value, String> {
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("com.dragon.read.oversea.gp/68132 (Linux; U; Android 13; zh_CN; ELS-AN00; Build/V451IR)")
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .header("accept", "application/json")
        .header("referer", "https://fanqienovel.com/")
        .send()
        .await
        .map_err(|e| format!("请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| format!("响应解析失败: {}", e))
}

fn extract_books(cell: &Value, out: &mut Vec<Value>) {
    if let Some(arr) = cell.get("book_data").and_then(|v| v.as_array()) {
        for b in arr {
            out.push(map_book(b));
        }
    }
    if let Some(inner) = cell.get("cell_data").and_then(|v| v.as_array()) {
        for c in inner {
            extract_books(c, out);
        }
    }
}

async fn live_category_name(id: &str) -> Option<String> {
    let v = app_json_get("https://fanqienovel.com/api/author/book/category_list/v0/")
        .await
        .ok()?;
    for it in v.get("data").and_then(|d| d.as_array())? {
        let cid = it.get("category_id").map(|x| x.to_string().trim_matches('"').to_string())?;
        if cid == id {
            return it.get("name").and_then(|n| n.as_str()).map(String::from);
        }
    }
    None
}

fn static_category_name(id: &str) -> Option<String> {
    let names = ["玄幻","都市","仙侠","历史","科幻","游戏","悬疑","言情","军事","体育","轻小说","短篇"];
    id.parse::<u64>()
        .ok()
        .and_then(|n| n.checked_sub(1001))
        .and_then(|k| names.get(k as usize).map(|s| s.to_string()))
}

pub(crate) fn official_dir_usable(v: &Value) -> bool {
    v.get("total").and_then(|t| t.as_u64()).unwrap_or(0) > 0
}

pub(crate) fn official_detail_usable(v: &Value) -> bool {
    v.get("book_name")
        .and_then(|s| s.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

pub(crate) fn official_content_usable(text: &str) -> bool {
    !text.trim().is_empty()
}

pub(crate) fn official_search_usable(v: &Value) -> bool {
    v.get("items")
        .and_then(|i| i.as_array())
        .map(|a| !a.is_empty())
        .unwrap_or(false)
}

fn web_fallback_enabled(strict: Option<&str>) -> bool {
    strict != Some("1")
}

/// `FQ_NO_WEB=1` disables every Web fallback (official/app only).
fn web_fallback_allowed() -> bool {
    web_fallback_enabled(std::env::var("FQ_NO_WEB").ok().as_deref())
}

fn id_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(other) if !other.is_null() => other.to_string(),
        _ => String::new(),
    }
}

fn filter_author_items(items: &[Value], author: &str) -> Vec<Value> {
    let a = author.to_lowercase();
    items
        .iter()
        .filter(|b| {
            b.get("author")
                .and_then(|x| x.as_str())
                .map(|s| s.to_lowercase().contains(&a))
                .unwrap_or(false)
        })
        .cloned()
        .collect()
}

fn ai_search_books(items: &[Value]) -> Vec<Value> {
    items
        .iter()
        .take(10)
        .map(|b| {
            json!({
                "book_id": b.get("book_id").cloned().unwrap_or(Value::Null),
                "book_name": b.get("book_name").cloned().unwrap_or(Value::Null),
                "author": b.get("author").cloned().unwrap_or(Value::Null),
            })
        })
        .collect()
}

fn format_count(n: u64) -> String {
    if n >= 100_000_000 {
        format!("{:.1}亿", n as f64 / 1e8).replace(".0亿", "亿")
    } else if n >= 10_000 {
        format!("{:.1}万", n as f64 / 1e4).replace(".0万", "万")
    } else {
        n.to_string()
    }
}

fn read_count_text(v: &Value) -> String {
    let raw = v
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .unwrap_or_default();
    match raw.parse::<u64>() {
        Ok(n) if n > 0 => format!("{}人在读", format_count(n)),
        _ => raw,
    }
}

fn status_text(v: &Value) -> String {
    let s = v.as_str().map(|x| x.to_string()).unwrap_or_default();
    match s.as_str() {
        "0" => "已完结".into(),
        "1" => "连载中".into(),
        _ => s,
    }
}

fn dev_params() -> String {
    "aid=1967&device_platform=android&os=android&channel=googleplay&app_name=novelapp&language=zh&device_type=Pixel%207&device_brand=google&os_version=13&os_api=33&resolution=1080*2340&dpi=440&cdid=bdf62bba-e71a-487e-bc1d-9bf9df850b2f&openudid=8f3c2a1d9b7e4f60&device_id=771174635432009&install_id=771174635436105".to_string()
}

async fn bookmall_cell(
    cell_id: &str,
    algo: u64,
    sub_info: u64,
    offset: u64,
    count: u64,
) -> Result<Value, String> {
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v?cell_id={}&algo_type={}&algo={}&rank_sub_info_id={}&offset={}&count={}&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&{}",
        cell_id, algo, algo, sub_info, offset, count, dev_params()
    );
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .user_agent(BOOKMALL_UA)
        .build()
        .map_err(|e| e.to_string())?
        .get(&url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("rank 请求失败: {}", e))?;
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("rank 解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "rank 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(v)
}

fn map_cell_books(cv: &Value) -> Vec<Value> {
    let arr = cv
        .get("book_data")
        .and_then(|b| b.as_array())
        .cloned()
        .unwrap_or_default();
    arr.iter()
        .map(|b| {
            let mut m = map_book(b);
            let rc = b.get("read_count").cloned().unwrap_or(Value::Null);
            m["read_count"] = Value::String(read_count_text(&rc));
            let st = b.get("creation_status").cloned().unwrap_or(Value::Null);
            m["status"] = Value::String(status_text(&st));
            m
        })
        .collect()
}

async fn bookmall_tab9050_mode(
    tab_type: u64,
    offset: u64,
    count: u64,
    mode: &str,
) -> Result<Value, String> {
    let extra = match mode {
        "refresh" => "&refresh=1",
        "change" => "&change_type=1",
        _ => "",
    };
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/tab/v?tab_type={}&offset={}&count={}&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&{}{}",
        tab_type, offset, count, dev_params(), extra
    );
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(BOOKMALL_UA)
        .build()
        .map_err(|e| e.to_string())?
        .get(&url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("bookmall 请求失败: {}", e))?;
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("bookmall 解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "bookmall 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(v)
}

async fn bookmall_tab9050(tab_type: u64, offset: u64, count: u64) -> Result<Value, String> {
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/tab/v?tab_type={}&offset={}&count={}&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&{}",
        tab_type, offset, count, dev_params()
    );
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .user_agent(BOOKMALL_UA)
        .build()
        .map_err(|e| e.to_string())?
        .get(&url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("bookmall 请求失败: {}", e))?;
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("bookmall 解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "bookmall 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(v)
}

fn find_cell<'a>(cells: &'a [Value], show_type: u64) -> Option<&'a Value> {
    cells
        .iter()
        .find(|c| c.get("show_type").and_then(|v| v.as_i64()) == Some(show_type as i64))
}

async fn discover_home_v2(payload: &Value) -> Result<Value, String> {
    let tab_type = payload.get("tab_type").and_then(|v| v.as_u64()).unwrap_or(2);
    let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
    let refresh = payload.get("refresh").and_then(|v| v.as_bool()).unwrap_or(false);
    let mode = if refresh { "refresh" } else if offset > 0 { "change" } else { "normal" };
    // 加载更多：追加一批新书（tab 的 offset 不支持翻页，用 change_type=1 换批）
    if mode == "change" {
        let tab = bookmall_tab9050_mode(tab_type, 0, 20, "change").await?;
        let cells: Vec<Value> = tab
            .pointer("/data/tab_item/0/cell_data")
            .and_then(|c| c.as_array())
            .cloned()
            .unwrap_or_default();
        let mut feed: Vec<Value> = Vec::new();
        if let Some(hc) = find_cell(&cells, 119) {
            feed = map_cell_books(hc);
        }
        if feed.is_empty() {
            if let Some(gc) = find_cell(&cells, 337) {
                if let Some(subs) = gc.get("cell_data").and_then(|c| c.as_array()) {
                    for sub in subs {
                        if let Some(items) = sub.get("cell_data").and_then(|c| c.as_array()) {
                            for it in items {
                                feed.extend(map_cell_books(it));
                            }
                        }
                    }
                }
            }
        }
        let n = feed.len() as u64;
        return Ok(json!({
            "kind": "home",
            "tab_type": tab_type,
            "offset": offset,
            "next_offset": offset + n,
            "books": feed,
            "sections": [],
            "channels": [],
            "rank": {},
            "session_id": Value::Null,
            "has_more": n > 0
        }));
    }
    let tab = bookmall_tab9050_mode(tab_type, 0, 20, mode).await?;
    let data = tab.get("data").cloned().unwrap_or(json!({}));
    let tabs = data
        .get("tab_item")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    let channels: Vec<Value> = tabs
        .iter()
        .map(|t| {
            json!({
                "tab_type": t.get("tab_type").cloned().unwrap_or(json!(0)),
                "title": t.get("title").cloned().unwrap_or(json!(""))
            })
        })
        .collect();
    let current = tabs
        .iter()
        .find(|t| t.get("tab_type").and_then(|v| v.as_u64()) == Some(tab_type))
        .or_else(|| tabs.first())
        .cloned()
        .unwrap_or(json!({}));
    let cells: Vec<Value> = current
        .get("cell_data")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();

    let mut rank = json!({});
    if let Some(rc) = find_cell(&cells, 156) {
        let cell_id = rc
            .get("cell_id_str")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or_else(|| {
                rc.get("cell_id")
                    .map(|v| v.to_string().trim_matches('"').to_string())
            })
            .unwrap_or_default();
        let mut candidates: Vec<String> = vec!["7098235271900037133".to_string()];
        if !cell_id.is_empty() && cell_id != "0" {
            candidates.push(cell_id.clone());
        }
        let mut chosen: Option<(String, Value)> = None;
        for cid in candidates {
            if let Ok(m) = bookmall_cell(&cid, 101, 0, 0, 20).await {
                let cv = m.pointer("/data/cell_view").cloned().unwrap_or(json!({}));
                if !map_cell_books(&cv).is_empty() {
                    chosen = Some((cid, cv));
                    break;
                }
            }
        }
        if let Some((cell_id, cv)) = chosen {
            {
                let rank_books = map_cell_books(&cv);
                let mut cats: Vec<Value> = Vec::new();
                if let Some(list) = cv
                    .pointer("/rank_with_category_data/sub_info_list")
                    .and_then(|v| v.as_array())
                {
                    for it in list {
                        cats.push(json!({
                            "id": it.get("info_id").cloned().unwrap_or(json!(0)),
                            "name": it.get("info_name").cloned().unwrap_or(json!(""))
                        }));
                    }
                }
                rank = json!({
                    "cell_id": cell_id,
                    "algo": 101,
                    "algos": [
                        {"algo": 101, "name": "推荐榜"},
                        {"algo": 100, "name": "完本榜"},
                        {"algo": 200, "name": "巅峰榜"},
                        {"algo": 108, "name": "新书榜"},
                        {"algo": 509, "name": "改编榜"},
                        {"algo": 201, "name": "听书榜"},
                        {"algo": 601, "name": "短篇榜"}
                    ],
                    "categories": cats,
                    "books": rank_books
                });
            }
        }
    }

    let mut sections: Vec<Value> = Vec::new();
    let mut guess_books: Vec<Value> = Vec::new();
    if let Some(gc) = find_cell(&cells, 337) {
        if let Some(subs) = gc.get("cell_data").and_then(|c| c.as_array()) {
            for sub in subs {
                if let Some(items) = sub.get("cell_data").and_then(|c| c.as_array()) {
                    let mut books: Vec<Value> = Vec::new();
                    for it in items {
                        books.extend(map_cell_books(it));
                    }
                    if !books.is_empty() {
                        guess_books.extend(books.iter().cloned());
                        sections.push(json!({ "title": "猜你喜欢", "books": books }));
                        break;
                    }
                }
            }
        }
    }

    let mut feed: Vec<Value> = Vec::new();
    if let Some(hc) = find_cell(&cells, 119) {
        feed = map_cell_books(hc);
    }
    if feed.is_empty() {
        feed = guess_books.iter().take(8).cloned().collect();
    }

    Ok(json!({
        "kind": "home",
        "tab_type": tab_type,
        "offset": offset,
        "next_offset": current.get("next_offset").cloned().unwrap_or(json!(0)),
        "session_id": current.get("session_id").cloned().unwrap_or(Value::Null),
        "channels": channels,
        "rank": rank,
        "sections": sections,
        "books": feed
    }))
}

async fn discover_rank_v2(payload: &Value) -> Result<Value, String> {
    let cell_id = payload.get("cell_id").and_then(|v| v.as_str()).unwrap_or("");
    let algo = payload.get("algo").and_then(|v| v.as_u64()).unwrap_or(101);
    let sub_info_id = payload.get("sub_info_id").and_then(|v| v.as_u64()).unwrap_or(0);
    let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
    if cell_id.is_empty() {
        return Err("缺少 cell_id".into());
    }
    let m = bookmall_cell(cell_id, algo, sub_info_id, offset, 20).await?;
    let cv = m.pointer("/data/cell_view").cloned().unwrap_or(json!({}));
    let books = map_cell_books(&cv);
    let n = books.len() as u64;
    Ok(json!({
        "kind": "rank",
        "books": books,
        "next_offset": offset + n,
        "has_more": n >= 20
    }))
}

async fn discover_hot_v2() -> Result<Value, String> {
    let tab = bookmall_tab9050(2, 0, 20).await?;
    let cells: Vec<Value> = tab
        .pointer("/data/tab_item/0/cell_data")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let mut words: Vec<String> = Vec::new();
    let mut heat_map: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    if let Some(hc) = find_cell(&cells, 119) {
        for b in map_cell_books(hc) {
            if let Some(n) = b.get("book_name").and_then(|v| v.as_str()) {
                if !n.is_empty() {
                    words.push(n.to_string());
                    if let Some(r) = b.get("read_count").and_then(|v| v.as_str()) {
                        heat_map.insert(n.to_string(), r.replace("人在读", "热搜值"));
                    }
                }
            }
        }
    }
    if let Some(gc) = find_cell(&cells, 337) {
        if let Some(subs) = gc.get("cell_data").and_then(|c| c.as_array()) {
            for sub in subs {
                if let Some(items) = sub.get("cell_data").and_then(|c| c.as_array()) {
                    for it in items {
                        for b in map_cell_books(it) {
                            if let Some(n) = b.get("book_name").and_then(|v| v.as_str()) {
                                if !n.is_empty() && words.len() < 13 {
                                    words.push(n.to_string());
                                    if let Some(r) = b.get("read_count").and_then(|v| v.as_str()) {
                                        heat_map.insert(n.to_string(), r.replace("人在读", "热搜值"));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    words.truncate(13);
    let hot: Vec<Value> = words
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let heat = heat_map.get(w).cloned().unwrap_or_default();
            let badge = if i < 3 { "热搜" } else { "" };
            json!({ "word": w, "heat": heat, "badge": badge, "is_hot": false })
        })
        .collect();
    Ok(json!({ "kind": "hot", "hot": hot, "guess": [] }))
}

/// Group category entries by the app's `dim` field, preserving order.
fn group_categories(cats: &[Value]) -> Vec<Value> {
    let mut order: Vec<String> = Vec::new();
    let mut group_map: HashMap<String, Vec<Value>> = HashMap::new();
    for c in cats {
        let id = id_string(c.get("id"));
        if id.is_empty() || !id.chars().all(|ch| ch.is_ascii_digit()) {
            continue;
        }
        let name = match c.get("name").and_then(|n| n.as_str()) {
            Some(n) if !n.is_empty() => n.to_string(),
            _ => continue,
        };
        let dim = c.get("dim").and_then(|d| d.as_str()).unwrap_or("");
        let group_name = match dim {
            "1048576" => "分类",
            "2097152" => "标签",
            "3145728" => "角色",
            "10" => "女频",
            "1" => "出版",
            _ => "其他",
        }
        .to_string();
        if !group_map.contains_key(&group_name) {
            order.push(group_name.clone());
        }
        group_map
            .entry(group_name)
            .or_default()
            .push(json!({ "id": id, "name": name }));
    }
    order
        .into_iter()
        .filter_map(|name| {
            group_map
                .remove(&name)
                .map(|items| json!({ "name": name, "items": items }))
        })
        .collect()
}

async fn discover(payload: Value) -> Result<Value, String> {
    let kind = payload
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("home")
        .to_string();
    match kind.as_str() {
        "home" => return discover_home_v2(&payload).await,
        "rank" => return discover_rank_v2(&payload).await,
        "hot" => return discover_hot_v2().await,
        _ => {}
    }
    if kind == "categories" {
        // 1) official signed front/v (full device params).
        if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
            if let Ok(v) = official_client::fetch_categories().await {
                if let Some(cats) = v.get("categories").and_then(|c| c.as_array()) {
                    let groups = group_categories(cats);
                    if !groups.is_empty() {
                        return Ok(json!({ "groups": groups, "source": "official" }));
                    }
                }
            }
        }
        // 2) unsigned app front/v.
        let v = app_json_get(
            "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/new_category/front/v",
        )
        .await
        .unwrap_or_else(|_| json!({ "data": { "down_category": [] } }));
        let cats = v
            .pointer("/data/down_category")
            .and_then(|a| a.as_array())
            .cloned()
            .unwrap_or_default();
        let groups = group_categories(&cats);
        if !groups.is_empty() {
            return Ok(json!({ "groups": groups, "source": "app" }));
        }
        // 3) Web category list (last resort).
        if web_fallback_allowed() {
            if let Ok(v) = app_json_get("https://fanqienovel.com/api/author/book/category_list/v0/").await {
            if let Some(arr) = v.get("data").and_then(|d| d.as_array()) {
                let mut order: Vec<String> = Vec::new();
                let mut group_map: HashMap<String, Vec<Value>> = HashMap::new();
                for it in arr {
                    let id = it
                        .get("category_id")
                        .map(|x| x.to_string().trim_matches('"').to_string())
                        .unwrap_or_default();
                    let name = it.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
                    if id.is_empty() || name.is_empty() {
                        continue;
                    }
                    let group = it
                        .get("label")
                        .and_then(|l| l.as_str())
                        .filter(|l| !l.is_empty())
                        .unwrap_or("分类")
                        .to_string();
                    if !group_map.contains_key(&group) {
                        order.push(group.clone());
                    }
                    group_map.entry(group).or_default().push(json!({ "id": id, "name": name }));
                }
                if !order.is_empty() {
                    let groups: Vec<Value> = order
                        .into_iter()
                        .filter_map(|n| group_map.remove(&n).map(|items| json!({ "name": n, "items": items })))
                        .collect();
                    return Ok(json!({ "groups": groups, "source": "web" }));
                }
            }
        }
        }
        let names = ["玄幻","都市","仙侠","历史","科幻","游戏","悬疑","言情","军事","体育","轻小说","短篇"];
        let items: Vec<Value> = names
            .iter()
            .enumerate()
            .map(|(i, n)| json!({ "id": (1001 + i).to_string(), "name": n }))
            .collect();
        return Ok(json!({ "groups": [ { "name": "分类", "items": items } ], "source": "static" }));
    }
    if kind == "category" {
        let cat_id = payload
            .get("category_ids")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if cat_id.is_empty() {
            return Err("缺少 category_id".into());
        }
        let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
        // 1) official signed landing/v.
        if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
            if let Ok(v) = official_client::fetch_category_books(&cat_id, offset, 20).await {
                let mut books: Vec<Value> = v
                    .get("books")
                    .and_then(|b| b.as_array())
                    .cloned()
                    .unwrap_or_default()
                    .iter()
                    .map(|b| map_book(b))
                    .collect();
                if !books.is_empty() {
                    inline_covers(&mut books, "cover_url").await;
                    return Ok(json!({
                        "books": books,
                        "has_more": v.get("has_more").cloned().unwrap_or(json!(false)),
                        "next_offset": v.get("next_offset").cloned().unwrap_or(json!(offset + books.len() as u64)),
                        "source": "official"
                    }));
                }
            }
        }
        let url = format!(
            "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/new_category/landing/v?category_id={}&offset={}&count=20",
            encode(&cat_id),
            offset
        );
        let v = app_json_get(&url).await.unwrap_or_else(|_| json!({ "data": { "book_info": [], "has_more": false } }));
        let mut books: Vec<Value> = v
            .pointer("/data/book_info")
            .and_then(|b| b.as_array())
            .cloned()
            .unwrap_or_default()
            .iter()
            .map(|b| map_book(b))
            .collect();
        inline_covers(&mut books, "cover_url").await;
        if books.is_empty() && web_fallback_allowed() {
            let name = payload
                .get("category_name")
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| static_category_name(&cat_id));
            let name = match name {
                Some(n) => Some(n),
                None => live_category_name(&cat_id).await,
            };
            if let Some(n) = name {
                if let Ok(sv) = client::web_search(&n, offset, 20).await {
                    let items: Vec<Value> = sv
                        .get("items")
                        .and_then(|a| a.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let mut fb: Vec<Value> = items.iter().map(|b| map_book(b)).collect();
                    inline_covers(&mut fb, "cover_url").await;
                    if !fb.is_empty() {
                        let n2 = fb.len() as u64;
                        return Ok(json!({
                            "books": fb,
                            "has_more": n2 >= 20,
                            "next_offset": offset + n2,
                            "source": "web"
                        }));
                    }
                }
            }
        }
        let has_more = v
            .pointer("/data/has_more")
            .and_then(|h| h.as_bool())
            .unwrap_or(false);
        let next = v
            .pointer("/data/offset")
            .and_then(|o| o.as_u64())
            .unwrap_or(offset + books.len() as u64);
        return Ok(json!({
            "books": books,
            "has_more": has_more,
            "next_offset": next,
            "source": "app"
        }));
    }
    let tab_type = payload
        .get("tab_type")
        .and_then(|v| v.as_u64())
        .unwrap_or(2);
    let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
    let url = format!(
        "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/bookmall/tab/v?tab_id=1&offset={}&count=20",
        offset
    );
    let v = match bookmall_tab(tab_type, offset, 20).await {
        Ok(v) => v,
        Err(_) => app_json_get(&url).await.unwrap_or_else(|_| json!({ "data": {} })),
    };
    let data = v.get("data").cloned().unwrap_or(json!({}));
    let tabs = data
        .get("tab_item")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    if tabs.is_empty() {
        let mut sections: Vec<Value> = Vec::new();
        let mut all_books: Vec<Value> = Vec::new();
        for (title, q) in [("热门推荐", "热门小说"), ("玄幻", "玄幻"), ("都市", "都市")] {
            if !web_fallback_allowed() {
                break;
            }
            if let Ok(sv) = client::web_search(q, offset, 8).await {
                let items: Vec<Value> = sv
                    .get("items")
                    .and_then(|a| a.as_array())
                    .cloned()
                    .unwrap_or_default();
                let mut books: Vec<Value> = items.iter().map(|b| map_book(b)).collect();
                inline_covers(&mut books, "cover_url").await;
                if !books.is_empty() {
                    all_books.extend(books.iter().cloned());
                    sections.push(json!({ "title": title, "books": books }));
                }
            }
        }
        return Ok(json!({
            "channels": [ { "tab_type": 2, "title": "推荐" } ],
            "sections": sections,
            "books": all_books,
            "session_id": "", "next_offset": 0, "rank": null
        }));
    }
    let channels: Vec<Value> = tabs
        .iter()
        .map(|t| {
            json!({
                "tab_type": t.get("tab_type").cloned().unwrap_or(json!(0)),
                "title": t.get("title").cloned().unwrap_or(json!(""))
            })
        })
        .collect();
    let current = tabs
        .iter()
        .find(|t| t.get("tab_type").and_then(|v| v.as_u64()) == Some(tab_type))
        .or_else(|| tabs.first())
        .cloned()
        .unwrap_or(json!({}));

    let mut sections: Vec<Value> = Vec::new();
    let mut all_books: Vec<Value> = Vec::new();
    if let Some(cells) = current.get("cell_data").and_then(|c| c.as_array()) {
        for cell in cells {
            // Nested cells (e.g. 排行榜 with 推荐榜/完本榜/...) become separate sections.
            let mut emitted = false;
            if let Some(items) = cell.get("cell_data").and_then(|c| c.as_array()) {
                if !items.is_empty() {
                    for it in items {
                        let mut books: Vec<Value> = Vec::new();
                        extract_books(it, &mut books);
                        if books.is_empty() {
                            continue;
                        }
                        inline_covers(&mut books, "cover_url").await;
                        all_books.extend(books.iter().cloned());
                        sections.push(json!({
                            "title": it.get("cell_name").and_then(|s| s.as_str()).unwrap_or("推荐"),
                            "books": books
                        }));
                        emitted = true;
                    }
                }
            }
            if emitted {
                continue;
            }
            let mut books: Vec<Value> = Vec::new();
            extract_books(cell, &mut books);
            if books.is_empty() {
                continue;
            }
            inline_covers(&mut books, "cover_url").await;
            all_books.extend(books.iter().cloned());
            sections.push(json!({
                "title": cell.get("cell_name").and_then(|s| s.as_str()).unwrap_or("推荐"),
                "books": books
            }));
        }
    }

    Ok(json!({
        "channels": channels,
        "sections": sections,
        "books": all_books,
        "session_id": current.get("session_id").cloned().unwrap_or(Value::Null),
        "next_offset": current.get("next_offset").cloned().unwrap_or(json!(0)),
        "has_more": current.get("has_more").cloned().unwrap_or(json!(false)),
        "rank": null
    }))
}

async fn search(payload: Value) -> Result<Value, String> {
    let q = payload
        .get("q")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let offset = payload.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
    let count = payload.get("count").and_then(|v| v.as_u64()).unwrap_or(20);
    let search_id = payload
        .get("search_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if !q.is_empty() && std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
        if let Ok(mut v) = official_client::search_page(&q, offset, count, &search_id).await {
            if official_search_usable(&v) {
                let mut items = v
                    .get("items")
                    .and_then(|i| i.as_array())
                    .cloned()
                    .unwrap_or_default();
                inline_covers(&mut items, "cover_url").await;
                v["items"] = json!(items);
                v["source"] = json!("official");
                return Ok(v);
            }
        }
    }
    if !q.is_empty() && web_fallback_allowed() {
        if let Ok(v) = client::web_search(&q, offset, count).await {
            let items_len = v
                .get("items")
                .and_then(|i| i.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            if items_len > 0 {
                let mut out = v;
                let mut items = out
                    .get("items")
                    .and_then(|i| i.as_array())
                    .cloned()
                    .unwrap_or_default();
                inline_covers(&mut items, "cover_url").await;
                out["items"] = json!(items);
                out["source"] = json!("web");
                return Ok(out);
            }
        }
    }
    Ok(json!({ "items": [], "total": Value::Null, "has_more": false, "search_id": Value::Null, "source": "none" }))
}

async fn book_detail(payload: Value) -> Result<Value, String> {
    let book_id = payload
        .get("book_id")
        .or_else(|| payload.get("bookId"))
        .or_else(|| payload.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    // Route B: official detail (exact metadata).
    if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
        let off = official_client::fetch_detail(&book_id).await.ok();
        if let Some(mut detail) = off.filter(official_detail_usable) {
            let mut chapters: Vec<Value> = Vec::new();
            if let Ok(v) = official_client::fetch_directory(&book_id).await {
                if official_dir_usable(&v) {
                    chapters = v
                        .get("chapters")
                        .and_then(|c| c.as_array())
                        .cloned()
                        .unwrap_or_default();
                }
            }
            if chapters.is_empty() && web_fallback_allowed() {
                chapters = client::web_directory(&book_id)
                    .await
                    .ok()
                    .and_then(|d| d.get("chapters").cloned())
                    .and_then(|c| c.as_array().cloned())
                    .unwrap_or_default();
            }
            detail["source"] = json!("official");
            detail["chapters"] = json!(chapters);
            return Ok(detail);
        }
    }

    if !web_fallback_allowed() {
        return Err("官方详情不可用（已禁用 Web 兜底）".into());
    }
    let info = client::page_info(&book_id).await.ok();
    let dir = client::web_directory(&book_id).await.ok();
    if let Some(info) = info {
        let chapters: Vec<Value> = dir
            .as_ref()
            .and_then(|d| d.get("chapters"))
            .and_then(|c| c.as_array())
            .cloned()
            .unwrap_or_default();
        let mut cover_url = info.get("cover_url").cloned().unwrap_or(Value::Null);
        if let Some(url) = cover_url.as_str().map(String::from) {
            if let Some(uri) = cover_to_data_uri(&url).await {
                cover_url = Value::String(uri);
            }
        }
        return Ok(json!({
            "source": "web",
            "book_id": book_id,
            "book_name": info.get("book_name").cloned().unwrap_or(Value::Null),
            "author": info.get("author").cloned().unwrap_or(Value::Null),
            "cover_url": cover_url,
            "description": info.get("description").cloned().unwrap_or(Value::Null),
            "abstract": info.get("description").cloned().unwrap_or(Value::Null),
            "word_count": info.get("word_count").cloned().unwrap_or(Value::Null),
            "chapter_count": chapters.len(),
            "status": info.get("status").cloned().unwrap_or(Value::Null),
            "category": info.get("category").cloned().unwrap_or(Value::Null),
            "last_chapter_title": chapters.last().and_then(|c| c.get("title")).cloned().unwrap_or(Value::Null),
            "chapters": chapters,
            "raw": {}
        }));
    }
    Err("书籍详情获取失败（web 页面不可用）".into())
}

async fn chapters(payload: Value) -> Result<Value, String> {
    let book_id = payload
        .get("book_id")
        .or_else(|| payload.get("bookId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
        let off = official_client::fetch_directory(&book_id).await.ok();
        if let Some(mut v) = off.filter(official_dir_usable) {
            v["source"] = json!("official");
            return Ok(v);
        }
    }
    if !web_fallback_allowed() {
        return Err("目录获取失败（官方不可用且已禁用 Web 兜底）".into());
    }
    match client::web_directory(&book_id).await {
        Ok(mut v) => {
            v["source"] = json!("web");
            Ok(v)
        }
        Err(e) => Err(format!("目录获取失败（web）: {}", e)),
    }
}

fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut tag = String::new();
    for ch in html.chars() {
        if in_tag {
            if ch == '>' {
                let name = tag
                    .trim_start_matches('/')
                    .split_whitespace()
                    .next()
                    .unwrap_or("");
                if tag.starts_with('/')
                    && matches!(name, "p" | "div" | "h1" | "h2" | "h3" | "blockquote" | "li")
                {
                    out.push('\n');
                } else if name == "br" {
                    out.push('\n');
                }
                in_tag = false;
                tag.clear();
            } else {
                tag.push(ch);
            }
        } else if ch == '<' {
            in_tag = true;
            tag.clear();
        } else {
            out.push(ch);
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&ldquo;", "\u{201c}")
        .replace("&rdquo;", "\u{201d}");
    let mut result = String::with_capacity(decoded.len());
    for line in decoded.lines() {
        let t = line.trim();
        if !t.is_empty() {
            result.push_str(t);
            result.push('\n');
        }
    }
    result
}

async fn chapter_content(payload: Value) -> Result<Value, String> {
    let book_id = payload
        .get("book_id")
        .or_else(|| payload.get("bookId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let chapter_id = payload
        .get("chapter_id")
        .or_else(|| payload.get("chapterId"))
        .or_else(|| payload.get("item_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if book_id.is_empty() || chapter_id.is_empty() {
        return Err("缺少 book_id 或 chapter_id".into());
    }

    // Route B: official API (exact text via registerkey + batch_full).
    if std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0") {
        if let Ok((title, text)) = official_client::fetch_chapter(&book_id, &chapter_id).await {
            if official_content_usable(&text) {
                return Ok(json!({
                    "chapter_id": chapter_id,
                    "book_id": book_id,
                    "title": if title.is_empty() { Value::Null } else { json!(title) },
                    "content": text,
                    "obfuscated": false,
                    "source": "official",
                    "raw": {}
                }));
            }
        }
    }

    // Route A (pure Rust): web reader page.
    if !web_fallback_allowed() {
        return Err("正文获取失败（官方不可用且已禁用 Web 兜底）".into());
    }
    let web = client::chapter_html(&chapter_id).await;
    if let Ok(w) = &web {
        let content = w.get("content").and_then(|c| c.as_str()).unwrap_or("");
        if !content.trim().is_empty() {
            return Ok(json!({
                "chapter_id": chapter_id,
                "book_id": book_id,
                "title": w.get("title").cloned().unwrap_or(Value::Null),
                "content": content,
                "obfuscated": w.get("obfuscated").cloned().unwrap_or(json!(false)),
                "source": "web",
                "raw": w,
            }));
        }
    }

    Err("正文获取失败（web 页面不可用或内容为空）".into())
}

fn sanitize_filename(name: &str) -> String {
    let mut s: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    s = s.trim().to_string();
    if s.is_empty() {
        "未命名".into()
    } else {
        s
    }
}

async fn create_download(app: AppHandle, payload: Value) -> Result<Value, String> {
    let book_id = payload
        .get("book_id")
        .or_else(|| payload.get("bookId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if book_id.is_empty() {
        return Err("缺少 book_id".into());
    }
    let book_name = payload
        .get("book_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let author = payload
        .get("author")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let save_dir = payload
        .get("save_dir")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let save_dir = if save_dir.is_empty() {
        default_save_dir()
    } else {
        save_dir
    };
    let file_format = payload
        .get("file_format")
        .and_then(|v| v.as_str())
        .unwrap_or("txt")
        .to_string();
    let output_filename = payload
        .get("output_filename")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let id = format!("job-{}", JOB_SEQ.fetch_add(1, Ordering::SeqCst));
    let now = now_ms();
    let job = Job {
        id: id.clone(),
        kind: "download".into(),
        book_id: book_id.clone(),
        book_name: book_name.clone(),
        author: author.clone(),
        status: "queued".into(),
        progress: 0.0,
        progress_done: 0,
        progress_total: 0,
        progress_groups: 0,
        progress_groups_done: 0,
        total_chapters: 0,
        file_format: file_format.clone(),
        save_dir: save_dir.clone(),
        output_path: String::new(),
        error: String::new(),
        message: "任务已创建".into(),
        warning: String::new(),
        created_at: now,
        updated_at: now,
        cached_chapters: 0,
        missing_chapters: 0,
        bookshelf: false,
        parent_id: String::new(),
        result: String::new(),
    };
    {
        let state = app.state::<AppState>();
        state.jobs.lock().unwrap().push(job.clone());
    }
    emit_jobs(&app);

    let app2 = app.clone();
    let job_id = id.clone();
    let format = file_format.clone();
    tauri::async_runtime::spawn(async move {
        run_download(
            app2,
            job_id,
            book_id,
            book_name,
            author,
            save_dir,
            output_filename,
            format,
        )
        .await;
    });

    Ok(serde_json::to_value(job).unwrap())
}

async fn run_download(
    app: AppHandle,
    job_id: String,
    book_id: String,
    book_name: String,
    author: String,
    save_dir: String,
    output_filename: String,
    file_format: String,
) {
    update_job(&app, &job_id, |j| {
        j.status = "running".into();
        j.message = "正在获取目录".into();
    });

    let official_on = std::env::var("FQ_OFFICIAL").ok().as_deref() != Some("0");
    let mut list: Vec<Value> = Vec::new();
    if official_on {
        if let Ok(v) = official_client::fetch_directory(&book_id).await {
            if official_dir_usable(&v) {
                if let Some(arr) = v.get("chapters").and_then(|c| c.as_array()) {
                    list = arr.clone();
                }
            }
        }
    }
    if list.is_empty() && web_fallback_allowed() {
        if let Ok(v) = client::web_directory(&book_id).await {
            if let Some(arr) = v.get("chapters").and_then(|c| c.as_array()) {
                list = arr.clone();
            }
        }
    }
    if list.is_empty() {
        update_job(&app, &job_id, |j| {
            j.status = "error".into();
            j.error = "目录获取失败（官方/网页均不可用）".into();
            j.message = "目录获取失败".into();
        });
        return;
    }
    if list.is_empty() {
        update_job(&app, &job_id, |j| {
            j.status = "error".into();
            j.error = "目录为空".into();
        });
        return;
    }

    let total = list.len();

    let groups = (total + 29) / 30;
    update_job(&app, &job_id, |j| {
        j.total_chapters = total as u64;
        j.progress_total = total as u64;
        j.progress_groups = groups as u64;
        j.message = format!("正在下载 0/{} 章", total);
    });

    let mut text = format!("{}\n", book_name.trim());
    if !author.trim().is_empty() {
        text.push_str(&format!("作者：{}\n", author.trim()));
    }
    text.push('\n');
    let mut pairs: Vec<(String, String)> = Vec::new();

    let mut done: usize = 0;
    let mut warnings: Vec<String> = Vec::new();

    for (gi, chunk) in list.chunks(30).enumerate() {
        let ids: Vec<String> = chunk
            .iter()
            .filter_map(|c| c.get("item_id").and_then(|v| v.as_str()).map(String::from))
            .collect();
        if ids.is_empty() {
            done += chunk.len();
            continue;
        }

        let mut got: std::collections::HashMap<String, (String, String)> =
            std::collections::HashMap::new();

        // Route B: official batch_full, up to 30 chapters per request.
        if official_on {
            match official_client::fetch_chapters(&book_id, &ids).await {
                Ok(rows) => {
                    let hit = rows.iter().filter(|(_, _, t)| !t.trim().is_empty()).count();
                    eprintln!("[download] official batch hit {}/{}", hit, ids.len());
                    for (id, title, text) in rows {
                        if !text.trim().is_empty() {
                            got.insert(id, (title, text));
                        }
                    }
                }
                Err(e) => warnings.push(format!("官方批量取章失败（回退网页）: {}", e)),
            }
        }

        // Route A: web reader for chapters the official batch did not return.
        let missing: Vec<String> = ids
            .iter()
            .filter(|id| !got.contains_key(*id))
            .cloned()
            .collect();
        for mb in missing.chunks(4) {
            if !web_fallback_allowed() {
                break;
            }
            let mut set = tokio::task::JoinSet::new();
            for id in mb {
                let idc = id.clone();
                set.spawn(async move {
                    let r = client::chapter_html(&idc).await;
                    (idc, r)
                });
            }
            while let Some(joined) = set.join_next().await {
                if let Ok((id, Ok(v))) = joined {
                    let title = v.get("title").and_then(|t| t.as_str()).unwrap_or("").trim().to_string();
                    let content = v.get("content").and_then(|c| c.as_str()).unwrap_or("").trim().to_string();
                    if !content.is_empty() {
                        got.insert(id, (title, content));
                    }
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        }

        for c in chunk {
            if let Some(id) = c.get("item_id").and_then(|v| v.as_str()) {
                match got.get(id) {
                    Some((title, content)) => {
                        let title = if title.trim().is_empty() {
                            c.get("title")
                                .and_then(|t| t.as_str())
                                .unwrap_or("")
                                .trim()
                                .to_string()
                        } else {
                            title.clone()
                        };
                        let body_text = content
                            .strip_prefix(title.as_str())
                            .map(|s| s.trim_start())
                            .unwrap_or(content.as_str());
                        text.push_str(&format!("{}\n\n{}\n\n", title, body_text));
                        pairs.push((title.clone(), body_text.to_string()));
                    }
                    None => warnings.push(format!("章节 {} 缺失", id)),
                }
            }
        }

        done = (done + chunk.len()).min(total);
        let progress = done as f64 / total as f64;
        let gdone = (gi + 1) as u64;
        update_job(&app, &job_id, |j| {
            j.progress = progress;
            j.progress_done = done as u64;
            j.progress_groups_done = gdone;
            j.message = format!("正在下载 {}/{} 章", done, total);
        });

        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }

    let dir = std::path::PathBuf::from(&save_dir);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        update_job(&app, &job_id, |j| {
            j.status = "error".into();
            j.error = format!("无法创建目录: {}", e);
        });
        return;
    }
    let base = if output_filename.trim().is_empty() {
        if author.trim().is_empty() {
            book_name.trim().to_string()
        } else {
            format!("{} - {}", book_name.trim(), author.trim())
        }
    } else {
        output_filename.trim().to_string()
    };
    let base = if let Some(stripped) = base.strip_suffix(".txt") {
        stripped.to_string()
    } else if let Some(stripped) = base.strip_suffix(".epub") {
        stripped.to_string()
    } else {
        base
    };
    let is_epub = file_format == "epub";
    let path = dir.join(format!(
        "{}.{}",
        sanitize_filename(&base),
        if is_epub { "epub" } else { "txt" }
    ));
    let write_result = if is_epub {
        epub::build_epub(&path, &book_name, &author, &pairs).map_err(|e| e.to_string())
    } else {
        std::fs::write(&path, &text).map_err(|e| e.to_string())
    };
    match write_result {
        Ok(_) => {
            let warning = warnings.join("; ");
            update_job(&app, &job_id, |j| {
                j.status = "done".into();
                j.progress = 1.0;
                j.progress_done = total as u64;
                j.output_path = path.to_string_lossy().to_string();
                j.message = "下载完成".into();
                j.warning = warning.clone();
                j.result = "completed".into();
            });
            let st = app.state::<AppState>();
            let mut s = st.store.lock().unwrap();
            s.history.insert(
                0,
                json!({
                    "record_id": format!("rec-{}", now_ms()),
                    "book_id": book_id,
                    "book_name": book_name,
                    "author": author,
                    "file_format": file_format,
                    "save_path": path.to_string_lossy(),
                    "source": "download",
                    "status": "done",
                    "message": "",
                    "file_exists": true,
                    "download_time": now_ms(),
                    "added_at": now_ms()
                }),
            );
            let off_root = offline_cache_root();
            if std::path::Path::new(&save_dir).starts_with(&off_root) {
                let summary = build_offline_summary(
                    &book_id,
                    &book_name,
                    &author,
                    total as u64,
                    total as u64,
                    true,
                    Some(path.to_string_lossy().to_string()),
                );
                match s.offline_books.as_object_mut() {
                    Some(m) => {
                        m.insert(book_id.clone(), summary);
                    }
                    None => {
                        let mut m = serde_json::Map::new();
                        m.insert(book_id.clone(), summary);
                        s.offline_books = Value::Object(m);
                    }
                }
            }
            s.save();
        }
        Err(e) => {
            update_job(&app, &job_id, |j| {
                j.status = "error".into();
                j.error = format!("写入文件失败: {}", e);
            });
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            set_save_dir_from_app(app.handle());
            Ok(())
        })
        .manage(AppState {
            jobs: Mutex::new(Vec::new()),
            store: Mutex::new(Store::load()),
        })
        .invoke_handler(tauri::generate_handler![
            dispatch,
            haptic_tick,
            boss_key_get,
            boss_key_tray_labels
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|_, _| {});
}

#[cfg(test)]
mod live_e2e {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_discover_categories() {
        let v = discover(json!({ "kind": "categories" })).await.expect("categories");
        let groups = v.get("groups").and_then(|g| g.as_array()).cloned().unwrap_or_default();
        let items = groups
            .first()
            .and_then(|g| g.get("items"))
            .and_then(|i| i.as_array())
            .map(|a| a.len())
            .unwrap_or(0);
        println!("groups={} first_items={}", groups.len(), items);
        assert!(!groups.is_empty() && items > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_discover_refresh_more() {
        let first_id = |v: &Value| {
            v.get("books")
                .and_then(|b| b.as_array())
                .and_then(|a| a.first())
                .and_then(|b| b.get("book_id"))
                .map(|x| x.to_string())
                .unwrap_or_default()
        };
        let normal = discover(json!({"kind":"home","tab_type":2,"offset":0,"refresh":false})).await.expect("home");
        let refresh = discover(json!({"kind":"home","tab_type":2,"offset":0,"refresh":true})).await.expect("refresh");
        let more = discover(json!({"kind":"home","tab_type":2,"offset":2,"refresh":false})).await.expect("more");
        println!("normal n={} first={} next={:?}", normal.get("books").and_then(|b| b.as_array()).map(|a| a.len()).unwrap_or(0), first_id(&normal), normal.get("next_offset"));
        println!("refresh n={} first={}", refresh.get("books").and_then(|b| b.as_array()).map(|a| a.len()).unwrap_or(0), first_id(&refresh));
        println!("more n={} first={} next={:?}", more.get("books").and_then(|b| b.as_array()).map(|a| a.len()).unwrap_or(0), first_id(&more), more.get("next_offset"));
        assert!(normal.get("books").and_then(|b| b.as_array()).map(|a| !a.is_empty()).unwrap_or(false));
        assert!(refresh.get("books").and_then(|b| b.as_array()).map(|a| !a.is_empty()).unwrap_or(false));
        assert!(more.get("books").and_then(|b| b.as_array()).map(|a| !a.is_empty()).unwrap_or(false));
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_directory_probe() {
        let book = "6707112755507235848";
        let (status, v) = official_client::official_get(&format!(
            "/reading/bookapi/directory/all_items/v?book_id={}", book
        ))
        .await
        .expect("all_items");
        let d = v.get("data").cloned().unwrap_or(json!({}));
        println!("status={} code={:?}", status, v.get("code"));
        let arr_len = |x: Option<&Value>| x.and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0);
        println!(
            "item_list={} item_data_list={} additional={}",
            arr_len(d.get("item_list")),
            arr_len(d.get("item_data_list")),
            arr_len(d.get("additional_item_data_list"))
        );
        if let Some(items) = d.get("item_data_list").and_then(|a| a.as_array()) {
            if let Some(first) = items.first() {
                println!("item_keys={:?}", first.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                println!("item_first={}", serde_json::to_string(first).unwrap_or_default().chars().take(420).collect::<String>());
            }
        }
        if let Some(cat) = d.get("catalog_data") {
            match cat {
                Value::Array(a) => println!("catalog_data array len={}", a.len()),
                Value::Object(m) => {
                    println!("catalog_data keys={:?}", m.keys().cloned().collect::<Vec<_>>());
                    for (k, vv) in m {
                        if let Some(a) = vv.as_array() {
                            println!("  {} len={} first_keys={:?}", k, a.len(), a.first().and_then(|x| x.as_object()).map(|o| o.keys().cloned().collect::<Vec<_>>()));
                            if let Some(first) = a.first() {
                                println!("  {} first={}", k, serde_json::to_string(first).unwrap_or_default().chars().take(260).collect::<String>());
                            }
                        }
                    }
                }
                _ => println!("catalog_data other"),
            }
        }
        if let Some(bi) = d.get("book_info") {
            println!("book_info keys={:?}", bi.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
        }
        if let Ok(w) = client::web_directory(book).await {
            let chs = w.get("chapters").and_then(|c| c.as_array()).cloned().unwrap_or_default();
            println!("web chapters={} first_id={:?} first_title={:?}", chs.len(),
                chs.first().and_then(|c| c.get("item_id")), chs.first().and_then(|c| c.get("title")));
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_detail() {
        let v = official_client::fetch_detail("6707112755507235848").await.expect("detail");
        println!(
            "detail name={:?} author={:?} chapters={:?} words={:?} status={:?}",
            v.get("book_name"), v.get("author"), v.get("chapter_count"), v.get("word_count"), v.get("status")
        );
        assert!(v.get("book_name").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false));
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_probe() {
        for path in [
            "/reading/bookapi/directory/all_items/v?book_id=6707112755507235848",
            "/reading/bookapi/directory/all_infos/v/?book_id=6707112755507235848",
            "/reading/bookapi/detail/v/?book_id=6707112755507235848",
            "/reading/bookapi/search/page/v/?query=%E6%96%97%E7%BD%97&tab_type=0&offset=0&count=10",
        ] {
            match official_client::official_get(path).await {
                Ok((status, v)) => {
                    let d = v.get("data").cloned().unwrap_or(json!({}));
                    let keys: Vec<String> = d.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
                    println!("OK {} status={} code={:?} data_keys={:?}", path, status, v.get("code"), keys);
                    if path.contains("all_items") {
                        let items = d.get("item_list").or_else(|| d.get("item_data_list")).and_then(|x| x.as_array()).cloned().unwrap_or_default();
                        println!("items={} first_keys={:?}", items.len(), items.first().and_then(|i| i.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        if let Some(b) = items.first() { println!("first={}", serde_json::to_string(b).unwrap_or_default().chars().take(300).collect::<String>()); }
                    }
                    if path.contains("search/page") {
                        let lists = d.get("search_data").or_else(|| d.get("book_data")).or_else(|| d.get("item_data_list"));
                        println!("search lists present={}", lists.is_some());
                        println!("search data={}", serde_json::to_string(&d).unwrap_or_default().chars().take(400).collect::<String>());
                    }
                }
                Err(e) => println!("ERR {} -> {}", path, e),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_chapter() {
        let (title, text) = official_client::fetch_chapter(
            "6707112755507235848",
            "6707197312789119502",
        )
        .await
        .expect("official chapter");
        println!("official title={:?} len={} head={}", title, text.len(), text.chars().take(40).collect::<String>());
        assert!(text.len() > 100);
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_batch_chapters() {
        let dir = official_client::fetch_directory("6707112755507235848")
            .await
            .expect("directory");
        let ids: Vec<String> = dir
            .get("chapters")
            .and_then(|c| c.as_array())
            .map(|a| {
                a.iter()
                    .take(2)
                    .filter_map(|c| c.get("item_id").and_then(|v| v.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        assert_eq!(ids.len(), 2, "need 2 chapters for batch test");
        let rows = official_client::fetch_chapters("6707112755507235848", &ids)
            .await
            .expect("official batch");
        println!(
            "batch rows={} ids={:?} lens={:?}",
            rows.len(),
            ids,
            rows.iter().map(|(_, t, x)| (t.clone(), x.len())).collect::<Vec<_>>()
        );
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|(_, _, t)| t.len() > 100));
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_search_pages() {
        let p1 = official_client::search_page("斗罗", 0, 10, "")
            .await
            .expect("search page 1");
        let items1 = p1.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default();
        let next = p1.get("next_offset").and_then(|v| v.as_u64()).unwrap_or(10);
        let sid = p1.get("search_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        assert!(items1.len() >= 10, "page1 items={}", items1.len());
        let first1 = items1[0].get("book_id").and_then(|v| v.as_str()).unwrap_or("");
        println!(
            "page1 n={} first={:?} {:?} next={} sid={}",
            items1.len(),
            first1,
            items1[0].get("book_name"),
            next,
            sid
        );

        let p2 = official_client::search_page("斗罗", next, 10, &sid)
            .await
            .expect("search page 2");
        let items2 = p2.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default();
        assert!(!items2.is_empty(), "page2 empty");
        let ids1: std::collections::HashSet<String> = items1
            .iter()
            .filter_map(|b| b.get("book_id").and_then(|v| v.as_str()).map(String::from))
            .collect();
        let dup = items2
            .iter()
            .filter(|b| {
                b.get("book_id")
                    .and_then(|v| v.as_str())
                    .map(|id| ids1.contains(id))
                    .unwrap_or(false)
            })
            .count();
        println!(
            "page2 n={} first={:?} next={:?} dup_with_page1={}",
            items2.len(),
            items2[0].get("book_id"),
            p2.get("next_offset"),
            dup
        );
        assert_eq!(dup, 0, "page2 duplicates page1");
    }

    #[tokio::test]
    #[ignore]
    async fn live_discover_v2() {
        let home = discover(json!({"kind":"home","tab_type":2,"offset":0,"refresh":false}))
            .await
            .expect("home");
        let rank = home.get("rank").cloned().unwrap_or(json!({}));
        let algos = rank.get("algos").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        let cats = rank.get("categories").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        let rbooks = rank.get("books").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        let sections = home.get("sections").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        let feed = home.get("books").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        println!(
            "algos={} cats={} rank_books={} sections={} feed={}",
            algos.len(), cats.len(), rbooks.len(), sections.len(), feed.len()
        );
        if let Some(b) = rbooks.first() {
            println!("rank0={:?} read={:?} status={:?}", b.get("book_name"), b.get("read_count"), b.get("status"));
        }
        assert!(algos.len() >= 7);
        assert!(!rbooks.is_empty());
        assert!(!sections.is_empty());
        let cell = rank.get("cell_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let page = discover(json!({"kind":"rank","cell_id":cell,"algo":100,"sub_info_id":0,"offset":0}))
            .await
            .expect("rank");
        let pb = page.get("books").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        println!("rank page books={} first={:?}", pb.len(), pb.first().and_then(|b| b.get("book_name")));
        assert!(!pb.is_empty());
        let hot = discover(json!({"kind":"hot"})).await.expect("hot");
        let hw = hot.get("hot").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        println!("hot words={}", hw.len());
        assert!(!hw.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn live_discover_bookmall() {
        let v = discover(json!({ "kind": "home", "tab_type": 2 }))
            .await
            .expect("home");
        let sections = v.get("sections").and_then(|s| s.as_array()).cloned().unwrap_or_default();
        println!("sections={}", sections.len());
        for sec in sections.iter().take(4) {
            let title = sec.get("title").and_then(|t| t.as_str()).unwrap_or("");
            let books = sec.get("books").and_then(|b| b.as_array()).cloned().unwrap_or_default();
            let first = books.first().cloned().unwrap_or(json!({}));
            println!(
                "  [{}] n={} first={:?} read={:?} score={:?}",
                title,
                books.len(),
                first.get("book_name"),
                first.get("read_count"),
                first.get("score")
            );
        }
        assert!(!sections.is_empty());
        assert!(sections
            .iter()
            .any(|s| s.get("books").and_then(|b| b.as_array()).map(|a| !a.is_empty()).unwrap_or(false)));
    }

    #[tokio::test]
    #[ignore]
    async fn live_discover_home() {
        let v = discover(json!({ "kind": "home" })).await.expect("home");
        let sections = v.get("sections").and_then(|s| s.as_array()).cloned().unwrap_or_default();
        println!("sections={}", sections.len());
        assert!(!sections.is_empty());
    }

    #[test]
    fn official_fallback_contract() {
        // Empty/failed official results must select the Web path (injected, no network).
        assert!(!official_dir_usable(&json!({"total": 0, "chapters": []})));
        assert!(official_dir_usable(&json!({"total": 1, "chapters": [{}]})));
        assert!(!official_detail_usable(&json!({"book_name": ""})));
        assert!(official_detail_usable(&json!({"book_name": "某书"})));
        assert!(!official_content_usable("   
"));
        assert!(official_content_usable("正文"));
        let pick = |o: Option<Value>, f: fn(&Value) -> bool| o.filter(f);
        assert!(pick(None, official_dir_usable).is_none());
        assert!(pick(Some(json!({"total": 0})), official_dir_usable).is_none());
        assert!(pick(Some(json!({"total": 2})), official_dir_usable).is_some());
    }

    #[test]
    fn official_search_fallback_contract() {
        // Official search failure/empty (injected, no network) must select Web.
        assert!(!official_search_usable(&json!({})));
        assert!(!official_search_usable(&json!({"items": []})));
        assert!(official_search_usable(&json!({"items": [{"book_id": "1"}]})));
        let failed: Option<Value> = None;
        assert!(failed.filter(official_search_usable).is_none());
        let empty = Some(json!({"items": [], "next_offset": 10, "search_id": null}));
        assert!(empty.filter(official_search_usable).is_none());
    }

    #[test]
    fn official_category_contract() {
        // Injected official `down_category` entries → grouped like the app.
        let cats = json!([
            {"id": 1, "name": "都市", "dim": "1048576"},
            {"id": "7", "name": "玄幻", "dim": "1048576"},
            {"id": 19, "name": "系统", "dim": "2097152"},
            {"id": 30, "name": "", "dim": "1048576"},
            {"name": "无 id", "dim": "1048576"}
        ]);
        let groups = group_categories(cats.as_array().unwrap());
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0]["name"], json!("分类"));
        assert_eq!(groups[0]["items"].as_array().map(|a| a.len()), Some(2));
        assert_eq!(groups[1]["name"], json!("标签"));
        assert!(group_categories(&[]).is_empty());
    }

    #[test]
    fn web_fallback_switch_contract() {
        assert!(web_fallback_enabled(None));
        assert!(web_fallback_enabled(Some("0")));
        assert!(!web_fallback_enabled(Some("1")));
    }

    #[test]
    fn author_search_filter_contract() {
        let items = json!([
            {"book_id": "1", "author": "唐家三少"},
            {"book_id": "2", "author": "某某"},
            {"book_id": "3", "author": "唐家三少 · 其他"}
        ]);
        let hit = filter_author_items(items.as_array().unwrap(), "唐家三少");
        assert_eq!(hit.len(), 2);
        assert_eq!(hit[0]["book_id"], json!("1"));
        assert!(filter_author_items(items.as_array().unwrap(), "不存在").is_empty());
    }

    #[test]
    fn ai_search_payload_contract() {
        let items = json!([
            {"book_id": "1", "book_name": "书一", "author": "作者甲", "cover_url": null},
            {"book_id": "2", "book_name": "书二", "author": "作者乙"}
        ]);
        let books = ai_search_books(items.as_array().unwrap());
        assert_eq!(books.len(), 2);
        assert_eq!(books[0]["book_id"], json!("1"));
        assert_eq!(books[0]["book_name"], json!("书一"));
        assert_eq!(books[0]["author"], json!("作者甲"));
        assert!(books[0].get("cover_url").is_none());
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_book_comments() {
        let v = official_client::fetch_book_comments("6707112755507235848", 0, 5)
            .await
            .expect("book comments");
        let items = v.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default();
        println!(
            "comments n={} total={:?} score={:?} cursor={:?} first={:?}",
            items.len(),
            v.get("total"),
            v.get("book_score"),
            v.get("cursor"),
            items.first().and_then(|c| c.get("text")).and_then(|t| t.as_str()).map(|s| s.chars().take(30).collect::<String>())
        );
        assert!(!items.is_empty());
        assert!(v.get("total").and_then(|t| t.as_u64()).unwrap_or(0) > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_official_categories() {
        let v = official_client::fetch_categories().await.expect("categories");
        let cats = v.get("categories").and_then(|c| c.as_array()).cloned().unwrap_or_default();
        println!("categories={} first={:?}", cats.len(), cats.first());
        assert!(cats.len() > 100);
        let first_id = cats[0].get("id").and_then(|x| x.as_str()).unwrap_or("");
        let page = official_client::fetch_category_books(first_id, 0, 20)
            .await
            .expect("landing");
        let books = page.get("books").and_then(|b| b.as_array()).cloned().unwrap_or_default();
        println!(
            "landing cid={} n={} next={:?} has_more={:?} first={:?}",
            first_id,
            books.len(),
            page.get("next_offset"),
            page.get("has_more"),
            books.first()
        );
        assert!(!books.is_empty());
    }

    #[test]
    fn epub_build_smoke() {
        let p = std::env::temp_dir().join("fanqie_smoke.epub");
        let pairs = vec![("第一章".to_string(), "这是一段测试正文。".to_string())];
        crate::epub::build_epub(&p, "测试书", "测试作者", &pairs).expect("epub build");
        let len = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        println!("epub bytes={}", len);
        assert!(len > 100);
        let _ = std::fs::remove_file(&p);
    }
}

#[cfg(test)]
mod media_stub_tests {
    use super::*;

    #[test]
    fn normalize_download_payload_maps_ids() {
        let p = normalize_media_download_payload(json!({"comic_id":"123","title":"x"}));
        assert_eq!(p["book_id"], json!("123"));
        let p2 = normalize_media_download_payload(json!({"book_id":"9","drama_id":"8"}));
        assert_eq!(p2["book_id"], json!("9"));
        let p3 = normalize_media_download_payload(json!({"drama_id":"8"}));
        assert_eq!(p3["book_id"], json!("8"));
    }

    #[test]
    fn unsupported_official_message() {
        let e = unsupported_official("短剧弹幕");
        assert!(e.contains("unsupported"));
        assert!(e.contains("短剧弹幕"));
    }
}

#[cfg(test)]
mod command_coverage_tests {
    #[tokio::test]
    #[ignore]
    async fn live_comic_download_formats() {
        let dir = std::env::temp_dir().join("fq_comic_dl_test");
        let _ = std::fs::remove_dir_all(&dir);
        for fmt in ["images", "cbz", "pdf"] {
            let payload = serde_json::json!({
                "comic_id": "7350116188430552126",
                "chapter_id": "7350117066260614185",
                "save_dir": dir.to_string_lossy(),
                "overwrite_existing": true,
                "format": fmt
            });
            let r = super::comic_download_action(payload).await.unwrap();
            let path = r["output_path"].as_str().unwrap_or("").to_string();
            let (ok, size, head) = if fmt == "images" {
                let f = std::path::Path::new(&path).join("0001.jpg");
                let m = std::fs::metadata(&f).map(|m| m.len()).unwrap_or(0);
                (f.exists(), m, String::new())
            } else {
                let m = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let head = std::fs::read(&path).map(|b| String::from_utf8_lossy(&b[..4.min(b.len())]).to_string()).unwrap_or_default();
                (std::path::Path::new(&path).exists(), m, head)
            };
            println!("comic_dl fmt={fmt} path={path} size={size} head={head}");
            assert!(ok, "输出不存在: {path}");
            assert!(size > 1000, "输出过小: {size}");
            if fmt == "pdf" { assert_eq!(head, "%PDF"); }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_offline_audio_and_fonts() {
        use base64::Engine as _;
        let payload = serde_json::json!({
            "book_id": "6707112755507235848",
            "item_id": "6707197312789119502",
            "tone_id": "4",
            "book_title": "我居然是超级富二代",
            "save_name": "_test_offline",
            "chapter_title_in_name": true,
            "chapter_title": "第一章",
            "index": 1,
            "total": 1
        });
        let r = super::audio_save_chapter_action(&payload).await.unwrap();
        let path = r["output_path"].as_str().unwrap_or("").to_string();
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        println!("OFFLINE_AUDIO save path={path} size={size} cached={:?} timeline={:?}",
            r["cached"], r["timeline_fetched"]);
        assert!(path.ends_with(".m4a") && size > 100_000);
        assert_eq!(r["timeline_fetched"], serde_json::json!(true));
        assert!(std::path::Path::new(&path).with_extension("timeline.json").exists());
        let r2 = super::audio_save_chapter_action(&payload).await.unwrap();
        assert_eq!(r2["cached"], serde_json::json!(true));
        let n = super::count_offline_audio(&payload);
        assert_eq!(n, 1);
        let del = super::remove_offline_audio(&serde_json::json!({
            "book_id": "6707112755507235848",
            "item_ids": ["6707197312789119502"]
        })).unwrap();
        println!("OFFLINE_AUDIO remove deleted={:?} missing={:?}", del["deleted"], del["missing"]);
        assert_eq!(del["deleted"], serde_json::json!(1));
        assert_eq!(super::count_offline_audio(&payload), 0);

        let font = super::import_local_font(&serde_json::json!({
            "filename": "测试字体.ttf",
            "data_base64": base64::engine::general_purpose::STANDARD.encode(b"hello-font")
        })).unwrap();
        let fid = font["font"]["id"].as_str().unwrap().to_string();
        println!("FONT import id={fid} fonts={:?}", font["fonts"]);
        assert!(super::list_local_fonts().iter().any(|f| f["id"] == serde_json::json!(fid)));
        let data = super::read_font_data(&serde_json::json!({"id": fid}), true).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data["data"].as_str().unwrap()).unwrap();
        assert_eq!(bytes, b"hello-font");
        let after = super::remove_local_font(&serde_json::json!({"id": fid})).unwrap();
        assert!(!after["fonts"].as_array().unwrap().iter().any(|f| f["id"] == serde_json::json!(fid)));
    }

    #[test]
    fn offline_status_helpers_contract() {
        let tmp = std::env::temp_dir().join("fq_offline_status_test");
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("sub")).unwrap();
        std::fs::write(tmp.join("001.txt"), b"a").unwrap();
        std::fs::write(tmp.join("sub/002.txt"), b"b").unwrap();
        assert_eq!(super::count_offline_files(&tmp), 2);
        let f = tmp.join("ep.mp4");
        std::fs::write(&f, b"x").unwrap();
        let manifest = serde_json::json!({"111": f.to_string_lossy(), "222": tmp.join("missing.mp4").to_string_lossy()});
        let ids = vec!["111".to_string(), "222".to_string(), "333".to_string()];
        let got = super::filter_downloaded_drama(&manifest, &ids);
        assert_eq!(got, vec!["111".to_string()]);
        let summary = super::build_offline_summary("42", "书名", "作者", 10, 4, false, None);
        assert_eq!(summary["cached_chapters"], serde_json::json!(4));
        assert_eq!(summary["complete"], serde_json::json!(false));
        assert!(summary["dir"].as_str().unwrap().contains("offline-books"));
    }

    #[test]
    fn drama_download_name_contract() {
        assert_eq!(super::drama_file_name(2, "再婚关系", "7709880717974440985"), "002_再婚关系.mp4");
        assert_eq!(super::drama_file_name(0, "", "x/y"), "001_x_y.mp4");
        assert_eq!(super::drama_file_name(1, "a/b", "9"), "001_a_b.mp4");
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_download_episode() {
        let dir = std::env::temp_dir().join("fq_drama_dl_test");
        let _ = std::fs::remove_dir_all(&dir);
        let payload = serde_json::json!({
            "drama_id": "7709878700820417598",
            "item_id": "7709880717974440985",
            "index": 1,
            "save_dir": dir.to_string_lossy(),
            "overwrite_existing": true
        });
        let r = super::drama_download_action(&payload).await.unwrap();
        let path = r["output_path"].as_str().unwrap_or("").to_string();
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        println!("DRAMA_DL path={path} size={size} codec={:?}", r["codec"]);
        assert!(path.ends_with(".mp4") && size > 1_000_000);
        let st = super::drama_offline_status(&serde_json::json!({"item_ids":["7709880717974440985"]})).unwrap();
        println!("DRAMA_DL status={:?}", st);
        assert_eq!(st["downloaded"], serde_json::json!(["7709880717974440985"]));
        let r2 = super::drama_download_action(&serde_json::json!({
            "drama_id": "7709878700820417598",
            "item_id": "7709880717974440985",
            "index": 1,
            "save_dir": dir.to_string_lossy(),
            "overwrite_existing": false
        })).await.unwrap();
        assert_eq!(r2["cached"], serde_json::json!(true));
        let probe = std::process::Command::new("ffprobe")
            .args(["-v","error","-show_entries","format=duration,size,format_name","-of","default=nw=1", &path])
            .output()
            .ok();
        let text = probe
            .as_ref()
            .map(|o| String::from_utf8_lossy(&o.stdout).replace('\n', " "))
            .unwrap_or_default();
        println!("DRAMA_DL ffprobe={text}");
        assert!(text.contains("duration="));
    }

    #[test]
    fn stream_slice_contract() {
        let data = vec![0u8, 1, 2, 3, 4, 5];
        let (b64, done) = super::slice_stream(Some(&data), 2, 3);
        use base64::Engine as _;
        let got = base64::engine::general_purpose::STANDARD.decode(b64).unwrap();
        assert_eq!(got, vec![2, 3, 4]);
        assert!(!done);
        let (_, done2) = super::slice_stream(Some(&data), 5, 10);
        assert!(done2);
        let (empty, done3) = super::slice_stream(None, 0, 10);
        assert!(empty.is_empty() && done3);
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_stream_roundtrip() {
        let open = super::drama_stream_open(&serde_json::json!({"item_id":"7709880717974440985"})).await.unwrap();
        let total = open["total"].as_u64().unwrap_or(0);
        println!("STREAM open codec={:?} total={}", open["codec"], total);
        assert!(total > 500_000);
        let rd = super::drama_stream_read(&serde_json::json!({
            "item_id":"7709880717974440985","from":0,"max":4096
        })).unwrap();
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD.decode(rd["data"].as_str().unwrap()).unwrap();
        println!("STREAM read len={} done={:?}", bytes.len(), rd["done"]);
        assert_eq!(bytes.len(), 4096);
        super::drama_stream_close(&serde_json::json!({"item_id":"7709880717974440985"})).unwrap();
    }

    #[test]
    fn audio_file_name_and_match_contract() {
        let n = super::audio_file_name(3, "第一章 起点", "6707197312789119502", true);
        assert!(n.starts_with("0003_"));
        assert!(n.ends_with("_6707197312789119502.m4a"));
        assert!(n.contains("第一章 起点"));
        let n2 = super::audio_file_name(0, "", "123", false);
        assert_eq!(n2, "0001_123.m4a");
        assert!(super::audio_name_matches(&n, "6707197312789119502"));
        assert!(!super::audio_name_matches(&n, "999"));
    }

    #[test]
    fn font_zip_extract_contract() {
        use std::io::Write as _;
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zw = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("readme.txt", opts).unwrap();
            zw.write_all(b"x").unwrap();
            zw.start_file("Font-Regular.ttf", opts).unwrap();
            zw.write_all(b"TTFDATA").unwrap();
            zw.finish().unwrap();
        }
        let z = buf.into_inner();
        assert_eq!(super::extract_font_payload(&z, "").unwrap(), b"TTFDATA");
        assert_eq!(super::extract_font_payload(&z, "Font-Regular.ttf").unwrap(), b"TTFDATA");
        assert_eq!(super::extract_font_payload(b"plain", "").unwrap(), b"plain");
    }

    #[test]
    fn local_font_file_parse_contract() {
        assert_eq!(super::parse_local_font_file("12_思源宋体.font"), Some(("12".into(), "思源宋体".into())));
        assert_eq!(super::parse_local_font_file("3_.font"), Some(("3".into(), "".into())));
        assert_eq!(super::parse_local_font_file("abc_x.font"), None);
        assert_eq!(super::parse_local_font_file("_x.font"), None);
    }

    #[test]
    fn cover_host_allowlist_blocks_ssrf() {
        assert!(super::cover_host_allowed("https://p3-reading-sign.fqnovelpic.com/a.heic?x=1"));
        assert!(super::cover_host_allowed("https://p6-novel.byteimg.com/x.png"));
        assert!(super::cover_host_allowed("https://p6-tt.bytecdn.cn/x.image"));
        assert!(!super::cover_host_allowed("http://127.0.0.1:8080/x"));
        assert!(!super::cover_host_allowed("https://evil.com/fqnovelpic.com/a.heic"));
        assert!(!super::cover_host_allowed("file:///etc/passwd"));
        assert!(!super::cover_host_allowed(""));
    }

    #[test]
    fn all_frontend_commands_have_handlers() {
        let src = include_str!("lib.rs");
        let cmds = [
            "client_log", "notify_download_failure", "set_task_description", "clear_task_description",
            "set_launcher_disguise", "set_reader_fullscreen", "set_screen_orientation",
            "set_system_bars_immersive", "open_app_settings", "get_mobile_status", "get_update_status",
            "recreate_save_dir", "reader_local_font_list", "reader_font_installed", "offline_book_cache",
            "drama_offline_status", "audio_offline_book_status", "media_report_progress",
            "media_cloud_progress", "set_book_synopsis", "comment_add_book", "comment_add_paragraph",
            "comment_delete", "comment_reply_add", "comment_action", "drama_comment_add",
            "comic_comment_add", "drama_danmaku_digg", "drama_episode_like", "official_bookshelf_add",
            "official_bookshelf_remove", "official_bookshelf_update", "official_bookshelf_move",
            "audio_offline_remove_book", "audio_save_chapter", "drama_decrypt", "reader_font_install",
            "reader_font_remove", "reader_local_font_import", "reader_local_font_remove",
            "drama_download", "comic_download", "drama_danmaku", "drama_stream", "audio_book",
        ];
        for c in cmds {
            assert!(src.contains(&format!("\"{}\"", c)), "missing handler arm: {}", c);
        }
    }
}

#[cfg(test)]
mod reading_history_tests {
    use super::*;

    #[test]
    fn book_progress_records_history_and_progress() {
        let mut s = Store::default();
        let payload = json!({
            "book_id": "b1",
            "chapter_id": "c1",
            "chapter_title": "第1章 开始",
            "chapter_index": 0,
            "read_progress": 0.42,
            "chapter_total": 10,
            "book_name": "测试书"
        });
        apply_bookshelf_progress(&mut s, &payload);
        assert_eq!(s.reading_history.len(), 1);
        let h = &s.reading_history[0];
        assert_eq!(h["kind"], "book");
        assert_eq!(h["book_name"], "测试书");
        assert_eq!(h["chapter_id"], "c1");
        assert_eq!(h["read_progress"], 0.42);
        assert_eq!(s.reading_progress["b1"]["chapter_id"], "c1");
        assert_eq!(s.reading_progress["b1"]["read_progress"], 0.42);

        let p2 = json!({
            "book_id": "b1",
            "chapter_id": "c2",
            "chapter_title": "第2章 继续",
            "chapter_index": 1,
            "read_progress": 0.1
        });
        apply_bookshelf_progress(&mut s, &p2);
        assert_eq!(s.reading_history.len(), 1);
        assert_eq!(s.reading_history[0]["chapter_id"], "c2");
        assert_eq!(s.reading_history[0]["book_name"], "测试书");
        assert_eq!(s.reading_progress["b1"]["chapter_index"], 1);

        let p3 = json!({
            "book_id": "b2",
            "chapter_id": "c9",
            "record_history": false
        });
        apply_bookshelf_progress(&mut s, &p3);
        assert_eq!(s.reading_history.len(), 1);
        assert_eq!(s.reading_progress["b2"]["chapter_id"], "c9");
    }

    #[test]
    fn explicit_record_normalizes_and_remove_works() {
        let mut s = Store::default();
        record_reading_history(&mut s, &json!({
            "kind": "drama",
            "book_id": "d1",
            "title": "某短剧",
            "chapter_id": "e1",
            "chapter_title": "第1集"
        }));
        assert_eq!(s.reading_history[0]["book_name"], "某短剧");
        assert_eq!(s.reading_history[0]["kind"], "drama");

        record_reading_history(&mut s, &json!({
            "kind": "comic",
            "book_id": "m1",
            "title": "某漫画"
        }));
        assert_eq!(s.reading_history.len(), 2);

        record_reading_history(&mut s, &json!({
            "kind": "drama",
            "book_id": "d1",
            "title": "某短剧",
            "chapter_title": "第2集",
            "chapter_index": 2
        }));
        assert_eq!(s.reading_history.len(), 2);
        assert_eq!(s.reading_history[0]["chapter_title"], "第2集");
        assert_eq!(s.reading_history[0]["chapter_index"], 1);

        remove_reading_history(&mut s, "d1", "drama");
        assert_eq!(s.reading_history.len(), 1);
        assert_eq!(s.reading_history[0]["book_id"], "m1");
    }
}
