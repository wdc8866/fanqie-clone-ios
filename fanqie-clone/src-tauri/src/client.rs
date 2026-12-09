//! Pure-Rust Fanqie client implementing the app's *web* surface
//! (`src/backend/api_registry.rs`: `web.search`, `web.directory`).
//!
//! Verified live:
//! - search  https://novel.snssdk.com/api/novel/channel/homepage/search/search/v1/?q=...
//! - directory https://fanqienovel.com/api/reader/directory/detail?bookId=...
//! - book page https://fanqienovel.com/page/{id}
//! - reader page https://fanqienovel.com/reader/{item_id}

use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

// Anti-scrape font mapping for the fixed bytetos font observed on the web reader
// (`awesome-font/c/dc027189e0ba4cd.woff2`). The subset is built from
// Source Han Sans SC Normal v2.002; mapping derived offline by **exact CFF outline
// identity** against that font (all 362 glyphs matched uniquely, d1=0, margin>0.007).
const PUA_MAP_TSV: &str = include_str!("../assets/pua_map_dc027189.tsv");
const KNOWN_FONT_HASH: &str = "dc027189e0ba4cd";

fn pua_map() -> &'static HashMap<char, char> {
    static M: OnceLock<HashMap<char, char>> = OnceLock::new();
    M.get_or_init(|| {
        let mut m = HashMap::new();
        for line in PUA_MAP_TSV.lines() {
            let mut it = line.splitn(2, '\t');
            let (Some(h), Some(ch)) = (it.next(), it.next()) else { continue };
            let (Ok(cp), Some(c)) = (u32::from_str_radix(h, 16), ch.chars().next()) else { continue };
            if let Some(pc) = char::from_u32(cp) {
                m.insert(pc, c);
            }
        }
        m
    })
}

fn has_pua(s: &str) -> bool {
    s.chars().any(|c| (0xE000..=0xF8FF).contains(&(c as u32)))
}

fn extract_font_hash(html: &str) -> Option<String> {
    let key = "awesome-font/c/";
    let i = html.find(key)? + key.len();
    let rest = &html[i..];
    let hex: String = rest.chars().take_while(|c| c.is_ascii_hexdigit()).collect();
    if hex.is_empty() { None } else { Some(hex) }
}

/// Apply the known font mapping when the page uses the fixed obfuscation font.
fn deobfuscate(font_hash: Option<&str>, paras: &[String]) -> (Vec<String>, bool) {
    if !paras.iter().any(|p| has_pua(p)) {
        return (paras.to_vec(), false);
    }
    if font_hash != Some(KNOWN_FONT_HASH) {
        return (paras.to_vec(), false);
    }
    let m = pua_map();
    (
        paras
            .iter()
            .map(|p| p.chars().map(|c| *m.get(&c).unwrap_or(&c)).collect())
            .collect(),
        true,
    )
}

const WEB_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/// Normalize cover URLs: https + working CDN host + smaller resize variant.
pub fn normalize_cover_url(url: &str) -> String {
    let mut u = url.trim().to_string();
    if u.is_empty() {
        return u;
    }
    if let Some(rest) = u.strip_prefix("http://") {
        u = format!("https://{}", rest);
    }
    if let Some(idx) = u.find("://") {
        let (scheme, rest) = u.split_at(idx + 3);
        if let Some(slash) = rest.find('/') {
            let host = &rest[..slash];
            let path = &rest[slash..];
            if host.starts_with('p') && host.ends_with("-tt.bytecdn.cn") {
                u = format!("{}p3-novel.byteimg.com{}", scheme, path);
            }
        }
    }
    for dim in ["640", "720", "960", "1080"] {
        u = u.replace(&format!("~tplv-shrink:{}:0.image", dim), "~tplv-shrink:240:0.image");
    }
    u
}

fn http() -> reqwest::Client {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        reqwest::header::REFERER,
        "https://fanqienovel.com/".parse().unwrap(),
    );
    if let Some(c) = load_web_cookie() {
        if let Ok(v) = c.trim().parse() {
            headers.insert(reqwest::header::COOKIE, v);
        }
    }
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(WEB_UA)
        .default_headers(headers)
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// GET text with one retry (transient network/5xx tolerance).
async fn fetch_text(url: &str, accept: &str) -> Result<String, String> {
    let mut last = String::new();
    for attempt in 0..2u32 {
        match http().get(url).header("accept", accept).send().await {
            Ok(r) if r.status().is_success() => match r.text().await {
                Ok(t) if !t.is_empty() => return Ok(t),
                Ok(_) => last = "空响应".into(),
                Err(e) => last = e.to_string(),
            },
            Ok(r) => last = format!("HTTP {}", r.status()),
            Err(e) => last = e.to_string(),
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }
    Err(format!("请求失败: {}", last))
}

/// GET JSON with one retry.
async fn fetch_json(url: &str) -> Result<Value, String> {
    let mut last = String::new();
    for attempt in 0..2u32 {
        match http().get(url).header("accept", "application/json").send().await {
            Ok(r) if r.status().is_success() => {
                return r.json::<Value>().await.map_err(|e| format!("响应解析失败: {}", e));
            }
            Ok(r) => last = format!("HTTP {}", r.status()),
            Err(e) => last = e.to_string(),
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }
    Err(format!("请求失败: {}", last))
}

pub fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// `web.search`: channel search, no login required.
pub async fn web_search(q: &str, offset: u64, count: u64) -> Result<Value, String> {
    let url = format!(
        "https://novel.snssdk.com/api/novel/channel/homepage/search/search/v1/?q={}&aid=1967&page_count={}&offset={}",
        urlencode(q),
        count,
        offset
    );
    let v: Value = fetch_json(&url).await.map_err(|e| format!("web.search 请求失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "web.search 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let data = v.get("data").cloned().unwrap_or(json!({}));
    let items: Vec<Value> = data
        .get("ret_data")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .map(|b| {
                    json!({
                        "book_id": b.get("book_id").cloned().unwrap_or(Value::Null),
                        "book_name": b.get("title").cloned().unwrap_or(Value::Null),
                        "author": b.get("author").cloned().unwrap_or(Value::Null),
                        "cover_url": b
                            .get("thumb_url")
                            .and_then(|v| v.as_str())
                            .map(normalize_cover_url)
                            .map(Value::String)
                            .unwrap_or(Value::Null),
                        "description": b.get("abstract").cloned().unwrap_or(Value::Null),
                        "abstract": b.get("abstract").cloned().unwrap_or(Value::Null),
                        "category": b.get("category").cloned().unwrap_or(Value::Null),
                        "status": b.get("creation_status").cloned().unwrap_or(Value::Null),
                        "score": b.get("score").cloned().unwrap_or(Value::Null),
                        "raw": b
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(json!({
        "items": items,
        "total": Value::Null,
        "has_more": data.get("has_more").cloned().unwrap_or(Value::Bool(false)),
        "next_offset": data.get("offset").cloned().unwrap_or(json!(offset + count)),
        "search_id": data.get("search_id").cloned().unwrap_or(Value::Null)
    }))
}

/// `web.directory`: full chapter list for a book.
pub async fn web_directory(book_id: &str) -> Result<Value, String> {
    let url = format!(
        "https://fanqienovel.com/api/reader/directory/detail?bookId={}",
        urlencode(book_id)
    );
    let v: Value = fetch_json(&url).await.map_err(|e| format!("web.directory 请求失败: {}", e))?;
    let data = v.get("data").cloned().unwrap_or(json!({}));
    let mut chapters: Vec<Value> = Vec::new();
    if let Some(vols) = data.get("chapterListWithVolume").and_then(|x| x.as_array()) {
        for vol in vols {
            if let Some(list) = vol.as_array() {
                for c in list {
                    let item_id = c.get("itemId").cloned().unwrap_or(Value::Null);
                    let need_pay = c.get("needPay").and_then(|x| x.as_u64()).unwrap_or(0) != 0;
                    chapters.push(json!({
                        "item_id": item_id,
                        "chapter_id": c.get("itemId").cloned().unwrap_or(Value::Null),
                        "title": c.get("title").cloned().unwrap_or(Value::Null),
                        "index": c.get("realChapterOrder").cloned().unwrap_or(Value::Null),
                        "volume_name": c.get("volume_name").cloned().unwrap_or(Value::Null),
                        "is_free": !need_pay,
                        "raw": c
                    }));
                }
            }
        }
    }
    Ok(json!({ "chapters": chapters, "total": chapters.len() }))
}

fn unescape_js(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('u') => {
                    let hex: String = (0..4).filter_map(|_| chars.next()).collect();
                    if let Ok(cp) = u32::from_str_radix(&hex, 16) {
                        if let Some(ch) = char::from_u32(cp) {
                            out.push(ch);
                        }
                    }
                }
                Some('/') => out.push('/'),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some('n') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some('t') => out.push('\t'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn extract_json_string(html: &str, key: &str) -> Option<String> {
    let pat = format!("\"{}\":\"", key);
    let i = html.find(&pat)? + pat.len();
    let mut out = String::new();
    let mut escaped = false;
    for c in html[i..].chars() {
        if escaped {
            out.push('\\');
            out.push(c);
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '"' => return Some(unescape_js(&format!("\"{}\"", out)).trim_matches('"').to_string()),
            _ => out.push(c),
        }
    }
    None
}

fn extract_json_number(html: &str, key: &str) -> Option<u64> {
    let pat = format!("\"{}\":", key);
    let i = html.find(&pat)? + pat.len();
    let digits: String = html[i..]
        .chars()
        .skip_while(|c| c.is_whitespace())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

/// Book metadata from the SSR page HTML.
pub async fn page_info(book_id: &str) -> Result<Value, String> {
    let url = format!("https://fanqienovel.com/page/{}", urlencode(book_id));
    let html = fetch_text(&url, "text/html").await.map_err(|e| format!("book page 请求失败: {}", e))?;
    if html.len() < 1000 {
        return Err("book page 内容为空".into());
    }
    let author = {
        let pat = "\"@type\":\"Person\",\"name\":\"";
        html.find(pat).and_then(|i| {
            let rest = &html[i + pat.len()..];
            rest.find('"').map(|j| unescape_js(&rest[..j]))
        })
    };
    Ok(json!({
        "book_id": book_id,
        "book_name": extract_json_string(&html, "bookName"),
        "author": author,
        "cover_url": extract_json_string(&html, "thumbUrl")
            .or_else(|| extract_json_string(&html, "coverUrl"))
            .map(|u| normalize_cover_url(&u)),
        "description": extract_json_string(&html, "abstract"),
        "word_count": extract_json_number(&html, "wordNumber"),
        "chapter_count": extract_json_number(&html, "serialCount"),
        "status": extract_json_number(&html, "status"),
        "category": extract_json_string(&html, "category"),
        "raw": {}
    }))
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/// Chapter text from the web reader page (may contain font-obfuscated glyphs).
pub async fn chapter_html(item_id: &str) -> Result<Value, String> {
    let url = format!("https://fanqienovel.com/reader/{}", urlencode(item_id));
    let html = fetch_text(&url, "text/html").await.map_err(|e| format!("reader page 请求失败: {}", e))?;
    let mut paragraphs: Vec<String> = Vec::new();
    let mut rest = html.as_str();
    while let Some(i) = rest.find("<p>") {
        let after = &rest[i + 3..];
        if let Some(j) = after.find("</p>") {
            let text = strip_tags(&after[..j]).trim().to_string();
            if !text.is_empty() {
                paragraphs.push(text);
            }
            rest = &after[j + 4..];
        } else {
            break;
        }
    }
    let font_hash = extract_font_hash(&html);
    let (paragraphs, deobfuscated) = deobfuscate(font_hash.as_deref(), &paragraphs);
    let obfuscated = paragraphs.iter().any(|p| has_pua(p));
    let login_required = paragraphs.is_empty()
        && (html.contains("登录后阅读")
            || html.contains("请先登录")
            || html.contains("登录以继续")
            || html.contains("login"));
    Ok(json!({
        "content": paragraphs.join("\n"),
        "title": extract_json_string(&html, "chapterTitle"),
        "obfuscated": obfuscated,
        "deobfuscated": deobfuscated,
        "login_required": login_required,
        "font_hash": font_hash,
        "paragraphs": paragraphs
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn first_entries(n: usize) -> Vec<(char, char)> {
        PUA_MAP_TSV
            .lines()
            .filter_map(|l| {
                let mut kv = l.split('\t');
                let cp = u32::from_str_radix(kv.next()?, 16).ok()?;
                let ch = kv.next()?.chars().next()?;
                Some((char::from_u32(cp)?, ch))
            })
            .take(n)
            .collect()
    }

    #[test]
    fn pua_mapping_known_font_roundtrip() {
        let pairs = first_entries(2);
        assert_eq!(pairs.len(), 2);
        let src: String = pairs.iter().map(|(p, _)| *p).collect();
        let want: String = pairs.iter().map(|(_, c)| *c).collect();
        let (out, mapped) = deobfuscate(Some(KNOWN_FONT_HASH), &[src.clone()]);
        assert!(mapped);
        assert_eq!(out[0], want);
        let (raw, mapped2) = deobfuscate(Some("deadbeefdeadbeef"), &[src]);
        assert!(!mapped2);
        assert_eq!(raw[0].chars().count(), 2);
    }

    #[test]
    fn pua_map_exact_known_pairs() {
        let m = pua_map();
        assert_eq!(m.len(), 362);
        assert_eq!(m.get(&char::from_u32(0xE3E8).unwrap()), Some(&'D'));
    }

    #[test]
    fn font_hash_extract() {
        let html = r#"@font-face{src:url(https://lf6-awef.bytetos.com/obj/awesome-font/c/dc027189e0ba4cd.woff2)"#;
        assert_eq!(extract_font_hash(html).as_deref(), Some("dc027189e0ba4cd"));
    }

    /// Live smoke tests for the pure-Rust web surface:
    ///   cargo test --lib client -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_web_search() {
        let v = web_search("斗罗", 0, 5).await.expect("search");
        let n = v.get("items").and_then(|i| i.as_array()).map(|a| a.len()).unwrap_or(0);
        println!("search items={} first={}", n, v.pointer("/items/0/book_name").cloned().unwrap_or_default());
        assert!(n > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_web_chapter_pua_groundtruth() {
        match chapter_html("6707197312789119502").await {
            Ok(v) => {
                let content = v.get("content").and_then(|c| c.as_str()).unwrap_or("");
                let pua = content.chars().filter(|c| (0xE000..=0xF8FF).contains(&(*c as u32))).count();
                println!("WEBGT len={} pua={} deobf={:?} login={:?} title={:?}",
                    content.chars().count(), pua, v.get("deobfuscated"), v.get("login_required"), v.get("title"));
                std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/../../refs/ui_verify/web_chapter_decoded.txt"), content).unwrap();
            }
            Err(e) => println!("WEBGT ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_web_reader_chapter() {
        let dir = web_directory("7659683388898413630").await.expect("directory");
        let id = dir
            .get("chapters")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|c| c.get("item_id"))
            .and_then(|v| v.as_str())
            .expect("chapter id")
            .to_string();
        let v = chapter_html(&id).await.expect("reader");
        let content = v.get("content").and_then(|c| c.as_str()).unwrap_or("");
        let pua_left = content
            .chars()
            .filter(|c| (0xE000..=0xF8FF).contains(&(*c as u32)))
            .count();
        println!(
            "chapter id={} title={:?} len={} pua_left={} deobf={:?} login={:?}",
            id,
            v.get("title"),
            content.len(),
            pua_left,
            v.get("deobfuscated"),
            v.get("login_required")
        );
        assert!(content.len() > 100, "content too short: {} bytes", content.len());
    }

    #[tokio::test]
    #[ignore]
    async fn live_web_directory_and_page() {
        let d = web_directory("7659683388898413630").await.expect("directory");
        let n = d.get("chapters").and_then(|c| c.as_array()).map(|a| a.len()).unwrap_or(0);
        println!("chapters={}", n);
        assert!(n > 100);
        let p = page_info("7659683388898413630").await.expect("page_info");
        println!("page_info: name={:?} author={:?} len_desc={}", p.get("book_name"), p.get("author"), p.get("description").and_then(|d| d.as_str()).map(|s| s.len()).unwrap_or(0));
        assert!(p.get("book_name").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false));
    }
}

// ---------------- Web account (browser cookie) mode ----------------

pub fn cookies_path() -> std::path::PathBuf {
    crate::store::data_dir().join("fanqie_account_cookies.json")
}

/// Accepts either a raw `a=1; b=2` string or JSON `{ "cookie": "..." }` / `{ "a": "1" }`.
pub fn load_web_cookie() -> Option<String> {
    let text = std::fs::read_to_string(cookies_path()).ok()?;
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    if t.starts_with('{') {
        let v: Value = serde_json::from_str(t).ok()?;
        if let Some(s) = v.get("cookie").and_then(|x| x.as_str()) {
            return Some(s.to_string());
        }
        if let Some(map) = v.as_object() {
            let parts: Vec<String> = map
                .iter()
                .filter_map(|(k, val)| val.as_str().map(|s| format!("{}={}", k, s)))
                .collect();
            if !parts.is_empty() {
                return Some(parts.join("; "));
            }
        }
        return None;
    }
    Some(t.to_string())
}

pub fn save_web_cookie(raw: &str) -> Result<(), String> {
    let dir = crate::store::data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(cookies_path(), raw.trim()).map_err(|e| e.to_string())
}

pub fn clear_web_cookie() -> Result<(), String> {
    let p = cookies_path();
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn cookie_names() -> Vec<String> {
    load_web_cookie()
        .map(|c| {
            c.split(';')
                .filter_map(|kv| kv.split('=').next())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

async fn web_json_get(url: &str) -> Result<Value, String> {
    let cookie = load_web_cookie()
        .ok_or_else(|| "login_required: 未登录网页账号（设置中导入 Cookie）".to_string())?;
    let resp = http()
        .get(url)
        .header("accept", "application/json, text/plain, */*")
        .header("referer", "https://fanqienovel.com/")
        .header("cookie", cookie)
        .send()
        .await
        .map_err(|e| format!("web 请求失败: {}", e))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("web 读取失败: {}", e))?;
    if text.trim().is_empty() {
        return Err(format!("web 空响应 (HTTP {})", status));
    }
    serde_json::from_str::<Value>(&text).map_err(|e| format!("web JSON 解析失败: {}", e))
}

/// Web reader progress for all books (needs cookie).
pub async fn web_reader_progress() -> Result<Value, String> {
    web_json_get("https://fanqienovel.com/api/reader/book/progress").await
}

/// Per-book reading items (needs cookie).
pub async fn web_reader_item_progress(book_id: &str) -> Result<Value, String> {
    web_json_get(&format!(
        "https://fanqienovel.com/api/reader/book/read_item_list?book_id={}",
        urlencode(book_id)
    ))
    .await
}

/// Official web bookshelf (needs cookie).
pub async fn web_bookshelf_info() -> Result<Value, String> {
    web_json_get("https://fanqienovel.com/reading/bookapi/bookshelf/info/v1/").await
}
