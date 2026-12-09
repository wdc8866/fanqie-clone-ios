use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Store {
    #[serde(default)]
    pub bookshelf: Vec<Value>,
    #[serde(default)]
    pub history: Vec<Value>,
    #[serde(default)]
    pub preferences: Value,
    #[serde(default)]
    pub reading_progress: Value,
    #[serde(default)]
    pub reading_daily: Value,
    #[serde(default)]
    pub reading_time: Value,
    #[serde(default)]
    pub reader_positions: Value,
    #[serde(default)]
    pub reading_history: Vec<Value>,
    #[serde(default)]
    pub custom_synopses: Value,
    #[serde(default)]
    pub offline_books: Value,
    /// One-time migration flag: drama/comic history used to store 1-based
    /// chapter indexes; the view model expects 0-based.
    #[serde(default)]
    pub reading_history_index_v2: bool,
}

pub fn data_dir() -> PathBuf {
    if let Ok(base) = std::env::var("APPDATA") {
        return PathBuf::from(base).join("FanqieNovelDownloader");
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    {
        PathBuf::from(home).join("Library/Application Support/FanqieNovelDownloader")
    }
    #[cfg(not(any(target_os = "ios", target_os = "macos")))]
    {
        PathBuf::from(home).join(".local/share/FanqieNovelDownloader")
    }
}

pub fn official_device_path() -> PathBuf {
    data_dir().join("official_device.json")
}

pub fn official_search_device_path() -> PathBuf {
    data_dir().join("official_search_device.json")
}

pub fn store_path() -> PathBuf {
    data_dir().join("state.json")
}

impl Store {
    pub fn load() -> Self {
        let loaded = std::fs::read_to_string(store_path())
            .ok()
            .and_then(|s| serde_json::from_str::<Store>(&s).ok());
        match loaded {
            Some(mut s) => {
                if s.preferences.is_null() {
                    s.preferences = json!({});
                }
                if s.reading_progress.is_null() {
                    s.reading_progress = json!({});
                }
                if s.reading_daily.is_null() {
                    s.reading_daily = json!({});
                }
                if s.reading_time.is_null() {
                    s.reading_time = json!({});
                }
                if s.reader_positions.is_null() {
                    s.reader_positions = json!({});
                }
                if s.custom_synopses.is_null() {
                    s.custom_synopses = json!({});
                }
                if s.offline_books.is_null() {
                    s.offline_books = json!({});
                }
                s
            }
            None => Store {
                preferences: json!({}),
                reading_progress: json!({}),
                reading_daily: json!({}),
                reading_time: json!({}),
                reader_positions: json!({}),
                custom_synopses: json!({}),
                offline_books: json!({}),
                ..Default::default()
            },
        }
    }

    pub fn save(&self) {
        let _ = std::fs::create_dir_all(data_dir());
        if let Ok(text) = serde_json::to_string_pretty(self) {
            let _ = std::fs::write(store_path(), text);
        }
    }
}
