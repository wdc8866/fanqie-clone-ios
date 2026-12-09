//! Route B backend: official Fanqie API via pure Rust signatures.
//!
//! device_register -> registerkey -> batch_full -> AES-CBC + gzip -> text.
//! X-Argus is generated per request; X-Ladon reuses the captured device token
//! (device-scoped, URL/time independent — see refs/ROUTE_B_REPORT_2026-12-04.md).

use argus_builder::official::{
    batch_full_params, build_official_headers, decrypt_batch, encode_query,
    encode_register_key_content, html_to_text, BatchDevice, BatchFullResponse,
    RegisterKeyCache, RegisterKeyResponse, TailCode,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const UA: &str = "com.dragon.read.oversea.gp/68132 (Linux; U; Android 14; zh_CN; ELS-AN00; Build/V451IR;tt-ok/3.12.13.4-tiktok)";
const API_HOST: &str = "https://api5-normal-sinfonlineb.fqnovel.com";
const SEARCH_HOST: &str = "https://api5-normal-sinfonlinec.fqnovel.com";

static RK_CACHE: OnceLock<Mutex<RegisterKeyCache>> = OnceLock::new();

fn rk_cache() -> &'static Mutex<RegisterKeyCache> {
    RK_CACHE.get_or_init(|| Mutex::new(RegisterKeyCache::new()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Device {
    pub device_id: String,
    pub install_id: String,
    pub cdid: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(40))
        .build()
        .map_err(|e| e.to_string())
}

fn load_device() -> Option<Device> {
    let p = crate::store::official_device_path();
    let s = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(&s).ok()
}

fn save_device(d: &Device) {
    let p = crate::store::official_device_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(d) {
        let _ = std::fs::write(p, s);
    }
}

fn uuid_like(r: &mut impl Rng) -> String {
    format!(
        "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
        r.gen::<u32>(),
        r.gen::<u16>(),
        r.gen::<u16>() & 0xfff,
        (r.gen::<u16>() & 0x3fff) | 0x8000,
        r.gen::<u64>() & 0xffff_ffff_ffff
    )
}

fn hexn(n: usize, r: &mut impl Rng) -> String {
    (0..n).map(|_| format!("{:x}", r.gen_range(0..16))).collect()
}

async fn register_device(c: &reqwest::Client) -> Result<Device, String> {
    let now = now_ms();
    let (cdid, payload) = {
    let mut r = rand::thread_rng();
    let cdid = uuid_like(&mut r);
    let payload = json!({
        "magic_tag":"ss_app_log",
        "header":{
            "display_name":"番茄小说","aid":1967,"channel":"googleplay",
            "package":"com.dragon.read.oversea.gp","app_version":"6.8.1.32",
            "version_code":68132,"update_version_code":68132,"manifest_version_code":68132,
            "app_version_minor":"6.8.1.32","sdk_version":"3.7.0-rc.25-fanqie-xiaoshuo-opt",
            "sdk_target_version":29,"git_hash":"5b6a0d3","sdk_flavor":"china",
            "guest_mode":0,"is_system_app":0,"pre_installed_channel":"","not_request_sender":0,
            "os":"Android","os_version":"14","os_api":32,
            "device_model":"ELS-AN00","device_brand":"HUAWEI","device_manufacturer":"HUAWEI",
            "cpu_abi":"armeabi-v7a","release_build":"V451IR","density_dpi":320,
            "display_density":"xxhdpi","resolution":"1600x900","language":"zh","timezone":8,
            "access":"wifi","rom":"V451IR","rom_version":"V451IR release-keys",
            "cdid":cdid,"sig_hash":hexn(32,&mut r),"openudid":hexn(16,&mut r),
            "clientudid":uuid_like(&mut r),
            "ipv6_list":[{"type":"client_anpi","value":format!("2408:{:04x}:{:04x}::{:x}",r.gen::<u16>(),r.gen::<u16>(),r.gen::<u16>())}],
            "region":"CN","tz_name":"Asia/Shanghai","tz_offset":28800,
            "sim_serial_number":[],"oaid_may_support":false,"req_id":uuid_like(&mut r),
            "device_platform":"android",
            "custom":{"host_bit":64,"account_region":"cn","dragon_device_type":"phone"},
            "apk_first_install_time": now as i64 - r.gen_range(86_400_000i64..31_536_000_000i64)
        },
        "_gen_time":now
    });
    (cdid, payload)
    };
    let url = format!(
        "https://log5-applog.fqnovel.com/service/2/device_register/?aid=1967&version_code=68132&channel=googleplay&package=com.dragon.read.oversea.gp&_rticket={now}&use_store_region_cookie=1&okhttp_version=4.2.137.76-fanqie"
    );
    let text = c
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("log-encode-type", "gzip")
        .header("x-ss-req-ticket", now.to_string())
        .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
        .header("User-Agent", UA)
        .header("Cookie", "store-region=cn-zj; store-region-src=did;")
        .body(payload.to_string())
        .send()
        .await
        .map_err(|e| format!("device_register 请求失败: {}", e))?
        .text()
        .await
        .map_err(|e| format!("device_register 读取失败: {}", e))?;
    let v: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("device_register 解析失败: {}", e))?;
    let s = |k: &str| {
        v.get(k)
            .map(|x| x.to_string().trim_matches('"').to_string())
            .unwrap_or_default()
    };
    let device_id = s("device_id");
    let install_id = s("install_id");
    if device_id.is_empty() || install_id.is_empty() {
        return Err(format!("device_register 返回异常: {}", text.chars().take(200).collect::<String>()));
    }
    Ok(Device {
        device_id,
        install_id,
        cdid,
    })
}

/// 搜索专用设备：按原版第二设备档案（MI 9 / 7.4.1.32 / armeabi-v7a / pad）注册。
/// 实测 `/reading/bookapi/search/tab/v` 只对此档案身份的请求返回数据。
async fn register_search_device(c: &reqwest::Client) -> Result<Device, String> {
    let now = now_ms();
    let (cdid, payload) = {
        let mut r = rand::thread_rng();
        let cdid = uuid_like(&mut r);
        let payload = json!({
            "magic_tag":"ss_app_log",
            "header":{
                "display_name":"番茄小说","aid":1967,"channel":"43536163a",
                "package":"com.dragon.read","app_version":"7.4.1.32",
                "version_code":74132,"update_version_code":74132,"manifest_version_code":74132,
                "app_version_minor":"7.4.1.32","sdk_version":"3.7.0-rc.25-fanqie-xiaoshuo-opt",
                "sdk_target_version":29,"git_hash":"5b6a0d3","sdk_flavor":"china",
                "guest_mode":0,"is_system_app":0,"pre_installed_channel":"","not_request_sender":0,
                "os":"Android","os_version":"11","os_api":29,
                "device_model":"MI 9","device_brand":"Xiaomi","device_manufacturer":"Xiaomi",
                "cpu_abi":"armeabi-v7a","release_build":"L8E1.226024.33956602","density_dpi":240,
                "display_density":"hdpi","resolution":"1280x720","language":"zh","timezone":8,
                "access":"wifi","rom":"L8E1","rom_version":"L8E1.226024.33956602 release-keys",
                "cdid":cdid,"sig_hash":hexn(32,&mut r),"openudid":hexn(16,&mut r),
                "clientudid":uuid_like(&mut r),
                "ipv6_list":[{"type":"client_anpi","value":format!("2408:{:04x}:{:04x}::{:x}",r.gen::<u16>(),r.gen::<u16>(),r.gen::<u16>())}],
                "region":"CN","tz_name":"Asia/Shanghai","tz_offset":28800,
                "sim_serial_number":[],"oaid_may_support":false,"req_id":uuid_like(&mut r),
                "device_platform":"android",
                "custom":{"host_bit":32,"account_region":"cn","dragon_device_type":"pad"},
                "apk_first_install_time": now as i64 - r.gen_range(86_400_000i64..31_536_000_000i64)
            },
            "_gen_time":now
        });
        (cdid, payload)
    };
    let url = format!(
        "https://log5-applog.fqnovel.com/service/2/device_register/?aid=1967&version_code=74132&channel=43536163a&package=com.dragon.read&_rticket={now}&use_store_region_cookie=1&okhttp_version=4.2.137.76-fanqie"
    );
    let text = c
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("log-encode-type", "gzip")
        .header("x-ss-req-ticket", now.to_string())
        .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
        .header("User-Agent", "com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)")
        .header("Cookie", "store-region=cn-zj; store-region-src=did;")
        .body(payload.to_string())
        .send()
        .await
        .map_err(|e| format!("search_device_register 请求失败: {}", e))?
        .text()
        .await
        .map_err(|e| format!("search_device_register 读取失败: {}", e))?;
    let v: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("search_device_register 解析失败: {}", e))?;
    let s = |k: &str| v.get(k).map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
    let device_id = s("device_id");
    let install_id = s("install_id");
    if device_id.is_empty() || install_id.is_empty() {
        return Err(format!("search_device_register 返回异常: {}", text.chars().take(200).collect::<String>()));
    }
    Ok(Device { device_id, install_id, cdid })
}

async fn ensure_device(c: &reqwest::Client) -> Result<Device, String> {
    if let Some(d) = load_device() {
        return Ok(d);
    }
    let d = register_device(c).await?;
    save_device(&d);
    Ok(d)
}

static SEARCH_DEV_CACHE: OnceLock<Mutex<Option<Device>>> = OnceLock::new();

fn load_search_device() -> Option<Device> {
    let p = crate::store::official_search_device_path();
    let s = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(&s).ok()
}

fn save_search_device(d: &Device) {
    let p = crate::store::official_search_device_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(d) {
        let _ = std::fs::write(p, s);
    }
}

async fn ensure_search_device(c: &reqwest::Client) -> Result<Device, String> {
    let slot = SEARCH_DEV_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(g) = slot.lock() {
        if let Some(d) = g.as_ref() {
            return Ok(d.clone());
        }
    }
    if let Some(d) = load_search_device() {
        if let Ok(mut g) = slot.lock() {
            *g = Some(d.clone());
        }
        return Ok(d);
    }
    let d = register_search_device(c).await?;
    save_search_device(&d);
    if let Ok(mut g) = slot.lock() {
        *g = Some(d.clone());
    }
    Ok(d)
}

fn cookie_for(install_id: &str) -> String {
    if let Some(c) = crate::client::load_web_cookie() {
        let parts: Vec<String> = c
            .split(';')
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty() && !p.starts_with("install_id="))
            .collect();
        if !parts.is_empty() {
            return format!("{}; install_id={}", parts.join("; "), install_id);
        }
    }
    format!("store-region=cn-zj; store-region-src=did; install_id={}", install_id)
}

fn common_params(d: &Device, ms: u64) -> Vec<(String, String)> {
    let s = |x: &str| x.to_string();
    vec![
        (s("manifest_version_code"), s("68132")),
        (s("_rticket"), ms.to_string()),
        (s("iid"), d.install_id.clone()),
        (s("channel"), s("googleplay")),
        (s("device_type"), s("ELS-AN00")),
        (s("language"), s("zh")),
        (s("host_abi"), s("armeabi-v7a")),
        (s("dragon_device_type"), s("phone")),
        (s("resolution"), s("1600*900")),
        (s("update_version_code"), s("68132")),
        (s("cdid"), d.cdid.clone()),
        (s("pv_player"), s("68132")),
        (s("os_api"), s("32")),
        (s("dpi"), s("320")),
        (s("compliance_status"), s("0")),
        (s("ac"), s("wifi")),
        (s("device_id"), d.device_id.clone()),
        (s("os"), s("android")),
        (s("os_version"), s("14")),
        (s("version_code"), s("68132")),
        (s("app_name"), s("novelapp")),
        (s("version_name"), s("6.8.1.32")),
        (s("device_brand"), s("HUAWEI")),
        (s("need_personal_recommend"), s("1")),
        (s("ssmix"), s("a")),
        (s("player_so_load"), s("1")),
        (s("device_platform"), s("android")),
        (s("is_android_pad_screen"), s("0")),
        (s("aid"), s("1967")),
        (s("rom_version"), s("V451IR+release-keys")),
    ]
}

/// Fetch one chapter from the official API (Route B). Returns `(title, text)`.
///
/// On an empty batch_full body (device-level throttling), rotates to a freshly
/// registered device once and retries — mirrors the app's device replenishment.
pub async fn fetch_chapter(book_id: &str, chapter_id: &str) -> Result<(String, String), String> {
    let c = client()?;
    let mut dev = ensure_device(&c).await?;
    match fetch_with_device(&dev, book_id, chapter_id).await {
        Ok(v) => Ok(v),
        Err(e) if e.contains("空响应") => {
            if let Ok(mut c) = rk_cache().lock() {
                *c = RegisterKeyCache::new();
            }
            let _ = std::fs::remove_file(crate::store::official_device_path());
            dev = register_device(&c).await?;
            save_device(&dev);
            fetch_with_device(&dev, book_id, chapter_id)
                .await
                .map_err(|e2| format!("{}（换设备重试失败: {}）", e, e2))
        }
        Err(e) => Err(e),
    }
}

async fn fetch_with_device(
    dev: &Device,
    book_id: &str,
    chapter_id: &str,
) -> Result<(String, String), String> {
    let c = client()?;
    let rows = fetch_batch(&c, dev, book_id, chapter_id).await?;
    let pos = rows
        .iter()
        .position(|(id, _, _)| id == chapter_id)
        .unwrap_or(0);
    let (_, title, text) = rows.into_iter().nth(pos).ok_or("batch_full 无正文")?;
    Ok((title, text))
}

/// Fetch up to 30 chapters in one official `batch_full` request.
/// Returns `(item_id, title, text)`; chapters the server does not return
/// (paid/locked or throttled) are simply absent, so callers can fall back.
pub async fn fetch_chapters(
    book_id: &str,
    chapter_ids: &[String],
) -> Result<Vec<(String, String, String)>, String> {
    if chapter_ids.is_empty() {
        return Ok(Vec::new());
    }
    let c = client()?;
    let mut dev = ensure_device(&c).await?;
    let ids = chapter_ids.join(",");
    match fetch_batch(&c, &dev, book_id, &ids).await {
        Ok(rows) => Ok(rows),
        Err(e) if e.contains("空响应") => {
            if let Ok(mut c) = rk_cache().lock() {
                *c = RegisterKeyCache::new();
            }
            let _ = std::fs::remove_file(crate::store::official_device_path());
            dev = register_device(&c).await?;
            save_device(&dev);
            fetch_batch(&c, &dev, book_id, &ids)
                .await
                .map_err(|e2| format!("{}（换设备重试失败: {}）", e, e2))
        }
        Err(e) => Err(e),
    }
}

async fn fetch_batch(
    c: &reqwest::Client,
    dev: &Device,
    book_id: &str,
    item_ids: &str,
) -> Result<Vec<(String, String, String)>, String> {
    let cookie = cookie_for(&dev.install_id);
    let ms = now_ms();
    let ts = ms / 1000;

    // registerkey (keyver 1 by app convention); cached per process.
    let need_register = rk_cache().lock().map(|c| c.len() == 0).unwrap_or(true);
    if need_register {
        do_register_key(c, dev, &cookie, ms, ts).await?;
    }

    // batch_full
    let bd = BatchDevice {
        device_id: dev.device_id.clone(),
        iid: dev.install_id.clone(),
        cdid: dev.cdid.clone(),
        install_id: dev.install_id.clone(),
        key_register_ts: ms,
    };
    let mut params = batch_full_params(item_ids, book_id, false, &bd, ms, &[]);
    params.push(("install_id".into(), dev.install_id.clone()));
    let url = format!("{}/reading/reader/batch_full/v?{}", API_HOST, encode_query(&params));
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let resp = c
        .get(&url)
        .header("Cookie", &cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json; charset=utf-8,application/x-protobuf")
        .header("Accept-Encoding", "gzip")
        .header("x-xs-from-web", "0")
        .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
        .header("sdk-version", "2")
        .header("x-tt-store-region-src", "did")
        .header("x-tt-store-region", "cn-zj")
        .header("lc", "101")
        .header("passport-sdk-version", "50564")
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .send()
        .await
        .map_err(|e| format!("batch_full 请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("batch_full HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("batch_full 读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err("batch_full 空响应".into());
    }
    let b: BatchFullResponse =
        serde_json::from_slice(&bytes).map_err(|e| format!("batch_full 解析失败: {}", e))?;
    let decrypt_once = || -> Result<Vec<(String, String)>, String> {
        let cache = rk_cache().lock().map_err(|_| "key cache locked")?;
        decrypt_batch(&b, &cache)
    };
    let rows = match decrypt_once() {
        Ok(r) => r,
        Err(_) => {
            // keyver changed (new device/session): refresh once and retry.
            do_register_key(c, dev, &cookie, ms, ts).await?;
            decrypt_once()?
        }
    };
    Ok(rows
        .into_iter()
        .map(|(id, html)| {
            let title = b.data.get(&id).map(|it| it.title.clone()).unwrap_or_default();
            (id, title, html_to_text(&html))
        })
        .collect())
}

/// Signed GET helper for official endpoints (directory/detail/search).
pub async fn official_get(path_query: &str) -> Result<(u16, serde_json::Value), String> {
    let c = client()?;
    let dev = ensure_device(&c).await?;
    let cookie = cookie_for(&dev.install_id);
    let ms = now_ms();
    let ts = ms / 1000;
    let sep = if path_query.contains('?') { '&' } else { '?' };
    let url = format!(
        "{}{}{}_rticket={}&iid={}&device_id={}&aid=1967&version_code=68132&version_name=6.8.1.32&device_platform=android&os=android&channel=googleplay&app_name=novelapp&cdid={}",
        API_HOST, path_query, sep, ms, dev.install_id, dev.device_id, dev.cdid
    );
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let resp = c
        .get(&url)
        .header("Cookie", &cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json")
        .header("x-ss-req-ticket", ms.to_string())
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .send()
        .await
        .map_err(|e| format!("official_get 请求失败: {}", e))?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|e| format!("official_get 读取失败: {}", e))?;
    let v: serde_json::Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("official_get 解析失败: {} ({})", e, bytes.iter().take(80).map(|b| *b as char).collect::<String>()))?;
    Ok((status, v))
}

/// Full device param block required by the signed search endpoints.
fn search_common_params(d: &Device, ms: u64) -> Vec<(String, String)> {
    let s = |x: &str| x.to_string();
    vec![
        (s("manifest_version_code"), s("68132")),
        (s("_rticket"), ms.to_string()),
        (s("iid"), d.install_id.clone()),
        (s("channel"), s("googleplay")),
        (s("device_type"), s("ELS-AN00")),
        (s("language"), s("zh")),
        (s("host_abi"), s("armeabi-v7a")),
        (s("dragon_device_type"), s("phone")),
        (s("resolution"), s("1600*900")),
        (s("update_version_code"), s("68132")),
        (s("cdid"), d.cdid.clone()),
        (s("pv_player"), s("68132")),
        (s("os_api"), s("32")),
        (s("dpi"), s("320")),
        (s("compliance_status"), s("0")),
        (s("ac"), s("wifi")),
        (s("device_id"), d.device_id.clone()),
        (s("os"), s("android")),
        (s("os_version"), s("14")),
        (s("version_code"), s("68132")),
        (s("app_name"), s("novelapp")),
        (s("version_name"), s("6.8.1.32")),
        (s("device_brand"), s("HUAWEI")),
        (s("need_personal_recommend"), s("1")),
        (s("ssmix"), s("a")),
        (s("player_so_load"), s("1")),
        (s("device_platform"), s("android")),
        (s("is_android_pad_screen"), s("0")),
        (s("aid"), s("1967")),
        (s("rom_version"), s("V451IR+release-keys")),
    ]
}

/// Search results via official `/reading/bookapi/search/page/v` (10 per page).
/// `search_id` from the previous response is required for offset > 0.
/// Covers are left empty: the official CDN serves HEIC, which WebView2 cannot
/// render, so callers fill `cover_url` from the Web search page by book_id.
pub async fn search_page(
    query: &str,
    offset: u64,
    count: u64,
    search_id: &str,
) -> Result<serde_json::Value, String> {
    let c = client()?;
    let dev = ensure_device(&c).await?;
    let cookie = cookie_for(&dev.install_id);
    let ms = now_ms();
    let ts = ms / 1000;
    let first = search_id.is_empty() || offset == 0;
    let (normal_sid, reading_req) = {
        let mut rng = rand::thread_rng();
        (
            uuid_like(&mut rng),
            format!("{}-{}", ms, rng.gen::<u32>() % 100_000_000),
        )
    };
    let mut params: Vec<(String, String)> = vec![
        ("user_is_login".into(), "0".into()),
        ("bookstore_tab".into(), "2".into()),
        ("passback".into(), offset.to_string()),
        ("clicked_content".into(), "search_history".into()),
        ("tab_name".into(), "store".into()),
        ("last_consume_interval".into(), "0".into()),
        ("query".into(), query.to_string()),
        ("offset".into(), offset.to_string()),
        ("count".into(), count.max(10).to_string()),
        ("search_source".into(), "1".into()),
        ("search_source_id".into(), "his###".into()),
        ("use_correct".into(), "true".into()),
        ("use_lynx".into(), "false".into()),
        ("tab_type".into(), "1".into()),
        ("line_words_num".into(), "0".into()),
        ("is_first_enter_search".into(), if first { "true" } else { "false" }.into()),
        ("client_ab_info".into(), "{}".into()),
        ("bookshelf_search_plan".into(), "4".into()),
        ("from_rs".into(), "false".into()),
        ("last_search_page_interval".into(), "0".into()),
        ("normal_session_id".into(), normal_sid.clone()),
        ("cold_start_session_id".into(), "2b7d66c2-9fc6-4c50-bc85-d0f60f1d3c6e".into()),
        ("charging".into(), "1".into()),
        ("screen_brightness".into(), "72".into()),
        ("battery_pct".into(), "78".into()),
        ("down_speed".into(), "89121".into()),
        ("sys_dark_mode".into(), "0".into()),
        ("app_dark_mode".into(), "0".into()),
        ("font_scale".into(), "100".into()),
        ("network_type".into(), "4".into()),
        ("current_volume".into(), "75".into()),
    ];
    if !search_id.is_empty() {
        params.push(("search_id".into(), search_id.to_string()));
    }
    params.extend(search_common_params(&dev, ms));
    params.push(("_rticket".into(), ms.to_string()));
    let url = format!(
        "{}/reading/bookapi/search/page/v?{}",
        SEARCH_HOST,
        encode_query(&params)
    );
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let resp = c
        .get(&url)
        .timeout(Duration::from_secs(5))
        .header("Cookie", &cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json")
        .header("x-ss-req-ticket", ms.to_string())
        .header(
            "x-reading-request",
            reading_req.clone(),
        )
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .header("x-xs-from-web", "0")
        .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
        .header("sdk-version", "2")
        .header("x-tt-store-region-src", "did")
        .header("x-tt-store-region", "cn-zj")
        .header("lc", "101")
        .header("passport-sdk-version", "50564")
        .send()
        .await
        .map_err(|e| format!("search 请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("search HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("search 读取失败: {}", e))?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| {
        format!(
            "search 解析失败: {} ({})",
            e,
            bytes.iter().take(80).map(|b| *b as char).collect::<String>()
        )
    })?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "search 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }

    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(cells) = v.get("data").and_then(|d| d.as_array()) {
        for cell in cells {
            let books = match cell.get("book_data").and_then(|b| b.as_array()) {
                Some(b) => b,
                None => continue,
            };
            for b in books {
                // JS cannot hold 19-digit ids exactly; keep them as strings.
                let id = match b.get("book_id") {
                    Some(serde_json::Value::String(s)) => s.clone(),
                    Some(other) if !other.is_null() => other.to_string(),
                    _ => String::new(),
                };
                if id.is_empty() || !seen.insert(id.clone()) {
                    continue;
                }
                let get = |k: &str| b.get(k).cloned().unwrap_or(serde_json::Value::Null);
                items.push(serde_json::json!({
                    "book_id": id,
                    "book_name": get("book_name"),
                    "author": get("author"),
                    "cover_url": serde_json::Value::Null,
                    "description": b.get("abstract").or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(serde_json::Value::Null),
                    "abstract": b.get("abstract").or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(serde_json::Value::Null),
                    "category": get("category"),
                    "status": get("creation_status"),
                    "score": get("score"),
                    "word_count": get("word_number"),
                    "chapter_count": get("serial_count"),
                    "last_chapter_title": get("last_chapter_title"),
                    "read_count": b.get("read_cnt_text").cloned().or_else(|| b.get("read_count").cloned()).unwrap_or(serde_json::Value::Null),
                    "raw": b
                }));
            }
        }
    }
    let n = items.len() as u64;
    let next_offset = v.get("next_offset").and_then(|x| x.as_u64()).unwrap_or(offset + n);
    let has_more = v
        .get("has_more")
        .and_then(|x| x.as_bool())
        .unwrap_or(next_offset > offset + n);
    Ok(serde_json::json!({
        "items": items,
        "has_more": has_more,
        "next_offset": next_offset,
        "search_id": v.get("search_id").cloned().unwrap_or(serde_json::Value::Null),
        "total": serde_json::Value::Null
    }))
}

/// Signed GET with the full device param block (required by category/search).
async fn signed_get_full(
    host: &str,
    path_query: &str,
    extra: &[(String, String)],
) -> Result<(u16, serde_json::Value), String> {
    let c = client()?;
    let dev = ensure_device(&c).await?;
    signed_get_full_with_dev(&c, &dev, host, path_query, extra).await
}

/// 与原版一致：空响应视为设备级限流，换设备重试一次。
async fn signed_get_full_rotating(
    host: &str,
    path_query: &str,
    extra: &[(String, String)],
) -> Result<(u16, serde_json::Value), String> {
    let c = client()?;
    let mut dev = ensure_device(&c).await?;
    match signed_get_full_with_dev(&c, &dev, host, path_query, extra).await {
        Ok(v) => Ok(v),
        Err(e) if e.contains("空响应") => {
            if let Ok(mut cache) = rk_cache().lock() {
                *cache = RegisterKeyCache::new();
            }
            let _ = std::fs::remove_file(crate::store::official_device_path());
            dev = register_device(&c).await?;
            save_device(&dev);
            signed_get_full_with_dev(&c, &dev, host, path_query, extra)
                .await
                .map_err(|e2| format!("{}（换设备重试失败: {}）", e, e2))
        }
        Err(e) => Err(e),
    }
}

async fn signed_get_full_with_dev(
    c: &reqwest::Client,
    dev: &Device,
    host: &str,
    path_query: &str,
    extra: &[(String, String)],
) -> Result<(u16, serde_json::Value), String> {
    let cookie = cookie_for(&dev.install_id);
    let ms = now_ms();
    let ts = ms / 1000;
    let mut p: Vec<(String, String)> = extra.to_vec();
    p.extend(search_common_params(&dev, ms));
    p.push(("_rticket".into(), ms.to_string()));
    let sep = if path_query.contains('?') { '&' } else { '?' };
    let url = format!("{}{}{}{}", host, path_query, sep, encode_query(&p));
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let resp = c
        .get(&url)
        .timeout(Duration::from_secs(5))
        .header("Cookie", &cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json")
        .header("x-ss-req-ticket", ms.to_string())
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .send()
        .await
        .map_err(|e| format!("请求失败: {}", e))?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|e| format!("读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err(format!("空响应(status {})", status));
    }
    let v: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| {
        format!(
            "解析失败(status {} len {}): {} ({})",
            status,
            bytes.len(),
            e,
            bytes.iter().take(80).map(|b| *b as char).collect::<String>()
        )
    })?;
    Ok((status, v))
}

/// Official category list via `/reading/bookapi/new_category/front/v`.
/// Returns `{ categories: [{id, name, dim, book_num}] }`.
pub async fn fetch_categories() -> Result<serde_json::Value, String> {
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/new_category/front/v", &[]).await?;
    if status != 200 {
        return Err(format!("categories HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "categories 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let arr = v
        .pointer("/data/down_category")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let categories: Vec<serde_json::Value> = arr
        .iter()
        .filter_map(|c| {
            let id = match c.get("id") {
                Some(serde_json::Value::Number(n)) => n.to_string(),
                Some(serde_json::Value::String(s)) => s.clone(),
                _ => return None,
            };
            let name = c.get("name").and_then(|n| n.as_str()).unwrap_or("");
            if id.is_empty() || name.is_empty() {
                return None;
            }
            Some(serde_json::json!({
                "id": id,
                "name": name,
                "dim": c.get("dim").cloned().unwrap_or(serde_json::Value::Null),
                "book_num": c.get("book_num").cloned().unwrap_or(serde_json::Value::Null)
            }))
        })
        .collect();
    if categories.is_empty() {
        return Err("categories 为空".into());
    }
    Ok(serde_json::json!({ "categories": categories }))
}

/// Official category book list via `/reading/bookapi/new_category/landing/v`.
/// Returns raw `book_info` objects for the caller to map.
pub async fn fetch_category_books(
    category_id: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("category_id".to_string(), category_id.to_string()),
        ("offset".to_string(), offset.to_string()),
        ("count".to_string(), count.to_string()),
    ];
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/new_category/landing/v", &extra).await?;
    if status != 200 {
        return Err(format!("category landing HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "category landing 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let books = v
        .pointer("/data/book_info")
        .and_then(|b| b.as_array())
        .cloned()
        .unwrap_or_default();
    let next_offset = v
        .pointer("/data/offset")
        .and_then(|o| o.as_u64())
        .unwrap_or(offset + books.len() as u64);
    let has_more = v
        .pointer("/data/has_more")
        .and_then(|h| h.as_bool())
        .unwrap_or(false);
    Ok(serde_json::json!({
        "books": books,
        "next_offset": next_offset,
        "has_more": has_more
    }))
}

/// Signed POST with full device params (for endpoints that reject GET).
async fn signed_post_full(
    host: &str,
    path_query: &str,
    extra: &[(String, String)],
    body: &serde_json::Value,
) -> Result<(u16, serde_json::Value), String> {
    let c = client()?;
    let dev = ensure_device(&c).await?;
    let cookie = cookie_for(&dev.install_id);
    let ms = now_ms();
    let ts = ms / 1000;
    let mut p: Vec<(String, String)> = extra.to_vec();
    p.extend(search_common_params(&dev, ms));
    p.push(("_rticket".into(), ms.to_string()));
    let sep = if path_query.contains('?') { '&' } else { '?' };
    let url = format!("{}{}{}{}", host, path_query, sep, encode_query(&p));
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    // 注意：原版 POST 的 x-ss-stub = MD5(body)，但该头绑定其原生 metasec 签名上下文；
    // 我们的 x-argus 未包含该绑定，擅自附加会被判签名不一致（110001），故不发送。
    let body_str = body.to_string();
    let resp = c
        .post(&url)
        .timeout(Duration::from_secs(5))
        .header("Cookie", &cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("x-ss-req-ticket", ms.to_string())
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .body(body_str)
        .send()
        .await
        .map_err(|e| format!("POST 请求失败: {}", e))?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|e| format!("POST 读取失败: {}", e))?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| {
        format!(
            "POST 解析失败: {} ({})",
            e,
            bytes.iter().take(80).map(|b| *b as char).collect::<String>()
        )
    })?;
    Ok((status, v))
}

/// Book reviews via official `/reading/ugc/novel_comment/book/v/` (anonymous OK).
pub async fn fetch_book_comments(
    book_id: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("book_id".to_string(), book_id.to_string()),
        ("count".to_string(), count.to_string()),
        ("offset".to_string(), offset.to_string()),
    ];
    let (status, v) = signed_get_full(API_HOST, "/reading/ugc/novel_comment/book/v/", &extra).await?;
    if status != 200 {
        return Err(format!("comments HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "comments 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let items = d
        .get("comment")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let next = d
        .get("next_offset")
        .and_then(|x| x.as_u64())
        .unwrap_or(offset + items.len() as u64);
    let has_more = d
        .get("has_more")
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    Ok(serde_json::json!({
        "items": items,
        "cursor": next.to_string(),
        "has_more": has_more,
        "total": d.get("comment_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "book_score": d.pointer("/book_info/score").cloned().unwrap_or(serde_json::Value::Null),
        "score_text": serde_json::Value::Null,
        "score_count": d.get("score_cnt").cloned().unwrap_or(serde_json::Value::Null)
    }))
}

/// Book detail via official `/reading/bookapi/detail/v/`.
pub async fn fetch_detail(book_id: &str) -> Result<serde_json::Value, String> {
    let (status, v) = official_get(&format!(
        "/reading/bookapi/detail/v/?book_id={}",
        book_id
    ))
    .await?;
    if status != 200 {
        return Err(format!("detail HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "detail 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let d = v.get("data").cloned().unwrap_or(serde_json::json!({}));
    let gs = |k: &str| d.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let cover = {
        let raw = if !gs("thumb_url").is_empty() { gs("thumb_url") } else { gs("expand_thumb_url") };
        crate::client::normalize_cover_url(&raw)
    };
    Ok(serde_json::json!({
        "book_id": book_id,
        "book_name": d.get("book_name").cloned().unwrap_or(serde_json::Value::Null),
        "author": d.get("author").cloned().unwrap_or(serde_json::Value::Null),
        "cover_url": if cover.is_empty() { serde_json::Value::Null } else { serde_json::json!(cover) },
        "description": d.get("abstract").cloned().or_else(|| d.get("book_abstract_v2").cloned()).unwrap_or(serde_json::Value::Null),
        "word_count": d.get("word_number").cloned().unwrap_or(serde_json::Value::Null),
        "chapter_count": d.get("serial_count").cloned().or_else(|| d.get("chapter_number").cloned()).unwrap_or(serde_json::Value::Null),
        "status": d.get("creation_status").cloned().unwrap_or(serde_json::Value::Null),
        "category": d.get("category").cloned().unwrap_or(serde_json::Value::Null),
        "last_chapter_title": d.get("last_chapter_title").cloned().unwrap_or(serde_json::Value::Null),
        "score": d.get("score").cloned().unwrap_or(serde_json::Value::Null),
        "read_count": d.get("read_cnt_text").cloned().or_else(|| d.get("read_count").cloned()).unwrap_or(serde_json::Value::Null),
        "raw": d
    }))
}

/// Chapter list via official `/reading/bookapi/directory/all_items/v`.
pub async fn fetch_directory(book_id: &str) -> Result<serde_json::Value, String> {
    let (status, v) = official_get(&format!(
        "/reading/bookapi/directory/all_items/v?book_id={}",
        book_id
    ))
    .await?;
    if status != 200 {
        return Err(format!("directory HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "directory 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let items = v
        .pointer("/data/item_data_list")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let chapters: Vec<serde_json::Value> = items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let is_review = it.get("is_review").and_then(|x| x.as_bool()).unwrap_or(false);
            serde_json::json!({
                "item_id": it.get("item_id").cloned().unwrap_or(serde_json::Value::Null),
                "chapter_id": it.get("item_id").cloned().unwrap_or(serde_json::Value::Null),
                "title": it.get("title").cloned().unwrap_or(serde_json::Value::Null),
                "index": i as u64,
                "word_count": it.get("chapter_word_number").cloned().unwrap_or(serde_json::Value::Null),
                "volume_name": it.get("volume_name").cloned().unwrap_or(serde_json::Value::Null),
                "is_free": !is_review,
                "raw": it
            })
        })
        .collect();
    let total = chapters.len();
    Ok(serde_json::json!({ "chapters": chapters, "total": total }))
}

async fn do_register_key(
    c: &reqwest::Client,
    dev: &Device,
    cookie: &str,
    ms: u64,
    ts: u64,
) -> Result<(), String> {    let rk_url = format!(
        "{}/reading/crypt/registerkey?{}",
        API_HOST,
        encode_query(&common_params(dev, ms))
    );
    let h = build_official_headers(&rk_url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let body = json!({
        "content": encode_register_key_content(dev.device_id.parse().map_err(|_| "bad device_id")?, rand::thread_rng().gen::<[u8; 16]>()),
        "keyver": 1
    })
    .to_string();
    let rk_text = c
        .post(&rk_url)
        .header("Cookie", cookie)
        .header("User-Agent", UA)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-soter", h.soter)
        .header("x-ladon", &h.ladon)
        .body(body)
        .send()
        .await
        .map_err(|e| format!("registerkey 请求失败: {}", e))?
        .text()
        .await
        .map_err(|e| format!("registerkey 读取失败: {}", e))?;
    let rk: RegisterKeyResponse = serde_json::from_str(&rk_text).map_err(|e| {
        format!("registerkey 解析失败: {} ({})", e, rk_text.chars().take(160).collect::<String>())
    })?;
    if let Ok(mut cache) = rk_cache().lock() {
        cache.insert_response(&rk)?;
    }
    Ok(())
}

/// 短剧详情：官方 `/novel/player/multi_video_detail/v1/`（series_id 即可）。
/// 响应 `data.{series_id}.video_data` 含剧集信息与 video_list。
pub async fn fetch_drama_detail(drama_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![("series_id".to_string(), drama_id.to_string())];
    let (status, v) =
        signed_get_full(API_HOST, "/novel/player/multi_video_detail/v1/", &extra).await?;
    if status != 200 {
        return Err(format!("短剧详情 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "短剧详情返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let entry = data
        .get(drama_id)
        .cloned()
        .or_else(|| data.as_object().and_then(|m| m.values().next().cloned()))
        .unwrap_or(serde_json::Value::Null);
    let vd = entry
        .get("video_data")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    map_drama_detail(drama_id, &vd)
}

/// 短剧播放：官方 `/reading/bookapi/video_tab/multi_video_model/v1/`（GET，novel 身份）。
/// 该门无需凤凰身份；参数集来自原版 0x140b39ec0 构造器（video_id_type=0,
/// device_level=1, video_platform=1024, source=1, from_video_id）。
pub async fn fetch_drama_play(video_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("video_id".to_string(), video_id.to_string()),
        ("video_id_type".to_string(), "0".to_string()),
        ("device_level".to_string(), "1".to_string()),
        ("need_all_video_definition".to_string(), "true".to_string()),
        ("need_mp4_align".to_string(), "true".to_string()),
        ("use_os_player".to_string(), "true".to_string()),
        ("video_platform".to_string(), "1024".to_string()),
        ("source".to_string(), "1".to_string()),
        ("from_video_id".to_string(), video_id.to_string()),
    ];
    let (status, v) = signed_get_full(
        API_HOST,
        "/reading/bookapi/video_tab/multi_video_model/v1/",
        &extra,
    )
    .await?;
    if status != 200 {
        return Err(format!("短剧播放 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "短剧播放返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    map_drama_play(video_id, &v)
}

pub(crate) fn map_drama_play(
    video_id: &str,
    v: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let vm_str = v
        .pointer(&format!("/data/video_model_data/{}/video_model", video_id))
        .and_then(|x| x.as_str())
        .ok_or("播放模型缺失")?;
    let inner: serde_json::Value = serde_json::from_str(vm_str).map_err(|e| format!("播放模型解析失败: {}", e))?;
    let list = inner
        .get("video_list")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let str_of = |x: &serde_json::Value, k: &str| -> String {
        match x.get(k) {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => String::new(),
        }
    };
    let num_of = |x: &serde_json::Value, k: &str| -> u64 {
        x.get(k)
            .and_then(|n| n.as_u64())
            .or_else(|| x.get(k).and_then(|n| n.as_f64()).map(|f| f as u64))
            .unwrap_or(0)
    };
    let mut sources = Vec::new();
    for it in &list {
        let url = str_of(it, "main_url");
        if url.is_empty() {
            continue;
        }
        let meta = it.get("video_meta").cloned().unwrap_or(serde_json::Value::Null);
        let definition = str_of(it, "quality_type");
        let width = num_of(&meta, "video_width").max(num_of(&meta, "width"));
        let height = num_of(&meta, "video_height").max(num_of(&meta, "height"));
        let encrypt = it
            .pointer("/encrypt_info/encrypt")
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        sources.push(json!({
            "url": url, "backup": false, "definition": definition, "codec": "",
            "width": width, "height": height, "encrypt": encrypt
        }));
        let backup = str_of(it, "backup_url");
        if !backup.is_empty() {
            sources.push(json!({
                "url": backup, "backup": true, "definition": definition, "codec": "",
                "width": width, "height": height, "encrypt": encrypt
            }));
        }
    }
    if sources.is_empty() {
        return Err("播放模型无可用地址".into());
    }
    Ok(json!({
        "video_id": video_id,
        "sources": sources,
        "duration": inner.get("video_duration").cloned().unwrap_or(serde_json::Value::Null),
        "source": "official"
    }))
}

static DRAMA_PLAIN_CACHE: OnceLock<Mutex<std::collections::HashMap<String, serde_json::Value>>> =
    OnceLock::new();

fn drama_plain_cache() -> &'static Mutex<std::collections::HashMap<String, serde_json::Value>> {
    DRAMA_PLAIN_CACHE.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

fn find_sub(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    hay.windows(needle.len()).position(|w| w == needle)
}

/// 解密后把 `encv`/`enca` 样本入口改回 `frma` 里的原始 fourcc，
/// 返回视频编码（如 bvc2/hvc1/avc1），供前端选择软解或原生播放。
pub(crate) fn normalize_cenc_sample_entries(buf: &mut [u8]) -> Option<String> {
    let mut video_codec: Option<String> = None;
    for tag in [b"encv", b"enca"] {
        let mut from = 0usize;
        while from + 4 <= buf.len() {
            let rel = match find_sub(&buf[from..], tag) {
                Some(r) => r,
                None => break,
            };
            let pos = from + rel;
            let end = (pos + 1200).min(buf.len());
            if let Some(fr) = find_sub(&buf[pos..end], b"frma") {
                let fp = pos + fr;
                if fp + 8 <= buf.len() {
                    let fmt = [buf[fp + 4], buf[fp + 5], buf[fp + 6], buf[fp + 7]];
                    if fmt.iter().all(|c| c.is_ascii_graphic()) {
                        buf[pos..pos + 4].copy_from_slice(&fmt);
                        if tag == b"encv" {
                            video_codec = Some(String::from_utf8_lossy(&fmt).to_string());
                        }
                    }
                }
            }
            from = pos + 4;
        }
    }
    video_codec
}

/// 短剧整集解密（前端 `drama_decrypt`）：video_tab 取模型 → spade key →
/// 下载（需 Cookie、不带 Referer）→ CENC 解密 → 改写样本入口 → base64 返回/缓存。
pub async fn fetch_drama_decrypt(
    _drama_id: &str,
    video_id: &str,
    prefetch: bool,
) -> Result<serde_json::Value, String> {
    if let Some(v) = drama_plain_cache()
        .lock()
        .ok()
        .and_then(|m| m.get(video_id).cloned())
    {
        if prefetch {
            return Ok(json!({"cached": true, "size": v.get("size").cloned().unwrap_or(json!(0)),
                "mime": v.get("mime").cloned().unwrap_or(json!("video/mp4")),
                "codec": v.get("codec").cloned().unwrap_or(json!(""))}));
        }
        let mut out = v.clone();
        out["cached"] = json!(true);
        return Ok(out);
    }

    let extra = vec![
        ("video_id".to_string(), video_id.to_string()),
        ("video_id_type".to_string(), "0".to_string()),
        ("device_level".to_string(), "1".to_string()),
        ("need_all_video_definition".to_string(), "true".to_string()),
        ("need_mp4_align".to_string(), "true".to_string()),
        ("use_os_player".to_string(), "true".to_string()),
        ("video_platform".to_string(), "1024".to_string()),
        ("source".to_string(), "1".to_string()),
        ("from_video_id".to_string(), video_id.to_string()),
    ];
    let (status, v) = signed_get_full(
        API_HOST,
        "/reading/bookapi/video_tab/multi_video_model/v1/",
        &extra,
    )
    .await?;
    if status != 200 {
        return Err(format!("短剧解密 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "短剧解密返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let vm_str = v
        .pointer(&format!("/data/video_model_data/{}/video_model", video_id))
        .and_then(|x| x.as_str())
        .ok_or("播放模型缺失")?;
    let inner: serde_json::Value =
        serde_json::from_str(vm_str).map_err(|e| format!("播放模型解析失败: {}", e))?;
    let list = inner
        .get("video_list")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let area = |it: &serde_json::Value| -> u64 {
        let meta = it.get("video_meta");
        let w = meta
            .and_then(|m| m.get("video_width"))
            .and_then(|x| x.as_u64())
            .unwrap_or(0);
        let h = meta
            .and_then(|m| m.get("video_height"))
            .and_then(|x| x.as_u64())
            .unwrap_or(0);
        w * h
    };
    // 选 720p 以内最大档；全部超过则取最小档，控制 IPC 体积。
    let mut best: Option<&serde_json::Value> = None;
    let mut smallest: Option<&serde_json::Value> = None;
    for it in &list {
        if it.get("main_url").and_then(|x| x.as_str()).unwrap_or("").is_empty() {
            continue;
        }
        let a = area(it);
        if a <= 1280 * 720 {
            if best.map(|b| area(b) < a).unwrap_or(true) {
                best = Some(it);
            }
        }
        if smallest.map(|b| area(b) > a).unwrap_or(true) {
            smallest = Some(it);
        }
    }
    let chosen = best.or(smallest).ok_or("播放模型无可用档位")?;
    let spade = chosen
        .pointer("/encrypt_info/spade_a")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    if spade.is_empty() {
        return Err("播放模型缺少 spade_a".into());
    }
    let key = spade_decode_key(&spade)?;
    let mut urls: Vec<String> = Vec::new();
    for k in ["main_url", "backup_url"] {
        if let Some(u) = chosen.get(k).and_then(|x| x.as_str()) {
            if !u.is_empty() {
                urls.push(u.to_string());
            }
        }
    }
    for it in &list {
        if let Some(u) = it.get("main_url").and_then(|x| x.as_str()) {
            if !u.is_empty() && !urls.contains(&u.to_string()) {
                urls.push(u.to_string());
            }
        }
    }
    let dl = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;
    let cookie = crate::client::load_web_cookie().unwrap_or_default();
    let app_ua = "com.dragon.read/74532 (Linux; U; Android 12; zh_CN; Pixel 6; Build/coloros__25BF.720899.17560974 release-keys)";
    let mut buf: Option<Vec<u8>> = None;
    let mut last_err = String::new();
    for url in &urls {
        let mut rb = dl.get(url).header("User-Agent", app_ua);
        if !cookie.is_empty() {
            rb = rb.header("Cookie", &cookie);
        }
        match rb.send().await {
            Ok(resp) => {
                let st = resp.status().as_u16();
                let ct = resp
                    .headers()
                    .get("content-type")
                    .and_then(|x| x.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                match resp.bytes().await {
                    Ok(b) => {
                        if (st == 200 || st == 206) && b.len() > 100_000 && !ct.contains("html") {
                            buf = Some(b.to_vec());
                            break;
                        }
                        last_err = format!("下载被拒: st={} ct={} len={}", st, ct, b.len());
                    }
                    Err(e) => last_err = format!("下载读取失败: {}", e),
                }
            }
            Err(e) => last_err = format!("下载失败: {}", e),
        }
    }
    let mut buf = buf.ok_or_else(|| format!("短剧下载失败: {}", last_err))?;
    let samples = cenc_decrypt_m4a(&mut buf, &key)?;
    let codec = normalize_cenc_sample_entries(&mut buf).unwrap_or_default();
    let size = buf.len() as u64;
    let b64 = B64.encode(&buf);
    let full = json!({
        "data": b64,
        "mime": "video/mp4",
        "codec": codec,
        "size": size,
        "samples": samples,
        "source": "official"
    });
    if let Ok(mut m) = drama_plain_cache().lock() {
        if m.len() >= 4 {
            m.clear();
        }
        m.insert(video_id.to_string(), full.clone());
    }
    if prefetch {
        return Ok(json!({"cached": true, "size": size, "mime": "video/mp4", "codec": full["codec"]}));
    }
    Ok(full)
}

/// 将官方 `video_data` 映射成前端 `{drama, episodes, episode_access}` 契约。
pub(crate) fn map_drama_detail(
    drama_id: &str,
    vd: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    if vd.is_null() {
        return Err("短剧详情无 video_data".into());
    }
    let str_of = |v: &serde_json::Value, k: &str| -> String {
        match v.get(k) {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => String::new(),
        }
    };
    let cover = {
        let raw = str_of(&vd, "series_cover");
        crate::client::normalize_cover_url(&raw)
    };
    let episodes: Vec<serde_json::Value> = vd
        .get("video_list")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .enumerate()
                .filter_map(|(i, ep)| {
                    let vid = str_of(ep, "vid");
                    if vid.is_empty() {
                        return None;
                    }
                    let index = ep
                        .get("vid_index")
                        .and_then(|x| x.as_u64())
                        .unwrap_or(i as u64 + 1);
                    let raw_cover = {
                        let c = str_of(ep, "cover");
                        if c.is_empty() { str_of(ep, "episode_cover") } else { c }
                    };
                    Some(json!({
                        "item_id": vid,
                        "index": index,
                        "title": format!("第 {} 集", index),
                        "cover_url": if raw_cover.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(&raw_cover)) },
                        "duration": ep.get("duration").cloned().unwrap_or(serde_json::Value::Null),
                        "digg_count": ep.get("digged_count").cloned().unwrap_or(serde_json::Value::Null),
                        "comment_count": ep.get("comment_count").cloned().unwrap_or(serde_json::Value::Null),
                        "need_pay": ep.get("disable_play").and_then(|x| x.as_bool()).unwrap_or(false),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    if episodes.is_empty() {
        return Err("短剧详情无剧集".into());
    }
    let drama_id_out = {
        let s = str_of(&vd, "series_id_str");
        if s.is_empty() { drama_id.to_string() } else { s }
    };
    let drama = json!({
        "drama_id": drama_id_out,
        "title": vd.get("series_title").cloned().unwrap_or(serde_json::Value::Null),
        "cover_url": if cover.is_empty() { serde_json::Value::Null } else { json!(cover) },
        "description": vd.get("series_intro").cloned().unwrap_or(serde_json::Value::Null),
        "play_count": vd.get("series_play_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "episode_count": vd.get("episode_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "followed_count": vd.get("followed_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "author": "",
        "category": "",
        "status": "",
    });
    Ok(json!({
        "drama": drama,
        "episodes": episodes,
        "episode_access": "ok",
        "source": "official"
    }))
}

const DRAMA_FEED_CELL: &str = "6952850996422770718";

fn drama_feed_item(it: &serde_json::Value) -> Option<serde_json::Value> {
    let id_of = |v: &serde_json::Value, k: &str| -> String {
        match v.get(k) {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => String::new(),
        }
    };
    let drama_id = id_of(it, "series_id");
    if drama_id.is_empty() {
        return None;
    }
    let raw_cover = id_of(it, "cover");
    Some(json!({
        "drama_id": drama_id,
        "title": it.get("title").cloned().unwrap_or(serde_json::Value::Null),
        "cover_url": if raw_cover.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(&raw_cover)) },
        "description": it.get("video_desc").cloned().unwrap_or(serde_json::Value::Null),
        "author": it.get("copyright").cloned().unwrap_or(serde_json::Value::Null),
        "category": "",
        "status": "",
        "duration": it.get("duration").cloned().unwrap_or(serde_json::Value::Null),
        "episode_count": it.get("episode_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "play_count": it.get("play_cnt").cloned().unwrap_or(serde_json::Value::Null),
        "score": it.get("score").cloned().unwrap_or(serde_json::Value::Null),
        "vid": id_of(it, "vid"),
    }))
}

async fn drama_cell_page(
    cell_id: &str,
    offset: u64,
    session_id: &str,
) -> Result<serde_json::Value, String> {
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v?cell_id={}&algo_type=0&algo=0&rank_sub_info_id=0&offset={}&count=6&session_id={}&aid=1967&device_platform=android&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&channel=googleplay&os=android&device_type=Pixel%207&os_version=13&os_api=33",
        cell_id, offset, session_id
    );
    let resp = client()?
        .get(&url)
        .timeout(Duration::from_secs(8))
        .header("accept", "application/json")
        .header(
            "User-Agent",
            "com.dragon.read/7.2.5.32 Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("短剧 feed 请求失败: {}", e))?;
    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("短剧 feed 解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "短剧 feed 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(v)
}

/// 短剧推荐流：官方 bookmall `cell/change/v`（cell 6952850996422770718）。
/// 每页聚合 6 个 cell 条目，游标沿用官方 session_id/next_offset。
pub async fn fetch_drama_feed(
    cell_id: &str,
    offset: u64,
    session_id: &str,
) -> Result<serde_json::Value, String> {
    let cell = if cell_id.trim().is_empty() {
        DRAMA_FEED_CELL
    } else {
        cell_id
    };
    let session_in = if session_id.is_empty() {
        String::new()
    } else {
        session_id.to_string()
    };
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut off = offset;
    let mut session = session_in;
    let mut has_more = true;
    for _ in 0..10 {
        if items.len() >= 6 || !has_more {
            break;
        }
        let v = drama_cell_page(cell, off, &session).await?;
        let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
        if let Some(s) = data.get("session_id").and_then(|x| x.as_str()) {
            if !s.is_empty() {
                session = s.to_string();
            }
        }
        has_more = data
            .get("has_more")
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        let next = data
            .get("next_offset")
            .and_then(|x| x.as_u64())
            .unwrap_or(off + 1);
        let vd = data
            .pointer("/cell_view/video_data")
            .and_then(|a| a.as_array())
            .cloned()
            .unwrap_or_default();
        if vd.is_empty() {
            break;
        }
        let before = items.len();
        for it in &vd {
            if let Some(m) = drama_feed_item(it) {
                let id = m
                    .get("drama_id")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                if !id.is_empty() && seen.insert(id) {
                    items.push(m);
                }
            }
        }
        if items.len() == before {
            break;
        }
        // 官方 next_offset 常回显当前偏移，需要自增游标继续抓取后续条目。
        off = if next > off { next } else { off + 1 };
    }
    Ok(json!({
        "items": items,
        "cell_id": cell,
        "offset": off,
        "session_id": session,
        "has_more": has_more,
        "source": "official"
    }))
}

/// 段评计数：官方 `/novel/commentapi/idea/list/{item_id}/v1/`（POST）。
/// 返回全书章节内每个段落的评论数。
pub async fn fetch_paragraph_comment_counts(
    item_id: &str,
) -> Result<serde_json::Value, String> {
    let body = json!({"para_index":0,"count":0,"sort":0,"cursor":""});
    let (status, v) = signed_post_full(
        API_HOST,
        &format!("/novel/commentapi/idea/list/{}/v1/", item_id),
        &[],
        &body,
    )
    .await?;
    if status != 200 {
        return Err(format!("段评计数 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "段评计数返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    map_para_counts(&v)
}

pub(crate) fn map_para_counts(v: &serde_json::Value) -> Result<serde_json::Value, String> {
    let data = v
        .pointer("/data/data")
        .and_then(|x| x.as_object())
        .ok_or("段评计数为空")?;
    let mut by_para = serde_json::Map::new();
    let mut total = 0u64;
    for (k, val) in data {
        if k.trim().parse::<u64>().is_err() {
            continue;
        }
        let c = val.get("count").and_then(|x| x.as_u64()).unwrap_or(0);
        by_para.insert(k.clone(), json!(c));
        total += c;
    }
    let item_version = v
        .pointer("/data/item_version")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("1");
    Ok(json!({
        "by_para": by_para,
        "total": total,
        "item_version": item_version,
        "source": "official"
    }))
}

pub(crate) fn para_comment_list_body(
    book_id: &str,
    item_id: &str,
    para_index: u64,
    item_version: &str,
    count: u64,
    cursor: &str,
    sort: u64,
) -> serde_json::Value {
    let mut bp = json!({ "para_index": para_index });
    if !item_version.is_empty() {
        bp["item_version"] = json!(item_version);
    }
    if !book_id.is_empty() {
        bp["book_id"] = json!(book_id);
    }
    if !item_id.is_empty() {
        bp["item_id"] = json!(item_id);
    }
    json!({
        "NovelCommonParam": {},
        "aid": 1967,
        "business_param": bp,
        "comment_source": 2,
        "comment_type": 1,
        "count": if count == 0 { 20 } else { count },
        "cursor": if cursor.is_empty() { "0" } else { cursor },
        "group_id": item_id,
        "group_type": 15,
        "server_channel": 0,
        "sort": sort,
    })
}

/// 段评单段列表：官方 `/novel/commentapi/comment/list/{group_id}/v1/`（POST）。
/// 反编译（0x140a8c9e8 分支）确证请求体字段与默认值：
/// `comment_source=1, server_channel=7, group_type=15, comment_type=2, sort=1,
/// count=20, cursor="0", business_param{para_index,item_version}`；group_id=章节 item_id。
pub async fn fetch_paragraph_comments(
    book_id: &str,
    item_id: &str,
    para_index: u64,
    item_version: &str,
    count: u64,
    cursor: &str,
    sort: u64,
) -> Result<serde_json::Value, String> {
    let body = para_comment_list_body(book_id, item_id, para_index, item_version, count, cursor, sort);
    let (status, v) = signed_post_full(
        API_HOST,
        &format!("/novel/commentapi/comment/list/{}/v1/", item_id),
        &[],
        &body,
    )
    .await?;
    if status != 200 {
        return Err(format!("段评列表 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "段评列表返回错误: code={:?} msg={} debug={}",
            v.get("code"),
            v.get("message").and_then(|m| m.as_str()).unwrap_or(""),
            v.get("debug_info").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(map_para_comments(&v))
}

pub(crate) fn map_para_comments(v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let info = data
        .get("common_list_info")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    // 新版 commentapi：data.data_list[{comment:{comment_id,common,expand,stat,user_action}}]
    let flat_item = |it: &serde_json::Value| -> Option<serde_json::Value> {
        let c = it.get("comment")?;
        let common = c.get("common").cloned().unwrap_or(serde_json::Value::Null);
        let expand = c.get("expand").cloned().unwrap_or(serde_json::Value::Null);
        let stat = c.get("stat").cloned().unwrap_or(serde_json::Value::Null);
        let base = common
            .pointer("/user_info/base_info")
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        let pos = expand.get("comment_pos").cloned().unwrap_or(serde_json::Value::Null);
        let text = common
            .pointer("/content/text")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let num = |x: &serde_json::Value| x.as_u64().unwrap_or(0);
        let comment_id = match c.get("comment_id") {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => String::new(),
        };
        if comment_id.is_empty() {
            return None;
        }
        Some(json!({
            "comment_id": comment_id,
            "text": text,
            "created_at": num(common.get("create_timestamp").unwrap_or(&serde_json::Value::Null)),
            "digg_count": num(stat.get("digg_count").unwrap_or(&serde_json::Value::Null)),
            "reply_count": num(stat.get("reply_count").unwrap_or(&serde_json::Value::Null)),
            "para_index": num(pos.get("start_para_index").unwrap_or(&serde_json::Value::Null)),
            "para_end_index": num(pos.get("end_para_index").unwrap_or(&serde_json::Value::Null))
                .max(num(pos.get("start_para_index").unwrap_or(&serde_json::Value::Null))),
            "score": "",
            "score_suffix_text": "",
            "is_author": base.get("is_author").and_then(|x| x.as_bool()).unwrap_or(false),
            "user_digg": c.get("user_action").and_then(|x| x.get("digg")).and_then(|x| x.as_bool()).unwrap_or(false),
            "user": {
                "avatar_url": base.get("user_avatar").cloned().unwrap_or(json!("")),
                "description": base.get("description").cloned().unwrap_or(json!("")),
                "is_author": base.get("is_author").and_then(|x| x.as_bool()).unwrap_or(false),
                "is_vip": base.get("is_vip").and_then(|x| x.as_bool()).unwrap_or(false),
                "user_id": base.get("user_id").cloned().unwrap_or(json!("")),
                "user_name": base.get("user_name").cloned().unwrap_or(json!(""))
            }
        }))
    };
    let items: Vec<serde_json::Value> = data
        .get("data_list")
        .and_then(|a| a.as_array())
        .map(|arr| arr.iter().filter_map(flat_item).collect())
        .unwrap_or_else(|| {
            data.get("data")
                .or_else(|| data.get("comment"))
                .or_else(|| data.get("comments"))
                .or_else(|| data.get("comment_list"))
                .and_then(|a| a.as_array())
                .cloned()
                .unwrap_or_default()
        });
    let item_version = data
        .get("item_version")
        .or_else(|| info.get("item_version"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    json!({
        "items": items,
        "cursor": info.get("cursor").or_else(|| data.get("cursor")).cloned().unwrap_or(json!("")),
        "has_more": info.get("has_more").or_else(|| data.get("has_more")).and_then(|x| x.as_bool()).unwrap_or(false),
        "total": info.get("total").or_else(|| data.get("total")).cloned().unwrap_or(serde_json::Value::Null),
        "book_score": data.get("book_score").cloned().unwrap_or(json!("")),
        "score_text": data.get("score_text").cloned().unwrap_or(json!("")),
        "score_count": data.get("score_count").cloned().unwrap_or(json!(0)),
        "item_version": item_version,
        "source": "official"
    })
}

const TTS_HOST: &str = "https://api-sinfonlinea.fanqiesdk.com";

/// 听书音色：官方 `/reading/bookapi/audio/toneinfo/` 返回 `tts_tones`/`recommend_tone`。
pub async fn fetch_audio_tones(book_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![("book_id".to_string(), book_id.to_string())];
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/audio/toneinfo/", &extra).await?;
    if status != 200 {
        return Err(format!("音色 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "音色返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let tones: Vec<serde_json::Value> = v
        .pointer("/data/tts_tones")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| {
                    let id = t.get("id").cloned()?;
                    let id_s = match &id {
                        serde_json::Value::Number(n) => n.to_string(),
                        serde_json::Value::String(s) => s.clone(),
                        _ => return None,
                    };
                    if id_s.is_empty() {
                        return None;
                    }
                    Some(json!({
                        "id": id_s,
                        "title": t.get("title").cloned().unwrap_or(serde_json::Value::Null),
                        "description": t.get("description").cloned().unwrap_or(serde_json::Value::Null),
                    }))
                })
                .take(60)
                .collect()
        })
        .unwrap_or_default();
    if tones.is_empty() {
        return Err("该书无可用音色".into());
    }
    let recommended = match v.pointer("/data/recommend_tone") {
        Some(serde_json::Value::Number(n)) => n.to_string(),
        Some(serde_json::Value::String(s)) => s.clone(),
        _ => tones
            .first()
            .and_then(|t| t.get("id"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    };
    Ok(json!({
        "tts_tones": tones,
        "fixed_tone": false,
        "recommended_tone": recommended,
        "narrators": [],
        "source": "official"
    }))
}

/// 解析 TTS `speech_text`：每行 `[start,0]<start,0,0>text`。
pub(crate) fn parse_speech_text(text: &str) -> Vec<serde_json::Value> {
    let mut cues = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if !line.starts_with('[') {
            continue;
        }
        let Some(rb) = line.find(']') else { continue };
        let Ok(start_ms) = line[1..rb]
            .split(',')
            .next()
            .unwrap_or("")
            .trim()
            .parse::<u64>()
        else {
            continue;
        };
        let rest = &line[rb + 1..];
        let body = rest.split_once('>').map(|(_, b)| b).unwrap_or(rest);
        let body = body.trim();
        if body.is_empty() {
            continue;
        }
        cues.push(json!({ "start_ms": start_ms, "text": body }));
    }
    cues
}

/// 听书时间轴：官方 TTS `speech/text/v1/`（item_id + 有效 tone_id）。
pub async fn fetch_audio_timeline(
    item_id: &str,
    tone_id: &str,
    _genre: &str,
) -> Result<serde_json::Value, String> {
    let mut tried: Vec<String> = Vec::new();
    let mut candidates: Vec<String> = Vec::new();
    for t in [tone_id.trim(), "4", "1"] {
        if !t.is_empty() && !candidates.iter().any(|x| x == t) {
            candidates.push(t.to_string());
        }
    }
    let client = client()?;
    for tone in candidates {
        tried.push(tone.clone());
        let url = format!(
            "{}/api/novel/audio/speech/text/v1/?text=&tone_id={}&item_id={}",
            TTS_HOST, tone, item_id
        );
        let resp = match client
            .get(&url)
            .timeout(Duration::from_secs(8))
            .header("User-Agent", UA)
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => continue,
        };
        let v: serde_json::Value = match resp.json().await {
            Ok(v) => v,
            Err(_) => continue,
        };
        if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
            continue;
        }
        let speech = v
            .pointer("/data/speech_text")
            .and_then(|x| x.as_str())
            .unwrap_or("");
        let cues = parse_speech_text(speech);
        if cues.is_empty() {
            continue;
        }
        return Ok(json!({ "cues": cues, "tone_id": tone, "source": "official" }));
    }
    Err(format!("TTS 时间轴获取失败（tone 尝试 {:?}）", tried))
}

/// 官方 playinfo 的关键字段（直链/加密/时长/大小/编码）。
#[derive(Debug, Clone, Default)]
pub(crate) struct AudioPlayInfo {
    pub main_url: String,
    pub backup_url: String,
    pub is_encrypt: bool,
    pub encryption_key: Option<String>,
    pub duration_ms: u64,
    pub size: u64,
    pub mime: String,
}

impl AudioPlayInfo {
    /// 主链接优先，缺失时退回 backup；两者都没有即显式失败。
    pub(crate) fn stream_url(&self) -> Result<String, String> {
        if !self.main_url.is_empty() {
            return Ok(self.main_url.clone());
        }
        if !self.backup_url.is_empty() {
            return Ok(self.backup_url.clone());
        }
        Err("音频播放信息无播放地址".into())
    }
}

/// 固化 playinfo 解析（`data[0]`），不触网，供单测覆盖。
pub(crate) fn parse_audio_playinfo(v: &serde_json::Value) -> Result<AudioPlayInfo, String> {
    let it = match v.pointer("/data/0") {
        Some(x) if x.is_object() => x,
        _ => return Err("音频播放信息无数据".into()),
    };
    let s = |k: &str| {
        it.get(k)
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string()
    };
    let mut info = AudioPlayInfo {
        main_url: s("main_url"),
        backup_url: s("backup_url"),
        is_encrypt: it
            .get("is_encrypt")
            .and_then(|x| x.as_bool())
            .unwrap_or(false),
        encryption_key: it
            .get("encryption_key")
            .and_then(|x| x.as_str())
            .filter(|x| !x.is_empty())
            .map(String::from),
        mime: "audio/mp4".to_string(),
        ..Default::default()
    };
    if let Some(vm) = it
        .get("video_model")
        .and_then(|x| x.as_str())
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
    {
        if let Some(d) = vm.get("video_duration").and_then(|x| x.as_f64()) {
            info.duration_ms = (d * 1000.0).round() as u64;
        }
        if let Some(meta) = vm.pointer("/video_list/0/video_meta") {
            if let Some(sz) = meta.get("size").and_then(|x| x.as_u64()) {
                info.size = sz;
            }
            if let Some(vt) = meta.get("vtype").and_then(|x| x.as_str()) {
                if matches!(vt.to_ascii_lowercase().as_str(), "m4a" | "aac" | "mp4") {
                    info.mime = "audio/mp4".to_string();
                }
            }
        }
    }
    if info.main_url.is_empty() && info.backup_url.is_empty() {
        return Err("音频播放信息无播放地址".into());
    }
    Ok(info)
}

/// 听书音频：官方 `/reading/reader/audio/playinfo/`（item_ids 复数 + tone_id + genre）。
/// 官方音频为 CENC(spade) 加密：显式回退（日志标注 source/fallback），由前端切系统朗读。
pub async fn fetch_audio_chapter(
    book_id: &str,
    item_id: &str,
    tone_id: &str,
) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("book_id".to_string(), book_id.to_string()),
        ("item_ids".to_string(), item_id.to_string()),
        ("tone_id".to_string(), tone_id.to_string()),
        ("genre".to_string(), "1".to_string()),
    ];
    let (status, v) =
        signed_get_full_rotating(API_HOST, "/reading/reader/audio/playinfo/", &extra).await?;
    if status != 200 {
        return Err(format!("音频播放信息 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "音频 playinfo 返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let info = parse_audio_playinfo(&v)?;
    let url = info.stream_url()?;
    let resp = client()?
        .get(&url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("音频下载失败: {}", e))?;
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("音频读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err("音频为空".into());
    }
    let mut out_bytes = bytes.to_vec();
    let mut decrypted = false;
    if info.is_encrypt {
        let key_b64 = info
            .encryption_key
            .as_deref()
            .ok_or("官方音频为加密流但缺少 spade_a")?;
        let key = spade_decode_key(key_b64)?;
        match cenc_decrypt_m4a(&mut out_bytes, &key) {
            Ok(n) => {
                decrypted = true;
                eprintln!(
                    "[audio_chapter] source=official cenc=spade samples={} book={} item={} tone={}",
                    n, book_id, item_id, tone_id
                );
            }
            Err(e) => {
                eprintln!(
                    "[audio_chapter] source=official fallback=tts reason={} book={} item={} tone={}",
                    e, book_id, item_id, tone_id
                );
                return Err(format!("官方音频 CENC 解密失败：{}", e));
            }
        }
    }
    let size = out_bytes.len() as u64;
    eprintln!(
        "[audio_chapter] source=official cenc={} book={} item={} tone={} bytes={}",
        decrypted, book_id, item_id, tone_id, size
    );
    Ok(json!({
        "data": B64.encode(&out_bytes),
        "mime": info.mime,
        "size": size,
        "duration": info.duration_ms,
        "offline": false,
        "cached": false,
        "source": "official"
    }))
}


// ---------- V5 播放请求组装（注入身份；离线可测） ----------

#[derive(Debug, Clone)]
pub struct V5Identity {
    pub cdid: String,
    pub iid: String,
}

#[derive(Debug, Clone)]
pub struct V5PlayRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub ticket_ts_ms: u64,
    pub ticket: u32,
    pub sig_hex: String,
}

/// 原版播放配置串（0x1414b941d），参与 MD5(config)。
pub(crate) const V5_PLAY_CONFIG: &str = r#"{"cmr":16777216,"cmr2":16777216,"un_h":11,"vpn":0,"kd":0,"dyn":"","do":1,"tk":true}"#;

/// 凤凰 V5 播放 query（30+1 项，来自 0x140a83400 表；含注入身份字段）。
pub(crate) fn v5_play_query(identity: &V5Identity, item_id: &str, ts_ms: u64) -> Vec<(String, String)> {
    let s = |k: &str, v: &str| (k.to_string(), v.to_string());
    vec![
        s("device_platform", "android"),
        s("os", "android"),
        s("ssmix", "a"),
        s("_rticket", &ts_ms.to_string()),
        s("cdid", &identity.cdid),
        s("channel", "vivo_8662_64"),
        s("aid", "8662"),
        s("app_name", "novelread"),
        s("version_code", "74332"),
        s("version_name", "7.4.3.32"),
        s("manifest_version_code", "74332"),
        s("update_version_code", "74332"),
        s("resolution", "1920*1080"),
        s("dpi", "280"),
        s("device_type", "PGT-AN10"),
        s("device_brand", "HONOR"),
        s("language", "zh"),
        s("os_api", "31"),
        s("os_version", "12"),
        s("ac", "wifi"),
        s("host_abi", "arm64-v8a"),
        s("dragon_device_type", "phone"),
        s("pv_player", "74332"),
        s("compliance_status", "0"),
        s("need_personal_recommend", "1"),
        s("player_so_load", "1"),
        s("is_android_pad_screen", "0"),
        s("rom_version", "V417IR+release-keys"),
        s("iid", &identity.iid),
        s("video_id", item_id),
    ]
}

/// 组装可发送的 V5 播放请求（不发送）。头映射为逆向假设：x-helios=hex(sig20)、x-ss-stub=base64(sig20)。
pub(crate) fn build_v5_play_request_at(
    identity: &V5Identity,
    item_id: &str,
    ts_ms0: u64,
) -> Result<V5PlayRequest, String> {
    use md5::Md5;
    use md5::Digest as _;
    let md5_config: [u8; 16] = {
        let d = Md5::digest(V5_PLAY_CONFIG.as_bytes());
        let mut a = [0u8; 16];
        a.copy_from_slice(&d);
        a
    };
    let ts_sec = (ts_ms0 / 1000) as u32;
    let (ts_ms, ticket) = {
        let mut found = None;
        for k in 0..1024u64 {
            let ts = ts_ms0 + k;
            let q = v5_play_query(identity, item_id, ts);
            let query = encode_query(&q);
            let sm3 = argus_builder::sm3_bytes(query.as_bytes());
            let t = v5_branch_ticket(&sm3, &md5_config, ts_sec);
            if t & 0xf == 0xc {
                found = Some((ts, t));
                break;
            }
        }
        found.ok_or("V5 branch-12 票据搜索失败")?
    };
    let q = v5_play_query(identity, item_id, ts_ms);
    let query = encode_query(&q);
    let sm3 = argus_builder::sm3_bytes(query.as_bytes());
    let sig = v5_sign_cipher(&sm3, &md5_config, ts_sec);
    let sig_hex: String = sig.iter().map(|b| format!("{:02x}", b)).collect();
    let sig_b64 = B64.encode(sig);
    let url = format!(
        "{}{}?{}",
        API_HOST,
        "/novel/player/multi_video_model/player/v1",
        query
    );
    Ok(V5PlayRequest {
        url,
        headers: vec![
            ("x-helios".to_string(), sig_hex.clone()),
            ("x-ss-stub".to_string(), sig_b64),
            ("x-khronos".to_string(), ts_sec.to_string()),
            (
                "User-Agent".to_string(),
                "com.phoenix.read/73932 (Linux; U; Android 12; zh_CN_#Hans; PGT-AN10; Build/V417IR;tt-ok/3.12.13.20)".to_string(),
            ),
        ],
        ticket_ts_ms: ts_ms,
        ticket,
        sig_hex,
    })
}

pub(crate) fn build_v5_play_request(
    identity: &V5Identity,
    item_id: &str,
) -> Result<V5PlayRequest, String> {
    build_v5_play_request_at(identity, item_id, now_ms())
}

/// 身份来源（当前无本地缓存/注册来源 → None）；供决派层显式回退。
pub(crate) fn load_v5_identity() -> Option<V5Identity> {
    None
}

// ---------- V5 签名函数 0x140a78390（机器码定标：96 轮变体 + 20B 输出） ----------

fn v5_rot(x: u32, n: u32) -> u32 {
    x.rotate_right(n & 31)
}

fn v5_rol(x: u32, n: u32) -> u32 {
    x.rotate_left(n & 31)
}

/// 原版 `0x140a78390`：输入 SM3(query 32B) + MD5(config 16B) + ts(u32)，输出 20B 签名。
pub(crate) fn v5_sign_cipher(sm3: &[u8; 32], md5: &[u8; 16], ts: u32) -> [u8; 20] {
    let cl_k = ts.wrapping_add(3) & 31;
    let mut k = [0u32; 64];
    for i in 0..64 {
        let w = u32::from_le_bytes([
            V5_SIGN_K_TABLE[4 * i],
            V5_SIGN_K_TABLE[4 * i + 1],
            V5_SIGN_K_TABLE[4 * i + 2],
            V5_SIGN_K_TABLE[4 * i + 3],
        ]);
        k[i] = v5_rot(w, cl_k);
    }
    let s2 = ts.wrapping_add(0x9d4a_97c2) & 31;
    let iv0: [u32; 8] = [
        0x7aba4fc8, 0x67166507, 0x6403fa00, 0x340f512f, 0x3aab4d10, 0xb31d643a, 0xab4fabed,
        0x804b3850,
    ];
    let mut h = [0u32; 8];
    for i in 0..8 {
        h[i] = v5_rot(iv0[i], s2);
    }
    let tag = {
        let cl = (ts & 7) ^ 4;
        ((0xd7d7u32 >> cl & 0xff) << 24)
            | ((0x6161_0000u32 >> cl) & 0xff_0000)
            | ((0x45_4500u32 >> cl) & 0xff00)
            | ((0xfafau32 >> cl) & 0xff)
    };
    let mut block = [0u8; 64];
    block[..32].copy_from_slice(sm3);
    block[32..48].copy_from_slice(md5);
    block[48..52].copy_from_slice(&ts.to_le_bytes());
    block[52..56].copy_from_slice(&tag.to_le_bytes());
    block[56..60].copy_from_slice(&0u32.to_le_bytes());
    block[60..64].copy_from_slice(&0xa001_0000u32.to_le_bytes());

    let mut w = [0u32; 128];
    for i in 0..16 {
        w[i] = u32::from_be_bytes([
            block[4 * i],
            block[4 * i + 1],
            block[4 * i + 2],
            block[4 * i + 3],
        ]);
    }
    for i in 0..112 {
        let x = w[i + 1];
        let y = w[i + 14];
        let sx = x.rotate_right(7) ^ x.rotate_right(18) ^ (x >> 3);
        let sy = y.rotate_right(17) ^ y.rotate_right(19) ^ (y >> 10);
        w[i + 16] = sy
            .wrapping_add(w[i + 9])
            .wrapping_add(w[i])
            .wrapping_add(sx);
    }

    let mut s = [0u32; 0x44];
    let mut put = |off: usize, v: u32| {
        s[off / 4] = v;
    };
    put(0xf0, h[0]);
    put(0xe8, h[0]);
    put(0xd0, h[1]);
    put(0xf4, h[1]);
    put(0xd8, h[2]);
    put(0xf8, h[2]);
    put(0xd4, h[3]);
    put(0xfc, h[3]);
    put(0xec, h[4]);
    put(0x100, h[4]);
    put(0xe4, h[5]);
    put(0x104, h[5]);
    put(0xe0, h[6]);
    put(0x108, h[6]);
    put(0xdc, h[7]);
    let g = |s: &[u32; 0x44], off: usize| s[off / 4];

    let mut eax = h[0];
    let mut r9 = h[7];
    let mut r11 = 0u32;
    for i in 0..96usize {
        let mut r11v = g(&s, 0xf4);
        let mut r15 = r11v;
        let mut r10 = r11v;
        let r14 = g(&s, 0x100);
        eax ^= r14;
        eax &= r11v;
        r11v = v5_rol(r11v, 7);
        r15 = v5_rol(r15, 21);
        r10 = v5_rol(r10, 26);
        r10 ^= r15;
        r10 ^= r11v;
        r15 = g(&s, 0xfc);
        let mut r12 = r15;
        let mut edx = r15;
        edx = v5_rol(edx, 30);
        r12 = v5_rol(r12, 19);
        r12 ^= edx;
        r11v = g(&s, 0x104);
        edx = r11v;
        edx |= r15;
        r11v &= r15;
        r15 = v5_rol(r15, 10);
        r15 ^= r12;
        let idx = (i + 0x42) & 0x7f;
        r10 = r10.wrapping_add(w[idx]);
        let ecx = g(&s, 0x108);
        r10 = r10.wrapping_add(k[(i + 0x42) & 0x3f]);
        let q100 = g(&s, 0x100);
        edx &= g(&s, 0xf8);
        let win = [
            g(&s, 0xf0),
            g(&s, 0xf4),
            g(&s, 0xf8),
            g(&s, 0xfc),
            q100,
            g(&s, 0x104),
            g(&s, 0x108),
        ];
        s[0xf4 / 4] = win[0];
        s[0xf8 / 4] = win[1];
        s[0xfc / 4] = win[2];
        s[0x100 / 4] = win[3];
        s[0x104 / 4] = win[4];
        s[0x108 / 4] = win[5];
        s[0x10c / 4] = win[6];
        r11v |= edx;
        r11v = r11v.wrapping_add(r15);
        eax ^= r14;
        eax = eax.wrapping_add(ecx);
        eax = eax.wrapping_add(r10);
        r11v = r11v.wrapping_add(eax);
        eax = eax.wrapping_add(r9);
        s[0xf0 / 4] = eax;
        r9 = r11v;
        r11 = r11v;
    }

    let ecx0 = g(&s, 0xec).wrapping_add(g(&s, 0x100));
    eax = eax.wrapping_add(g(&s, 0xe8));
    let o0 = (eax ^ ecx0).swap_bytes();
    let mut r8d = o0 & 0xff;
    let mut ecx = r8d ^ 0x3524_54a4;
    let mut r9d = ecx << 11;
    let mut esi = ((o0 >> 8) & 0xff) | r9d;
    r9d = o0 >> 16;
    ecx >>= 5;
    ecx ^= r8d;
    ecx ^= esi;
    let ebx = o0 >> 24;
    ecx ^= 0xcadb_ab5b;
    r8d = (ecx >> 3) ^ ecx;
    ecx <<= 7;
    r9d = ((r9d & 0xff) ^ ecx) ^ r8d;
    let mut ecx2 = r9d << 11;
    ecx2 |= ebx;
    let edx0 = g(&s, 0xe4).wrapping_add(g(&s, 0x104));
    let mut r8q = (r9d >> 5) ^ r9d;
    let mut r10d = g(&s, 0xd0).wrapping_add(g(&s, 0xf4));
    r10d ^= edx0;
    let o1 = r10d.swap_bytes();
    let mut edx = o1;
    r8q ^= ecx2;
    let mut ecx3 = !r8q;
    let r9q = ecx3 >> 3;
    let mut r10q = ecx3 << 7;
    let mut esi2 = (edx & 0xff) ^ r10q;
    esi2 ^= r9q;
    ecx3 ^= esi2;
    let r9w = ecx3 << 11;
    let mut ebx2 = (edx >> 8) & 0xff;
    ebx2 |= r9w;
    let mut ecx4 = (ecx3 >> 5) ^ r8q;
    let mut r8w = edx >> 16;
    ecx4 ^= ebx2;
    let ebx3 = edx >> 24;
    ecx4 ^= esi2;
    let r9e = (ecx4 >> 3) ^ ecx4;
    let mut ecx5 = ecx4 << 7;
    let mut r10e = (r8w & 0xff) ^ ecx5;
    r10e ^= r9e;
    let mut ecx6 = r10e << 11;
    ecx6 |= ebx3;
    let mut r8e = r10e;
    let r9r = g(&s, 0xe0).wrapping_add(g(&s, 0x108));
    r8e = (r8e >> 5) ^ r10e;
    let edx2 = g(&s, 0xd8).wrapping_add(g(&s, 0xf8)) ^ r9r;
    let o2 = edx2.swap_bytes();
    r8e ^= ecx6;
    let mut ecx7 = !r8e;
    let r9t = ecx7 >> 3;
    let mut r10t = ecx7 << 7;
    let mut esi3 = (o2 & 0xff) ^ r10t;
    esi3 ^= r9t;
    ecx7 ^= esi3;
    let r9y = ecx7 << 11;
    let mut ebx4 = (o2 >> 8) & 0xff;
    ebx4 |= r9y;
    let mut ecx8 = (ecx7 >> 5) ^ r8e;
    r8w = o2 >> 16;
    ecx8 ^= ebx4;
    ecx8 ^= esi3;
    let r9u = (ecx8 >> 3) ^ ecx8;
    let mut ecx9 = ecx8 << 7;
    let mut r8u = (r8w & 0xff) ^ ecx9;
    r8u ^= r9u;
    let ecx10 = o2 >> 24;
    let mut r9i = r8u << 11;
    r9i |= ecx10;
    let r11d = r11.wrapping_add(g(&s, 0xdc));
    let edx3 = g(&s, 0xd4).wrapping_add(g(&s, 0xfc));
    let o3 = (r11d ^ edx3).swap_bytes();
    let o4 = (((r8u >> 5) ^ r8u ^ r9i) & 0xffff_ffdb) ^ 0xfeff_ffff;

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&o0.to_le_bytes());
    out[4..8].copy_from_slice(&o1.to_le_bytes());
    out[8..12].copy_from_slice(&o2.to_le_bytes());
    out[12..16].copy_from_slice(&o3.to_le_bytes());
    out[16..20].copy_from_slice(&o4.to_le_bytes());
    out
}

// ---------- 原版 V5 签名 K 表（0x1414b90c0，256B；随附校验和） ----------
#[allow(dead_code)]
pub(crate) const V5_SIGN_K_TABLE: [u8; 256] = [175,79,182,235,194,220,170,7,191,135,49,207,255,56,17,224,255,252,11,109,190,163,48,90,56,214,26,180,184,14,24,52,111,235,51,242,204,132,165,177,199,13,195,204,81,219,209,71,222,83,86,213,161,79,168,112,18,60,71,87,136,2,111,247,10,127,7,44,208,202,13,218,108,111,184,251,0,207,196,253,13,2,138,104,166,198,118,230,139,51,214,140,14,141,60,26,107,176,232,204,11,237,208,106,23,39,82,160,131,172,113,220,113,219,133,34,166,221,180,213,80,134,111,115,108,48,96,101,166,226,124,97,126,65,35,228,67,225,64,10,50,64,78,84,42,251,223,136,224,26,108,113,136,122,70,76,179,59,178,5,102,184,208,225,184,220,163,186,211,116,51,174,80,26,56,195,91,247,2,23,104,163,109,254,72,207,180,240,184,251,15,78,13,209,170,114,61,58,197,38,246,224,188,242,129,117,85,180,221,127,37,74,162,130,49,140,134,59,11,171,20,251,93,61,52,54,16,79,215,82,123,211,22,255,78,68,209,51,10,235,110,111,168,108,167,75,40,0,250,124,56,8,134,117,179,95];

// ---------- branch-12 播放票据（原版 playback_v5 0x140a87100） ----------

fn v5_mix(mut u: u32, data: &[u8]) -> u32 {
    for (i, &b) in data.iter().enumerate() {
        if i & 1 == 0 {
            u = (u << 6) ^ (u >> 4) ^ u ^ (b as u32);
        } else {
            u = !(((u << 12) | (b as u32)) ^ (u >> 7) ^ u);
        }
    }
    u
}

/// 原版 `0x140a87100`：hash(sm3(query), md5(config), ts_sec)。
pub(crate) fn v5_branch_ticket(sm3_query: &[u8; 32], md5_config: &[u8; 16], ts_sec: u32) -> u32 {
    let mut u = v5_mix(0x2023_0928, sm3_query);
    u = v5_mix(u, md5_config);
    u = (ts_sec & 0xff) ^ (u << 6) ^ (u >> 4) ^ u;
    u = ((ts_sec >> 8 & 0xff) | (u << 12)) ^ (u >> 7) ^ u;
    let v1 = !u;
    let v2 = (ts_sec >> 16 & 0xff) ^ (v1 << 6) ^ (v1 >> 4);
    let v1 = v1 ^ v2;
    (v1 >> 7) ^ u ^ ((ts_sec >> 24) | (v1 << 12)) ^ v2
}

/// 原版在 query 里把 `_rticket` 时间戳逐毫秒试探，直到票据低 4 位 == 0xC（branch-12）。
pub(crate) fn find_branch12_ticket<F: FnMut(u64) -> [u8; 32]>(
    md5_config: &[u8; 16],
    ts_ms_base: u64,
    ts_sec: u32,
    max_tries: usize,
    mut sm3_of_query: F,
) -> Option<(u64, u32)> {
    for k in 0..max_tries {
        let ts = ts_ms_base + k as u64;
        let sm3 = sm3_of_query(ts);
        let ticket = v5_branch_ticket(&sm3, md5_config, ts_sec);
        if ticket & 0xf == 0xc {
            return Some((ts, ticket));
        }
    }
    None
}

// ---------- spade / CENC 音频解密（原版 cenc.rs 逆向） ----------

fn spade_b64_decode(s: &str) -> Result<Vec<u8>, String> {
    let norm: String = s
        .chars()
        .map(|c| match c {
            '-' => '+',
            '_' => '/',
            c => c,
        })
        .collect();
    B64.decode(norm.as_bytes())
        .map_err(|e| format!("spade_a base64 解码失败: {}", e))
}

/// 原版 `cenc.rs` 0x140ac30f0：base64 → 去首字节 → 异或链(0xf6/0x55, 减 popcount+0x15) → hex → 16B key。
pub(crate) fn spade_decode_key(spade_b64: &str) -> Result<[u8; 16], String> {
    let d = spade_b64_decode(spade_b64)?;
    if d.len() < 4 {
        return Err("spade_a 数据过短".into());
    }
    let x = (d[0] ^ d[1] ^ d[2]) as usize;
    let n = (d.len() + 0x2f).saturating_sub(x);
    let cnt = n.min(d.len() - 1);
    if cnt < 0x21 {
        return Err("spade_a 长度不足".into());
    }
    let mut buf = d[1..1 + cnt].to_vec();
    let mut p: u8 = 0xf6;
    let mut q: u8 = 0x55;
    for i in 0..cnt {
        let even = i & 1 == 0;
        let a = if even { p } else { q };
        let b2 = buf[i];
        if even {
            p = b2;
        } else {
            q = b2;
        }
        let pc = (i as u64).count_ones() as u8;
        buf[i] = (a ^ b2).wrapping_sub(pc).wrapping_sub(0x15);
    }
    let nib = |c: u8| -> Result<u8, String> {
        match c {
            b'0'..=b'9' => Ok(c - b'0'),
            b'a'..=b'f' => Ok(c - b'a' + 10),
            b'A'..=b'F' => Ok(c - b'A' + 10),
            _ => Err("spade_a 载荷含非 hex 字符".into()),
        }
    };
    let mut key = [0u8; 16];
    for i in 1..=16usize {
        let hi = nib(buf[2 * i - 1])?;
        let lo = nib(buf[2 * i])?;
        key[i - 1] = (hi << 4) | lo;
    }
    Ok(key)
}

fn cenc_counter(iv8: &[u8; 8]) -> [u8; 16] {
    let mut c = [0u8; 16];
    c[..8].copy_from_slice(iv8);
    c
}

/// CENC AES-CTR：counter 为 16B，每块后自增低 64 位（大端）。
pub(crate) fn aes_ctr_xor(key: &[u8; 16], counter: &mut [u8; 16], data: &mut [u8]) {
    use aes::cipher::generic_array::GenericArray;
    use aes::cipher::{BlockEncrypt, KeyInit};
    let cipher = aes::Aes128::new(GenericArray::from_slice(key));
    let mut off = 0usize;
    while off < data.len() {
        let mut block = GenericArray::clone_from_slice(&counter[..]);
        cipher.encrypt_block(&mut block);
        let n = (data.len() - off).min(16);
        for i in 0..n {
            data[off + i] ^= block[i];
        }
        let ctr = u64::from_be_bytes(counter[8..16].try_into().unwrap()).wrapping_add(1);
        counter[8..16].copy_from_slice(&ctr.to_be_bytes());
        off += n;
    }
}

#[derive(Default)]
struct CencTrack {
    scheme: String,
    iv_size: usize,
    sample_sizes: Vec<u32>,
    chunk_offsets: Vec<u64>,
    stsc: Vec<(u32, u32)>,
    ivs: Vec<Vec<u8>>,
    // 视频子样本加密：每样本 Some([(clear_bytes, protected_bytes), ...])
    subsamples: Vec<Option<Vec<(u16, u32)>>>,
}

fn be32(b: &[u8], o: usize) -> u32 {
    u32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

fn walk_boxes(b: &[u8], mut off: usize, end: usize, mut f: impl FnMut(&[u8; 4], usize, usize, &[u8])) {
    let end = end.min(b.len());
    while off + 8 <= end {
        let mut size = be32(b, off) as usize;
        let tag: [u8; 4] = [b[off + 4], b[off + 5], b[off + 6], b[off + 7]];
        let mut hdr = 8usize;
        if size == 1 {
            if off + 16 > end {
                break;
            }
            let hi = be32(b, off + 8) as u64;
            let lo = be32(b, off + 12) as u64;
            size = ((hi << 32) | lo) as usize;
            hdr = 16;
        } else if size == 0 {
            size = end - off;
        }
        if size < hdr || off + size > end {
            break;
        }
        f(&tag, off, off + size, &b[off + hdr..off + size]);
        off += size;
    }
}

fn cenc_tracks(data: &[u8]) -> Vec<CencTrack> {
    let mut partials: Vec<CencTrack> = Vec::new();
    collect_tracks(data, &mut partials, 0);
    partials
        .into_iter()
        .filter(|t| !t.sample_sizes.is_empty() && !t.chunk_offsets.is_empty() && !t.ivs.is_empty())
        .map(|mut t| {
            if t.scheme.is_empty() {
                t.scheme = "cenc".to_string();
            }
            t
        })
        .collect()
}

fn collect_tracks(b: &[u8], out: &mut Vec<CencTrack>, depth: usize) {
    if depth > 8 {
        return;
    }
    walk_boxes(b, 0, b.len(), |t, _o, _e, d| {
        if t == b"trak" {
            let mut track = CencTrack::default();
            scan_track(d, &mut track, 0);
            out.push(track);
        } else {
            collect_tracks(d, out, depth + 1);
        }
    });
}

fn scan_track(b: &[u8], track: &mut CencTrack, depth: usize) {
    if depth > 10 {
        return;
    }
    walk_boxes(b, 0, b.len(), |t, _o, _e, d| match t {
        b"stsz" if d.len() >= 12 => {
            let const_size = be32(d, 4) as usize;
            let count = be32(d, 8) as usize;
            if const_size == 0 && d.len() >= 12 + 4 * count {
                for i in 0..count {
                    track.sample_sizes.push(be32(d, 12 + 4 * i));
                }
            } else if const_size != 0 {
                track.sample_sizes = vec![const_size as u32; count];
            }
        }
        b"stco" if d.len() >= 8 => {
            let n = (be32(d, 4) as usize).min((d.len() - 8) / 4);
            for i in 0..n {
                track.chunk_offsets.push(be32(d, 8 + 4 * i) as u64);
            }
        }
        b"co64" if d.len() >= 8 => {
            let n = (be32(d, 4) as usize).min((d.len() - 8) / 8);
            for i in 0..n {
                let hi = be32(d, 8 + 8 * i) as u64;
                let lo = be32(d, 12 + 8 * i) as u64;
                track.chunk_offsets.push((hi << 32) | lo);
            }
        }
        b"stsc" if d.len() >= 8 => {
            let n = (be32(d, 4) as usize).min((d.len() - 8) / 12);
            for i in 0..n {
                track.stsc.push((be32(d, 8 + 12 * i), be32(d, 12 + 12 * i)));
            }
        }
        b"senc" if d.len() >= 8 => {
            let count = be32(d, 4) as usize;
            let flags = be32(d, 0) & 0xff_ffff;
            let subsample_mode = flags & 0x2 != 0;
            let ivsz = track.iv_size;
            if ivsz > 0 {
                let mut pos = 8usize;
                for _ in 0..count {
                    if pos + ivsz > d.len() {
                        break;
                    }
                    track.ivs.push(d[pos..pos + ivsz].to_vec());
                    pos += ivsz;
                    if subsample_mode && pos + 2 <= d.len() {
                        let n = u16::from_be_bytes([d[pos], d[pos + 1]]) as usize;
                        pos += 2;
                        let mut subs = Vec::with_capacity(n);
                        for _ in 0..n {
                            if pos + 6 > d.len() {
                                break;
                            }
                            let clear = u16::from_be_bytes([d[pos], d[pos + 1]]);
                            let prot = be32(d, pos + 2);
                            subs.push((clear, prot));
                            pos += 6;
                        }
                        track.subsamples.push(Some(subs));
                    } else if subsample_mode {
                        track.subsamples.push(Some(Vec::new()));
                    } else {
                        track.subsamples.push(None);
                    }
                }
            }
        }
        b"tenc" if d.len() >= 8 => {
            track.iv_size = d[7] as usize;
        }
        b"schm" if d.len() >= 8 => {
            track.scheme = String::from_utf8_lossy(&d[4..8]).to_string();
        }
        b"stsd" if d.len() >= 8 => {
            scan_track(&d[8..], track, depth + 1);
        }
        b"enca" if d.len() >= 28 => {
            scan_track(&d[28..], track, depth + 1);
        }
        b"encv" if d.len() >= 78 => {
            scan_track(&d[78..], track, depth + 1);
        }
        b"moov" | b"trak" | b"mdia" | b"minf" | b"stbl" | b"sinf" | b"schi" => {
            scan_track(d, track, depth + 1);
        }
        _ => {}
    });
}

fn sample_offsets(t: &CencTrack) -> Result<Vec<u64>, String> {
    if t.stsc.is_empty() {
        return Err("CENC：缺少 stsc".into());
    }
    let mut out = Vec::with_capacity(t.sample_sizes.len());
    let mut sample_idx = 0usize;
    for (ci, &chunk_off) in t.chunk_offsets.iter().enumerate() {
        let chunk_no = ci as u32 + 1;
        let spc = t
            .stsc
            .iter()
            .take_while(|(f, _)| *f <= chunk_no)
            .last()
            .map(|(_, s)| *s)
            .unwrap_or(0) as usize;
        let mut cur = chunk_off;
        for _ in 0..spc {
            if sample_idx >= t.sample_sizes.len() {
                break;
            }
            out.push(cur);
            cur += t.sample_sizes[sample_idx] as u64;
            sample_idx += 1;
        }
        if sample_idx >= t.sample_sizes.len() {
            break;
        }
    }
    if out.len() != t.sample_sizes.len() {
        return Err(format!(
            "CENC：样本偏移数量不匹配 ({} != {})",
            out.len(),
            t.sample_sizes.len()
        ));
    }
    Ok(out)
}

/// 解密 CENC(scheme=cenc, AES-CTR) 文件中的所有含 senc 轨道（音频整样本 / 视频子样本）；
/// 返回解密样本总数。
pub(crate) fn cenc_decrypt_m4a(file: &mut [u8], key: &[u8; 16]) -> Result<usize, String> {
    let tracks = cenc_tracks(file);
    if tracks.is_empty() {
        return Err("CENC：未找到含 senc 的轨道".into());
    }
    let mut total = 0usize;
    for track in &tracks {
        if !track.scheme.eq_ignore_ascii_case("cenc") {
            return Err(format!("CENC：不支持的 scheme {}", track.scheme));
        }
        if track.iv_size != 8 {
            return Err(format!("CENC：不支持的 IV 长度 {}", track.iv_size));
        }
        let offsets = sample_offsets(track)?;
        for i in 0..offsets.len() {
            let off = offsets[i] as usize;
            let size = track.sample_sizes[i] as usize;
            if off + size > file.len() {
                return Err(format!("CENC：样本 {} 越界", i));
            }
            let iv: [u8; 8] = track.ivs[i]
                .as_slice()
                .try_into()
                .map_err(|_| "CENC：IV 长度异常")?;
            let mut counter = cenc_counter(&iv);
            match track.subsamples.get(i).and_then(|s| s.as_ref()) {
                None => aes_ctr_xor(key, &mut counter, &mut file[off..off + size]),
                Some(subs) => {
                    let mut cur = off;
                    let mut consumed = 0usize;
                    for &(clear, prot) in subs {
                        cur += clear as usize;
                        consumed += clear as usize + prot as usize;
                        if prot > 0 {
                            if cur + prot as usize > file.len() {
                                return Err(format!("CENC：子样本越界（样本 {}）", i));
                            }
                            aes_ctr_xor(key, &mut counter, &mut file[cur..cur + prot as usize]);
                            cur += prot as usize;
                        }
                    }
                    if consumed != size && !subs.is_empty() {
                        return Err(format!(
                            "CENC：子样本长度不匹配（样本 {}，{} != {}）",
                            i, consumed, size
                        ));
                    }
                }
            }
        }
        total += offsets.len();
    }
    Ok(total)
}

/// 榜单分支参数集（原版 `0x1408eba10` rank 分支反编译键位；离线可断言）。
pub(crate) fn drama_rank_params(offset: u64) -> Vec<(String, String)> {
    let s = |k: &str, v: &str| (k.to_string(), v.to_string());
    vec![
        s("cell_id", "7098235271900037133"),
        s("algo_type", "550"),
        s("algo", "101"),
        s("rank_sub_info_id", "0"),
        s("rank_sub_info_type", "0"),
        s("genre_tab", "42100"),
        s("change_type", "0"),
        s("cell_gender", "0"),
        s("gender_list_type", "0"),
        s("list_type", "0"),
        s("dailyrank_list_style_type", "0"),
        s("client_req_type", "0"),
        s("web_page_key", "common-rank-list-v1"),
        s("support_gender_list", "0"),
        s("source_tab_type", "0"),
        s("offset", &offset.to_string()),
        s("count", "20"),
        s("session_id", ""),
        s("aid", "1967"),
        s("device_platform", "android"),
        s("version_code", "9050"),
        s("version_name", "9.5.6"),
        s("manifest_version_code", "9050"),
        s("update_version_code", "9050"),
        s("channel", "googleplay"),
        s("os", "android"),
        s("device_type", "Pixel 7"),
        s("resolution", "1080*2340"),
        s("dpi", "440"),
    ]
}

fn comic_str(v: &serde_json::Value, keys: &[&str]) -> String {
    for k in keys {
        match v.get(*k) {
            Some(serde_json::Value::String(s)) => return s.clone(),
            Some(serde_json::Value::Number(n)) => return n.to_string(),
            _ => {}
        }
    }
    String::new()
}

/// 漫画详情映射（契约：`{comic:{…}, chapters:[{id,index,title,image_count,need_pay}]}`）。
/// 响应键来自原版构建器字面量（comic_data/first_chapter_item_id）与前端契约；参数名（comic_id）来自原版前端脚本。
pub(crate) fn map_comic_detail(comic_id: &str, v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let c = data
        .get("comic_data")
        .or_else(|| data.get("comic"))
        .cloned()
        .unwrap_or_else(|| data.clone());
    let chapters_arr = data
        .get("chapter_list")
        .or_else(|| data.get("chapters"))
        .or_else(|| data.get("item_list"))
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let chapters: Vec<serde_json::Value> = chapters_arr
        .iter()
        .enumerate()
        .filter_map(|(i, ch)| {
            let id = comic_str(ch, &["chapter_id", "item_id", "id"]);
            if id.is_empty() {
                return None;
            }
            let idx = ch
                .get("index")
                .and_then(|x| x.as_u64())
                .or_else(|| ch.get("chapter_index").and_then(|x| x.as_u64()))
                .unwrap_or(i as u64 + 1);
            Some(json!({
                "id": id,
                "index": idx,
                "title": ch.get("title").cloned().unwrap_or(serde_json::Value::Null),
                "image_count": ch.get("pic_count").or_else(|| ch.get("image_count")).cloned().unwrap_or(serde_json::Value::Null),
                "need_pay": ch.get("need_pay").and_then(|x| x.as_bool()).unwrap_or(false),
            }))
        })
        .collect();
    let cover = {
        let raw = comic_str(&c, &["cover", "thumb_url", "cover_url"]);
        if raw.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(&raw)) }
    };
    let id = {
        let s = comic_str(&c, &["comic_id", "book_id", "series_id"]);
        if s.is_empty() { comic_id.to_string() } else { s }
    };
    json!({
        "comic": {
            "comic_id": id,
            "title": c.get("comic_title").or_else(|| c.get("book_name")).or_else(|| c.get("title")).cloned().unwrap_or(serde_json::Value::Null),
            "cover_url": cover,
            "description": c.get("abstract").or_else(|| c.get("description")).cloned().unwrap_or(serde_json::Value::Null),
            "author": c.get("author").cloned().unwrap_or(serde_json::Value::Null),
            "chapter_count": chapters.len(),
        },
        "chapters": chapters,
        "source": "official"
    })
}

/// 漫画尾页推荐映射（契约：`{rec_comic_title, rec_comic_data:[{id,title,cover_url}]}`）。
pub(crate) fn map_comic_last_page(v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let arr = data
        .get("rec_comic_data")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let rec: Vec<serde_json::Value> = arr
        .iter()
        .filter_map(|b| {
            let id = comic_str(b, &["book_id", "comic_id", "series_id"]);
            if id.is_empty() {
                return None;
            }
            let cover_raw = comic_str(b, &["thumb_url", "cover", "cover_url"]);
            Some(json!({
                "id": id,
                "title": b.get("book_name").or_else(|| b.get("comic_title")).or_else(|| b.get("title")).cloned().unwrap_or(serde_json::Value::Null),
                "cover_url": if cover_raw.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(&cover_raw)) },
            }))
        })
        .collect();
    json!({
        "rec_comic_title": data.get("rec_comic_title").cloned().unwrap_or(serde_json::Value::Null),
        "rec_comic_data": rec,
        "source": "official"
    })
}

/// 媒体分类（短剧/漫画）：复用官方分类 front/v（book 分类，194 项），按 dim 分组输出。
/// 契约：`{items:[{id,name,group,genre_type,gender}]}`。
/// 在线字体列表：官方 `/reading/reader/font/get_font_types/v1`（28 条）。
pub async fn fetch_font_types() -> Result<serde_json::Value, String> {
    let (status, v) =
        signed_get_full(API_HOST, "/reading/reader/font/get_font_types/v1", &[]).await?;
    if status != 200 {
        return Err(format!("字体列表 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "字体列表返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let rows = v.get("data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    let items: Vec<serde_json::Value> = rows.iter().filter_map(map_font_row).collect();
    Ok(json!({ "items": items, "total": items.len(), "source": "official" }))
}

pub(crate) fn parse_font_size(s: &str) -> u64 {
    let t = s.trim().to_ascii_uppercase();
    let (num, mul) = if let Some(x) = t.strip_suffix("GB") {
        (x, 1024u64 * 1024 * 1024)
    } else if let Some(x) = t.strip_suffix("MB") {
        (x, 1024u64 * 1024)
    } else if let Some(x) = t.strip_suffix("KB") {
        (x, 1024u64)
    } else {
        (t.as_str(), 1u64)
    };
    num.trim().parse::<f64>().map(|f| (f * mul as f64) as u64).unwrap_or(0)
}

pub(crate) fn map_font_row(row: &serde_json::Value) -> Option<serde_json::Value> {
    let s = |k: &str| row.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let id = match row.get("reader_font_id") {
        Some(serde_json::Value::Number(n)) => n.to_string(),
        Some(serde_json::Value::String(x)) => x.clone(),
        _ => return None,
    };
    let name = s("font_title");
    let url = s("file_url");
    if !id.chars().all(|c| c.is_ascii_digit())
        || !(url.starts_with("https://") || url.starts_with("http://"))
        || name.is_empty()
    {
        return None;
    }
    Some(json!({
        "id": id,
        "name": name,
        "download_url": url,
        "regular_file_name": s("regular_file_name"),
        "font_size": parse_font_size(&s("file_size")),
        "font_pic_url": s("font_pic"),
    }))
}

/// 媒体分类（短剧/漫画）：官方 `new_category/front/v`。
/// 参数取自原版抓包：drama => tab=6/type=5，comic => tab=5/type=6。
pub async fn fetch_media_categories(kind: &str) -> Result<serde_json::Value, String> {
    let (tab, ty) = if kind.eq_ignore_ascii_case("comic") { ("5", "6") } else { ("6", "5") };
    let extra = vec![
        ("new_category_tab".to_string(), tab.to_string()),
        ("need_hot".to_string(), "1".to_string()),
        ("category_new_page_715".to_string(), "1".to_string()),
        ("new_category_type".to_string(), ty.to_string()),
    ];
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/new_category/front/v", &extra).await?;
    if status != 200 {
        return Err(format!("媒体分类 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "媒体分类返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let items = map_media_categories(&v);
    Ok(json!({ "items": items, "total": items.len(), "kind": kind, "source": "official" }))
}

fn url_query_flag(url: &str, key: &str) -> String {
    let q = match url.split_once('?') {
        Some((_, q)) => q,
        None => return String::new(),
    };
    for kv in q.split('&') {
        if let Some((k, v)) = kv.split_once('=') {
            if k == key {
                return v.to_string();
            }
        }
    }
    String::new()
}

pub(crate) fn map_media_categories(v: &serde_json::Value) -> Vec<serde_json::Value> {
    let cells = v
        .pointer("/data/category_tab_data/cell_data")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for cell in &cells {
        let group = cell.get("cell_name").and_then(|x| x.as_str()).unwrap_or("");
        let atoms = cell.get("atom_data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
        for atom in &atoms {
            let cd = match atom.get("category_data") {
                Some(c) => c,
                None => continue,
            };
            let id = match cd.get("category_id") {
                Some(serde_json::Value::String(s)) => s.clone(),
                Some(serde_json::Value::Number(n)) => n.to_string(),
                _ => continue,
            };
            let name = cd.get("name").and_then(|x| x.as_str()).unwrap_or("");
            if id.is_empty() || name.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let url = cd.get("category_landpage_url").and_then(|x| x.as_str()).unwrap_or("");
            out.push(json!({
                "id": id,
                "name": name,
                "group": group,
                "genre_type": url_query_flag(url, "genreType"),
                "gender": url_query_flag(url, "gender"),
                "cover_url": "",
            }));
        }
    }
    out
}

/// 评论回复：官方 commentapi reply/list（POST）；响应键容错映射为 `{items,cursor,has_more}`。
pub async fn fetch_comment_replies(
    comment_id: &str,
    group_id: &str,
    group_type: Option<u64>,
    count: u64,
    cursor: &str,
) -> Result<serde_json::Value, String> {
    // 原版抓包：reply/list body = {aid, comment_id, comment_source(5=短剧/2=书), count, cursor, group_id, group_type}
    let gt = group_type.unwrap_or(5);
    // 抓包：短剧(26)与书评(2)的 reply/list 都用 comment_source=5。
    let source = 5;
    let body = json!({
        "aid": 1967,
        "comment_id": comment_id,
        "comment_source": source,
        "count": count,
        "cursor": if cursor.is_empty() { "0" } else { cursor },
        "group_id": group_id,
        "group_type": gt,
    });
    let (status, v) = signed_post_full(
        API_HOST,
        &format!("/novel/commentapi/reply/list/{}/v1/", comment_id),
        &[],
        &body,
    )
    .await?;
    if status != 200 {
        return Err(format!("回复列表 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "回复列表返回错误: code={:?} msg={} debug={} raw={}",
            v.get("code"),
            v.get("message").and_then(|m| m.as_str()).unwrap_or(""),
            v.get("debug_info").and_then(|m| m.as_str()).unwrap_or(""),
            serde_json::to_string(&v).unwrap_or_default().chars().take(300).collect::<String>()
        ));
    }
    Ok(map_replies(&v))
}

pub(crate) fn map_replies(v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let info = data
        .get("comment_list_info")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let num = |x: &serde_json::Value| x.as_u64().unwrap_or(0);
    let flatten = |it: &serde_json::Value| -> Option<serde_json::Value> {
        let common = it.get("Common").or_else(|| it.get("common"))?;
        let stat = it.get("stat").cloned().unwrap_or(serde_json::Value::Null);
        let base = common
            .pointer("/user_info/base_info")
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        let reply_id = match it.get("reply_id") {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(serde_json::Value::Number(n)) => n.to_string(),
            _ => String::new(),
        };
        if reply_id.is_empty() {
            return None;
        }
        let text = common
            .pointer("/content/text")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let is_author = base
            .pointer("/user_tag/is_author")
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        Some(json!({
            "reply_id": reply_id,
            "text": text,
            "created_at": num(common.get("create_timestamp").unwrap_or(&serde_json::Value::Null)),
            "digg_count": num(stat.get("digg_count").unwrap_or(&serde_json::Value::Null)),
            "user_digg": it.get("user_action").and_then(|x| x.get("digg")).and_then(|x| x.as_bool()).unwrap_or(false),
            "reply_to_reply_id": it.get("reply_to_reply_id").cloned().unwrap_or(json!("")),
            "reply_to_user_info": it.get("reply_to_user_info").cloned().unwrap_or(serde_json::Value::Null),
            "user": {
                "avatar_url": base.get("user_avatar").cloned().unwrap_or(json!("")),
                "description": base.get("description").cloned().unwrap_or(json!("")),
                "is_author": is_author,
                "is_vip": base.get("is_vip").and_then(|x| x.as_bool()).unwrap_or(false),
                "user_id": base.get("user_id").cloned().unwrap_or(json!("")),
                "user_name": base.get("user_name").cloned().unwrap_or(json!(""))
            }
        }))
    };
    let items: Vec<serde_json::Value> = match data.get("reply_list").and_then(|a| a.as_array()) {
        Some(arr) => arr.iter().filter_map(flatten).collect(),
        None => data
            .get("data")
            .or_else(|| data.get("reply"))
            .or_else(|| data.get("comment"))
            .and_then(|a| a.as_array())
            .cloned()
            .unwrap_or_default(),
    };
    let cursor = info
        .get("cursor")
        .or_else(|| data.get("cursor"))
        .cloned()
        .unwrap_or(json!(""));
    let has_more = info
        .get("has_more")
        .or_else(|| data.get("has_more"))
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    json!({ "items": items, "cursor": cursor, "has_more": has_more, "source": "official" })
}

/// 漫画评论：原版抓包 POST `/novel/commentapi/comment/list/{comic_id}/v1/`
/// body `{NovelCommonParam:{}, business_param:{book_id}, comment_source:1, comment_type:2,
/// count, cursor, group_id, group_type:1, server_channel:7, sort}`。
pub async fn fetch_comic_comments(
    comic_id: &str,
    count: u64,
    cursor: &str,
    sort: u64,
) -> Result<serde_json::Value, String> {
    let body = json!({
        "NovelCommonParam": {},
        "business_param": { "book_id": comic_id },
        "comment_source": 1,
        "comment_type": 2,
        "count": if count == 0 { 20 } else { count },
        "cursor": cursor,
        "group_id": comic_id,
        "group_type": 1,
        "server_channel": 7,
        "sort": sort,
    });
    let (status, v) = signed_post_full(
        API_HOST,
        &format!("/novel/commentapi/comment/list/{}/v1/", comic_id),
        &[],
        &body,
    )
    .await?;
    if status != 200 {
        return Err(format!("漫画评论 HTTP {}", status));
    }
    let code = v
        .get("code")
        .or_else(|| v.get("Code"))
        .and_then(|c| c.as_i64())
        .unwrap_or(-1);
    if code != 0 {
        return Err(format!(
            "漫画评论返回错误: code={} msg={}",
            code,
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(map_comic_comments(&v))
}

pub(crate) fn map_comic_comments(v: &serde_json::Value) -> serde_json::Value {
    let mut m = map_para_comments(v);
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    m["book_score"] = data.get("book_score").cloned().unwrap_or(json!(""));
    m["score_text"] = data.get("score_text").cloned().unwrap_or(json!(""));
    m["score_count"] = data.get("score_count").cloned().unwrap_or(json!(0));
    m["source"] = json!("official");
    m
}

/// 漫画搜索：原版走 `/reading/bookapi/search/tab/v`（tab_type=3, bookstore_tab=2）。
/// 目前该端点对本机签名返回空响应（服务端静默门槛）；解析器已就绪，空则返回空列表。
fn search_mi9_params(d: &Device, q: &str, tab: &str, offset: u64, count: u64, ms: u64) -> Vec<(String, String)> {
    let s = |k: &str, v: &str| (k.to_string(), v.to_string());
    vec![
        s("iid", &d.install_id),
        s("device_id", &d.device_id),
        s("cdid", &d.cdid),
        s("version_code", "74132"),
        s("version_name", "7.4.1.32"),
        s("manifest_version_code", "74132"),
        s("update_version_code", "74132"),
        s("device_type", "MI 9"),
        s("device_brand", "Xiaomi"),
        s("os_api", "29"),
        s("os_version", "11"),
        s("resolution", "1280*720"),
        s("dpi", "240"),
        s("host_abi", "armeabi-v7a"),
        s("dragon_device_type", "pad"),
        s("is_android_pad_screen", "1"),
        s("rom_version", "L8E1.226024.33956602+release-keys"),
        s("channel", "43536163a"),
        s("language", "zh"),
        s("aid", "1967"),
        s("app_name", "novelapp"),
        s("device_platform", "android"),
        s("os", "android"),
        s("ssmix", "a"),
        s("ac", "wifi"),
        s("pv_player", "74132"),
        s("compliance_status", "0"),
        s("need_personal_recommend", "1"),
        s("player_so_load", "1"),
        s("_rticket", &ms.to_string()),
        s("query", q),
        s("tab_type", tab),
        s("bookstore_tab", "2"),
        s("offset", &offset.to_string()),
        s("count", &count.to_string()),
        s("search_source", "1"),
        s("tab_name", "store"),
        s("use_correct", "true"),
        s("is_first_enter_search", "true"),
        s("passback", "0"),
        s("from_rs", "false"),
        s("user_is_login", "0"),
        s("bookshelf_search_plan", "4"),
        s("use_lynx", "false"),
    ]
}

const SEARCH_UA: &str = "com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)";

/// 原版搜索：`/reading/bookapi/search/tab/v`，使用 MI9 档案的专用注册设备。
async fn search_tab(q: &str, tab: &str, offset: u64, count: u64) -> Result<serde_json::Value, String> {
    let c = client()?;
    let d = ensure_search_device(&c).await?;
    let ms = now_ms();
    let ts = ms / 1000;
    let p = search_mi9_params(&d, q, tab, offset, count, ms);
    let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
    let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
    let resp = c
        .get(&url)
        .timeout(Duration::from_secs(10))
        .header("User-Agent", SEARCH_UA)
        .header("Accept", "application/json")
        .header("x-ss-req-ticket", ms.to_string())
        .header("x-argus", &h.argus)
        .header("x-khronos", &h.khronos)
        .header("x-ladon", &h.ladon)
        .send()
        .await
        .map_err(|e| format!("搜索请求失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("搜索 HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("搜索读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err("搜索空响应".into());
    }
    let v: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("搜索解析失败: {}", e))?;
    let code = v
        .get("code")
        .or_else(|| v.get("Code"))
        .and_then(|x| x.as_i64())
        .unwrap_or(-1);
    if code != 0 {
        return Err(format!("搜索返回错误: code={}", code));
    }
    Ok(v)
}

fn search_tab_entries(v: &serde_json::Value, tab: &str) -> (Vec<serde_json::Value>, bool, u64) {
    let want = tab.parse::<u64>().unwrap_or(0);
    let node = v
        .get("search_tabs")
        .and_then(|a| a.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|x| x.get("tab_type").and_then(|n| n.as_u64()) == Some(want))
        });
    match node {
        Some(n) => {
            let data = n.get("data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            let has_more = n.get("has_more").and_then(|x| x.as_bool()).unwrap_or(false);
            let next = n.get("next_offset").and_then(|x| x.as_u64()).unwrap_or(0);
            (data, has_more, next)
        }
        None => (Vec::new(), false, 0),
    }
}

/// 短剧搜索：tab_type=11 的 cell.video_data。
pub async fn fetch_drama_search(
    q: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    let v = search_tab(q, "11", offset, count).await?;
    let (cells, has_more, next) = search_tab_entries(&v, "11");
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for cell in &cells {
        let mut push = |it: &serde_json::Value| {
            if let Some(m) = drama_feed_item(it) {
                let id = m.get("drama_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if !id.is_empty() && seen.insert(id) {
                    items.push(m);
                }
            }
        };
        if let Some(vd) = cell.get("video_data").and_then(|a| a.as_array()) {
            for it in vd {
                push(it);
            }
        } else {
            push(cell);
        }
    }
    let n = items.len() as u64;
    Ok(json!({
        "items": items,
        "total": items.len(),
        "offset": if next > offset { next } else { offset + n },
        "has_more": has_more,
        "source": "official"
    }))
}

fn map_comic_search_book(b: &serde_json::Value) -> Option<serde_json::Value> {
    let s = |k: &str| b.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let id = s("book_id");
    if id.is_empty() {
        return None;
    }
    let cover_raw = if !s("thumb_url").is_empty() {
        s("thumb_url")
    } else if !s("detail_page_thumb_url").is_empty() {
        s("detail_page_thumb_url")
    } else {
        s("expand_thumb_url")
    };
    let cover = if cover_raw.is_empty() {
        serde_json::Value::Null
    } else {
        json!(crate::client::normalize_cover_url(&cover_raw))
    };
    let chapter_count = b
        .get("chapter_number")
        .or_else(|| b.get("serial_count"))
        .cloned()
        .unwrap_or(json!(0));
    Some(json!({
        "comic_id": id,
        "title": b.get("book_name").cloned().unwrap_or(json!("")),
        "author": b.get("author").cloned().unwrap_or(json!("")),
        "cover_url": cover,
        "description": b.get("abstract").cloned().unwrap_or(json!("")),
        "chapter_count": chapter_count,
        "first_chapter_item_id": b.get("first_chapter_item_id").cloned().unwrap_or(json!("")),
        "genre": b.get("genre").cloned().unwrap_or(json!("")),
        "status": b.get("creation_status").or_else(|| b.get("tomato_book_status")).cloned().unwrap_or(serde_json::Value::Null),
    }))
}

/// 漫画搜索：tab_type=8（漫画）的 cell.book_data；其 book_id 可直接作 comic_id。
pub async fn fetch_comic_search(
    q: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    // 原版 comic_search 用 tab_type=3（书籍）搜索；book_data.book_id 即 comic_id。
    let v = search_tab(q, "3", offset, count).await?;
    let (cells, has_more, next) = search_tab_entries(&v, "3");
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for cell in &cells {
        if let Some(bd) = cell.get("book_data").and_then(|a| a.as_array()) {
            for b in bd {
                if let Some(m) = map_comic_search_book(b) {
                    if let Some(id) = m.get("comic_id").and_then(|x| x.as_str()) {
                        if seen.insert(id.to_string()) {
                            items.push(m);
                        }
                    }
                }
            }
        }
    }
    let n = items.len() as u64;
    Ok(json!({
        "items": items,
        "total": items.len(),
        "offset": if next > offset { next } else { offset + n },
        "has_more": has_more,
        "source": "official"
    }))
}


fn collect_comic_items(v: &serde_json::Value, out: &mut Vec<serde_json::Value>, seen: &mut std::collections::HashSet<String>) {
    match v {
        serde_json::Value::Array(arr) => {
            for x in arr {
                collect_comic_items(x, out, seen);
            }
        }
        serde_json::Value::Object(map) => {
            if let Some(id) = map.get("comic_id").and_then(|x| x.as_str()) {
                if !id.is_empty() && seen.insert(id.to_string()) {
                    let s = |k: &str| map.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
                    let cover = {
                        let raw = map
                            .get("thumb_url")
                            .or_else(|| map.get("cover_url"))
                            .or_else(|| map.get("detail_page_thumb_url"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("");
                        if raw.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(raw)) }
                    };
                    let chapter_count = map
                        .get("chapter_number")
                        .or_else(|| map.get("chapter_count"))
                        .cloned()
                        .unwrap_or(serde_json::Value::Null);
                    out.push(json!({
                        "comic_id": id,
                        "title": map.get("book_name").or_else(|| map.get("comic_title")).or_else(|| map.get("title")).cloned().unwrap_or(serde_json::Value::Null),
                        "author": map.get("author").cloned().unwrap_or(json!("")),
                        "cover_url": cover,
                        "description": map.get("abstract").or_else(|| map.get("description")).cloned().unwrap_or(json!("")),
                        "chapter_count": chapter_count,
                        "first_chapter_item_id": map.get("first_chapter_item_id").cloned().unwrap_or(json!("")),
                        "genre": s("genre"),
                        "status": map.get("creation_status").or_else(|| map.get("tomato_book_status")).cloned().unwrap_or(serde_json::Value::Null),
                    }));
                }
                return;
            }
            for x in map.values() {
                collect_comic_items(x, out, seen);
            }
        }
        _ => {}
    }
}

pub(crate) fn map_comic_search_items(v: &serde_json::Value) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    collect_comic_items(v, &mut out, &mut seen);
    out
}

pub(crate) fn map_related(v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let books = data
        .get("book_info")
        .or_else(|| data.get("book_data"))
        .or_else(|| data.get("books"))
        .or_else(|| data.get("related_book"))
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let show = data.get("show").and_then(|x| x.as_bool());
    json!({ "items": map_media_books(&books), "show": show, "source": "official" })
}

/// AI 搜索 SSE：解析 `data: {...}` 行，忽略心跳/`[DONE]`。
pub(crate) fn parse_ai_sse(text: &str) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let payload = if let Some(rest) = line.strip_prefix("data:") {
            rest.trim()
        } else {
            continue;
        };
        if payload.is_empty() || payload == "[DONE]" {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
            out.push(v);
        }
    }
    out
}

async fn signed_get_text(host: &str, path_query: &str, extra: &[(String, String)]) -> Result<(u16, String), String> {
        let c = client()?;
        let dev = ensure_device(&c).await?;
        let cookie = cookie_for(&dev.install_id);
        let ms = now_ms();
        let ts = ms / 1000;
        let mut p: Vec<(String, String)> = extra.to_vec();
        p.extend(search_common_params(&dev, ms));
        p.push(("_rticket".into(), ms.to_string()));
        let sep = if path_query.contains('?') { '&' } else { '?' };
        let url = format!("{}{}{}{}", host, path_query, sep, encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = c
            .get(&url)
            .timeout(Duration::from_secs(20))
            .header("Cookie", &cookie)
            .header("User-Agent", UA)
            .header("Accept", "text/event-stream")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus)
            .header("x-khronos", &h.khronos)
            .header("x-soter", h.soter)
            .header("x-ladon", &h.ladon)
            .send()
            .await
            .map_err(|e| format!("AI 搜索请求失败: {}", e))?;
        let status = resp.status().as_u16();
        let text = resp.text().await.map_err(|e| format!("AI 搜索读取失败: {}", e))?;
        Ok((status, text))
}

/// 解析 AI 搜索流的自定义分帧：hex 长度行 + JSON 字节，循环读取。
pub(crate) fn parse_ai_frames(text: &str) -> Vec<serde_json::Value> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i] == b'\r' || bytes[i] == b'\n') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let line_start = i;
        while i < bytes.len() && bytes[i] != b'\r' && bytes[i] != b'\n' {
            i += 1;
        }
        let len_str = std::str::from_utf8(&bytes[line_start..i]).unwrap_or("");
        let Ok(len) = usize::from_str_radix(len_str.trim(), 16) else { break };
        while i < bytes.len() && (bytes[i] == b'\r' || bytes[i] == b'\n') {
            i += 1;
        }
        if len == 0 || i + len > bytes.len() {
            break;
        }
        if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes[i..i + len]) {
            out.push(v);
        }
        i += len;
    }
    out
}

/// AI 搜书流式接口（自定义分帧 + 兼容 data: 行；聚合为事件列表；未在线验证）。
pub async fn fetch_ai_search_stream(query: &str) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("query".to_string(), query.to_string()),
        ("search_source".to_string(), "1".to_string()),
        ("user_is_login".to_string(), "0".to_string()),
    ];
    let (status, text) = signed_get_text(API_HOST, "/reading/ai_search_stream/common/v1/", &extra).await?;
    if status != 200 {
        return Err(format!("AI 搜索 HTTP {}", status));
    }
    let mut events = parse_ai_frames(&text);
    if events.is_empty() {
        events = parse_ai_sse(&text);
    }
    let answer: String = events
        .iter()
        .filter_map(|e| e.get("message").and_then(|m| m.as_str()))
        .collect::<Vec<_>>()
        .join("");
    Ok(json!({ "events": events, "count": events.len(), "answer": answer,
        "text_len": text.len(), "source": "official-frames" }))
}

/// 听书入口：音色（可空）+ 官方目录章节，合并为 `{book_id, tones, chapters}`。
pub async fn fetch_audio_book(book_id: &str) -> Result<serde_json::Value, String> {
    let tones = fetch_audio_tones(book_id).await.ok();
    let dir = fetch_directory(book_id).await?;
    Ok(map_audio_book(book_id, &dir, tones.as_ref()))
}

pub(crate) fn map_audio_book(
    book_id: &str,
    dir: &serde_json::Value,
    tones: Option<&serde_json::Value>,
) -> serde_json::Value {
    let chapters = dir
        .get("chapters")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    json!({
        "book_id": book_id,
        "tones": tones.cloned().unwrap_or(json!({ "tts_tones": [], "fixed_tone": false, "recommended_tone": "", "narrators": [] })),
        "chapters": chapters,
        "chapter_count": chapters.len(),
        "source": "official"
    })
}

/// 媒体相关推荐：官方 related_book 端点（book 域），映射为媒体条目；drama 侧映射未在线验证。
pub async fn fetch_media_related(media_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![("book_id".to_string(), media_id.to_string())];
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/detail/related_book/v1/", &extra).await?;
    if status != 200 {
        return Err(format!("相关推荐 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "相关推荐返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(map_related(&v))
}

/// book_info → 媒体条目映射（离线可测）。
pub(crate) fn map_media_books(books: &[serde_json::Value]) -> Vec<serde_json::Value> {
    books
        .iter()
        .filter_map(|b| {
            let id = match b.get("book_id") {
                Some(serde_json::Value::Number(n)) => n.to_string(),
                Some(serde_json::Value::String(s)) => s.clone(),
                _ => return None,
            };
            let cover = b
                .get("thumb_url")
                .or_else(|| b.get("detail_page_thumb_url"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            Some(json!({
                "id": id,
                "title": b.get("book_name").cloned().unwrap_or(serde_json::Value::Null),
                "cover_url": if cover.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(cover)) },
                "author": b.get("author").cloned().unwrap_or(serde_json::Value::Null),
                "description": b.get("abstract").or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(serde_json::Value::Null),
                "score": b.get("score").cloned().unwrap_or(serde_json::Value::Null),
                "episode_count": b.get("serial_count").cloned().unwrap_or(serde_json::Value::Null),
            }))
        })
        .collect()
}

/// 媒体分类页：复用官方分类书单 landing/v，映射为媒体条目。
pub async fn fetch_media_category_page(
    kind: &str,
    category_id: &str,
    gender: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    let is_comic = kind.eq_ignore_ascii_case("comic");
    let ctype = if is_comic { "6" } else { "5" };
    let g = if gender.is_empty() { "2" } else { gender };
    let sel = format!("cate_{}", category_id);
    let extra = vec![
        ("category_id".to_string(), category_id.to_string()),
        ("query_gender".to_string(), g.to_string()),
        ("offset".to_string(), offset.to_string()),
        ("limit".to_string(), (if count == 0 { 20 } else { count }).to_string()),
        ("client_req_type".to_string(), "1".to_string()),
        ("category_type".to_string(), ctype.to_string()),
        ("category_new_page_715".to_string(), "1".to_string()),
        ("source".to_string(), "front_category".to_string()),
        ("selected_items".to_string(), sel.clone()),
        ("selected_item_from_front_page".to_string(), sel),
        ("page_version".to_string(), "2".to_string()),
    ];
    let (status, v) =
        signed_get_full(API_HOST, "/reading/bookapi/new_category/landing/v", &extra).await?;
    if status != 200 {
        return Err(format!("媒体分类列表 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "媒体分类列表返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let items: Vec<serde_json::Value> = if is_comic {
        data.get("book_info")
            .and_then(|a| a.as_array())
            .map(|arr| arr.iter().filter_map(map_comic_search_book).collect())
            .unwrap_or_default()
    } else {
        data.get("video_info")
            .and_then(|a| a.as_array())
            .map(|arr| arr.iter().filter_map(drama_feed_item).collect())
            .unwrap_or_default()
    };
    let has_more = data.get("has_more").and_then(|x| x.as_bool()).unwrap_or(false);
    let mut next = data.get("offset").and_then(|x| x.as_u64()).unwrap_or(0);
    if next <= offset {
        next = offset + items.len() as u64;
    }
    Ok(json!({
        "items": items,
        "offset": next,
        "session_id": "",
        "has_more": has_more,
        "kind": kind,
        "source": "official"
    }))
}


/// 媒体搜索（短剧/漫画）：复用官方搜索 page/v；响应为 cell 数组，条目在 `book_data` 内。
pub async fn fetch_media_search(
    query: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("query".to_string(), query.to_string()),
        ("tab_type".to_string(), "0".to_string()),
        ("offset".to_string(), offset.to_string()),
        ("count".to_string(), count.to_string()),
    ];
    let (status, v) = signed_get_full(API_HOST, "/reading/bookapi/search/page/v", &extra).await?;
    if status != 200 {
        return Err(format!("媒体搜索 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "媒体搜索返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(json!({ "items": map_search_books(&v), "has_more": false, "source": "official" }))
}

/// 从搜索响应（cell 数组）抽取并映射 book 条目（离线可测）。
pub(crate) fn map_search_books(v: &serde_json::Value) -> Vec<serde_json::Value> {
    let mut books: Vec<serde_json::Value> = Vec::new();
    if let Some(cells) = v.get("data").and_then(|x| x.as_array()) {
        for c in cells {
            for key in ["book_data", "book_hot_content_data"] {
                if let Some(arr) = c.get(key).and_then(|x| x.as_array()) {
                    books.extend(arr.iter().cloned());
                }
            }
        }
    }
    let items: Vec<serde_json::Value> = books
        .iter()
        .filter_map(|b| {
            let id = match b.get("book_id") {
                Some(serde_json::Value::Number(n)) => n.to_string(),
                Some(serde_json::Value::String(s)) => s.clone(),
                _ => return None,
            };
            let cover = b
                .get("thumb_url")
                .or_else(|| b.get("detail_page_thumb_url"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            Some(json!({
                "id": id,
                "title": b.get("book_name").cloned().unwrap_or(serde_json::Value::Null),
                "cover_url": if cover.is_empty() { serde_json::Value::Null } else { json!(crate::client::normalize_cover_url(cover)) },
                "author": b.get("author").cloned().unwrap_or(serde_json::Value::Null),
                "description": b.get("abstract").or_else(|| b.get("book_abstract_v2")).cloned().unwrap_or(serde_json::Value::Null),
                "score": b.get("score").cloned().unwrap_or(serde_json::Value::Null),
            }))
        })
        .collect();
    items
}

/// 从正文 HTML 提取图片 URL（src / data-src / srcset，去重保序）。
pub(crate) fn extract_img_srcs(html: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |u: &str| {
        let u = u.trim();
        if u.starts_with("http://") || u.starts_with("https://") {
            if !out.iter().any(|x| x == u) {
                out.push(u.to_string());
            }
        }
    };
    for attr in ["src=\"", "src='", "data-src=\"", "data-src='"] {
        let mut pos = 0usize;
        while let Some(idx) = html[pos..].find(attr) {
            let start = pos + idx + attr.len();
            let quote = if attr.ends_with('"') { '"' } else { '\'' };
            if let Some(end) = html[start..].find(quote) {
                push(&html[start..start + end]);
                pos = start + end + 1;
            } else {
                break;
            }
        }
    }
    out
}

/// 漫画章节：官方 `/reading/reader/multi_full_image/v?book_id=&item_id_list=`。
/// 契约：`{comic_id, chapter, next, prev, pages[{index,url,width,height,encrypted}], total, images}`。
pub async fn fetch_comic_chapter(
    comic_id: &str,
    chapter_id: &str,
) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("book_id".to_string(), comic_id.to_string()),
        ("item_id_list".to_string(), chapter_id.to_string()),
    ];
    let (status, v) = signed_get_full(API_HOST, "/reading/reader/multi_full_image/v", &extra).await?;
    if status != 200 {
        return Err(format!("漫画章节 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "漫画章节返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let urls: Vec<String> = v
        .pointer(&format!("/data/image_url_data/{}", chapter_id))
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str())
                .map(|u| u.replacen("http://", "https://", 1))
                .collect()
        })
        .unwrap_or_default();
    if urls.is_empty() {
        return Err("漫画章节未返回图片".into());
    }
    let meta = |ch: &serde_json::Value| -> serde_json::Value {
        let idx = ch.get("index").and_then(|x| x.as_u64()).unwrap_or(1);
        json!({
            "chapter_id": ch.get("chapter_id").cloned().unwrap_or(serde_json::Value::Null),
            "index": idx.saturating_sub(1),
            "title": ch.get("title").cloned().unwrap_or(serde_json::Value::Null),
        })
    };
    let dir = comic_directory(comic_id).await?;
    let pos = dir
        .iter()
        .position(|ch| ch.get("chapter_id").and_then(|x| x.as_str()) == Some(chapter_id));
    let chapter = pos
        .map(|i| meta(&dir[i]))
        .unwrap_or_else(|| json!({"chapter_id": chapter_id, "index": 0, "title": ""}));
    let next = pos.and_then(|i| dir.get(i + 1)).map(meta);
    let prev = pos
        .and_then(|i| if i > 0 { dir.get(i - 1) } else { None })
        .map(meta);
    let pages: Vec<serde_json::Value> = urls
        .iter()
        .enumerate()
        .map(|(i, u)| {
            json!({
                "index": i as u64,
                "url": u,
                "width": 0,
                "height": 0,
                "encrypted": false
            })
        })
        .collect();
    let images: Vec<serde_json::Value> = urls
        .iter()
        .map(|u| json!({ "url": u }))
        .collect();
    Ok(json!({
        "comic_id": comic_id,
        "chapter": chapter,
        "next": next,
        "prev": prev,
        "pages": pages,
        "images": images,
        "total": pages.len(),
        "source": "official"
    }))
}

/// 漫画图片原始字节（官方 CDN；漫画下载用）。
pub async fn fetch_comic_image_bytes(url: &str) -> Result<(Vec<u8>, String), String> {
    let resp = client()?
        .get(url)
        .timeout(Duration::from_secs(30))
        .header("User-Agent", UA)
        .header("Referer", "https://fanqienovel.com/")
        .send()
        .await
        .map_err(|e| format!("漫画图片下载失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("漫画图片 HTTP {}", resp.status()));
    }
    let mime = resp
        .headers()
        .get("content-type")
        .and_then(|x| x.to_str().ok())
        .map(|x| x.split(';').next().unwrap_or(x).trim().to_string())
        .unwrap_or_else(|| "image/jpeg".to_string());
    let bytes = resp.bytes().await.map_err(|e| format!("漫画图片读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err("漫画图片为空".into());
    }
    Ok((bytes.to_vec(), mime))
}

/// 漫画单页：取该章第 `page` 张图并返回 base64（纯官方 CDN，无 Web 回退）。
pub async fn fetch_comic_page(
    comic_id: &str,
    chapter_id: &str,
    page: u64,
) -> Result<serde_json::Value, String> {
    let ch = fetch_comic_chapter(comic_id, chapter_id).await?;
    let arr = ch
        .get("images")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let url = arr
        .get(page as usize)
        .and_then(|x| x.get("url"))
        .and_then(|x| x.as_str())
        .ok_or("漫画页码越界")?
        .to_string();
    let resp = client()?
        .get(&url)
        .timeout(Duration::from_secs(20))
        .header("User-Agent", UA)
        .header("Referer", "https://fanqienovel.com/")
        .send()
        .await
        .map_err(|e| format!("漫画图片下载失败: {}", e))?;
    let mime = resp
        .headers()
        .get("content-type")
        .and_then(|x| x.to_str().ok())
        .filter(|x| x.starts_with("image/"))
        .unwrap_or("image/jpeg")
        .to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("漫画图片读取失败: {}", e))?;
    if bytes.is_empty() {
        return Err("漫画图片为空".into());
    }
    Ok(json!({
        "data": B64.encode(&bytes),
        "mime": mime,
        "size": bytes.len() as u64,
        "source": "official"
    }))
}

static COMIC_DIR_CACHE: OnceLock<Mutex<std::collections::HashMap<String, (Vec<serde_json::Value>, std::time::Instant)>>> =
    OnceLock::new();

fn comic_dir_cache() -> &'static Mutex<std::collections::HashMap<String, (Vec<serde_json::Value>, std::time::Instant)>> {
    COMIC_DIR_CACHE.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

async fn comic_directory(comic_id: &str) -> Result<Vec<serde_json::Value>, String> {
    if let Ok(m) = comic_dir_cache().lock() {
        if let Some((list, at)) = m.get(comic_id) {
            if at.elapsed().as_secs() < 600 {
                return Ok(list.clone());
            }
        }
    }
    let dir = fetch_directory(comic_id).await?;
    let list = dir
        .get("chapters")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    if list.is_empty() {
        return Err("漫画目录为空".into());
    }
    if let Ok(mut m) = comic_dir_cache().lock() {
        if m.len() > 16 {
            m.clear();
        }
        m.insert(comic_id.to_string(), (list.clone(), std::time::Instant::now()));
    }
    Ok(list)
}

/// 漫画详情：`/reading/bookapi/comic_tab/comic_detail/v?book_id=` 的 `comic_data`
/// + 官方目录 `/reading/bookapi/directory/all_items/v` 的章表。
pub async fn fetch_comic_detail(comic_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![("book_id".to_string(), comic_id.to_string())];
    let (status, mut v) =
        signed_get_full(API_HOST, "/reading/bookapi/comic_tab/comic_detail/v", &extra).await?;
    if status != 200 {
        return Err(format!("漫画详情 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "漫画详情返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let chapters = comic_directory(comic_id).await?;
    let list: Vec<serde_json::Value> = chapters
        .iter()
        .map(|ch| {
            let idx = ch.get("index").and_then(|x| x.as_u64()).unwrap_or(1);
            json!({
                "chapter_id": ch.get("chapter_id").cloned().unwrap_or(serde_json::Value::Null),
                "index": idx.saturating_sub(1),
                "title": ch.get("title").cloned().unwrap_or(serde_json::Value::Null),
                "need_pay": !ch.get("is_free").and_then(|x| x.as_bool()).unwrap_or(true),
            })
        })
        .collect();
    if let Some(data) = v.get_mut("data").and_then(|d| d.as_object_mut()) {
        data.insert("chapter_list".to_string(), json!(list));
    }
    Ok(map_comic_detail(comic_id, &v))
}

/// 漫画尾页推荐：GET `/reader/comic/last_page/recommend/v?book_id=`（参数名来自原版前端脚本；在线未验证）。
pub async fn fetch_comic_last_page(book_id: &str) -> Result<serde_json::Value, String> {
    let extra = vec![("book_id".to_string(), book_id.to_string())];
    let (status, v) = signed_get_full(API_HOST, "/reading/reader/comic/last_page/recommend/v", &extra).await?;
    if status != 200 {
        return Err(format!("漫画推荐 HTTP {}", status));
    }
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "漫画推荐返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(map_comic_last_page(&v))
}

/// 短剧榜单：官方 bookmall cell/change（cell_id=7098235271900037133，algo_type=550，genre_tab=42100）。
pub async fn fetch_drama_rank(offset: u64) -> Result<serde_json::Value, String> {
    // 原版 Lynx 模板（common-rank-list-v1）实际调用：/reading/bookapi/bookmall/cell/change/v1/
    // 真实榜单在 cell_data[].video_data[]（每项 series_id/vid/title/cover）。
    let s = |k: &str, v: &str| (k.to_string(), v.to_string());
    let params = vec![
        s("algo_type", "503"),
        s("category_id", "0"),
        s("list_type", "daily"),
        s("gender_list_type", "2"),
        s("client_req_type", "1"),
        s("genre_type", "4"),
        s("rank_sub_info_id", "0"),
        s("rank_sub_info_type", "0"),
        s("rank_list_style_type", "0"),
        s("web_page_key", "common-rank-list-v1"),
        s("web_page_version_code", "1"),
        s("support_gender_list", "true"),
        s("change_type", "1"),
        s("offset", &offset.to_string()),
        s("limit", "100"),
        s("cell_id", "7098235271900037133"),
        s("tab_type", "2"),
        s("aid", "1967"),
        s("device_platform", "android"),
        s("version_code", "74532"),
        s("version_name", "7.4.5.32"),
        s("manifest_version_code", "74532"),
        s("update_version_code", "74532"),
        s("channel", "43536163a"),
        s("os", "android"),
        s("device_type", "Pixel 6"),
        s("os_api", "33"),
        s("os_version", "12"),
        s("iid", "472107778575508"),
        s("device_id", "472107779374212"),
    ];
    let url = format!(
        "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v1/?{}",
        encode_query(&params)
    );
    let resp = client()?
        .get(&url)
        .timeout(Duration::from_secs(10))
        .header("accept", "application/json")
        .header(
            "User-Agent",
            "com.dragon.read/7.4.5.32 Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("短剧榜单请求失败: {}", e))?;
    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("短剧榜单解析失败: {}", e))?;
    if v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1) != 0 {
        return Err(format!(
            "短剧榜单返回错误: {}",
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    let cv = v.pointer("/data/cell_view").cloned().unwrap_or(serde_json::Value::Null);
    let title = cv.get("cell_name").and_then(|x| x.as_str()).unwrap_or("");
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if let Some(cells) = cv.get("cell_data").and_then(|a| a.as_array()) {
        for cell in cells {
            if let Some(vd) = cell.get("video_data").and_then(|a| a.as_array()) {
                for it in vd {
                    if let Some(m) = drama_feed_item(it) {
                        let id = m.get("drama_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        if !id.is_empty() && seen.insert(id) {
                            items.push(m);
                        }
                    }
                }
            } else if let Some(m) = drama_feed_item(cell) {
                let id = m.get("drama_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if !id.is_empty() && seen.insert(id) {
                    items.push(m);
                }
            }
        }
    }
    let n = items.len() as u64;
    Ok(json!({
        "items": items,
        "title": title,
        "offset": offset + n,
        "has_more": false,
        "source": "official"
    }))
}

/// 短剧/漫画评论：漫画与短剧都复用官方书评链路（书籍 group_type=2；短剧 26 的
/// commentapi 新链路匿名调用返回 103001，改用同源 `novel_comment/book` 只读接口）。
pub async fn fetch_media_comments(
    media_id: &str,
    offset: u64,
    count: u64,
) -> Result<serde_json::Value, String> {
    fetch_book_comments(media_id, offset, count).await
}

#[cfg(test)]
mod probe_tests {
    use super::*;

    /// One-off read-only probe for an official author-search endpoint.
    /// Run: cargo test --lib live_probe_author_search -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_probe_author_search() {
        let base = vec![
            ("query".to_string(), "唐家三少".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
            ("tab_type".to_string(), "6".to_string()),
            ("user_is_login".to_string(), "0".to_string()),
            ("bookstore_tab".to_string(), "2".to_string()),
            ("search_source".to_string(), "1".to_string()),
            ("is_first_enter_search".to_string(), "true".to_string()),
            ("passback".to_string(), "0".to_string()),
        ];
        for (label, path) in [
            ("author/search/v", "/reading/bookapi/author/search/v"),
            ("search/author_info/v", "/reading/bookapi/search/author_info/v"),
            ("user tab6", "/reading/bookapi/search/page/v"),
        ] {
            match signed_get_full(API_HOST, path, &base).await {
                Ok((st, v)) => println!(
                    "{} status={} code={:?} msg={:?} head={}",
                    label,
                    st,
                    v.get("code"),
                    v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().chars().take(400).collect::<String>()
                ),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

/// 短剧弹幕列表请求体：原版内存捕获（`comment_type=20/comment_source=601/
/// group_type=30/server_channel=1000/count=90/sort=1`），分页时追加 `cursor`。
pub(crate) fn danmaku_list_body(
    book_id: &str,
    group_id: &str,
    duration_secs: u64,
    start_ms: u64,
    cursor: &str,
) -> serde_json::Value {
    let mut body = json!({
        "business_param": {
            "book_id": book_id,
            "playlet_item_duration": duration_secs.saturating_mul(1000),
            "start_offset_time": start_ms,
        },
        "comment_source": 601,
        "comment_type": 20,
        "count": 90,
        "group_id": group_id,
        "group_type": 30,
        "server_channel": 1000,
        "sort": 1,
    });
    if !cursor.is_empty() {
        body["cursor"] = json!(cursor);
    }
    body
}

/// 弹幕列表响应映射：`data.data_list[].comment` → `{id,text,offset_ms,digg_count,role}`；
/// `common_list_info.cursor` 为 JSON 串（含 end_offset_time/session_id），据此给 next_query_ms。
pub(crate) fn map_drama_danmaku(v: &serde_json::Value) -> serde_json::Value {
    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
    let info = data
        .get("common_list_info")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let cursor = info
        .get("cursor")
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();
    let cursor_json = serde_json::from_str::<serde_json::Value>(&cursor).ok();
    let next_query_ms = cursor_json
        .as_ref()
        .and_then(|c| c.get("end_offset_time").and_then(|e| e.as_u64()))
        .unwrap_or(0);
    let cursor_total = cursor_json
        .as_ref()
        .and_then(|c| c.get("danmaku_count").and_then(|d| d.as_u64()))
        .unwrap_or(0);
    let items: Vec<serde_json::Value> = data
        .get("data_list")
        .and_then(|l| l.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|it| {
                    let c = it.get("comment")?;
                    let text = c
                        .get("common")
                        .and_then(|m| m.get("content"))
                        .and_then(|m| m.get("text"))
                        .and_then(|t| t.as_str())?;
                    if text.is_empty() {
                        return None;
                    }
                    let id = c.get("comment_id").and_then(|x| x.as_str()).unwrap_or("");
                    let expand = c.get("expand").cloned().unwrap_or(serde_json::Value::Null);
                    let offset_ms = expand.get("offset_time").and_then(|x| x.as_u64()).unwrap_or(0);
                    let role = expand
                        .get("playlet_role_type")
                        .and_then(|x| x.as_u64())
                        .unwrap_or(0);
                    let digg_count = c
                        .get("stat")
                        .and_then(|m| m.get("digg_count"))
                        .and_then(|x| x.as_u64())
                        .unwrap_or(0);
                    Some(json!({
                        "id": id,
                        "text": text,
                        "offset_ms": offset_ms,
                        "digg_count": digg_count,
                        "role": role,
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "items": items,
        "cursor": cursor,
        "has_more": info.get("has_more").and_then(|b| b.as_bool()).unwrap_or(false),
        "next_query_ms": next_query_ms,
        "total": if cursor_total > 0 {
            cursor_total
        } else {
            info.get("total").and_then(|t| t.as_u64()).unwrap_or(0)
        },
        "source": "official",
    })
}

/// 短剧弹幕分段取数：与原版一致走 `/novel/commentapi/comment/list/{item_id}/v1/`，
/// `drama_id` 为剧集 series（body.book_id），`item_id` 为当前集（group_id）。
pub async fn fetch_drama_danmaku(
    drama_id: &str,
    item_id: &str,
    start_ms: u64,
    duration_secs: u64,
    cursor: &str,
) -> Result<serde_json::Value, String> {
    let body = danmaku_list_body(drama_id, item_id, duration_secs, start_ms, cursor);
    let (status, v) = signed_post_full(
        API_HOST,
        &format!("/novel/commentapi/comment/list/{}/v1/", item_id),
        &[],
        &body,
    )
    .await?;
    if status != 200 {
        return Err(format!("弹幕列表 HTTP {}", status));
    }
    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
    if code != 0 {
        return Err(format!(
            "弹幕接口返回错误（code={}）: {}",
            code,
            v.get("message").and_then(|m| m.as_str()).unwrap_or("")
        ));
    }
    Ok(map_drama_danmaku(&v))
}

#[cfg(test)]
mod probe_tests2 {
    use super::*;

    #[test]
    fn danmaku_body_matches_capture() {
        let b = danmaku_list_body("7709878700820417598", "7709880717974440985", 14400, 0, "");
        let expect = json!({
            "business_param": {
                "book_id": "7709878700820417598",
                "playlet_item_duration": 14400000,
                "start_offset_time": 0
            },
            "comment_source": 601,
            "comment_type": 20,
            "count": 90,
            "group_id": "7709880717974440985",
            "group_type": 30,
            "server_channel": 1000,
            "sort": 1
        });
        assert_eq!(b, expect);
        let b2 = danmaku_list_body("b", "g", 5, 30000, "{\"a\":1}");
        assert_eq!(b2["business_param"]["start_offset_time"], 30000);
        assert_eq!(b2["business_param"]["playlet_item_duration"], 5000);
        assert_eq!(b2["cursor"], "{\"a\":1}");
        let b3 = danmaku_list_body("b", "g", 0, 0, "");
        assert!(b3.get("cursor").is_none());
    }

    #[test]
    fn danmaku_map_response() {
        let raw = r#"{"code":0,"data":{"common_list_info":{"cursor":"{\"start_offset_time\":0,\"end_offset_time\":30000,\"session_id\":\"s\"}","has_more":true,"total":2},"data_list":[{"comment":{"comment_id":"11","common":{"content":{"text":"hi"}},"expand":{"offset_time":7883,"playlet_role_type":1},"stat":{"digg_count":3}}},{"comment":{"comment_id":"12","common":{"content":{"text":""}}}}]}}"#;
        let v: serde_json::Value = serde_json::from_str(raw).unwrap();
        let m = map_drama_danmaku(&v);
        assert_eq!(m["items"].as_array().unwrap().len(), 1);
        assert_eq!(m["items"][0]["id"], "11");
        assert_eq!(m["items"][0]["text"], "hi");
        assert_eq!(m["items"][0]["offset_ms"], 7883);
        assert_eq!(m["items"][0]["role"], 1);
        assert_eq!(m["items"][0]["digg_count"], 3);
        assert_eq!(m["has_more"], true);
        assert_eq!(m["next_query_ms"], 30000);
        assert_eq!(m["total"], 2);
    }

    #[tokio::test]
    #[ignore]
    async fn live_danmaku_pages() {
        let drama = "7709878700820417598";
        let item = "7709880717974440985";
        match fetch_drama_danmaku(drama, item, 0, 14400, "").await {
            Ok(p1) => {
                let n1 = p1["items"].as_array().map(|a| a.len()).unwrap_or(0);
                let ids1: Vec<String> = p1["items"].as_array().map(|a| a.iter()
                    .filter_map(|i| i.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
                    .collect()).unwrap_or_default();
                println!("DANMAKU page1 n={} has_more={} next={} total={} ids={:?}",
                    n1, p1["has_more"], p1["next_query_ms"], p1["total"], &ids1[..ids1.len().min(3)]);
                if p1["has_more"].as_bool().unwrap_or(false) {
                    let cur = p1["cursor"].as_str().unwrap_or("");
                    let start = p1["next_query_ms"].as_u64().unwrap_or(0);
                    match fetch_drama_danmaku(drama, item, start, 14400, cur).await {
                        Ok(p2) => {
                            let offs: Vec<u64> = p2["items"].as_array().map(|a| a.iter()
                                .filter_map(|i| i.get("offset_ms").and_then(|x| x.as_u64())).collect()).unwrap_or_default();
                            let ids2: Vec<String> = p2["items"].as_array().map(|a| a.iter()
                                .filter_map(|i| i.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
                                .collect()).unwrap_or_default();
                            println!("DANMAKU page2 start={} n={} has_more={} next={} min_off={:?} overlap={} ids={:?}",
                                start, offs.len(), p2["has_more"], p2["next_query_ms"],
                                offs.iter().min(), ids2.iter().any(|i| ids1.contains(i)), &ids2[..ids2.len().min(3)]);
                        }
                        Err(e) => println!("DANMAKU page2 ERR {e}"),
                    }
                }
            }
            Err(e) => println!("DANMAKU page1 ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_probe_comments_drama() {
        let book = "6707112755507235848";
        let probes: Vec<(&str, &str, Vec<(String, String)>)> = vec![
            ("comments book", "/reading/ugc/novel_comment/book/v/", vec![
                ("book_id".into(), book.into()),
                ("count".into(), "20".into()),
                ("offset".into(), "0".into()),
                ("digg_strategy".into(), "0".into()),
            ]),
            ("comments book v1", "/reading/ugc/novel_comment/book/v1/", vec![
                ("book_id".into(), book.into()),
                ("count".into(), "20".into()),
                ("offset".into(), "0".into()),
            ]),
            ("drama feed", "/reading/bookapi/video_tab/multi_video_model/v1/", vec![
                ("offset".into(), "0".into()),
                ("count".into(), "20".into()),
                ("tab_type".into(), "1".into()),
            ]),
        ];
        for (label, path, extra) in probes {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!(
                    "{} status={} code={:?} msg={:?} len={} head={}",
                    label, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(),
                    serde_json::to_string(&v).unwrap_or_default().chars().take(300).collect::<String>()
                ),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests3 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_dump_comment_schema() {
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("count".to_string(), "5".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        let (st, v) = signed_get_full(API_HOST, "/reading/ugc/novel_comment/book/v/", &extra).await.unwrap();
        println!("status={} code={:?}", st, v.get("code"));
        let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
        println!("data keys={:?}", d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
        for (k, val) in d.as_object().cloned().unwrap_or_default() {
            if let Some(arr) = val.as_array() {
                println!("array {} len={} first_keys={:?}", k, arr.len(), arr.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
            }
        }
        // drama feed variants
        for (label, extra) in [
            ("dramaA", vec![("tab_type".to_string(),"1".to_string()),("offset".to_string(),"0".to_string()),("count".to_string(),"20".to_string()),("category_id".to_string(),"0".to_string()),("gender".to_string(),"0".to_string())]),
            ("dramaB", vec![("tab_id".to_string(),"1".to_string()),("page".to_string(),"1".to_string()),("count".to_string(),"20".to_string()),("content_type".to_string(),"1".to_string())]),
        ] {
            match signed_get_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} len={}", label, st, v.get("code"), serde_json::to_string(&v).unwrap_or_default().len()),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests4 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_drama_variants() {
        let variants: Vec<(&str, Vec<(String,String)>)> = vec![
            ("cell", vec![("cell_id".into(),"0".into()),("offset".into(),"0".into()),("count".into(),"20".into()),("session_id".into(),"".into())]),
            ("genre", vec![("genre_tab".into(),"4".into()),("offset".into(),"0".into()),("count".into(),"20".into())]),
            ("combo", vec![("cell_id".into(),"0".into()),("genre_tab".into(),"0".into()),("offset".into(),"0".into()),("count".into(),"20".into()),("tab_type".into(),"0".into()),("session_id".into(),"".into())]),
        ];
        for (label, extra) in variants {
            match signed_get_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} len={} head={}", label, st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(240).collect::<String>()),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests5 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_comment_children() {
        // 1) book comments -> first comment id + group
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("count".to_string(), "5".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        let (_, v) = signed_get_full(API_HOST, "/reading/ugc/novel_comment/book/v/", &extra).await.unwrap();
        let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
        println!("book_info keys={:?}", d.pointer("/book_info").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
        let c0 = d.pointer("/comment/0").cloned().unwrap_or(serde_json::Value::Null);
        println!("comment0 id={:?} group_id={:?} group_type={:?} item_id={:?} text={:?}",
            c0.get("comment_id"), c0.get("group_id"), c0.get("group_type"), c0.get("item_id"),
            c0.get("text").and_then(|t| t.as_str()).map(|s| s.chars().take(40).collect::<String>()));
        println!("score_cnt={:?} book_score={:?}", d.get("score_cnt"), d.pointer("/book_info/score"));

        // 2) replies
        let cid = c0.get("comment_id").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
        let gid = c0.get("group_id").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
        let extra = vec![
            ("comment_id".to_string(), cid.clone()),
            ("group_id".to_string(), gid.clone()),
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("count".to_string(), "10".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/ugc/reply/book_detail/v/", &extra).await {
            Ok((st, v)) => println!("replies status={} code={:?} msg={:?} len={} keys={:?}", st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
            Err(e) => println!("replies ERR {}", e),
        }

        // 3) paragraph comments
        for (label, path) in [("idea list", "/reading/ugc/idea/list/v/"), ("idea comment_list", "/reading/ugc/idea/comment_list/v/")] {
            let extra = vec![
                ("item_id".to_string(), "6707197312789119502".to_string()),
                ("book_id".to_string(), "6707112755507235848".to_string()),
                ("paragraph_index".to_string(), "0".to_string()),
                ("para_index".to_string(), "0".to_string()),
                ("count".to_string(), "10".to_string()),
                ("offset".to_string(), "0".to_string()),
            ];
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} len={} keys={:?}", label, st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests6 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_emoticon() {
        let extra = vec![("version".to_string(), "1".to_string())];
        match signed_get_full(API_HOST, "/reading/ugc/comment/emoticon/v", &extra).await {
            Ok((st, v)) => println!("emoticon status={} code={:?} msg={:?} len={} head={}", st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(240).collect::<String>()),
            Err(e) => println!("emoticon ERR {}", e),
        }
    }
}

#[cfg(test)]
mod probe_tests7 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_para_reply_drama_post() {
        // paragraph comments via novel/commentapi (group_type=15 + para_index)
        let extra = vec![
            ("group_type".to_string(), "15".to_string()),
            ("count".to_string(), "10".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("business_param".to_string(), "{\"para_index\":0}".to_string()),
        ];
        match signed_get_full(API_HOST, "/novel/commentapi/comment/list/6707197312789119502/v1/", &extra).await {
            Ok((st, v)) => println!("para GET status={} code={:?} msg={:?} len={} head={}", st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(200).collect::<String>()),
            Err(e) => println!("para GET ERR {}", e),
        }
        // replies via novel/commentapi
        let extra = vec![("count".to_string(), "10".to_string()), ("offset".to_string(), "0".to_string())];
        match signed_get_full(API_HOST, "/novel/commentapi/reply/list/6812209545499262976/v1/", &extra).await {
            Ok((st, v)) => println!("reply GET status={} code={:?} msg={:?} len={} head={}", st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(200).collect::<String>()),
            Err(e) => println!("reply GET ERR {}", e),
        }
        // drama feed as POST
        for (label, body) in [
            ("postA", serde_json::json!({"cell_id":"0","offset":0,"count":20,"session_id":""})),
            ("postB", serde_json::json!({"tab_type":0,"genre_tab":0,"offset":0,"count":20})),
        ] {
            match signed_post_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &[], &body).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} len={} head={}", label, st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(200).collect::<String>()),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests8 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_comment_item_and_audio() {
        let cid = "6812209545499262976";
        for (label, path) in [
            ("item v1", "/reading/ugc/novel_comment/item/v1/"),
            ("reply item", "/reading/ugc/reply/item_detail/v/"),
        ] {
            let extra = vec![
                ("comment_id".to_string(), cid.to_string()),
                ("count".to_string(), "10".to_string()),
                ("offset".to_string(), "0".to_string()),
            ];
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} len={} keys={:?}", label, st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
        let extra = vec![
            ("item_id".to_string(), "6707197312789119502".to_string()),
            ("book_id".to_string(), "6707112755507235848".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await {
            Ok((st, v)) => println!("audio status={} code={:?} msg={:?} len={} head={}", st, v.get("code"), v.get("message"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(200).collect::<String>()),
            Err(e) => println!("audio ERR {}", e),
        }
    }
}

#[cfg(test)]
mod probe_tests9 {
    use super::*;

    fn brief(v: &serde_json::Value) -> String {
        serde_json::to_string(v).unwrap_or_default().chars().take(360).collect()
    }

    #[tokio::test]
    #[ignore]
    async fn live_probe_v9() {
        // A) multi_video_detail (drama detail) — confirmed working url shape from saved sample
        let extra = vec![
            ("series_id".to_string(), "7705665853429124120".to_string()),
            ("video_id".to_string(), "7705667781991074840".to_string()),
        ];
        match signed_get_full(API_HOST, "/novel/player/multi_video_detail/v1/", &extra).await {
            Ok((st, v)) => {
                let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                let k0 = data.as_object().and_then(|m| m.keys().next().cloned());
                let vd = k0.as_ref().and_then(|k| data.get(k)).and_then(|x| x.get("video_data")).cloned().unwrap_or(serde_json::Value::Null);
                println!("mvd status={} code={:?} data_keys={:?} vd_keys={:?} title={:?} video_list={}",
                    st, v.get("code"),
                    data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                    vd.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                    vd.get("series_title"),
                    vd.get("video_list").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0));
            }
            Err(e) => println!("mvd ERR {}", e),
        }

        // B) classic video_model with biz_param variants
        for (label, dl, uso, enc) in [("vm-a", "0", "false", "true"), ("vm-b", "1", "true", "true")] {
            let biz = format!(r#"{{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":{},"device_level":{}}}"#, uso, dl);
            let extra = vec![
                ("video_id".to_string(), "7705667781991074840".to_string()),
                ("biz_param".to_string(), biz),
                ("need_encrypt".to_string(), enc.to_string()),
            ];
            match signed_get_full(API_HOST, "/novel/player/video_model/v1/", &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let has = |k: &str| s.contains(k);
                    println!("{} status={} code={:?} msg={:?} len={} video_list={} main_url={} play_url={} head={}",
                        label, st, v.get("code"), v.get("message"), s.len(),
                        has("video_list"), has("main_url"), has("play_url"), brief(&v));
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // C) V5 player (multi_video_model/player) with b1d6e0 param table
        let biz = r#"{"detail_page_version":0,"device_level":1,"disable_digg_stat":true,"disable_video_relate_book":true,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":true,"use_server_dns":true,"video_platform":1024}"#;
        let extra = vec![
            ("video_id".to_string(), "7705667781991074840".to_string()),
            ("biz_param".to_string(), biz.to_string()),
            ("dr_scene".to_string(), "player".to_string()),
            ("mixed_video_id_map".to_string(), "1000".to_string()),
            ("content_type".to_string(), "1".to_string()),
        ];
        match signed_get_full(API_HOST, "/novel/player/multi_video_model/player/v1", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                let has = |k: &str| s.contains(k);
                println!("v5 status={} code={:?} msg={:?} len={} video_list={} main_url={} head={}",
                    st, v.get("code"), v.get("message"), s.len(), has("video_list"), has("main_url"), brief(&v));
            }
            Err(e) => println!("v5 ERR {}", e),
        }

        // D) bookmall cell for saved drama cell id (unsigned)
        for (label, path) in [("cell v", "/reading/bookapi/bookmall/cell/change/v"), ("cell v1", "/reading/bookapi/bookmall/cell/change/v1/")] {
            for (sl, sess, off) in [("first", "", 0u64), ("page2", "202612041727563FF59AF8E773A4D066C1", 6u64)] {
                let url = format!(
                    "https://api5-normal.fqnovel.com{}?cell_id=6952850996422770718&algo_type=0&algo=0&rank_sub_info_id=0&offset={}&count=6{}&session_id={}&aid=1967&device_platform=android&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&channel=googleplay&os=android",
                    path, off, "", sess);
                match reqwest::get(&url).await {
                    Ok(r) => match r.json::<serde_json::Value>().await {
                        Ok(v) => {
                            let s = serde_json::to_string(&v).unwrap_or_default();
                            println!("{}-{} code={:?} msg={:?} len={} has_vid={} has_drama={} head={}",
                                label, sl, v.get("code"), v.get("message"), s.len(),
                                s.contains("vid\":"), s.contains("drama_id"), brief(&v));
                        }
                        Err(e) => println!("{}-{} parse ERR {}", label, sl, e),
                    },
                    Err(e) => println!("{}-{} ERR {}", label, sl, e),
                }
            }
        }

        // E) commentapi POST variants (paragraph comments + drama comments)
        let bodies: Vec<(&str, String, serde_json::Value)> = vec![
            ("para-book", "/novel/commentapi/comment/list/6707112755507235848/v1/".to_string(),
                serde_json::json!({"group_type":15,"count":10,"offset":0,"business_param":"{\"para_index\":0}"})),
            ("para-item", "/novel/commentapi/comment/list/6707197312789119502/v1/".to_string(),
                serde_json::json!({"group_type":15,"count":10,"offset":0,"business_param":"{\"para_index\":0}"})),
            ("drama", "/novel/commentapi/comment/list/7705665853429124120/v1/".to_string(),
                serde_json::json!({"count":10,"offset":0})),
            ("drama-g15", "/novel/commentapi/comment/list/7705665853429124120/v1/".to_string(),
                serde_json::json!({"group_type":15,"count":10,"offset":0})),
        ];
        for (label, path, body) in bodies {
            match signed_post_full(API_HOST, &path, &[], &body).await {
                Ok((st, v)) => println!("post-{} status={} code={:?} msg={:?} len={} keys={:?}",
                    label, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("post-{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests10 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v10() {
        const LF_HOST: &str = "https://api5-normal-lf.fqnovel.com";
        const N_HOST: &str = "https://api5-normal.fqnovel.com";

        // 1) bookmall cell page2 content (drama feed)
        let url = "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v?cell_id=6952850996422770718&algo_type=0&algo=0&rank_sub_info_id=0&offset=0&count=6&session_id=&aid=1967&device_platform=android&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&channel=googleplay&os=android";
        if let Ok(r) = reqwest::get(url).await {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                let cv = v.pointer("/data/cell_view").cloned().unwrap_or(serde_json::Value::Null);
                println!("cellview keys={:?} show_type={:?} extra={:?}",
                    cv.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                    cv.get("show_type"), cv.get("extra"));
                let vd = cv.get("video_data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
                println!("video_data len={}", vd.len());
                if let Some(it) = vd.first() {
                    println!("video_item keys={:?}", it.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                    println!("video_item={}", serde_json::to_string(it).unwrap_or_default().chars().take(700).collect::<String>());
                }
            }
        }

        // 2) video_model: host/encrypt variants
        let biz0 = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
        let variants: Vec<(&str, &str, Vec<(String,String)>, bool)> = vec![
            ("vm-enc0", API_HOST, vec![("video_id".into(),"7705667781991074840".into()),("biz_param".into(),biz0.into()),("need_encrypt".into(),"false".into())], false),
            ("vm-lf", LF_HOST, vec![("video_id".into(),"7705667781991074840".into()),("biz_param".into(),biz0.into()),("need_encrypt".into(),"true".into())], false),
            ("vm-n", N_HOST, vec![("video_id".into(),"7705667781991074840".into()),("biz_param".into(),biz0.into()),("need_encrypt".into(),"true".into())], false),
            ("vm-post", API_HOST, vec![], true),
        ];
        for (label, host, extra, post) in variants {
            let body = serde_json::json!({"video_id":"7705667781991074840","biz_param":{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0},"need_encrypt":true});
            let r = if post {
                signed_post_full(host, "/novel/player/video_model/v1/", &extra, &body).await
            } else {
                signed_get_full(host, "/novel/player/video_model/v1/", &extra).await
            };
            match r {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!("{} status={} code={:?} msg={:?} len={} main_url={} head={}", label, st, v.get("code"), v.get("message"), s.len(), s.contains("main_url"), s.chars().take(220).collect::<String>());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // 3) V5 player variants
        let biz5 = r#"{"detail_page_version":0,"device_level":1,"disable_digg_stat":true,"disable_video_relate_book":true,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":true,"use_server_dns":true,"video_platform":1024}"#;
        for (label, host, scene) in [("v5-lf-player", LF_HOST, "player"), ("v5-lf-door", LF_HOST, "drama_play_v5_door"), ("v5-n-player", N_HOST, "player")] {
            let extra = vec![
                ("video_id".to_string(), "7705667781991074840".to_string()),
                ("biz_param".to_string(), biz5.to_string()),
                ("dr_scene".to_string(), scene.to_string()),
                ("mixed_video_id_map".to_string(), "1000".to_string()),
                ("content_type".to_string(), "1".to_string()),
            ];
            match signed_get_full(host, "/novel/player/multi_video_model/player/v1", &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!("{} status={} code={:?} msg={:?} len={} main_url={} head={}", label, st, v.get("code"), v.get("message"), s.len(), s.contains("main_url"), s.chars().take(200).collect::<String>());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // 4) paragraph comments POST with object business_param
        for (label, gid) in [("para-book", "6707112755507235848"), ("para-item", "6707197312789119502")] {
            let body = serde_json::json!({"group_type":15,"count":10,"offset":0,"business_param":{"para_index":0}});
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &body).await {
                Ok((st, v)) => {
                    let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                    println!("{} status={} code={:?} msg={:?} data_keys={:?} len={}", label, st, v.get("code"), v.get("message"),
                        d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                        serde_json::to_string(&v).unwrap_or_default().len());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // 5) drama comments group_type sweep
        for gt in [1u64,2,3,4,5,14,15,16,20,21,23,25,26] {
            let body = serde_json::json!({"group_type":gt,"count":10,"offset":0});
            match signed_post_full(API_HOST, "/novel/commentapi/comment/list/7705665853429124120/v1/", &[], &body).await {
                Ok((st, v)) => {
                    let code = v.get("code").cloned().unwrap_or(serde_json::Value::Null);
                    if code.as_i64() == Some(0) || gt % 5 == 0 {
                        println!("drama gt={} status={} code={:?} msg={:?} len={}", gt, st, code, v.get("message"), serde_json::to_string(&v).unwrap_or_default().len());
                    }
                }
                Err(e) => println!("drama gt={} ERR {}", gt, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests11 {
    use super::*;

    async fn raw(host: &str, path_query: &str, extra: &[(String, String)], label: &str) {
        let c = client().unwrap();
        let dev = ensure_device(&c).await.unwrap();
        let cookie = cookie_for(&dev.install_id);
        let ms = now_ms();
        let ts = ms / 1000;
        let mut p: Vec<(String, String)> = extra.to_vec();
        p.extend(search_common_params(&dev, ms));
        p.push(("_rticket".into(), ms.to_string()));
        let sep = if path_query.contains('?') { '&' } else { '?' };
        let url = format!("{}{}{}{}", host, path_query, sep, encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = c.get(&url).header("Cookie", &cookie).header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-ladon", &h.ladon)
            .send().await.unwrap();
        let st = resp.status().as_u16();
        let hdrs: Vec<(String,String)> = resp.headers().iter()
            .map(|(k,v)| (k.as_str().to_string(), v.to_str().unwrap_or("<bin>").chars().take(80).collect())).collect();
        let bytes = resp.bytes().await.unwrap();
        println!("{} status={} len={} headers={:?}", label, st, bytes.len(), hdrs);
        println!("{} body_head={:?}", label, String::from_utf8_lossy(&bytes[..bytes.len().min(300)]));
    }

    #[tokio::test]
    #[ignore]
    async fn live_probe_v11() {
        // 1) raw video_model vs mvd header comparison
        let biz0 = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
        raw(API_HOST, "/novel/player/video_model/v1/", &[
            ("video_id".into(),"7705667781991074840".into()),
            ("biz_param".into(),biz0.into()),
            ("need_encrypt".into(),"true".into())], "vm-raw").await;
        raw(API_HOST, "/novel/player/multi_video_detail/v1/", &[
            ("series_id".into(),"7705665853429124120".into()),
            ("video_id".into(),"7705667781991074840".into())], "mvd-raw").await;

        // 2) drama comments body sweep
        let gid = "7705665853429124120";
        let mut seen = std::collections::HashSet::new();
        for gt in [0u64,1,2,3,4,7,8,9,13,14,15,16,17,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,40,41,42,50] {
            let bodies = vec![
                serde_json::json!({"group_type":gt,"count":10,"offset":0}),
                serde_json::json!({"group_type":gt,"count":10,"cursor":""}),
                serde_json::json!({"group_type":gt,"count":10,"cursor":"{\"session_id\":\"\",\"offset\":0}"}),
            ];
            for b in bodies {
                match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                    Ok((st, v)) => {
                        let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-999);
                        let msg = v.get("message").and_then(|m| m.as_str()).unwrap_or("").to_string();
                        if code == 0 || seen.insert((code,msg.clone())) {
                            println!("drama gt={} bodyf={:?} status={} code={} msg={} keys={:?}", gt,
                                b.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),
                                st, code, msg,
                                v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        }
                    }
                    Err(e) => println!("drama gt={} ERR {}", gt, e),
                }
            }
        }

        // 3) paragraph comments variants
        for (label, gid) in [("book", "6707112755507235848"), ("item", "6707197312789119502")] {
            for b in [
                serde_json::json!({"group_type":15,"count":10,"offset":0,"business_param":{"para_index":0}}),
                serde_json::json!({"group_type":15,"count":10,"cursor":"","business_param":{"para_index":0}}),
                serde_json::json!({"group_type":15,"count":10,"cursor":"{\"session_id\":\"\",\"offset\":0}","business_param":{"para_index":0}}),
                serde_json::json!({"group_type":15,"count":10,"offset":0,"business_param":{"para_index":0,"para_end_index":0}}),
                serde_json::json!({"group_type":15,"count":10,"offset":0,"item_id":"6707197312789119502","business_param":{"para_index":0}}),
            ] {
                match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                    Ok((st, v)) => println!("para-{} status={} code={:?} msg={:?} keys={:?}", label, st, v.get("code"), v.get("message"),
                        v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                    Err(e) => println!("para-{} ERR {}", label, e),
                }
            }
        }
    }
}

#[cfg(test)]
mod probe_tests12 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v12() {
        // 1) bookmall tab sweep: which tab_type yields video feed
        for tt in [1u64,2,3,4,5,6,7,8,9,10,11,12] {
            let url = format!(
                "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/tab/v?tab_type={}&offset=0&count=6&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&aid=1967&device_platform=android&channel=googleplay&os=android",
                tt);
            if let Ok(r) = reqwest::get(&url).await {
                if let Ok(v) = r.json::<serde_json::Value>().await {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                    let mut vd_count = 0usize;
                    fn count_vd(x: &serde_json::Value, c: &mut usize) {
                        if let Some(o) = x.as_object() {
                            for (k, val) in o {
                                if k == "video_data" { if let Some(a) = val.as_array() { *c += a.len(); } }
                                count_vd(val, c);
                            }
                        } else if let Some(a) = x.as_array() { for it in a { count_vd(it, c); } }
                    }
                    count_vd(&v, &mut vd_count);
                    println!("tab{} code={:?} msg={:?} len={} data_keys={:?} vd={} session={:?} next_offset={:?} show_types={}",
                        tt, v.get("code"), v.get("message"), s.len(),
                        data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()), vd_count,
                        v.pointer("/data/session_id"), v.pointer("/data/next_offset"),
                        s.matches("\"show_type\":155").count());
                }
            }
        }

        // 2) register key then retry classic video_model
        {
            let c = client().unwrap();
            let dev = ensure_device(&c).await.unwrap();
            let cookie = cookie_for(&dev.install_id);
            let ms = now_ms(); let ts = ms / 1000;
            match do_register_key(&c, &dev, &cookie, ms, ts).await {
                Ok(_) => println!("registerkey ok"),
                Err(e) => println!("registerkey ERR {}", e),
            }
            let biz = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
            let extra = vec![
                ("video_id".to_string(), "7705667781991074840".to_string()),
                ("biz_param".to_string(), biz.to_string()),
                ("need_encrypt".to_string(), "true".to_string()),
            ];
            match signed_get_full(API_HOST, "/novel/player/video_model/v1/", &extra).await {
                Ok((st, v)) => println!("vm-after-rk status={} code={:?} len={} main_url={}", st, v.get("code"), serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().contains("main_url")),
                Err(e) => println!("vm-after-rk ERR {}", e),
            }
        }

        // 3) drama comments gt=26 sort/digg/cursor variants
        let gid = "7705665853429124120";
        let mut bodies: Vec<serde_json::Value> = Vec::new();
        for sort in [0i64,1,2,3] {
            bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"sort":sort}));
            bodies.push(serde_json::json!({"group_type":26,"count":10,"cursor":"","sort":sort}));
            bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"digg_strategy":sort}));
        }
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"cursor":{"session_id":"","offset":0},"sort":1}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"sort":"hot"}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"sort":"latest"}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"sort":"oldest"}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"comment_sort":1}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"need_hot":true}));
        bodies.push(serde_json::json!({"group_type":26,"count":10,"offset":0,"hot_count":1}));
        for b in bodies {
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => println!("drama26 b={} status={} code={:?} msg={:?} keys={:?}", b, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("drama26 b={} ERR {}", b, e),
            }
        }

        // 4) paragraph kitchen sink
        let bodies2 = vec![
            serde_json::json!({"group_type":15,"count":20,"offset":0,"sort":1,"cursor":"","item_version":"1","business_param":{"para_index":0}}),
            serde_json::json!({"book_id":"6707112755507235848","item_id":"6707197312789119502","item_version":"1","group_type":15,"count":20,"offset":0,"sort":1,"cursor":"","business_param":{"para_index":0}}),
            serde_json::json!({"item_id":"6707197312789119502","item_version":"1","group_type":15,"count":20,"offset":0,"sort":1,"cursor":"","business_param":{"para_index":0,"para_end_index":0}}),
        ];
        for b in bodies2 {
            for gid2 in ["6707112755507235848","6707197312789119502"] {
                match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid2), &[], &b).await {
                    Ok((st, v)) => println!("para2 gid={} status={} code={:?} msg={:?} keys={:?}", gid2, st, v.get("code"), v.get("message"),
                        v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                    Err(e) => println!("para2 ERR {}", e),
                }
            }
        }

        // 5) audio playinfo / toneinfo basic
        for (label, path) in [("playinfo", "/reading/reader/audio/playinfo/"), ("toneinfo", "/reading/bookapi/audio/toneinfo/")] {
            let extra = vec![
                ("book_id".to_string(), "6707112755507235848".to_string()),
                ("item_id".to_string(), "6707197312789119502".to_string()),
            ];
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!("audio-{} status={} code={:?} msg={:?} len={} head={}", label, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(160).collect::<String>()),
                Err(e) => println!("audio-{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests13 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v13() {
        let gid = "7705665853429124120";
        // send wrong types to reveal field numbers/expected types
        let probes: Vec<(&str, serde_json::Value)> = vec![
            ("group_type", serde_json::json!({"group_type":{"x":1}})),
            ("group_id", serde_json::json!({"group_id":{"x":1}})),
            ("offset", serde_json::json!({"offset":{"x":1}})),
            ("count", serde_json::json!({"count":{"x":1}})),
            ("sorter", serde_json::json!({"sorter":"hot"})),
            ("sort_arr", serde_json::json!({"sort":[1]})),
            ("comment_source", serde_json::json!({"comment_source":{"x":1}})),
            ("server_channel", serde_json::json!({"server_channel":{"x":1}})),
            ("comment_type", serde_json::json!({"comment_type":{"x":1}})),
            ("item_version", serde_json::json!({"item_version":{"x":1}})),
            ("book_id", serde_json::json!({"book_id":{"x":1}})),
            ("item_id", serde_json::json!({"item_id":{"x":1}})),
            ("para_index", serde_json::json!({"para_index":{"x":1}})),
            ("sub_tab_type", serde_json::json!({"sub_tab_type":{"x":1}})),
            ("business_param_arr", serde_json::json!({"business_param":[]})),
            ("cursor_arr", serde_json::json!({"cursor":[]})),
            ("req_wrap", serde_json::json!({"req":{"group_type":26,"count":10,"offset":0}})),
        ];
        for (label, b) in probes {
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?}", label, st, v.get("code"), v.get("message")),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // valid attempts with comment_source/server_channel/comment_type/sorter
        let valids: Vec<serde_json::Value> = vec![
            serde_json::json!({"group_type":26,"count":10,"offset":0,"comment_source":1}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"server_channel":"app"}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"comment_source":1,"server_channel":1}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"sorter":1}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"sorter":0}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"comment_type":1}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"sub_tab_type":1}),
            serde_json::json!({"group_type":26,"count":10,"offset":0,"profile_user_type":1}),
        ];
        for b in valids {
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => println!("valid b={} status={} code={:?} msg={:?} keys={:?}", b, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("valid b={} ERR {}", b, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests14 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v14() {
        let gid = "7705665853429124120";
        // brute force candidate field names (wrong type map) to reveal existing fields
        let cands = ["group_ids","group_params","group_name","group","subject","subject_id","target_type","target_id","object_id","object_type","resource_id","content_id","content_type","item_ids","item_id_list","item_versions","para_index","para_indexes","para_params","book_ids","novel_id","drama_id","series_id","comic_id","video_id","media_id","req_id","comment_id","parent_id","session_id","tab_type","source","channel","user_id","user_ids","scene","biz_param","ext","extra","sort_type","order","order_type","hot_sort","req","request","page","page_size","offset_str","comment_list_req","group_req"];
        for name in cands {
            let b = serde_json::json!({ name: {"x":1}, "group_type":26, "count":10 });
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => {
                    let code = v.get("code").cloned().unwrap_or(serde_json::Value::Null);
                    if code.as_i64() != Some(103001) {
                        println!("cand {} status={} code={:?} msg={:?}", name, st, code, v.get("message"));
                    }
                }
                Err(e) => println!("cand {} ERR {}", name, e),
            }
        }
        println!("cand sweep done");

        // value matrix for comment_source / server_channel
        for cs in [0,1,2] {
            for sc in [0,1,2] {
                let b = serde_json::json!({"group_type":26,"count":10,"sort":0,"cursor":"","comment_source":cs,"server_channel":sc});
                match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                    Ok((st, v)) => println!("cs={} sc={} status={} code={:?} msg={:?} keys={:?}", cs, sc, st, v.get("code"), v.get("message"),
                        v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                    Err(e) => println!("cs={} sc={} ERR {}", cs, sc, e),
                }
            }
        }

        // cursor json + full fields
        for cur in ["", "{}", "{\"session_id\":\"\",\"offset\":0}", "{\"offset\":0}", "{\"session_id\":\"\"}"] {
            let b = serde_json::json!({"group_type":26,"count":10,"sort":0,"cursor":cur,"comment_source":1,"server_channel":1});
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => println!("cur={:?} status={} code={:?} msg={:?}", cur, st, v.get("code"), v.get("message")),
                Err(e) => println!("cur={:?} ERR {}", cur, e),
            }
        }

        // paragraph with full fields on both gids
        for g in ["6707112755507235848","6707197312789119502"] {
            let b = serde_json::json!({"group_type":15,"count":20,"sort":0,"cursor":"","comment_source":1,"server_channel":1,"business_param":{"para_index":0}});
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", g), &[], &b).await {
                Ok((st, v)) => println!("para g={} status={} code={:?} msg={:?} keys={:?}", g, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("para g={} ERR {}", g, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests15 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v15() {
        // 1) cell change: full data keys and session/offset hints
        for (off, cnt, sess) in [(0u64, 20u64, ""), (6, 6, ""), (0, 6, "202612041727563FF59AF8E773A4D066C1")] {
            let url = format!(
                "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v?cell_id=6952850996422770718&algo_type=0&algo=0&rank_sub_info_id=0&offset={}&count={}&session_id={}&aid=1967&device_platform=android&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&channel=googleplay&os=android",
                off, cnt, sess);
            if let Ok(r) = reqwest::get(&url).await {
                if let Ok(v) = r.json::<serde_json::Value>().await {
                    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let cv = data.get("cell_view").cloned().unwrap_or(serde_json::Value::Null);
                    let vd_n = cv.get("video_data").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0);
                    println!("cell off={} cnt={} sess_empty={} code={:?} len={} data_keys={:?} vd={} sess={:?} offset_field={:?} has_more={:?}",
                        off, cnt, sess.is_empty(), v.get("code"), s.len(),
                        data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()), vd_n,
                        data.get("session_id").or(data.get("session")), data.get("offset"), data.get("has_more"));
                }
            }
        }

        // 2) unsigned play GET attempts
        let biz = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
        let vm_url = format!("https://api5-normal.fqnovel.com/novel/player/video_model/v1/?video_id=7705667781991074840&biz_param={}&need_encrypt=true&aid=1967&device_platform=android&version_code=68132&os=android&channel=googleplay", urlencode(biz));
        match reqwest::get(&vm_url).await {
            Ok(r) => { let st=r.status().as_u16(); let b=r.bytes().await.unwrap_or_default(); println!("unsigned vm status={} len={} head={}", st, b.len(), String::from_utf8_lossy(&b[..b.len().min(200)])); }
            Err(e) => println!("unsigned vm ERR {}", e),
        }
        let v5_url = "https://api5-normal.fqnovel.com/novel/player/multi_video_model/player/v1?video_id=7705667781991074840&dr_scene=player&mixed_video_id_map=1000&content_type=1&aid=1967&device_platform=android&version_code=68132&os=android&channel=googleplay";
        match reqwest::get(v5_url).await {
            Ok(r) => { let st=r.status().as_u16(); let b=r.bytes().await.unwrap_or_default(); println!("unsigned v5 status={} len={} head={}", st, b.len(), String::from_utf8_lossy(&b[..b.len().min(200)])); }
            Err(e) => println!("unsigned v5 ERR {}", e),
        }

        // 3) legacy comment endpoints (read-only)
        for (label, path, extra) in [
            ("ugc list", "/reading/ugc/comment/list/v/", vec![("group_id".into(),"7705665853429124120".into()),("group_type".into(),"26".into()),("count".into(),"10".into()),("offset".into(),"0".into())]),
            ("ugc comment list", "/reading/ugc/comment/comment_list/v/", vec![("group_id".into(),"7705665853429124120".into()),("group_type".into(),"26".into()),("count".into(),"10".into()),("offset".into(),"0".into())]),
            ("ugc book as drama", "/reading/ugc/novel_comment/book/v/", vec![("book_id".into(),"7705665853429124120".into()),("count".into(),"10".into()),("offset".into(),"0".into())]),
            ("ugc item v1 drama", "/reading/ugc/novel_comment/item/v1/", vec![("item_id".into(),"7705667781991074840".into()),("book_id".into(),"7705665853429124120".into()),("count".into(),"10".into()),("offset".into(),"0".into())]),
        ] {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} len={} keys={:?}", label, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // 4) audio probes
        for (label, path, extra) in [
            ("tones1", "/reading/bookapi/audio/toneinfo/", vec![("book_id".into(),"6707112755507235848".into()),("item_id".into(),"6707197312789119502".into()),("need_audio_tones".into(),"1".into())]),
            ("tones2", "/reading/bookapi/audio/toneinfo/", vec![("book_id".into(),"6707112755507235848".into()),("need_tones".into(),"1".into())]),
            ("tones3", "/reading/bookapi/audio/toneinfo/", vec![("book_id".into(),"6707112755507235848".into()),("item_id".into(),"6707197312789119502".into()),("genre".into(),"1".into())]),
        ] {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => println!("{} status={} code={:?} tones={:?} tones_len={}", label, st, v.get("code"),
                    v.pointer("/data/audio_tones"), v.pointer("/data/audio_tones").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0)),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
        for tone in ["0","1","2","cumic_9"] {
            let extra = vec![
                ("book_id".to_string(), "6707112755507235848".to_string()),
                ("item_id".to_string(), "6707197312789119502".to_string()),
                ("tone_id".to_string(), tone.to_string()),
            ];
            match signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await {
                Ok((st, v)) => println!("playinfo tone={} status={} code={:?} msg={:?} len={} head={}", tone, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(120).collect::<String>()),
                Err(e) => println!("playinfo tone={} ERR {}", tone, e),
            }
        }
    }

    fn urlencode(s: &str) -> String { encode_query(&[("x".to_string(), s.to_string())]).trim_start_matches("x=").to_string() }
}

#[cfg(test)]
mod probe_tests16 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v16() {
        for (label, host, path, extra) in [
            ("vm-min", API_HOST, "/novel/player/video_model/v1/", vec![("video_id".to_string(),"7705667781991074840".to_string())]),
            ("vm-noslash", API_HOST, "/novel/player/video_model/v1", vec![("video_id".to_string(),"7705667781991074840".to_string())]),
            ("mvm-min", API_HOST, "/novel/player/multi_video_model/player/v1", vec![("video_id".to_string(),"7705667781991074840".to_string())]),
            ("mvm-slash", API_HOST, "/novel/player/multi_video_model/player/v1/", vec![("video_id".to_string(),"7705667781991074840".to_string())]),
            ("mvd-player", API_HOST, "/novel/player/multi_video_detail/player/v1/", vec![("series_id".to_string(),"7705665853429124120".to_string()),("video_id".to_string(),"7705667781991074840".to_string())]),
            ("mvd-v1-lf", "https://api5-normal-lf.fqnovel.com", "/novel/player/multi_video_detail/v1/", vec![("series_id".to_string(),"7705665853429124120".to_string()),("video_id".to_string(),"7705667781991074840".to_string())]),
            ("album", API_HOST, "/novel/player/album_detail/v1/", vec![("album_id".to_string(),"7705665853429124120".to_string()),("need_video_detail_info".to_string(),"1".to_string())]),
        ] {
            match signed_get_full(host, path, &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!("{} status={} code={:?} msg={:?} len={} head={}", label, st, v.get("code"), v.get("message"), s.len(), s.chars().take(200).collect::<String>());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests17 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v17() {
        // 1) mvd with series_id only
        let extra = vec![("series_id".to_string(), "7705665853429124120".to_string())];
        match signed_get_full(API_HOST, "/novel/player/multi_video_detail/v1/", &extra).await {
            Ok((st, v)) => {
                let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                let k0 = data.as_object().and_then(|m| m.keys().next().cloned()).unwrap_or_default();
                let vd = data.get(&k0).and_then(|x| x.get("video_data")).cloned().unwrap_or(serde_json::Value::Null);
                println!("mvd-series status={} code={:?} k0={} vd_title={:?} vd_list={}", st, v.get("code"), k0, vd.get("series_title"),
                    vd.get("video_list").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0));
            }
            Err(e) => println!("mvd-series ERR {}", e),
        }

        // 2) cell variants: algo values + full cell_view info
        for (algo_t, algo, off) in [(0u64,0u64,0u64),(550,550,0),(1,1,0),(0,0,1),(0,0,6)] {
            let url = format!(
                "https://api5-normal.fqnovel.com/reading/bookapi/bookmall/cell/change/v?cell_id=6952850996422770718&algo_type={}&algo={}&rank_sub_info_id=0&offset={}&count=6&session_id=&aid=1967&device_platform=android&version_code=9050&version_name=9.5.6&manifest_version_code=9050&update_version_code=9050&channel=googleplay&os=android",
                algo_t, algo, off);
            if let Ok(r) = reqwest::get(&url).await {
                if let Ok(v) = r.json::<serde_json::Value>().await {
                    let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                    let cv = data.get("cell_view").cloned().unwrap_or(serde_json::Value::Null);
                    let vd = cv.get("video_data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
                    println!("cell algo_t={} algo={} off={} code={:?} next={:?} more={:?} vd_n={} cv_keys={:?}",
                        algo_t, algo, off, v.get("code"), data.get("next_offset"), data.get("has_more"), vd.len(),
                        cv.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                    if let Some(it) = vd.first() {
                        println!("   item title={:?} series={:?} vid={:?} play={:?} score={:?} dur={:?} ep={:?}",
                            it.get("title"), it.get("series_id"), it.get("vid"), it.get("play_cnt"), it.get("score"), it.get("duration"), it.get("episode_cnt"));
                    }
                }
            }
        }

        // 3) item comments: look for para_index
        let extra = vec![
            ("item_id".to_string(), "6707197312789119502".to_string()),
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("count".to_string(), "20".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/ugc/novel_comment/item/v1/", &extra).await {
            Ok((st, v)) => {
                let cs = v.pointer("/data/comment").and_then(|a| a.as_array()).cloned().unwrap_or_default();
                println!("item-comments status={} code={:?} n={} keys0={:?}", st, v.get("code"), cs.len(),
                    cs.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                let with_para = cs.iter().filter(|c| c.get("para_index").is_some()).count();
                println!("   with para_index={}", with_para);
                if let Some(c0) = cs.first() { println!("   c0={}", serde_json::to_string(c0).unwrap_or_default().chars().take(400).collect::<String>()); }
            }
            Err(e) => println!("item-comments ERR {}", e),
        }

        // 4) replies legacy
        let extra = vec![
            ("comment_id".to_string(), "6812209545499262976".to_string()),
            ("group_id".to_string(), "6707112755507235848".to_string()),
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("count".to_string(), "10".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/ugc/reply/book_detail/v/", &extra).await {
            Ok((st, v)) => println!("replies status={} code={:?} msg={:?} len={} keys={:?}", st, v.get("code"), v.get("message"),
                serde_json::to_string(&v).unwrap_or_default().len(),
                v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
            Err(e) => println!("replies ERR {}", e),
        }
    }
}

#[cfg(test)]
mod cenc_unit_tests {
    use super::*;

    #[test]
    fn spade_key_known_vector() {
        let key = spade_decode_key("krwcy2aCKNJlqS7nUK0c50yoHPhWhRzVTYUC1X2FNPtItQCEhA==").unwrap();
        let hex: String = key.iter().map(|b| format!("{:02x}", b)).collect();
        assert_eq!(hex, "3ac3795e47f34279992f288978f80eb8");
    }

    #[test]
    fn spade_key_rejects_garbage() {
        assert!(spade_decode_key("not-base64!!").is_err());
        assert!(spade_decode_key("AAAA").is_err());
    }

    #[test]
    fn aes_ctr_nist_vector() {
        // NIST SP 800-38A F.5.1 CTR-AES128 (first block)
        let key: [u8; 16] = hex("2b7e151628aed2a6abf7158809cf4f3c");
        let mut counter: [u8; 16] = hex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff");
        let mut data: [u8; 16] = hex("6bc1bee22e409f96e93d7e117393172a");
        aes_ctr_xor(&key, &mut counter, &mut data);
        let out: String = data.iter().map(|b| format!("{:02x}", b)).collect();
        assert_eq!(out, "874d6191b620e3261bef6864990db6ce");
    }

    #[test]
    fn cenc_counter_pads_iv() {
        let c = cenc_counter(&[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&c[..8], &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&c[8..], &[0u8; 8]);
    }

    #[test]
    fn normalize_sample_entries_rewrites_from_frma() {
        let mut buf: Vec<u8> = Vec::new();
        buf.extend_from_slice(b"stsd");
        buf.extend_from_slice(b"encv");
        buf.extend_from_slice(&[0u8; 120]);
        buf.extend_from_slice(b"frma");
        buf.extend_from_slice(b"bvc2");
        buf.extend_from_slice(&[0u8; 40]);
        buf.extend_from_slice(b"enca");
        buf.extend_from_slice(&[0u8; 60]);
        buf.extend_from_slice(b"frma");
        buf.extend_from_slice(b"mp4a");
        let enca_pos = buf.windows(4).position(|w| w == b"enca").unwrap();
        let codec = normalize_cenc_sample_entries(&mut buf);
        assert_eq!(codec.as_deref(), Some("bvc2"));
        assert_eq!(&buf[4..8], b"bvc2");
        assert_eq!(&buf[enca_pos..enca_pos + 4], b"mp4a");
    }

    fn hex(s: &str) -> [u8; 16] {
        (0..s.len() / 2)
            .map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap())
            .collect::<Vec<u8>>()
            .try_into()
            .unwrap()
    }
}

#[cfg(test)]
mod v5_sbox_tests {
    use super::*;

    fn fnv1a64(data: &[u8]) -> u64 {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for &b in data {
            h ^= b as u64;
            h = h.wrapping_mul(0x100_0000_01b3);
        }
        h
    }

    #[test]
    fn sbox_checksum_matches_binary() {
        assert_eq!(V5_SIGN_K_TABLE.len(), 256);
        assert_eq!(fnv1a64(&V5_SIGN_K_TABLE), 0xb23a_f401_55bf_5cbc);
        assert_eq!(&V5_SIGN_K_TABLE[..4], &[0xaf, 0x4f, 0xb6, 0xeb]);
    }
}

#[cfg(test)]
mod v5_request_tests {
    use super::*;

    fn mock() -> V5Identity {
        V5Identity {
            cdid: "mock-cdid".to_string(),
            iid: "mock-iid".to_string(),
        }
    }

    #[test]
    fn v5_play_query_contract() {
        let id = mock();
        let q = v5_play_query(&id, "7705667781991074840", 1_792_000_000_000);
        assert!(q.len() >= 30, "query items={}", q.len());
        let get = |k: &str| q.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone());
        assert_eq!(get("aid").as_deref(), Some("8662"));
        assert_eq!(get("app_name").as_deref(), Some("novelread"));
        assert_eq!(get("version_code").as_deref(), Some("74332"));
        assert_eq!(get("channel").as_deref(), Some("vivo_8662_64"));
        assert_eq!(get("device_type").as_deref(), Some("PGT-AN10"));
        assert_eq!(get("cdid").as_deref(), Some("mock-cdid"));
        assert_eq!(get("iid").as_deref(), Some("mock-iid"));
        assert_eq!(get("video_id").as_deref(), Some("7705667781991074840"));
        assert_eq!(get("_rticket").as_deref(), Some("1792000000000"));
    }

    #[test]
    fn v5_play_request_headers_and_ticket() {
        let r = build_v5_play_request_at(&mock(), "7705667781991074840", 1_792_000_000_000).unwrap();
        assert!(r.url.starts_with(API_HOST));
        assert!(r.url.contains("/novel/player/multi_video_model/player/v1?"));
        assert!(r.url.contains("aid=8662"));
        assert_eq!(r.ticket & 0xf, 0xc);
        assert!(r.ticket_ts_ms >= 1_792_000_000_000 && r.ticket_ts_ms < 1_792_000_000_000 + 1024);
        let hdrs: std::collections::HashMap<_, _> = r.headers.iter().cloned().collect();
        assert_eq!(hdrs.get("x-helios").map(|v| v.len()), Some(40));
        assert!(hdrs.contains_key("x-ss-stub"));
        assert!(hdrs.contains_key("x-khronos"));
        assert!(hdrs.get("User-Agent").unwrap().starts_with("com.phoenix.read/73932"));
        assert_eq!(r.sig_hex.len(), 40);
    }

    #[test]
    fn v5_identity_missing_falls_back() {
        assert!(load_v5_identity().is_none());
        // 决派层回退判定：无身份时不得构造请求。
        let built = load_v5_identity().map(|id| build_v5_play_request(&id, "1"));
        assert!(built.is_none());
    }
}

#[cfg(test)]
mod v5_cipher_tests {
    use super::*;

    fn hex20(s: &str) -> [u8; 20] {
        let mut out = [0u8; 20];
        for i in 0..20 {
            out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap();
        }
        out
    }

    #[test]
    fn v5_cipher_matches_machine_vectors() {
        let cases: Vec<(Vec<u8>, Vec<u8>, u32, &str)> = vec![
            ((0u8..32).collect(), (0u8..16).collect(), 0x1234_5678, "8939a75e297264ee1674f3e829bda5382e0a3ea1"),
            (vec![0xff; 32], vec![0xff; 16], 0xffff_ffff, "4378595bb62d6a83a4394dac3ed73ad6f77d0c68"),
            (vec![0x5a, 0xc3, 0x11, 0x7e].repeat(8), (0u8..16).collect(), 0, "6d396589aff73753f8e09c85b7b6393c2c4d9152"),
        ];
        for (sm3, md5, ts, exp) in cases {
            let mut s32 = [0u8; 32];
            s32.copy_from_slice(&sm3);
            let mut m16 = [0u8; 16];
            m16.copy_from_slice(&md5);
            let got = v5_sign_cipher(&s32, &m16, ts);
            assert_eq!(got, hex20(exp), "ts={:x}", ts);
        }
    }
}

#[cfg(test)]
mod branch12_unit_tests {
    use super::*;

    fn sample_sm3(ts: u64) -> [u8; 32] {
        // 让 digest 随 ts 变化，模拟真实 query(SM3) 行为。
        let b = (ts & 0xff) as u8;
        [b; 32]
    }

    #[test]
    fn ticket_is_deterministic_and_low_nibble() {
        let sm3 = [7u8; 32];
        let md5 = [9u8; 16];
        let a = v5_branch_ticket(&sm3, &md5, 1_792_000_000);
        let b = v5_branch_ticket(&sm3, &md5, 1_792_000_000);
        assert_eq!(a, b);
        let (ts, ticket) = find_branch12_ticket(&md5, 1_792_000_000_000, 1_792_000_000, 1024, sample_sm3)
            .expect("branch-12 ticket within 1024 tries");
        assert_eq!(ticket & 0xf, 0xc);
        assert!(ts >= 1_792_000_000_000 && ts < 1_792_000_000_000 + 1024);
        assert_eq!(ticket, v5_branch_ticket(&sample_sm3(ts), &md5, 1_792_000_000));
    }

    #[test]
    fn ticket_search_faills_gracefully() {
        // 固定 digest 时票据对 ts 敏感，若窗口内无解应返回 None 而非 panic。
        let md5 = [9u8; 16];
        let _ = find_branch12_ticket(&md5, 0, 0, 1024, |_| [0u8; 32]);
    }
}

#[cfg(test)]
mod media_contract_tests {
    use super::*;

    #[test]
    fn drama_feed_item_contract() {
        let it = json!({"series_id":7705665853429124120u64,"vid":7705667781991074840u64,"title":"剧","cover":"https://x/y.heic","video_desc":"简介","copyright":"红果","duration":9108,"episode_cnt":70,"play_cnt":1699992,"score":"8.2"});
        let m = drama_feed_item(&it).unwrap();
        assert_eq!(m["drama_id"], json!("7705665853429124120"));
        assert_eq!(m["vid"], json!("7705667781991074840"));
        assert_eq!(m["title"], json!("剧"));
        assert_eq!(m["description"], json!("简介"));
        assert_eq!(m["author"], json!("红果"));
        assert_eq!(m["episode_count"], json!(70));
        assert_eq!(m["play_count"], json!(1699992));
        assert_eq!(m["score"], json!("8.2"));
        assert_eq!(m["cover_url"], json!("https://x/y.heic"));
    }

    #[test]
    fn drama_detail_contract() {
        let vd = json!({
            "series_id_str":"7705665853429124120",
            "series_title":"标题","series_intro":"简介","series_cover":"https://p3/x.heic",
            "series_play_cnt":1283854u64,"episode_cnt":2u64,"followed_cnt":27727u64,
            "video_list":[
                {"vid":7705667781991074840u64,"vid_index":1u64,"title":"long","cover":"https://p6/a.image","duration":93,"digged_count":7134u64,"comment_count":273u64,"disable_play":false},
                {"vid":7705667781991074841u64,"vid_index":2u64,"title":"long2","episode_cover":"https://p6/b.image","duration":95,"digged_count":1u64,"comment_count":0u64,"disable_play":true}
            ]
        });
        let out = map_drama_detail("7705665853429124120", &vd).unwrap();
        assert_eq!(out["drama"]["drama_id"], json!("7705665853429124120"));
        assert_eq!(out["drama"]["title"], json!("标题"));
        assert_eq!(out["drama"]["episode_count"], json!(2));
        assert_eq!(out["drama"]["followed_count"], json!(27727));
        let eps = out["episodes"].as_array().unwrap();
        assert_eq!(eps.len(), 2);
        assert_eq!(eps[0]["item_id"], json!("7705667781991074840"));
        assert_eq!(eps[0]["title"], json!("第 1 集"));
        assert_eq!(eps[0]["digg_count"], json!(7134));
        assert_eq!(eps[0]["comment_count"], json!(273));
        assert_eq!(eps[1]["need_pay"], json!(true));
        assert_eq!(out["episode_access"], json!("ok"));
    }

    #[test]
    fn drama_detail_rejects_empty() {
        assert!(map_drama_detail("1", &json!(null)).is_err());
        let out = map_drama_detail("1", &json!({"video_list":[]}));
        assert!(out.is_err());
    }

    #[test]
    fn drama_play_mapping_contract() {
        let inner = json!({
            "status":10,"message":"success","video_duration":117.935,
            "video_list":[
                {"main_url":"https://v26/x/main","backup_url":"https://v26/x/backup",
                 "quality_type":"720p","video_meta":{"video_width":720,"video_height":1280},
                 "encrypt_info":{"encrypt":true,"encryption_method":"cenc-aes-ctr"}},
                {"main_url":"","backup_url":"https://v26/y/backup"}
            ]
        });
        let v = json!({"code":0,"data":{"video_model_data":{"vid1":{"video_model":inner.to_string()}}}});
        let out = map_drama_play("vid1", &v).unwrap();
        let src = out["sources"].as_array().unwrap();
        assert_eq!(src.len(), 2);
        assert_eq!(src[0]["url"], json!("https://v26/x/main"));
        assert_eq!(src[0]["backup"], json!(false));
        assert_eq!(src[0]["definition"], json!("720p"));
        assert_eq!(src[0]["width"], json!(720));
        assert_eq!(src[0]["height"], json!(1280));
        assert_eq!(src[0]["encrypt"], json!(true));
        assert_eq!(src[1]["backup"], json!(true));
        assert_eq!(out["duration"], json!(117.935));

        let empty = json!({"code":0,"data":{"video_model_data":{"vid1":{"video_model":"{\"video_list\":[]}"}}}});
        assert!(map_drama_play("vid1", &empty).is_err());
        assert!(map_drama_play("vid1", &json!({"data":{}})).is_err());
    }
}

#[cfg(test)]
mod media_live_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_drama_detail_official() {
        let v = fetch_drama_detail("7705665853429124120").await.unwrap();
        let eps = v["episodes"].as_array().unwrap();
        println!("drama_detail episodes={} title={:?}", eps.len(), v["drama"]["title"]);
        assert!(eps.len() > 10);
    }

    /// 视频 CENC 解密实测：取第一档主地址 → spade key → 解密 → ffprobe。
    #[tokio::test]
    #[ignore]
    async fn live_drama_decrypt_video() {
        let vid = "7709880717974440985";
        let extra = vec![
            ("video_id".to_string(), vid.to_string()),
            ("video_id_type".to_string(), "0".to_string()),
            ("device_level".to_string(), "1".to_string()),
            ("need_all_video_definition".to_string(), "true".to_string()),
            ("need_mp4_align".to_string(), "true".to_string()),
            ("use_os_player".to_string(), "true".to_string()),
            ("video_platform".to_string(), "1024".to_string()),
            ("source".to_string(), "1".to_string()),
            ("from_video_id".to_string(), vid.to_string()),
        ];
        let (_, v) = signed_get_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &extra)
            .await
            .unwrap();
        let vm = v.pointer(&format!("/data/video_model_data/{}/video_model", vid))
            .and_then(|x| x.as_str()).ok_or("no video_model").unwrap();
        let inner: serde_json::Value = serde_json::from_str(vm).unwrap();
        let first = inner.pointer("/video_list/0").ok_or("no video_list").unwrap();
        let url = first.get("main_url").and_then(|x| x.as_str()).unwrap().to_string();
        let spade = first.pointer("/encrypt_info/spade_a").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let enc = first.pointer("/encrypt_info/encrypt").and_then(|x| x.as_bool()).unwrap_or(false);
        println!("DEC url={} encrypt={} spade_len={}", &url[..70.min(url.len())], enc, spade.len());
        assert!(enc, "样本未加密");
        let key = spade_decode_key(&spade).unwrap();
        let dl = reqwest::Client::builder().timeout(Duration::from_secs(180)).build().unwrap();
        let app_ua = "com.dragon.read/74532 (Linux; U; Android 12; zh_CN; Pixel 6; Build/coloros__25BF.720899.17560974 release-keys)";
        let cookie = crate::client::load_web_cookie().unwrap_or_default();
        let mut picked: Option<Vec<u8>> = None;
        for (label, referer, use_cookie) in [
            ("ref-site", Some("https://fanqienovel.com/"), false),
            ("ref-app", Some("https://fanqieapp.com/"), false),
            ("no-ref-cookie", None, true),
        ] {
            let mut rb = dl.get(&url).header("User-Agent", app_ua)
                .header("Range", "bytes=0-4095").timeout(Duration::from_secs(30));
            if let Some(r) = referer { rb = rb.header("Referer", r); }
            if use_cookie && !cookie.is_empty() { rb = rb.header("Cookie", &cookie); }
            match rb.send().await {
                Ok(resp) => {
                    let st = resp.status().as_u16();
                    let ct = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                    let b = resp.bytes().await.unwrap_or_default();
                    println!("DEC try {label} st={st} ct={ct} len={}", b.len());
                    if (st == 200 || st == 206) && b.len() > 1000 && !ct.contains("html") {
                        picked = Some(b.to_vec());
                        println!("DEC picked {label}");
                        break;
                    }
                }
                Err(e) => println!("DEC try {label} ERR {e}"),
            }
        }
        let tail = match picked {
            Some(p) => p,
            None => { println!("DEC all header variants failed"); return; }
        };
        let mut fb = dl.get(&url).header("User-Agent", app_ua);
        if !cookie.is_empty() { fb = fb.header("Cookie", &cookie); }
        let full = fb.send().await.unwrap().bytes().await.unwrap();
        let bytes = if full.len() > tail.len() { full } else { tail.into() };
        let mut buf = bytes.to_vec();
        println!("DEC downloaded={}", buf.len());
        if buf.len() < 4096 {
            let txt = String::from_utf8_lossy(&buf).to_string();
            let flat: String = txt.chars().map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).collect();
            println!("DEC small_body={}", flat.chars().take(400).collect::<String>());
            return;
        }
        let n = cenc_decrypt_m4a(&mut buf, &key).unwrap();
        println!("DEC samples={} out={}", n, buf.len());
        let out_path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../refs/ui_verify/drama_dec.mp4");
        std::fs::write(out_path, &buf).unwrap();
        let probe = std::process::Command::new("ffprobe")
            .args(["-v","error","-show_entries","stream=codec_type,codec_name,width,height","-of","compact", out_path])
            .output().unwrap();
        let out = String::from_utf8_lossy(&probe.stdout).to_string();
        let flat: String = out.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
        println!("DEC ffprobe={}", flat);
        let err = String::from_utf8_lossy(&probe.stderr).to_string();
        if !err.trim().is_empty() { println!("DEC ffprobe_err={}", err.chars().take(300).collect::<String>()); }
        assert!(out.contains("video"), "ffprobe 未识别视频流");
    }

    /// 向 video_tab 要未加密变体：组合探测（命中 encrypt=false 即停，最多 4 次）。
    #[tokio::test]
    #[ignore]
    async fn live_video_clear_variant() {
        let vid = "7709880717974440985";
        let combos = [
            ("os=false,p1024,d1", "false", "1024", "1"),
            ("os=false,p3,d3", "false", "3", "3"),
            ("os=true,p3,d3", "true", "3", "3"),
            ("os=false,p1024,d3", "false", "1024", "3"),
        ];
        for (label, os_player, platform, level) in combos {
            let extra = vec![
                ("video_id".to_string(), vid.to_string()),
                ("video_id_type".to_string(), "0".to_string()),
                ("device_level".to_string(), level.to_string()),
                ("need_all_video_definition".to_string(), "true".to_string()),
                ("need_mp4_align".to_string(), "true".to_string()),
                ("use_os_player".to_string(), os_player.to_string()),
                ("video_platform".to_string(), platform.to_string()),
                ("source".to_string(), "1".to_string()),
                ("from_video_id".to_string(), vid.to_string()),
            ];
            match signed_get_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &extra).await {
                Ok((st, v)) => {
                    let vm = v.pointer(&format!("/data/video_model_data/{}/video_model", vid))
                        .and_then(|x| x.as_str()).unwrap_or("");
                    let inner: serde_json::Value = serde_json::from_str(vm).unwrap_or(serde_json::Value::Null);
                    let list = inner.get("video_list").and_then(|a| a.as_array()).cloned().unwrap_or_default();
                    let enc = list.first().and_then(|it| it.pointer("/encrypt_info/encrypt")).and_then(|x| x.as_bool());
                    let method = list.first().and_then(|it| it.pointer("/encrypt_info/encryption_method")).and_then(|x| x.as_str()).unwrap_or("");
                    let n = list.len();
                    let head = list.first().and_then(|it| it.get("main_url")).and_then(|x| x.as_str()).unwrap_or("");
                    println!("CLEAR {label} st={st} code={:?} n={n} encrypt={:?} method={method} url={}",
                        v.get("code"), enc, head.chars().take(70).collect::<String>());
                    if enc == Some(false) && n > 0 {
                        println!("CLEAR FOUND {label}");
                        return;
                    }
                }
                Err(e) => println!("CLEAR {label} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_play_official() {
        let v = fetch_drama_play("7709880717974440985").await.unwrap();
        let src = v["sources"].as_array().unwrap();
        println!("drama_play sources={} first={:?} encrypted={:?}",
            src.len(), src.first().and_then(|x| x["url"].as_str()).map(|s| &s[..60.min(s.len())]),
            src.first().and_then(|x| x["encrypt"].as_bool()));
        assert!(!src.is_empty());
        assert!(src[0]["url"].as_str().unwrap_or("").starts_with("http"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_decrypt_api() {
        let v = fetch_drama_decrypt("7709878700820417598", "7709880717974440985", false)
            .await
            .unwrap();
        let b64 = v["data"].as_str().unwrap_or("");
        let bytes = B64.decode(b64).unwrap_or_default();
        println!(
            "drama_decrypt size={} samples={:?} codec={:?} cached={:?}",
            bytes.len(), v["samples"], v["codec"], v["cached"]
        );
        assert!(bytes.len() > 500_000, "解密文件过小");
        assert_eq!(v["codec"], json!("bvc2"), "视频编码应为 bvc2");
        let out = concat!(env!("CARGO_MANIFEST_DIR"), "/../../refs/ui_verify/drama_api.mp4");
        std::fs::write(out, &bytes).unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_feed_official() {
        let p1 = fetch_drama_feed("", 0, "").await.unwrap();
        let items1 = p1["items"].as_array().cloned().unwrap_or_default();
        println!("feed page1 items={} offset={:?} session={:?} has_more={:?} first={:?}",
            items1.len(), p1["offset"], p1["session_id"], p1["has_more"],
            items1.first().and_then(|x| x.get("title")));
        assert!(items1.len() >= 3);
        let off = p1["offset"].as_u64().unwrap_or(6);
        let sess = p1["session_id"].as_str().unwrap_or("").to_string();
        let p2 = fetch_drama_feed(&p1["cell_id"].as_str().unwrap_or(""), off, &sess).await.unwrap();
        let items2 = p2["items"].as_array().cloned().unwrap_or_default();
        println!("feed page2 items={} offset={:?} first={:?}", items2.len(), p2["offset"],
            items2.first().and_then(|x| x.get("title")));
        assert!(items2.len() >= 3);
        let ids1: Vec<String> = items1.iter().filter_map(|x| x["drama_id"].as_str().map(String::from)).collect();
        let dup = items2.iter().filter(|x| ids1.contains(&x["drama_id"].as_str().unwrap_or("").to_string())).count();
        println!("feed dup across pages={}", dup);
        assert_eq!(dup, 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_comments_official() {
        let v = fetch_media_comments("7705665853429124120", 0, 10).await.unwrap();
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("drama comments n={} total={:?} has_more={:?}", n, v["total"], v["has_more"]);
        assert!(n > 0);
    }
}

#[cfg(test)]
mod probe_tests18 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v18() {
        let hosts = [
            "https://api5-normal-sinfonlinea.fqnovel.com",
            "https://api5-normal-sinfonlinec.fqnovel.com",
            "https://api5-normal-hl.fqnovel.com",
            "https://api3-normal.fqnovel.com",
            "https://api5-normal.fqnovel.com",
            "https://novel.snssdk.com",
            "https://reading.snssdk.com",
            "https://api-sinfonlinea.fanqiesdk.com",
        ];
        let biz = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
        let vm_extra = vec![
            ("video_id".to_string(), "7705667781991074840".to_string()),
            ("biz_param".to_string(), biz.to_string()),
            ("need_encrypt".to_string(), "true".to_string()),
        ];
        for h in hosts {
            match signed_get_full(h, "/novel/player/video_model/v1/", &vm_extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!("vm {} status={} code={:?} len={} main={}", h, st, v.get("code"), s.len(), s.contains("main_url"));
                }
                Err(e) => println!("vm {} ERR {}", h, e),
            }
        }
        let biz5 = r#"{"detail_page_version":0,"device_level":1,"disable_digg_stat":true,"disable_video_relate_book":true,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":true,"use_server_dns":true,"video_platform":1024}"#;
        for h in ["https://api5-normal-sinfonlinea.fqnovel.com", "https://api5-normal-hl.fqnovel.com", "https://novel.snssdk.com"] {
            let extra = vec![
                ("video_id".to_string(), "7705667781991074840".to_string()),
                ("biz_param".to_string(), biz5.to_string()),
                ("dr_scene".to_string(), "player".to_string()),
                ("mixed_video_id_map".to_string(), "1000".to_string()),
                ("content_type".to_string(), "1".to_string()),
            ];
            match signed_get_full(h, "/novel/player/multi_video_model/player/v1", &extra).await {
                Ok((st, v)) => println!("v5 {} status={} code={:?} len={}", h, st, v.get("code"), serde_json::to_string(&v).unwrap_or_default().len()),
                Err(e) => println!("v5 {} ERR {}", h, e),
            }
        }

        // comment control: group_type=2 on a book with comments
        for (gt, gid) in [(2u64, "6707112755507235848"), (26, "7705667781991074840"), (26, "7705665853429124120"), (15, "6707112755507235848")] {
            let b = serde_json::json!({"group_type":gt,"count":10,"sort":0,"cursor":""});
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &b).await {
                Ok((st, v)) => println!("ctl gt={} gid={} status={} code={:?} msg={:?} keys={:?}", gt, gid, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("ctl gt={} gid={} ERR {}", gt, gid, e),
            }
        }

        // idea list POST variants
        for (label, path, body) in [
            ("idea1", "/novel/commentapi/idea/list/6707197312789119502/v1/", serde_json::json!({"para_index":0,"count":20,"sort":0,"cursor":""})),
            ("idea2", "/novel/commentapi/idea/list/6707197312789119502/v1/", serde_json::json!({"para_index":0,"para_end_index":0,"count":20,"sort":0,"cursor":"","item_version":"1"})),
            ("idea3", "/novel/commentapi/idea/list/6707197312789119502/v1/", serde_json::json!({"business_param":{"para_index":0},"count":20,"sort":0,"cursor":""})),
        ] {
            match signed_post_full(API_HOST, path, &[], &body).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} keys={:?}", label, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }

        // toneinfo deep dump
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_id".to_string(), "6707197312789119502".to_string()),
        ];
        if let Ok((st, v)) = signed_get_full(API_HOST, "/reading/bookapi/audio/toneinfo/", &extra).await {
            println!("toneinfo status={} code={:?}", st, v.get("code"));
            let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
            println!("  data keys={:?}", d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
            if let Some(bi) = d.get("book_infos").and_then(|a| a.as_array()).and_then(|a| a.first()) {
                println!("  book_info keys={:?}", bi.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                let s = serde_json::to_string(bi).unwrap_or_default();
                println!("  tone-ish={:?}", s.matches("tone").count());
                for k in ["audio_tones","tones","tone_info","tone_infos","tone_list","support_listen","tone_id"] {
                    if bi.get(k).is_some() { println!("  bi.{}={}", k, serde_json::to_string(&bi[k]).unwrap_or_default().chars().take(200).collect::<String>()); }
                }
            }
        }
    }
}

#[cfg(test)]
mod probe_tests19 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v19() {
        // idea/list deep structure
        let body = serde_json::json!({"para_index":0,"count":20,"sort":0,"cursor":""});
        match signed_post_full(API_HOST, "/novel/commentapi/idea/list/6707197312789119502/v1/", &[], &body).await {
            Ok((st, v)) => {
                println!("idea status={} code={:?} item_version={:?}", st, v.get("code"), v.pointer("/data/item_version"));
                let d = v.pointer("/data/data").cloned().unwrap_or(serde_json::Value::Null);
                println!("  inner type={} keys_or_len={:?}", if d.is_array() {"array"} else if d.is_object() {"object"} else {"other"},
                    d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).or_else(|| d.as_array().map(|a| vec![format!("len={}", a.len())])));
                if let Some(arr) = d.as_array() {
                    if let Some(c0) = arr.first() {
                        println!("  c0 keys={:?}", c0.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        println!("  c0={}", serde_json::to_string(c0).unwrap_or_default().chars().take(500).collect::<String>());
                    }
                } else if d.is_object() {
                    for (k, val) in d.as_object().cloned().unwrap_or_default() {
                        if let Some(a) = val.as_array() {
                            println!("  obj.{} array len={} first_keys={:?}", k, a.len(), a.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        } else {
                            println!("  obj.{}={}", k, serde_json::to_string(&val).unwrap_or_default().chars().take(120).collect::<String>());
                        }
                    }
                }
                println!("  top data keys={:?}", v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
            }
            Err(e) => println!("idea ERR {}", e),
        }
        // para_index variants: does it filter?
        for pi in [1u64, 2, 5] {
            let body = serde_json::json!({"para_index":pi,"count":5,"sort":0,"cursor":""});
            match signed_post_full(API_HOST, "/novel/commentapi/idea/list/6707197312789119502/v1/", &[], &body).await {
                Ok((st, v)) => {
                    let d = v.pointer("/data/data").cloned().unwrap_or(serde_json::Value::Null);
                    let n = d.as_array().map(|a| a.len()).or_else(|| d.get("data").and_then(|x| x.as_array()).map(|a| a.len())).unwrap_or(0);
                    println!("idea pi={} status={} code={:?} n={}", pi, st, v.get("code"), n);
                }
                Err(e) => println!("idea pi={} ERR {}", pi, e),
            }
        }

        // toneinfo tone fields
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_id".to_string(), "6707197312789119502".to_string()),
        ];
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/bookapi/audio/toneinfo/", &extra).await {
            for k in ["audio_tones","tts_tones","offline_tts_tones","recommend_tone","tone_decision_info"] {
                let val = v.pointer(&format!("/data/{}", k)).cloned().unwrap_or(serde_json::Value::Null);
                println!("tones.{}={}", k, serde_json::to_string(&val).unwrap_or_default().chars().take(400).collect::<String>());
            }
        }
    }
}

#[cfg(test)]
mod probe_tests20 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v20() {
        // counts directory detail
        let body = serde_json::json!({"para_index":0,"count":20,"sort":0,"cursor":""});
        if let Ok((_, v)) = signed_post_full(API_HOST, "/novel/commentapi/idea/list/6707197312789119502/v1/", &[], &body).await {
            let d = v.pointer("/data/data").cloned().unwrap_or(serde_json::Value::Null);
            if let Some(o) = d.as_object() {
                println!("counts entries={} item_version={:?}", o.len(), v.pointer("/data/item_version"));
                if let Some(e0) = o.get("0") { println!("entry0={}", serde_json::to_string(e0).unwrap_or_default()); }
                if let Some(e1) = o.get("1") { println!("entry1={}", serde_json::to_string(e1).unwrap_or_default()); }
            }
        }
        // pi>0 structure
        for pi in [1u64, 24] {
            let body = serde_json::json!({"para_index":pi,"count":5,"sort":0,"cursor":""});
            if let Ok((_, v)) = signed_post_full(API_HOST, "/novel/commentapi/idea/list/6707197312789119502/v1/", &[], &body).await {
                let d = v.pointer("/data/data").cloned().unwrap_or(serde_json::Value::Null);
                let kind = if d.is_array() {"array"} else if d.is_object() {"object"} else {"other"};
                println!("pi={} data.data kind={} headdump={}", pi, kind, serde_json::to_string(&d).unwrap_or_default().chars().take(300).collect::<String>());
            }
        }
        // candidate per-paragraph comment list endpoints
        let bodies = |pi: u64| serde_json::json!({"para_index":pi,"count":10,"sort":0,"cursor":"","item_version":"1"});
        for path in [
            "/novel/commentapi/idea/comment_list/v1/",
            "/novel/commentapi/idea/comment/list/v1/",
            "/novel/commentapi/idea/detail/v1/",
            "/novel/commentapi/idea/reply/list/v1/",
        ] {
            match signed_post_full(API_HOST, path, &[], &bodies(1)).await {
                Ok((st, v)) => println!("list {} status={} code={:?} msg={:?} keys={:?}", path, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("list {} ERR {}", path, e),
            }
        }
        // legacy idea comment_list POST
        for (label, path, extra) in [
            ("ugc-idea-cl-post", "/reading/ugc/idea/comment_list/v/", vec![]),
            ("ugc-idea-list-post", "/reading/ugc/idea/list/v/", vec![]),
        ] {
            let body = serde_json::json!({"item_id":"6707197312789119502","para_index":1,"count":10,"offset":0});
            match signed_post_full(API_HOST, path, &extra, &body).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?}", label, st, v.get("code"), v.get("message")),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
        // toneinfo tone fields
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_id".to_string(), "6707197312789119502".to_string()),
        ];
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/bookapi/audio/toneinfo/", &extra).await {
            for k in ["audio_tones","tts_tones","offline_tts_tones","recommend_tone"] {
                let val = v.pointer(&format!("/data/{}", k)).cloned().unwrap_or(serde_json::Value::Null);
                println!("tones.{}={}", k, serde_json::to_string(&val).unwrap_or_default().chars().take(500).collect::<String>());
            }
        }
    }
}

#[cfg(test)]
mod probe_tests21 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v21() {
        // cs/sc sweep for paragraph list
        let mut found = 0;
        for cs in 0..=20u64 {
            for sc in 0..=3u64 {
                let b = serde_json::json!({"group_type":15,"comment_type":1,"count":10,"sort":1,"cursor":"","comment_source":cs,"server_channel":sc,"business_param":{"para_index":1}});
                if let Ok((_, v)) = signed_post_full(API_HOST, "/novel/commentapi/comment/list/6707112755507235848/v1/", &[], &b).await {
                    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-999);
                    if code != 103001 {
                        println!("para cs={} sc={} code={} msg={:?}", cs, sc, code, v.get("message"));
                        found += 1;
                    }
                }
            }
        }
        println!("para sweep done found={}", found);

        // drama sweep (group_type 26, series id)
        let mut found2 = 0;
        for cs in 0..=20u64 {
            for sc in 0..=3u64 {
                let b = serde_json::json!({"group_type":26,"comment_type":1,"count":10,"sort":1,"cursor":"","comment_source":cs,"server_channel":sc});
                if let Ok((_, v)) = signed_post_full(API_HOST, "/novel/commentapi/comment/list/7705665853429124120/v1/", &[], &b).await {
                    let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(-999);
                    if code != 103001 {
                        println!("drama cs={} sc={} code={} msg={:?}", cs, sc, code, v.get("message"));
                        found2 += 1;
                    }
                }
            }
        }
        println!("drama sweep done found={}", found2);

        // audio playinfo with plural item_ids
        for tone in ["1","4","74","118"] {
            let extra = vec![
                ("book_id".to_string(), "6707112755507235848".to_string()),
                ("item_ids".to_string(), "6707197312789119502".to_string()),
                ("tone_id".to_string(), tone.to_string()),
                ("genre".to_string(), "1".to_string()),
            ];
            match signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await {
                Ok((st, v)) => println!("playinfo2 tone={} status={} code={:?} msg={:?} len={} head={}", tone, st, v.get("code"), v.get("message"),
                    serde_json::to_string(&v).unwrap_or_default().len(), serde_json::to_string(&v).unwrap_or_default().chars().take(160).collect::<String>()),
                Err(e) => println!("playinfo2 tone={} ERR {}", tone, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests22 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v22() {
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), "4".to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await {
            let d = v.get("data").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            println!("playinfo items={}", d.len());
            if let Some(it) = d.first() {
                println!("play keys={:?}", it.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                for k in ["main_url","play_url","backup_url","duration","size","mime","format","bitrate","cue_list","cues","subtitles","paragraph_list"] {
                    if let Some(x) = it.get(k) {
                        println!("  {}={}", k, serde_json::to_string(x).unwrap_or_default().chars().take(260).collect::<String>());
                    }
                }
            }
        }
        // HEAD/range on main_url
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), "4".to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await {
            let u = v.pointer("/data/0/main_url").and_then(|x| x.as_str())
                .or_else(|| v.pointer("/data/0/play_url").and_then(|x| x.as_str()))
                .unwrap_or("").to_string();
            if !u.is_empty() {
                match reqwest::Client::new().get(&u).header("Range","bytes=0-1023").send().await {
                    Ok(r) => {
                        let st = r.status().as_u16();
                        let ct = r.headers().get("content-type").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
                        let cl = r.headers().get("content-range").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
                        let b = r.bytes().await.unwrap_or_default();
                        println!("audio fetch status={} ct={} range={} bytes={} head={:?}", st, ct, cl, b.len(), &b[..b.len().min(24)]);
                    }
                    Err(e) => println!("audio fetch ERR {}", e),
                }
            } else { println!("no main url"); }
        }
        // toneinfo with book only
        let extra = vec![("book_id".to_string(), "6707112755507235848".to_string())];
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/bookapi/audio/toneinfo/", &extra).await {
            let t = v.pointer("/data/tts_tones").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            println!("toneinfo book-only tts_tones={} recommend={:?} fixed={:?}", t.len(),
                v.pointer("/data/recommend_tone"), v.pointer("/data/tone_decision_info"));
        }
    }
}

#[cfg(test)]
mod probe_tests23 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v23() {
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), "4".to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        let (status, v) = signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &extra).await.unwrap();
        println!("playinfo status={} code={:?}", status, v.get("code"));
        let it = v.pointer("/data/0").cloned().unwrap_or(serde_json::Value::Null);
        println!("is_encrypt={:?} enc_key={:?} quality={:?} video_model={:?} vid={:?}",
            it.get("is_encrypt"), it.get("encryption_key"), it.get("quality"), it.get("video_model"), it.get("vid"));
        let u = it.get("main_url").and_then(|x| x.as_str()).unwrap_or("").to_string();
        println!("url_len={} url_head={}", u.len(), &u[..u.len().min(140)]);
        if !u.is_empty() {
            match reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build().unwrap()
                .get(&u).header("Range","bytes=0-1023").send().await {
                Ok(r) => {
                    let st = r.status().as_u16();
                    let hdr = |k: &str| r.headers().get(k).and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
                    let (ct, cl, cr) = (hdr("content-type"), hdr("content-length"), hdr("content-range"));
                    let b = r.bytes().await.unwrap_or_default();
                    println!("fetch status={} ct={} cl={} cr={} bytes={} head_hex={}", st, ct, cl, cr, b.len(),
                        b.iter().take(16).map(|x| format!("{:02x}", x)).collect::<Vec<_>>().join(" "));
                }
                Err(e) => println!("fetch ERR {}", e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests24 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v24() {
        for (label, extra) in [
            ("base", vec![]),
            ("is_encrypt0", vec![("is_encrypt".to_string(),"0".to_string())]),
            ("encrypt0", vec![("encrypt".to_string(),"0".to_string())]),
            ("stream_type", vec![("stream_type".to_string(),"audio".to_string())]),
            ("quality", vec![("quality".to_string(),"1".to_string())]),
        ] {
            let mut e = vec![
                ("book_id".to_string(), "6707112755507235848".to_string()),
                ("item_ids".to_string(), "6707197312789119502".to_string()),
                ("tone_id".to_string(), "4".to_string()),
                ("genre".to_string(), "1".to_string()),
            ];
            e.extend(extra);
            match signed_get_full(API_HOST, "/reading/reader/audio/playinfo/", &e).await {
                Ok((_, v)) => {
                    let it = v.pointer("/data/0").cloned().unwrap_or(serde_json::Value::Null);
                    println!("{} code={:?} is_encrypt={:?} main_len={}", label, v.get("code"), it.get("is_encrypt"),
                        it.get("main_url").and_then(|x| x.as_str()).map(|s| s.len()).unwrap_or(0));
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests25 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v25() {
        // TTS speech text endpoint guesses
        let base = "https://api-sinfonlinea.fanqiesdk.com/api/novel/audio/speech/text/v1/";
        for (label, q) in [
            ("q1", format!("{}?text={}&tone_id=1&aid=1967&device_platform=android", base, "你好世界")),
            ("q2", format!("{}?text={}&tone_id=4&book_id=6707112755507235848&item_id=6707197312789119502", base, "你好世界")),
        ] {
            match reqwest::Client::new().get(&q).header("User-Agent", UA).send().await {
                Ok(r) => {
                    let st=r.status().as_u16();
                    let ct=r.headers().get("content-type").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
                    let b=r.bytes().await.unwrap_or_default();
                    println!("{} status={} ct={} len={} head_hex={}", label, st, ct, b.len(),
                        b.iter().take(24).map(|x| format!("{:02x}", x)).collect::<Vec<_>>().join(" "));
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests26 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v26() {
        let base = "https://api-sinfonlinea.fanqiesdk.com/api/novel/audio/speech/text/v1/";
        let q = format!("{}?text={}&tone_id=4&book_id=6707112755507235848&item_id=6707197312789119502", base, "你好世界");
        match reqwest::Client::new().get(&q).header("User-Agent", UA).send().await {
            Ok(r) => {
                let v: serde_json::Value = r.json().await.unwrap_or(serde_json::Value::Null);
                println!("code={:?} msg={:?}", v.get("code"), v.get("message"));
                let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                println!("data keys={:?}", d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                for (k, val) in d.as_object().cloned().unwrap_or_default() {
                    let s = serde_json::to_string(&val).unwrap_or_default();
                    println!(" d.{} type={} len={} head={}", k,
                        if val.is_object() {"obj"} else if val.is_array() {"arr"} else if val.is_string() {"str"} else {"other"},
                        s.len(), s.chars().take(180).collect::<String>());
                }
            }
            Err(e) => println!("ERR {}", e),
        }
    }
}

#[cfg(test)]
mod probe_tests27 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v27() {
        let base = "https://api-sinfonlinea.fanqiesdk.com/api/novel/audio/speech/text/v1/";
        let common = "text=%E4%BD%A0%E5%A5%BD%E4%B8%96%E7%95%8C&tone_id=4&book_id=6707112755507235848&item_id=6707197312789119502";
        for (label, extra) in [
            ("audio1", "&audio=1"), ("need_audio", "&need_audio=1"), ("ret_audio", "&return_audio=1"),
            ("fmt_m4a", "&format=m4a"), ("type2", "&type=2"), ("mode2", "&mode=2"),
            ("with_audio", "&with_audio=true"), ("output_audio", "&output=audio"),
            ("tts_fmt", "&tts_format=m4a"), ("need_url", "&need_url=1"),
        ] {
            let q = format!("{}{}{}", base, common, extra).replace("?text", "?text");
            let q = if q.contains('?') { q } else { format!("{}?{}", base, common) };
            let q = format!("{}?{}{}", base, common, extra);
            match reqwest::Client::new().get(&q).header("User-Agent", UA).send().await {
                Ok(r) => {
                    let st=r.status().as_u16();
                    let ct=r.headers().get("content-type").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
                    let b=r.bytes().await.unwrap_or_default();
                    let s=String::from_utf8_lossy(&b);
                    let keys = serde_json::from_slice::<serde_json::Value>(&b).ok()
                        .and_then(|v| v.pointer("/data").and_then(|d| d.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                    println!("{} status={} len={} ct={:?} keys={:?} head={}", label, st, b.len(), ct,
                        keys, s.chars().take(80).collect::<String>());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests28 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v28() {
        let base = "https://api-sinfonlinea.fanqiesdk.com/api/novel/audio/speech/text/v1/";
        for (label, q) in [
            ("item-only-t4", format!("{}?text=&tone_id=4&item_id=6707197312789119502", base)),
            ("item-only-t0", format!("{}?text=&tone_id=0&item_id=6707197312789119502", base)),
            ("item-only-t1", format!("{}?text=&tone_id=1&item_id=6707197312789119502", base)),
            ("item-only-t74", format!("{}?text=&tone_id=74&item_id=6707197312789119502", base)),
        ] {
            match reqwest::Client::new().get(&q).header("User-Agent", UA).send().await {
                Ok(r) => {
                    let st=r.status().as_u16();
                    let b=r.bytes().await.unwrap_or_default();
                    let v: serde_json::Value = serde_json::from_slice(&b).unwrap_or(serde_json::Value::Null);
                    let txt = v.pointer("/data/speech_text").and_then(|x| x.as_str()).unwrap_or("");
                    println!("{} status={} code={:?} text_len={} head={:?}", label, st, v.get("code"), txt.len(),
                        txt.chars().take(60).collect::<String>());
                }
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod audio_contract_tests {
    use super::*;

    #[test]
    fn speech_text_parses_cues() {
        let sample = "[0,0]<0,0,0>第01章，银行打进一笔巨款\n[3858,0]<3858,0,0>王成，我觉得我们不合适\n\n[7146,0]<7146,0,0>咖啡厅里，一个美女";
        let cues = parse_speech_text(sample);
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0]["start_ms"], json!(0));
        assert_eq!(cues[0]["text"], json!("第01章，银行打进一笔巨款"));
        assert_eq!(cues[1]["start_ms"], json!(3858));
        assert_eq!(cues[2]["start_ms"], json!(7146));
        assert_eq!(cues[2]["text"], json!("咖啡厅里，一个美女"));
    }

    #[test]
    fn speech_text_ignores_garbage() {
        assert!(parse_speech_text("").is_empty());
        assert!(parse_speech_text("plain text\n[abc]<x>y").is_empty());
        assert!(parse_speech_text("[12,0]<12,0,0>   ").is_empty());
    }
}

#[cfg(test)]
mod audio_live_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_audio_tones_official() {
        let v = fetch_audio_tones("6707112755507235848").await.unwrap();
        let n = v["tts_tones"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("tones n={} recommended={:?} first={:?}", n, v["recommended_tone"], v["tts_tones"].as_array().and_then(|a| a.first()));
        assert!(n > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_audio_timeline_official() {
        let v = fetch_audio_timeline("6707197312789119502", "1", "1").await.unwrap();
        let cues = v["cues"].as_array().cloned().unwrap_or_default();
        println!("cues n={} first={:?} last={:?}", cues.len(), cues.first(), cues.last());
        assert!(cues.len() > 10);
        assert_eq!(cues[0]["start_ms"], json!(0));
    }

    #[tokio::test]
    #[ignore]
    async fn live_audio_chapter_decrypt_official() {
        let v = fetch_audio_chapter("6707112755507235848", "6707197312789119502", "4")
            .await
            .unwrap();
        let size = v["size"].as_u64().unwrap_or(0);
        let data = v["data"].as_str().unwrap_or("");
        let bytes = B64.decode(data).unwrap_or_default();
        println!("decrypted audio size={} bytes={} mime={:?}", size, bytes.len(), v["mime"]);
        assert!(bytes.len() > 1_000_000);
        assert_eq!(bytes.len() as u64, size);
        // ftyp 头应保持明文
        assert_eq!(&bytes[4..8], b"ftyp");
        let out = std::env::temp_dir().join("tts_dec.m4a");
        std::fs::write(&out, &bytes).unwrap();
        println!("saved {}", out.display());
    }

    #[tokio::test]
    #[ignore]
    async fn live_audio_chapter_encrypted_contract() {
        // Official audio is CENC-encrypted: expect the explicit error that lets the
        // UI fall back to system TTS instead of silently failing.
        let r = fetch_audio_chapter("6707112755507235848", "6707197312789119502", "4").await;
        match r {
            Ok(v) => {
                let size = v["size"].as_u64().unwrap_or(0);
                println!("audio chapter ok size={} (unexpected plain stream)", size);
                assert!(size > 0);
            }
            Err(e) => {
                println!("audio chapter err={}", e);
                assert!(e.contains("CENC"));
            }
        }
    }
}

#[cfg(test)]
mod probe_tests29 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_v29() {
        let biz = r#"{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":false,"device_level":0}"#;
        let vm_extra = vec![
            ("video_id".to_string(), "7705667781991074840".to_string()),
            ("biz_param".to_string(), biz.to_string()),
            ("need_encrypt".to_string(), "true".to_string()),
        ];
        match signed_get_full_rotating(API_HOST, "/novel/player/video_model/v1/", &vm_extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("vm-rot status={} code={:?} msg={:?} len={} main={} play={}", st, v.get("code"), v.get("message"), s.len(), s.contains("main_url"), s.contains("play_url"));
                println!("  head={}", s.chars().take(300).collect::<String>());
            }
            Err(e) => println!("vm-rot ERR {}", e),
        }
        let biz5 = r#"{"detail_page_version":0,"device_level":1,"disable_digg_stat":true,"disable_video_relate_book":true,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":true,"use_server_dns":true,"video_platform":1024}"#;
        let v5_extra = vec![
            ("video_id".to_string(), "7705667781991074840".to_string()),
            ("biz_param".to_string(), biz5.to_string()),
            ("dr_scene".to_string(), "player".to_string()),
            ("mixed_video_id_map".to_string(), "1000".to_string()),
            ("content_type".to_string(), "1".to_string()),
        ];
        match signed_get_full_rotating(API_HOST, "/novel/player/multi_video_model/player/v1", &v5_extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("v5-rot status={} code={:?} msg={:?} len={} main={}", st, v.get("code"), v.get("message"), s.len(), s.contains("main_url"));
                println!("  head={}", s.chars().take(300).collect::<String>());
            }
            Err(e) => println!("v5-rot ERR {}", e),
        }
        // audio playinfo via rotating
        let audio_extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), "4".to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        match signed_get_full_rotating(API_HOST, "/reading/reader/audio/playinfo/", &audio_extra).await {
            Ok((st, v)) => println!("audio-rot status={} code={:?} len={} enc={:?}", st, v.get("code"),
                serde_json::to_string(&v).unwrap_or_default().len(), v.pointer("/data/0/is_encrypt")),
            Err(e) => println!("audio-rot ERR {}", e),
        }
    }
}

#[cfg(test)]
mod para_counts_contract_tests {
    use super::*;

    #[test]
    fn maps_para_counts() {
        let v = json!({"code":0,"data":{"item_version":"","data":{
            "0":{"count":170,"hot":"0","bubble_data":{}},
            "1":{"count":17},
            "24":{"count":67},
            "x":{"count":9}
        }}});
        let out = map_para_counts(&v).unwrap();
        assert_eq!(out["total"], json!(254));
        assert_eq!(out["by_para"]["0"], json!(170));
        assert_eq!(out["by_para"]["24"], json!(67));
        assert!(out["by_para"].get("x").is_none());
        assert_eq!(out["item_version"], json!("1"));
    }

    #[test]
    fn rejects_missing_data() {
        assert!(map_para_counts(&json!({"data":{}})).is_err());
    }

    #[test]
    fn maps_para_comments_nested() {
        let v = json!({"code":0,"data":{
            "common_list_info":{"cursor":"20","has_more":true,"total":170},
            "data_list":[{"data_type":1,"comment":{
                "comment_id":"6921706769953996800",
                "common":{"content":{"text":"开局必分手"},"create_timestamp":1611585447,
                    "user_info":{"base_info":{"user_id":"2827583011435464","user_name":"苏远",
                        "user_avatar":"https://a/x.jpeg","is_vip":false,"is_author":false}}},
                "expand":{"comment_pos":{"start_para_index":3,"end_para_index":3},
                    "item_version":"1"},
                "stat":{"digg_count":13,"reply_count":2},
                "user_action":{"digg":true}
            }}]}});
        let out = map_para_comments(&v);
        assert_eq!(out["total"], json!(170));
        assert_eq!(out["has_more"], json!(true));
        assert_eq!(out["cursor"], json!("20"));
        let it = &out["items"][0];
        assert_eq!(it["comment_id"], json!("6921706769953996800"));
        assert_eq!(it["text"], json!("开局必分手"));
        assert_eq!(it["para_index"], json!(3));
        assert_eq!(it["para_end_index"], json!(3));
        assert_eq!(it["digg_count"], json!(13));
        assert_eq!(it["reply_count"], json!(2));
        assert_eq!(it["created_at"], json!(1611585447u64));
        assert_eq!(it["user_digg"], json!(true));
        assert_eq!(it["user"]["user_name"], json!("苏远"));
        assert_eq!(it["user"]["user_id"], json!("2827583011435464"));
    }

    #[test]
    fn para_comment_body_contract() {
        let b = para_comment_list_body("6707112755507235848", "6707197312789119502", 3, "1", 20, "", 1);
        assert_eq!(b["comment_source"], json!(2));
        assert_eq!(b["server_channel"], json!(0));
        assert_eq!(b["group_type"], json!(15));
        assert_eq!(b["comment_type"], json!(1));
        assert_eq!(b["aid"], json!(1967));
        assert_eq!(b["group_id"], json!("6707197312789119502"));
        assert_eq!(b["NovelCommonParam"], json!({}));
        assert_eq!(b["sort"], json!(1));
        assert_eq!(b["count"], json!(20));
        assert_eq!(b["cursor"], json!("0"));
        assert_eq!(b["business_param"]["para_index"], json!(3));
        assert_eq!(b["business_param"]["item_version"], json!("1"));
        assert_eq!(b["business_param"]["item_id"], json!("6707197312789119502"));
        assert_eq!(b["business_param"]["book_id"], json!("6707112755507235848"));
        let b2 = para_comment_list_body("", "", 0, "", 0, "20", 0);
        assert_eq!(b2["count"], json!(20));
        assert_eq!(b2["cursor"], json!("20"));
        assert!(b2["business_param"].get("book_id").is_none());
        assert!(b2["business_param"].get("item_version").is_none());
    }

    #[test]
    fn maps_para_comments() {
        let v = json!({"code":0,"data":{"cursor":"20","has_more":true,"total":170,
            "book_score":"9.2","score_text":"","score_count":12,
            "data":[{"comment_id":"6921706769953996800","para_index":0,"text":"开局必分手","digg_count":13}]}});
        let out = map_para_comments(&v);
        assert_eq!(out["items"].as_array().unwrap().len(), 1);
        assert_eq!(out["items"][0]["comment_id"], json!("6921706769953996800"));
        assert_eq!(out["cursor"], json!("20"));
        assert_eq!(out["has_more"], json!(true));
        assert_eq!(out["total"], json!(170));
        assert_eq!(out["book_score"], json!("9.2"));
        assert_eq!(out["source"], json!("official"));
    }
}

#[cfg(test)]
mod para_counts_live_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_paragraph_counts_official() {
        let v = fetch_paragraph_comment_counts("6707197312789119502").await.unwrap();
        let total = v["total"].as_u64().unwrap_or(0);
        let paras = v["by_para"].as_object().map(|m| m.len()).unwrap_or(0);
        println!("para counts paras={} total={}", paras, total);
        assert!(paras > 10);
        assert!(total > 0);
    }

    /// 用原版主设备档案（iid 472107778575508 / Pixel6 / 74532）复刻段评请求。
    #[tokio::test]
    #[ignore]
    async fn live_para_app_profile() {
        use md5::Digest as _;
        let c = client().unwrap();
        let cookie = cookie_for("472107778575508");
        let ms = now_ms();
        let ts = ms / 1000;
        let p: Vec<(String,String)> = vec![
            ("iid".into(),"472107778575508".into()),
            ("device_id".into(),"472107779374212".into()),
            ("ac".into(),"wifi".into()),("channel".into(),"43536163a".into()),
            ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
            ("version_code".into(),"74532".into()),("version_name".into(),"7.4.5.32".into()),
            ("device_platform".into(),"android".into()),("os".into(),"android".into()),
            ("ssmix".into(),"a".into()),("device_type".into(),"Pixel 6".into()),
            ("device_brand".into(),"realme".into()),("language".into(),"zh".into()),
            ("os_api".into(),"28".into()),("os_version".into(),"9".into()),
            ("manifest_version_code".into(),"74532".into()),("resolution".into(),"720*1280".into()),
            ("dpi".into(),"240".into()),("update_version_code".into(),"74532".into()),
            ("_rticket".into(),ms.to_string()),("host_abi".into(),"arm64-v8a".into()),
            ("dragon_device_type".into(),"0".into()),("pv_player".into(),"74532".into()),
            ("compliance_status".into(),"0".into()),("need_personal_recommend".into(),"1".into()),
            ("player_so_load".into(),"1".into()),("is_android_pad_screen".into(),"0".into()),
            ("rom_version".into(),"coloros__25BF.720899.17560974+release-keys".into()),
            ("cdid".into(),"59cbec3f-c25b-4076-b707-f6dfb6d35dff".into()),
        ];
        let url = format!("{}{}?{}", API_HOST,
            "/novel/commentapi/comment/list/6707197312789119502/v1/", encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let body = para_comment_list_body("6707112755507235848","6707197312789119502",0,"1",20,"0",1);
        let body_str = body.to_string();
        let stub: String = md5::Md5::digest(body_str.as_bytes()).iter().map(|b| format!("{:02x}", b)).collect();
        let resp = c.post(&url)
            .timeout(Duration::from_secs(8))
            .header("Cookie", &cookie)
            .header("User-Agent","com.dragon.read/74532 (Linux; U; Android 12; zh_CN; Pixel 6; Build/coloros__25BF.720899.17560974 release-keys)")
            .header("Accept","application/json").header("Content-Type","application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-soter", h.soter).header("x-ladon", &h.ladon)
            .header("x-ss-stub", &stub)
            .body(body_str).send().await;
        match resp {
            Ok(r) => {
                let st=r.status().as_u16();
                let t=r.text().await.unwrap_or_default();
                let flat: String = t.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
                println!("appprofile st={st} len={} head={}", t.len(), flat.chars().take(260).collect::<String>());
            }
            Err(e) => println!("appprofile ERR {e}"),
        }
    }

    /// 新设备匿名（不带账号 Cookie）重试 1 次：区分账号级与 IP 级限流。
    #[tokio::test]
    #[ignore]
    async fn live_para_no_cookie() {
        use md5::Digest as _;
        let c = client().unwrap();
        let dev = ensure_device(&c).await.unwrap();
        let ms = now_ms();
        let ts = ms / 1000;
        let mut p: Vec<(String,String)> = Vec::new();
        p.extend(search_common_params(&dev, ms));
        p.push(("_rticket".into(), ms.to_string()));
        let url = format!("{}{}?{}", API_HOST,
            "/novel/commentapi/comment/list/6707197312789119502/v1/", encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let body = para_comment_list_body("6707112755507235848","6707197312789119502",0,"1",20,"0",1);
        let body_str = body.to_string();
        let stub: String = md5::Md5::digest(body_str.as_bytes()).iter().map(|b| format!("{:02x}", b)).collect();
        let resp = c.post(&url)
            .timeout(Duration::from_secs(8))
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-soter", h.soter).header("x-ladon", &h.ladon)
            .header("x-ss-stub", &stub)
            .body(body_str).send().await;
        match resp {
            Ok(r) => {
                let st=r.status().as_u16();
                let t=r.text().await.unwrap_or_default();
                let flat: String = t.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
                println!("nocookie st={st} len={} head={}", t.len(), flat.chars().take(300).collect::<String>());
            }
            Err(e) => println!("nocookie ERR {e}"),
        }
    }

    /// 换新设备后重试 1 次段评：判断限流是设备级还是 IP/账号级。
    #[tokio::test]
    #[ignore]
    async fn live_rotate_device_para() {
        let c = client().unwrap();
        let d = register_device(&c).await.unwrap();
        println!("rotate new iid={} did={} cdid={}", d.install_id, d.device_id, d.cdid);
        save_device(&d);
        match fetch_paragraph_comments(
            "6707112755507235848", "6707197312789119502", 0, "1", 20, "0", 1,
        ).await {
            Ok(v) => println!(
                "rotate OK items={} total={:?} first={:?}",
                v["items"].as_array().map(|a| a.len()).unwrap_or(0), v["total"],
                v["items"][0]["comment_id"]
            ),
            Err(e) => println!("rotate ERR {e}"),
        }
    }

    /// 段评单段列表：最多 3 次只读（命中即停），用于定标 business_param 取值。
    #[tokio::test]
    #[ignore]
    async fn live_paragraph_comments_official() {
        let v = fetch_paragraph_comments(
            "6707112755507235848",
            "6707197312789119502",
            0,
            "1",
            20,
            "0",
            1,
        )
        .await
        .unwrap();
        let items = v["items"].as_array().unwrap();
        println!(
            "para_list items={} total={:?} cursor={:?} first={:?}",
            items.len(), v["total"], v["cursor"],
            items.first().and_then(|x| x["comment_id"].as_str())
        );
        assert!(!items.is_empty(), "段评列表为空");
        assert_eq!(v["total"], json!(170));
        assert_eq!(items[0]["para_index"], json!(0));
        assert!(!items[0]["text"].as_str().unwrap_or("").is_empty());
    }

    /// 复刻原版 drama_play 抓包：POST video_model（novel 身份）最小验证。
    #[tokio::test]
    #[ignore]
    async fn live_video_model_exact() {
        let body = json!({
            "biz_param": {"device_level":3,"need_all_video_definition":true,"need_mp4_align":true,
                          "source":1,"use_os_player":true,"video_id_type":0,"video_platform":3},
            "video_id": "7709880717974440985"
        });
        let (st, v) = match signed_post_full(API_HOST, "/novel/player/video_model/v1/", &[], &body).await {
            Ok(r) => r,
            Err(e) => { println!("VM ERR {e}"); return; }
        };
        let s = serde_json::to_string(&v).unwrap_or_default();
        println!(
            "VM st={st} code={:?} msg={:?} len={} has_video={} has_url={} head={}",
            v.get("code"),
            v.get("message"),
            s.len(),
            s.contains("video_model") || s.contains("video_list"),
            s.contains("fqnovelvod") || s.contains("http"),
            s.chars().take(400).collect::<String>()
        );
    }

    /// tab door 复刻：video_tab/multi_video_model（POST body / GET query 各 1 次）。
    #[tokio::test]
    #[ignore]
    async fn live_video_tab_door() {
        let vid = "7709880717974440985";
        let biz = json!({"device_level":1,"need_all_video_definition":true,"need_mp4_align":true,
            "source":1,"use_os_player":true,"video_id_type":0,"video_platform":1024,
            "from_video_id":vid});
        let body = json!({"video_id":vid,"biz_param":biz});
        match signed_post_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &[], &body).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("TAB-post st={st} len={} code={:?} vod={} head={}", s.len(), v.get("code"),
                    s.contains("fqnovelvod")||s.contains("video_model")||s.contains("main_url"),
                    s.chars().take(300).collect::<String>());
            }
            Err(e) => println!("TAB-post ERR {e}"),
        }
        let extra = vec![
            ("video_id".to_string(), vid.to_string()),
            ("video_id_type".to_string(), "0".to_string()),
            ("device_level".to_string(), "1".to_string()),
            ("need_all_video_definition".to_string(), "true".to_string()),
            ("need_mp4_align".to_string(), "true".to_string()),
            ("use_os_player".to_string(), "true".to_string()),
            ("video_platform".to_string(), "1024".to_string()),
            ("source".to_string(), "1".to_string()),
            ("from_video_id".to_string(), vid.to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/video_tab/multi_video_model/v1/", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("TAB-get st={st} len={} code={:?}", s.len(), v.get("code"));
                let vm = v.pointer(&format!("/data/video_model_data/{}/video_model", vid))
                    .and_then(|x| x.as_str()).unwrap_or("");
                println!("TAB-vm-str len={} head={}", vm.len(), vm.chars().take(1200).collect::<String>());
                if let Ok(inner) = serde_json::from_str::<serde_json::Value>(vm) {
                    println!("TAB-vm keys={:?}", inner.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                    for k in ["video_list", "video_model", "data"] {
                        if let Some(arr) = inner.get(k).and_then(|x| x.as_array()) {
                            println!("TAB-{k} n={} item0_keys={:?}", arr.len(),
                                arr.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                            if let Some(it) = arr.first() {
                                println!("TAB-{k} item0={}", serde_json::to_string(it).unwrap_or_default().chars().take(800).collect::<String>());
                            }
                        } else if let Some(obj) = inner.get(k).and_then(|x| x.as_object()) {
                            println!("TAB-{k} obj_keys={:?}", obj.keys().cloned().collect::<Vec<_>>());
                        }
                    }
                }
            }
            Err(e) => println!("TAB-get ERR {e}"),
        }
    }

    /// 复刻原版抓包设备档案（Pixel6/74532/os9）POST video_model；多主机+ss-stub。
    #[tokio::test]
    #[ignore]
    async fn live_video_model_app_profile() {
        use md5::Digest as _;
        let c = client().unwrap();
        let cookie = cookie_for("472107778575508");
        let body = json!({"biz_param":{"device_level":3,"need_all_video_definition":true,"need_mp4_align":true,
            "source":1,"use_os_player":true,"video_id_type":0,"video_platform":3},
            "video_id":"7709880717974440985"});
        let body_str = body.to_string();
        let stub: String = md5::Md5::digest(body_str.as_bytes()).iter().map(|b| format!("{:02x}", b)).collect();
        for host in ["https://api5-normal-sinfonlinea.fqnovel.com",
                     "https://api5-normal-lf.fqnovel.com",
                     "https://api5-normal-hl.fqnovel.com",
                     "https://api5-normal-sinfonlinec.fqnovel.com"] {
            let ms = now_ms();
            let ts = ms / 1000;
            let p: Vec<(String,String)> = vec![
                ("iid".into(),"472107778575508".into()),
                ("device_id".into(),"472107779374212".into()),
                ("ac".into(),"wifi".into()),("channel".into(),"43536163a".into()),
                ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
                ("version_code".into(),"74532".into()),("version_name".into(),"7.4.5.32".into()),
                ("device_platform".into(),"android".into()),("os".into(),"android".into()),
                ("ssmix".into(),"a".into()),("device_type".into(),"Pixel 6".into()),
                ("device_brand".into(),"realme".into()),("language".into(),"zh".into()),
                ("os_api".into(),"28".into()),("os_version".into(),"9".into()),
                ("manifest_version_code".into(),"74532".into()),("resolution".into(),"720*1280".into()),
                ("dpi".into(),"240".into()),("update_version_code".into(),"74532".into()),
                ("_rticket".into(),ms.to_string()),("host_abi".into(),"arm64-v8a".into()),
                ("dragon_device_type".into(),"0".into()),("pv_player".into(),"74532".into()),
                ("compliance_status".into(),"0".into()),("need_personal_recommend".into(),"1".into()),
                ("player_so_load".into(),"1".into()),("is_android_pad_screen".into(),"0".into()),
                ("rom_version".into(),"coloros__25BF.720899.17560974+release-keys".into()),
                ("cdid".into(),"59cbec3f-c25b-4076-b707-f6dfb6d35dff".into()),
            ];
            let url = format!("{}{}?{}", host, "/novel/player/video_model/v1/", encode_query(&p));
            let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
            let resp = c.post(&url)
                .timeout(Duration::from_secs(6))
                .header("Cookie", &cookie)
                .header("User-Agent","com.dragon.read/74532 (Linux; U; Android 12; zh_CN; Pixel 6; Build/coloros__25BF.720899.17560974 release-keys)")
                .header("Accept","application/json").header("Content-Type","application/json")
                .header("x-ss-req-ticket", ms.to_string())
                .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
                .header("x-ladon", &h.ladon).header("x-ss-stub", &stub)
                .body(body_str.clone()).send().await;
            match resp {
                Ok(r) => {
                    let st = r.status().as_u16();
                    let t = r.text().await.unwrap_or_default();
                    println!("VMAPP {} st={st} len={} vod={} head={}",
                        host.trim_start_matches("https://"), t.len(),
                        t.contains("fqnovelvod")||t.contains("video_list")||t.contains("video_model"),
                        t.chars().take(200).collect::<String>());
                    if t.len() > 2 { return; }
                }
                Err(e) => println!("VMAPP {} ERR {e}", host.trim_start_matches("https://")),
            }
        }
    }

    /// 复刻原版前端入参（sort=0, cursor="0", bp.para_index）：验证返回是否与原版 CDP 一致。
    #[tokio::test]
    #[ignore]
    async fn live_para_frontend_exact() {
        let item = "6707197312789119502";
        let book = "6707112755507235848";
        let body = para_comment_list_body(book, item, 0, "1", 20, "0", 1);
        let (st, v) = signed_post_full(
            API_HOST,
            &format!("/novel/commentapi/comment/list/{}/v1/", item),
            &[],
            &body,
        )
        .await
        .unwrap();
        let s = serde_json::to_string(&v).unwrap_or_default();
        let first = v
            .pointer("/data/data_list/0/comment/comment_id")
            .and_then(|x| x.as_str())
            .unwrap_or("");
        let n = v.pointer("/data/data_list").and_then(|x| x.as_array()).map(|x| x.len()).unwrap_or(0);
        println!(
            "FE st={st} code={:?} msg={:?} n={n} first_id={first} has_para={}",
            v.get("code"),
            v.get("message"),
            s.contains("para_index")
        );
        println!("FE raw={}", s.chars().take(500).collect::<String>());
        if let Some(i) = s.find("para_index") {
            let a = i.saturating_sub(160);
            println!("FE para_ctx={}", &s[a..(i + 120).min(s.len())]);
        }
        let keys = |p: &str| v.pointer(p).and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>());
        println!(
            "FE keys item={:?} comment={:?} common={:?} expand={:?} stat={:?}",
            keys("/data/data_list/0"),
            keys("/data/data_list/0/comment"),
            keys("/data/data_list/0/comment/common"),
            keys("/data/data_list/0/comment/expand"),
            keys("/data/data_list/0/comment/stat")
        );
    }

    /// 段评 group/business_param 语义定标：最多 3 次只读，命中即停。
    #[tokio::test]
    #[ignore]
    async fn live_para_group_semantics() {
        let book = "6707112755507235848";
        let item = "6707197312789119502";
        // A) 新接口：group=book，business_param 带 item_id/para_index
        let mut a = para_comment_list_body(book, item, 0, "1", 20, "0", 1);
        a["business_param"] = json!({"book_id":book,"item_id":item,"para_index":0,"item_version":"1"});
        let (st, v) = signed_post_full(
            API_HOST,
            &format!("/novel/commentapi/comment/list/{}/v1/", book),
            &[],
            &a,
        )
        .await
        .unwrap();
        let s = serde_json::to_string(&v).unwrap_or_default();
        let n = v.pointer("/data/data_list").and_then(|x| x.as_array()).map(|x| x.len()).unwrap_or(0);
        println!(
            "A group=book status={st} code={:?} msg={:?} n={n} has_para={} head={}",
            v.get("code"),
            v.get("message"),
            s.contains("para_index"),
            s.chars().take(300).collect::<String>()
        );
        if v.get("code").and_then(|c| c.as_i64()) == Some(0) && n > 0 && s.contains("para_index") {
            return;
        }
        // B) 旧接口 GET idea/comment_list（按原版主机环逐台，命中即停）
        for host in ["https://api5-normal-sinfonlinec.fqnovel.com",
                     "https://api5-normal.fqnovel.com",
                     "https://api3-normal.fqnovel.com"] {
            let extra = vec![
                ("item_id".to_string(), item.to_string()),
                ("para_index".to_string(), "0".to_string()),
                ("book_id".to_string(), book.to_string()),
                ("count".to_string(), "20".to_string()),
                ("offset".to_string(), "0".to_string()),
            ];
            match signed_get_full(host, "/reading/ugc/idea/comment_list/v/", &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!(
                        "B legacy {} status={st} code={:?} msg={:?} len={} has_para={} head={}",
                        host.trim_start_matches("https://"),
                        v.get("code"), v.get("message"), s.len(), s.contains("para_index"),
                        s.chars().take(240).collect::<String>()
                    );
                    if v.get("code").and_then(|c| c.as_i64()) == Some(0) && s.contains("para_index") {
                        return;
                    }
                }
                Err(e) => println!("B legacy {} ERR {e}", host.trim_start_matches("https://")),
            }
        }
        // B2) b 主机 20s 长超时直连（排除 5s 掐断）
        {
            let c = client().unwrap();
            let dev = ensure_device(&c).await.unwrap();
            let cookie = cookie_for(&dev.install_id);
            let ms = now_ms();
            let ts = ms / 1000;
            let mut p: Vec<(String, String)> = vec![
                ("item_id".into(), item.to_string()),
                ("para_index".into(), "0".into()),
                ("book_id".into(), book.to_string()),
                ("count".into(), "20".into()),
                ("offset".into(), "0".into()),
            ];
            p.extend(search_common_params(&dev, ms));
            p.push(("_rticket".into(), ms.to_string()));
            let url = format!(
                "{}{}?{}",
                API_HOST,
                "/reading/ugc/idea/comment_list/v/",
                encode_query(&p)
            );
            let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
            let resp = c
                .get(&url)
                .timeout(Duration::from_secs(20))
                .header("Cookie", &cookie)
                .header("User-Agent", UA)
                .header("Accept", "application/json")
                .header("x-ss-req-ticket", ms.to_string())
                .header("x-argus", &h.argus)
                .header("x-khronos", &h.khronos)
                .header("x-soter", h.soter)
                .header("x-ladon", &h.ladon)
                .send()
                .await;
            match resp {
                Ok(r) => {
                    let st = r.status().as_u16();
                    let t = r.text().await.unwrap_or_default();
                    println!("B2 b-host-20s status={st} len={} head={}", t.len(), t.chars().take(240).collect::<String>());
                }
                Err(e) => println!("B2 b-host-20s ERR {e}"),
            }
        }
        // C) 旧接口 POST 同参
        let body = json!({"item_id":item,"para_index":0,"count":20,"offset":0});
        match signed_post_full(API_HOST, "/reading/ugc/idea/comment_list/v/", &[], &body).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!(
                    "C legacy-post status={st} code={:?} msg={:?} len={} has_para={} head={}",
                    v.get("code"),
                    v.get("message"),
                    s.len(),
                    s.contains("para_index"),
                    s.chars().take(300).collect::<String>()
                );
            }
            Err(e) => println!("C legacy-post ERR {e}"),
        }
    }
}

#[cfg(test)]
mod audio_playinfo_tests {
    use super::*;

    fn fixture(vm: serde_json::Value) -> serde_json::Value {
        json!({"code":0,"data":[{
            "main_url":"https://v11-fq-tts.example/main.m4a",
            "backup_url":"https://v26-fq-tts.example/backup.m4a",
            "is_encrypt":true,
            "encryption_key":"krwcy2aCKNJlqS7nUK0c50yoHPhWhRzVTYUC1X2FNPtItQCEhA==",
            "video_model": vm.to_string(),
            "quality":32
        }]})
    }

    #[test]
    fn parses_playinfo_contract() {
        let v = fixture(json!({
            "video_duration": 311.894,
            "video_list": [{"video_meta": {"size": 1336413u64, "vtype": "m4a", "bitrate": 34278}}]
        }));
        let info = parse_audio_playinfo(&v).unwrap();
        assert_eq!(info.main_url, "https://v11-fq-tts.example/main.m4a");
        assert!(info.backup_url.ends_with("backup.m4a"));
        assert!(info.is_encrypt);
        assert!(info.encryption_key.is_some());
        assert_eq!(info.duration_ms, 311894);
        assert_eq!(info.size, 1336413);
        assert_eq!(info.mime, "audio/mp4");
        assert_eq!(info.stream_url().unwrap(), "https://v11-fq-tts.example/main.m4a");
    }

    #[test]
    fn stream_url_falls_back_to_backup() {
        let mut v = fixture(json!({"video_duration": 1.0}));
        v["data"][0]["main_url"] = json!("");
        let info = parse_audio_playinfo(&v).unwrap();
        assert_eq!(info.stream_url().unwrap(), "https://v26-fq-tts.example/backup.m4a");
    }

    #[test]
    fn missing_urls_is_explicit_error() {
        let mut v = fixture(json!({}));
        v["data"][0]["main_url"] = json!("");
        v["data"][0]["backup_url"] = json!("");
        let err = parse_audio_playinfo(&v).unwrap_err();
        assert!(err.contains("无播放地址"), "{}", err);
    }

    #[test]
    fn missing_data_is_explicit_error() {
        assert!(parse_audio_playinfo(&json!({"code":0,"data":[]})).is_err());
        assert!(parse_audio_playinfo(&json!({"code":0})).is_err());
        let err = parse_audio_playinfo(&json!({"data":[null]})).unwrap_err();
        assert!(err.contains("无数据"), "{}", err);
    }

    #[test]
    fn plain_stream_without_video_model() {
        let mut v = fixture(json!(null));
        v["data"][0]["is_encrypt"] = json!(false);
        v["data"][0].as_object_mut().unwrap().remove("video_model");
        let info = parse_audio_playinfo(&v).unwrap();
        assert!(!info.is_encrypt);
        assert_eq!(info.duration_ms, 0);
        assert_eq!(info.size, 0);
        assert_eq!(info.mime, "audio/mp4");
    }
}

#[cfg(test)]
mod audio_playinfo_live_tests {
    use super::*;

    /// 单次最小线上验证：1 次 playinfo + 1 次直链 Range 探测（5s 超时）。
    #[tokio::test]
    #[ignore]
    async fn live_audio_playinfo_single_probe() {
        let tone = "4";
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), tone.to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        // 生产同款路径：空响应（设备级限流）时换设备重试一次。
        let (status, v) =
            signed_get_full_rotating(API_HOST, "/reading/reader/audio/playinfo/", &extra)
                .await
                .unwrap();
        assert_eq!(status, 200);
        let info = parse_audio_playinfo(&v).unwrap();
        println!(
            "playinfo tone={} status={} is_encrypt={} main={} backup={} dur_ms={} size={} mime={} key={}",
            tone, status, info.is_encrypt, !info.main_url.is_empty(),
            !info.backup_url.is_empty(), info.duration_ms, info.size, info.mime,
            info.encryption_key.is_some()
        );
        let url = info.stream_url().unwrap();
        let resp = client()
            .unwrap()
            .get(&url)
            .header("Range", "bytes=0-15")
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .unwrap();
        let st = resp.status().as_u16();
        let ct = resp
            .headers()
            .get("content-type")
            .and_then(|x| x.to_str().ok())
            .unwrap_or("")
            .to_string();
        let b = resp.bytes().await.unwrap_or_default();
        println!(
            "direct_url status={} ct={} bytes={} head_hex={}",
            st, ct, b.len(),
            b.iter().take(8).map(|x| format!("{:02x}", x)).collect::<Vec<_>>().join(" ")
        );
        assert!(st == 200 || st == 206);
        assert!(!b.is_empty());
    }
}

#[cfg(test)]
mod probe_tests30 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_para_list_hosts() {
        let body = serde_json::json!({
            "group_type": 15,
            "count": 10,
            "sort": 0,
            "cursor": "",
            "business_param": {"para_index": 1}
        });
        let gid = "6707197312789119502";
        for host in [
            "https://api5-normal-sinfonlinea.fqnovel.com",
            "https://api5-normal-lf.fqnovel.com",
            "https://api5-normal-sinfonlinec.fqnovel.com",
        ] {
            match signed_post_full(host, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &body).await {
                Ok((st, v)) => {
                    println!("host={} status={} code={:?} msg={:?} keys={:?}", host, st, v.get("code"), v.get("message"),
                        v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                    if v.get("code").and_then(|c| c.as_i64()) == Some(0) {
                        println!("READY host={}", host);
                        break;
                    }
                }
                Err(e) => println!("host={} ERR {}", host, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests31 {
    use super::*;

    const APP_UA: &str = "com.dragon.read/68132 (Linux; U; Android 14; zh_CN; ELS-AN00; Build/V451IR;tt-ok/3.12.13.4-tiktok)";

    async fn raw_app_get(path: &str, extra: &[(String, String)]) -> (u16, usize, String, String) {
        let c = client().unwrap();
        let dev = ensure_device(&c).await.unwrap();
        let cookie = format!(
            "{}; store-region=cn-zj; store-region-src=did; install_id={}",
            cookie_for(&dev.install_id),
            dev.install_id
        );
        let ms = now_ms();
        let ts = ms / 1000;
        let mut p: Vec<(String, String)> = extra.to_vec();
        p.extend(search_common_params(&dev, ms));
        p.push(("_rticket".into(), ms.to_string()));
        let sep = if path.contains('?') { '&' } else { '?' };
        let url = format!("{}{}{}{}", API_HOST, path, sep, encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = c
            .get(&url)
            .timeout(Duration::from_secs(5))
            .header("Cookie", &cookie)
            .header("User-Agent", APP_UA)
            .header("Accept", "application/json; charset=utf-8,application/x-protobuf")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-reading-request", "1")
            .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
            .header("sdk-version", "2")
            .header("x-tt-store-region", "cn-zj")
            .header("x-tt-store-region-src", "did")
            .header("lc", "101")
            .header("passport-sdk-version", "50564")
            .header("x-argus", &h.argus)
            .header("x-khronos", &h.khronos)
            .header("x-soter", h.soter)
            .header("x-ladon", &h.ladon)
            .send()
            .await
            .unwrap();
        let st = resp.status().as_u16();
        let hdrv = |k: &str| resp.headers().get(k).and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
        let dsa = hdrv("x-dsa-origin-status");
        let logid = hdrv("x-tt-logid");
        let ct = hdrv("content-type");
        let b = resp.bytes().await.unwrap_or_default();
        (st, b.len(), dsa, format!("logid={} ct={}", logid, ct))
    }

    #[tokio::test]
    #[ignore]
    async fn live_probe_video_model_app_headers() {
        let mk = |u_os: bool, dev_level: u64| {
            let biz = format!(r#"{{"video_id_type":0,"video_platform":1024,"source":1,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":{},"device_level":{}}}"#, u_os, dev_level);
            vec![
                ("video_id".to_string(), "7705667781991074840".to_string()),
                ("biz_param".to_string(), biz),
                ("need_encrypt".to_string(), "true".to_string()),
            ]
        };
        for (label, extra) in [("P1", mk(false, 0)), ("P2", mk(true, 1))] {
            let (st, len, dsa, info) = raw_app_get("/novel/player/video_model/v1/", &extra).await;
            println!("{} status={} len={} dsa={} {}", label, st, len, dsa, info);
            if len > 0 { break; }
        }
    }
}

#[cfg(test)]
mod probe_tests32 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_sample_tts_head() {
        let extra = vec![
            ("book_id".to_string(), "6707112755507235848".to_string()),
            ("item_ids".to_string(), "6707197312789119502".to_string()),
            ("tone_id".to_string(), "4".to_string()),
            ("genre".to_string(), "1".to_string()),
        ];
        let (_, v) = signed_get_full_rotating(API_HOST, "/reading/reader/audio/playinfo/", &extra)
            .await
            .unwrap();
        let info = parse_audio_playinfo(&v).unwrap();
        let url = info.stream_url().unwrap();
        let resp = client()
            .unwrap()
            .get(&url)
            .header("Range", "bytes=0-262143")
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .unwrap();
        let st = resp.status().as_u16();
        let b = resp.bytes().await.unwrap_or_default();
        println!("sample status={} bytes={} enc={} key_b64={} link={}", st, b.len(), info.is_encrypt,
            info.encryption_key.is_some(), &url[..url.len().min(80)]);
        let out = std::env::temp_dir().join("tts_head.bin");
        std::fs::write(&out, &b).unwrap();
        println!("saved {}", out.display());
        // top-level box walk
        let mut i = 0usize;
        while i + 8 <= b.len() && i < 4096 {
            let size = u32::from_be_bytes([b[i], b[i+1], b[i+2], b[i+3]]) as usize;
            let tag = &b[i+4..i+8];
            let _ = size;
            let tag_s = String::from_utf8_lossy(tag).to_string();
            println!("box {} size={} at {}", tag_s, size, i);
            if size < 8 { break; }
            i += size;
        }
        // scan for interesting box names anywhere
        for name in ["spade", "senc", "saiz", "saio", "tenc", "sinf", "schm", "enca"] {
            let mut pos = 0usize;
            while let Some(p) = b[pos..].windows(4).position(|w| w == name.as_bytes()) {
                println!("found {} at {}", name, pos + p);
                pos += p + 1;
                if pos > b.len() - 4 { break; }
            }
        }
    }
}

#[cfg(test)]
mod probe_tests33 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_relation_list_field() {
        let gid = "6707197312789119502";
        for (label, body) in [
            ("rel-map", serde_json::json!({"group_type":15,"count":10,"sort":0,"cursor":"","relation_list":{"x":1}})),
            ("rel-str", serde_json::json!({"group_type":15,"count":10,"sort":0,"cursor":"","relation_list":"x"})),
            ("rel-arr", serde_json::json!({"group_type":15,"count":10,"sort":0,"cursor":"","relation_list":[{"group_type":2,"group_id":"6707112755507235848"}]})),
        ] {
            match signed_post_full(API_HOST, &format!("/novel/commentapi/comment/list/{}/v1/", gid), &[], &body).await {
                Ok((st, v)) => println!("{} status={} code={:?} msg={:?} keys={:?}", label, st, v.get("code"), v.get("message"),
                    v.pointer("/data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
                Err(e) => println!("{} ERR {}", label, e),
            }
        }
    }
}

#[cfg(test)]
mod probe_tests34 {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_phoenix_aid() {
        let ua = "com.phoenix.read/73932 (Linux; U; Android 12; zh_CN_#Hans; PGT-AN10; Build/V417IR;tt-ok/3.12.13.20)";
        let dev = ensure_device(&client().unwrap()).await.unwrap();
        let ms = now_ms();
        let ts = ms / 1000;
        let biz = r#"{"detail_page_version":0,"device_level":1,"disable_digg_stat":true,"disable_video_relate_book":true,"need_all_video_definition":true,"need_mp4_align":true,"use_os_player":true,"use_server_dns":true,"video_platform":1024}"#;
        let mut p: Vec<(String, String)> = vec![
            ("video_id".into(), "7705667781991074840".into()),
            ("biz_param".into(), biz.to_string()),
            ("dr_scene".into(), "player".into()),
            ("mixed_video_id_map".into(), "1000".into()),
            ("content_type".into(), "1".into()),
            ("aid".into(), "8662".into()),
            ("app_name".into(), "novelread".into()),
            ("version_code".into(), "74332".into()),
            ("version_name".into(), "7.4.3.32".into()),
            ("device_platform".into(), "android".into()),
            ("os".into(), "android".into()),
            ("channel".into(), "vivo_8662_64".into()),
            ("device_type".into(), "PGT-AN10".into()),
            ("device_brand".into(), "HONOR".into()),
            ("os_version".into(), "12".into()),
            ("os_api".into(), "31".into()),
            ("resolution".into(), "1920*1080".into()),
            ("dpi".into(), "280".into()),
            ("host_abi".into(), "arm64-v8a".into()),
            ("iid".into(), dev.install_id.clone()),
            ("device_id".into(), dev.device_id.clone()),
            ("_rticket".into(), ms.to_string()),
        ];
        p.push(("ssmix".into(), "a".into()));
        let path = "/novel/player/multi_video_model/player/v1";
        let url = format!("{}{}?{}", API_HOST, path, encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = client().unwrap().get(&url).timeout(Duration::from_secs(5))
            .header("Cookie", format!("store-region=cn-zj; store-region-src=did; install_id={}", dev.install_id))
            .header("User-Agent", ua).header("Accept", "application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-ladon", &h.ladon)
            .send().await.unwrap();
        let st = resp.status().as_u16();
        let logid = resp.headers().get("x-tt-logid").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
        let dsa = resp.headers().get("x-dsa-origin-status").and_then(|x| x.to_str().ok()).unwrap_or("").to_string();
        let b = resp.bytes().await.unwrap_or_default();
        println!("phoenix status={} len={} dsa={} logid={} head={}", st, b.len(), dsa, logid,
            String::from_utf8_lossy(&b[..b.len().min(160)]));
    }
}


#[cfg(test)]
mod ai_related_tests {
    use super::*;

    #[test]
    fn parse_ai_sse_events() {
        let text = r#"event: message
data: {"a":1}

: keepalive
data: [DONE]
data: {"b":2}
"#;
        let ev = parse_ai_sse(text);
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["a"], json!(1));
        assert_eq!(ev[1]["b"], json!(2));
    }

    #[test]
    fn parse_ai_frames_basic() {
        let cr = char::from(13u8);
        let lf = char::from(10u8);
        let frame = |p: &str| format!("{:x}{}{}{}{}{}", p.len(), cr, lf, p, cr, lf);
        let text = format!("{}{}", frame(r#"{"a":1}"#), frame(r#"{"b":2}"#));
        let ev = parse_ai_frames(&text);
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["a"], json!(1));
        assert_eq!(ev[1]["b"], json!(2));
        assert!(parse_ai_frames("not frames").is_empty());
    }

    #[test]
    fn parse_ai_frames_real_shape() {
        let cr = char::from(13u8);
        let lf = char::from(10u8);
        let payload = r#"{"code":0,"message":"hi"}"#;
        let real = format!("{:x}{}{}{}{}{}", payload.len(), cr, lf, payload, cr, lf);
        let ev = parse_ai_frames(&real);
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0]["message"], json!("hi"));
    }

    #[test]
    fn parse_ai_sse_ignores_garbage() {
        assert!(parse_ai_sse("").is_empty());
        assert!(parse_ai_sse("data: not-json\n").is_empty());
        assert!(parse_ai_sse("no data lines").is_empty());
    }

    #[test]
    fn map_audio_book_contract() {
        let dir = json!({"chapters":[{"item_id":"101","title":"第1章","index":1},{"item_id":"102","title":"第2章","index":2}]});
        let tones = json!({"tts_tones":[{"id":"1","title":"甜美少女音"}],"recommended_tone":"1"});
        let out = map_audio_book("42", &dir, Some(&tones));
        assert_eq!(out["book_id"], json!("42"));
        assert_eq!(out["chapter_count"], json!(2));
        assert_eq!(out["chapters"][0]["item_id"], json!("101"));
        assert_eq!(out["tones"]["recommended_tone"], json!("1"));
        let empty = map_audio_book("43", &json!({"chapters":[]}), None);
        assert_eq!(empty["chapter_count"], json!(0));
        assert_eq!(empty["tones"]["tts_tones"], json!([]));
    }

    #[test]
    fn map_related_contract() {
        let v = json!({"data":{"show":true,"book_info":[{"book_id":42,"book_name":"相关书","thumb_url":"https://p6/r.image"}]}});
        let out = map_related(&v);
        assert_eq!(out["show"], json!(true));
        let items = out["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], json!("42"));
        assert_eq!(items[0]["title"], json!("相关书"));
        // show=false 且无书 → 空 items
        let empty = map_related(&json!({"data":{"show":false}}));
        assert!(empty["items"].as_array().unwrap().is_empty());
    }
}

#[cfg(test)]
mod media_search_tests {
    use super::*;

    #[test]
    fn map_replies_contract() {
        let v = json!({"data":{"data":[{"reply_id":1,"text":"hi"}],"cursor":"c1","has_more":true}});
        let out = map_replies(&v);
        assert_eq!(out["items"].as_array().map(|a| a.len()), Some(1));
        assert_eq!(out["cursor"], json!("c1"));
        assert_eq!(out["has_more"], json!(true));
    }

    #[test]
    fn map_media_books_contract() {
        let books = vec![json!({"book_id":1234567890123456789u64,"book_name":"书A","thumb_url":"https://p6/a.image","author":"作者","abstract":"简介","score":"9.0","serial_count":30})];
        let items = map_media_books(&books);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], json!("1234567890123456789"));
        assert_eq!(items[0]["title"], json!("书A"));
        assert_eq!(items[0]["author"], json!("作者"));
        assert_eq!(items[0]["episode_count"], json!(30));
    }

    #[test]
    fn map_search_books_from_cells() {
        let v = json!({"data":[
            {"book_data":[{"book_id":7676396849279798296u64,"book_name":"杀人漫画","thumb_url":"https://p6/a.image","author":"作者","abstract":"简介","score":"8.1"}]},
            {"book_hot_content_data":[{"book_id":123,"book_name":"B","thumb_url":"https://p6/b.image"}]}
        ]});
        let items = map_search_books(&v);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["id"], json!("7676396849279798296"));
        assert_eq!(items[0]["title"], json!("杀人漫画"));
        assert_eq!(items[0]["score"], json!("8.1"));
        assert_eq!(items[1]["id"], json!("123"));
    }
}

#[cfg(test)]
mod comic_chapter_tests {
    use super::*;

    #[test]
    fn extract_img_srcs_dedup_and_order() {
        let html = r#"<div><img src="https://p6/a.jpg"><img data-src='https://p6/b.jpg'><img src="https://p6/a.jpg"><img src="data:image/png;base64,xx"></div>"#;
        let v = extract_img_srcs(html);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0], "https://p6/a.jpg");
        assert_eq!(v[1], "https://p6/b.jpg");
    }

    #[test]
    fn extract_img_srcs_empty() {
        assert!(extract_img_srcs("<p>纯文字章节</p>").is_empty());
    }
}

#[cfg(test)]
mod comic_contract_tests {
    use super::*;

    #[test]
    fn comic_detail_mapping_contract() {
        let v = json!({"code":0,"data":{
            "comic_data":{"comic_id":"7700000000000000001","comic_title":"漫画A","cover":"https://x/y.image","abstract":"简介","author":"作者"},
            "chapter_list":[
                {"chapter_id":"101","title":"第1话","pic_count":12,"need_pay":false},
                {"item_id":"102","title":"第2话","chapter_index":2,"need_pay":true}
            ]
        }});
        let out = map_comic_detail("7700000000000000001", &v);
        assert_eq!(out["comic"]["comic_id"], json!("7700000000000000001"));
        assert_eq!(out["comic"]["title"], json!("漫画A"));
        assert_eq!(out["comic"]["chapter_count"], json!(2));
        let ch = out["chapters"].as_array().unwrap();
        assert_eq!(ch[0]["id"], json!("101"));
        assert_eq!(ch[0]["index"], json!(1));
        assert_eq!(ch[0]["image_count"], json!(12));
        assert_eq!(ch[1]["id"], json!("102"));
        assert_eq!(ch[1]["index"], json!(2));
        assert_eq!(ch[1]["need_pay"], json!(true));
    }

    #[test]
    fn comic_last_page_mapping_contract() {
        let v = json!({"code":0,"data":{
            "rec_comic_title":"看了又看",
            "rec_comic_data":[
                {"book_id":"7700000000000000002","book_name":"漫画B","thumb_url":"https://x/z.image"},
                {"comic_id":"7700000000000000003","title":"漫画C"}
            ]
        }});
        let out = map_comic_last_page(&v);
        assert_eq!(out["rec_comic_title"], json!("看了又看"));
        let rec = out["rec_comic_data"].as_array().unwrap();
        assert_eq!(rec.len(), 2);
        assert_eq!(rec[0]["id"], json!("7700000000000000002"));
        assert_eq!(rec[0]["title"], json!("漫画B"));
        assert_eq!(rec[1]["id"], json!("7700000000000000003"));
    }
}

#[cfg(test)]
mod rank_params_tests {
    use super::*;

    #[test]
    fn drama_rank_params_contract() {
        let p = drama_rank_params(0);
        assert!(p.len() >= 25, "params={}", p.len());
        let g = |k: &str| p.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone());
        assert_eq!(g("cell_id").as_deref(), Some("7098235271900037133"));
        assert_eq!(g("algo_type").as_deref(), Some("550"));
        assert_eq!(g("algo").as_deref(), Some("101"));
        assert_eq!(g("genre_tab").as_deref(), Some("42100"));
        assert_eq!(g("web_page_key").as_deref(), Some("common-rank-list-v1"));
        assert!(g("rank_sub_info_id").is_some());
        assert!(g("change_type").is_some());
        assert!(g("cell_gender").is_some());
        assert!(g("list_type").is_some());
        assert_eq!(g("offset").as_deref(), Some("0"));
    }
}

#[cfg(test)]
mod rank_live_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_drama_rank_official() {
        let v = fetch_drama_rank(0).await.unwrap();
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("drama_rank items={} has_more={:?} first={:?}", n, v["has_more"],
            v["items"].as_array().and_then(|a| a.first()).and_then(|x| x.get("title")));
        // 该 cell 为榜单枢纽（rank_algo_list 等），列表需按 rank_algo/子 cell 二次请求；此处仅验证通路不 panic。
        assert!(v.is_object());
    }
}

#[cfg(test)]
mod comic_probe_tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_verify_comic_flow() {
        let extra = vec![
            ("query".to_string(), "漫画".to_string()),
            ("tab_type".to_string(), "0".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
        ];
        let (st, v) = signed_get_full(API_HOST, "/reading/bookapi/search/page/v", &extra).await.unwrap();
        let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
        println!("search status={} code={:?} msg={:?} data_type={} data_keys={:?}", st, v.get("code"), v.get("message"),
            if data.is_array() {"array"} else if data.is_object() {"object"} else {"null"},
            data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
        let mut arr = Vec::new();
        if let Some(a) = data.as_array() {
            println!("  root array len={}", a.len());
            // 搜索结果是 cell 数组：真实条目在 book_data / book_hot_content_data 内
            for c in a {
                if let Some(bd) = c.get("book_data").and_then(|x| x.as_array()) {
                    if arr.is_empty() { arr = bd.clone(); }
                }
                if let Some(bd) = c.get("book_hot_content_data").and_then(|x| x.as_array()) {
                    if arr.is_empty() { arr = bd.clone(); }
                }
            }
        }
        if let Some(o) = data.as_object() {
            for (k, val) in o {
                if let Some(a) = val.as_array() {
                    if !a.is_empty() {
                        println!("  array {} len={} first_keys={:?}", k, a.len(),
                            a[0].as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        if arr.is_empty() { arr = a.clone(); }
                    }
                }
            }
        }
        let first = arr.first().cloned().unwrap_or(serde_json::Value::Null);
        let media_id = first.get("media_id").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
        let book_id = first.get("book_id").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
        println!("picked media_id={} book_id={} name={:?}", media_id, book_id, first.get("book_name"));
        if media_id.is_empty() { return; }
        match fetch_comic_detail(&media_id).await {
            Ok(d) => println!("detail ok(media_id) keys={:?} chapters={} comic={:?}", d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                d["chapters"].as_array().map(|a| a.len()).unwrap_or(0), d.get("comic")),
            Err(e) => println!("detail(media_id) ERR {}", e),
        }
        let try_id = if book_id.is_empty() { media_id.clone() } else { book_id.clone() };
        match fetch_comic_last_page(&try_id).await {
            Ok(d) => println!("last_page ok id={} keys={:?} rec={} title={:?}", try_id,
                d.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                d["rec_comic_data"].as_array().map(|a| a.len()).unwrap_or(0), d.get("rec_comic_title")),
            Err(e) => println!("last_page ERR id={} {}", try_id, e),
        }
    }
}

#[cfg(test)]
mod media_live_probes {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_media_categories_and_search() {
        match fetch_media_categories("drama").await {
            Ok(v) => println!("media_categories n={} first={:?}", v["items"].as_array().map(|a| a.len()).unwrap_or(0),
                v["items"].as_array().and_then(|a| a.first())),
            Err(e) => println!("media_categories ERR {}", e),
        }
        match fetch_media_search("斗罗", 0, 10).await {
            Ok(v) => println!("media_search n={} first={:?}", v["items"].as_array().map(|a| a.len()).unwrap_or(0),
                v["items"].as_array().and_then(|a| a.first()).map(|x| x.get("title"))),
            Err(e) => println!("media_search ERR {}", e),
        }
    }
}

#[cfg(test)]
mod media_page_live {
    use super::*;

    #[test]
    fn maps_media_categories_kind() {
        let v = json!({"data":{"category_tab_data":{"cell_data":[
            {"cell_name":"热门","atom_data":[
                {"category_data":{"category_id":261,"name":"都市日常",
                  "category_landpage_url":"dragon1967://categorySearch?categoryId=261&genreType=2130&gender=2&source=front_category"}}
            ]},
            {"cell_name":"都市","atom_data":[
                {"category_data":{"category_id":1047,"name":"古风权谋",
                  "category_landpage_url":"dragon1967://categorySearch?categoryId=1047&genreType=2131&gender=1"}}
            ]}
        ]}}});
        let items = map_media_categories(&v);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["id"], json!("261"));
        assert_eq!(items[0]["name"], json!("都市日常"));
        assert_eq!(items[0]["group"], json!("热门"));
        assert_eq!(items[0]["genre_type"], json!("2130"));
        assert_eq!(items[0]["gender"], json!("2"));
        assert_eq!(items[1]["group"], json!("都市"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_media_cat_pages() {
        for (kind, cid) in [("drama", "261"), ("comic", "262")] {
            match fetch_media_category_page(kind, cid, "2", 0, 20).await {
                Ok(v) => println!("MCP kind={kind} n={} off={:?} more={:?} first={:?}",
                    v["items"].as_array().map(|a| a.len()).unwrap_or(0), v["offset"], v["has_more"],
                    v["items"].as_array().and_then(|a| a.first())),
                Err(e) => println!("MCP kind={kind} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_media_cat_page_dump() {
        let extra = vec![
            ("category_id".into(),"262".into()),("query_gender".into(),"2".into()),
            ("offset".into(),"0".into()),("limit".into(),"20".into()),
            ("client_req_type".into(),"1".into()),("category_type".into(),"6".into()),
            ("category_new_page_715".into(),"1".into()),("source".into(),"front_category".into()),
            ("selected_items".into(),"cate_262".into()),
            ("selected_item_from_front_page".into(),"cate_262".into()),
            ("page_version".into(),"2".into()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/new_category/landing/v", &extra).await {
            Ok((st, v)) => {
                println!("MCPD st={st} code={:?} data_keys={:?}", v.get("code"),
                    v.get("data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                if let Some(data)=v.get("data") {
                    for (k,val) in data.as_object().map(|m| m.iter().map(|(k,v)|(k.clone(),v.clone())).collect::<Vec<_>>()).unwrap_or_default() {
                        let ty = if val.is_array() { format!("array{}", val.as_array().unwrap().len()) } else if val.is_object() { "obj".into() } else { "scalar".into() };
                        println!("MCPD key={k} type={ty}");
                        if let Some(arr)=val.as_array() {
                            if let Some(x)=arr.first() {
                                println!("MCPD {k}[0]_keys={:?}", x.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                                println!("MCPD {k}[0]={}", serde_json::to_string(x).unwrap_or_default().chars().take(400).collect::<String>());
                            }
                        }
                    }
                }
            }
            Err(e) => println!("MCPD ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_media_categories_kinds() {
        for kind in ["drama", "comic"] {
            match fetch_media_categories(kind).await {
                Ok(v) => println!("MC kind={kind} n={} first={:?}",
                    v["items"].as_array().map(|a| a.len()).unwrap_or(0),
                    v["items"].as_array().and_then(|a| a.first())),
                Err(e) => println!("MC kind={kind} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_media_cats_kind_dump() {
        let extra = vec![
            ("new_category_tab".to_string(), "6".to_string()),
            ("need_hot".to_string(), "1".to_string()),
            ("category_new_page_715".to_string(), "1".to_string()),
            ("new_category_type".to_string(), "5".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/new_category/front/v", &extra).await {
            Ok((st, v)) => {
                println!("CATD st={st} code={:?} data_keys={:?}", v.get("code"),
                    v.get("data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                if let Some(data)=v.get("data") {
                    for (k,val) in data.as_object().map(|m| m.iter().map(|(k,v)|(k.clone(),v.clone())).collect::<Vec<_>>()).unwrap_or_default() {
                        let ty = if val.is_array() { format!("array{}", val.as_array().unwrap().len()) }
                            else if val.is_object() { format!("obj keys={:?}", val.as_object().unwrap().keys().cloned().collect::<Vec<_>>()) }
                            else { format!("scalar={}", val.to_string().chars().take(40).collect::<String>()) };
                        println!("CATD key={k} type={ty}");
                        if k == "category_tab_data" {
                            if let Some(cells) = val.pointer("/cell_data").and_then(|a| a.as_array()) {
                                for (ci, cell) in cells.iter().enumerate().take(2) {
                                    println!("CELL{ci} keys={:?}", cell.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                                    if let Some(atoms) = cell.get("atom_data").and_then(|a| a.as_array()) {
                                        println!("CELL{ci} atoms={}", atoms.len());
                                        if let Some(a0) = atoms.first() {
                                            println!("CELL{ci} atom0_keys={:?}", a0.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                                            if let Some(cd) = a0.get("category_data") {
                                                println!("CELL{ci} cat0={}", serde_json::to_string(cd).unwrap_or_default().chars().take(360).collect::<String>());
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if let Some(arr)=val.as_array() {
                            if let Some(x)=arr.first() { println!("CATD {k}[0]={}", serde_json::to_string(x).unwrap_or_default().chars().take(300).collect::<String>()); }
                        } else if let Some(obj)=val.as_object() {
                            for (k2,v2) in obj.iter().take(6) {
                                let t2 = if v2.is_array() { format!("array{}", v2.as_array().unwrap().len()) } else if v2.is_object() { "obj".into() } else { "scalar".into() };
                                println!("CATD {k}.{k2} type={t2}");
                                if let Some(a2)=v2.as_array().and_then(|a| a.first()) { println!("CATD {k}.{k2}[0]={}", serde_json::to_string(a2).unwrap_or_default().chars().take(240).collect::<String>()); }
                            }
                        }
                    }
                }
            }
            Err(e) => println!("CATD ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_media_category_page() {
        match fetch_media_category_page("drama", "261", "2", 0, 10).await {
            Ok(v) => println!("media_page n={} offset={:?} more={:?} first={:?}",
                v["items"].as_array().map(|a| a.len()).unwrap_or(0), v["offset"], v["has_more"],
                v["items"].as_array().and_then(|a| a.first()).map(|x| x.get("title"))),
            Err(e) => println!("media_page ERR {}", e),
        }
    }
}

#[cfg(test)]
mod landing_probe {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_dump_landing() {
        let extra = vec![
            ("category_id".to_string(), "1".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/new_category/landing/v", &extra).await {
            Ok((st, v)) => {
                let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                println!("landing status={} code={:?} msg={:?} data_type={}", st, v.get("code"), v.get("message"),
                    if data.is_array() {"array"} else if data.is_object() {"object"} else {"null"});
                if let Some(o) = data.as_object() {
                    for (k, val) in o {
                        if let Some(a) = val.as_array() {
                            println!("  list {} len={} first_keys={:?}", k, a.len(),
                                a.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        } else {
                            println!("  {} = {}", k, serde_json::to_string(val).unwrap_or_default().chars().take(80).collect::<String>());
                        }
                    }
                }
            }
            Err(e) => println!("landing ERR {}", e),
        }
    }
}

#[cfg(test)]
mod reply_live_probe {
    use super::*;

    #[test]
    fn maps_reply_list_contract() {
        let v = json!({"code":0,"data":{
            "comment_list_info":{"cursor":"7","has_more":false},
            "reply_list":[{"reply_id":"7708789546403267390",
                "Common":{"content":{"text":"t"},"create_timestamp":1794850069,
                    "user_info":{"base_info":{"user_id":"1314629765828852","user_name":"东父",
                        "user_avatar":"https://a/x.heic","description":"d",
                        "user_tag":{"is_author":false,"is_vip":false}}}},
                "stat":{"digg_count":2},"user_action":{"digg":true}}]}});
        let out = map_replies(&v);
        assert_eq!(out["cursor"], json!("7"));
        assert_eq!(out["items"][0]["reply_id"], json!("7708789546403267390"));
        assert_eq!(out["items"][0]["text"], json!("t"));
        assert_eq!(out["items"][0]["digg_count"], json!(2));
        assert_eq!(out["items"][0]["user_digg"], json!(true));
        assert_eq!(out["items"][0]["user"]["user_name"], json!("东父"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_probe_comment_replies() {
        let v = fetch_comment_replies("7706797403819180825", "7705665853424120", Some(26), 20, "")
            .await
            .unwrap();
        let items = v["items"].as_array().unwrap();
        println!(
            "replies items={} cursor={:?} has_more={:?} first={:?}",
            items.len(), v["cursor"], v["has_more"], items.first().map(|x| &x["reply_id"])
        );
        assert!(!items.is_empty(), "回复列表为空");
        assert!(!items[0]["text"].as_str().unwrap_or("").is_empty());
    }
}

#[cfg(test)]
mod related_live_probe {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_media_related() {
        match fetch_media_related("6707112755507235848").await {
            Ok(v) => println!("related ok n={} first={:?}", v["items"].as_array().map(|a| a.len()).unwrap_or(0),
                v["items"].as_array().and_then(|a| a.first()).map(|x| x.get("title"))),
            Err(e) => println!("related ERR {}", e),
        }
    }
}

#[cfg(test)]
mod related_dump {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_dump_related_book() {
        let extra = vec![("book_id".to_string(), "7676396849279798296".to_string())];
        match signed_get_full(API_HOST, "/reading/bookapi/detail/related_book/v1/", &extra).await {
            Ok((st, v)) => {
                let d = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
                println!("related status={} code={:?} msg={:?} data_type={}", st, v.get("code"), v.get("message"),
                    if d.is_array() {"array"} else if d.is_object() {"object"} else {"null"});
                if let Some(o) = d.as_object() {
                    for (k, val) in o {
                        if let Some(a) = val.as_array() {
                            println!("  list {} len={} first_keys={:?}", k, a.len(),
                                a.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        } else {
                            println!("  {} = {}", k, serde_json::to_string(val).unwrap_or_default().chars().take(100).collect::<String>());
                        }
                    }
                }
            }
            Err(e) => println!("related ERR {}", e),
        }
    }
}

#[cfg(test)]
mod sse_live {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_ai_sse() {
        match fetch_ai_search_stream("斗罗大陆").await {
            Ok(v) => {
                let ev = v["events"].as_array().cloned().unwrap_or_default();
                println!("sse ok count={} text_len={:?} raw_head={:?}", ev.len(), v.get("text_len"), v.get("raw_head"));
                println!("first_keys={:?}",
                    ev.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                if let Some(e0) = ev.first() {
                    println!("e0={}", serde_json::to_string(e0).unwrap_or_default().chars().take(300).collect::<String>());
                }
                let mut with_books = 0usize;
                for e in &ev {
                    let t = serde_json::to_string(e).unwrap_or_default();
                    if t.contains("book_id") || t.contains("book_name") || t.contains("book_list") {
                        with_books += 1;
                    }
                }
                let answer = v.get("answer").and_then(|x| x.as_str()).unwrap_or("");
                println!("sse events={} with_books={} answer_chars={} styles={:?}",
                    ev.len(), with_books, answer.chars().count(),
                    ev.iter().map(|e| e.get("style").cloned()).collect::<Vec<_>>());
            }
            Err(e) => println!("sse ERR {}", e),
        }
    }
}

#[cfg(test)]
mod lastpage_host_probe {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_lastpage_ise_host() {
        let extra = vec![("book_id".to_string(), "7676396849279798296".to_string())];
        match signed_get_full("https://ise.comic.chapter.fanqie.com", "/reader/comic/last_page/recommend/v1/", &extra).await {
            Ok((st, v)) => println!("ise lastpage status={} code={:?} msg={:?} len={}", st, v.get("code"), v.get("message"),
                serde_json::to_string(&v).unwrap_or_default().len()),
            Err(e) => println!("ise lastpage ERR {}", e),
        }
    }
}

#[cfg(test)]
mod comic_id_probe {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_probe_comic_id_candidates() {
        let extra = vec![
            ("query".to_string(), "漫画".to_string()),
            ("tab_type".to_string(), "0".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
        ];
        let (_, v) = signed_get_full(API_HOST, "/reading/bookapi/search/page/v", &extra).await.unwrap();
        let mut pick = serde_json::Value::Null;
        if let Some(cells) = v.get("data").and_then(|x| x.as_array()) {
            for c in cells {
                if let Some(bd) = c.get("book_data").and_then(|x| x.as_array()) {
                    if let Some(b0) = bd.first() { pick = b0.clone(); break; }
                }
            }
        }
        if pick.is_null() { println!("no sample"); return; }
        println!("sample keys: book_id={:?} media_id={:?} platform_book_id={:?} poster_id={:?} book_type={:?} extra={:?}",
            pick.get("book_id"), pick.get("media_id"), pick.get("platform_book_id"), pick.get("poster_id"),
            pick.get("book_type"), pick.get("extra").map(|e| serde_json::to_string(e).unwrap_or_default().chars().take(120).collect::<String>()));
        let cand = pick.get("platform_book_id").map(|x| x.to_string().trim_matches('"').to_string())
            .filter(|s| !s.is_empty() && s != "0")
            .or_else(|| pick.get("poster_id").map(|x| x.to_string().trim_matches('"').to_string()).filter(|s| !s.is_empty() && s != "0"));
        let cid = cand.unwrap_or_default();
        println!("try comic_id={}", cid);
        if cid.is_empty() { return; }
        match signed_get_full(API_HOST, "/reading/bookapi/comic_tab/comic_detail/v", &[("comic_id".to_string(), cid.clone())]).await {
            Ok((st, dv)) => println!("detail status={} code={:?} msg={:?} keys={:?}", st, dv.get("code"), dv.get("message"),
                dv.get("data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
            Err(e) => println!("detail ERR {}", e),
        }
    }
}

#[cfg(test)]
mod comic_real_live {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_comic_detail_real() {
        let v = fetch_comic_detail("7350116188430552126").await.unwrap();
        let ch = v["chapters"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("comic_detail title={:?} chapters={}", v["comic"]["title"], ch);
        assert!(ch > 100);
        assert_eq!(v["comic"]["comic_id"], json!("7350116188430552126"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_chapter_real() {
        let v = fetch_comic_chapter("7350116188430552126", "7350117066260614185").await.unwrap();
        let pages = v["pages"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("comic_chapter pages={} chapter={:?} next={:?} prev={:?}",
            pages, v["chapter"], v["next"], v["prev"]);
        assert!(pages >= 1);
        assert_eq!(v["chapter"]["chapter_id"], json!("7350117066260614185"));
        let pg = fetch_comic_page("7350116188430552126", "7350117066260614185", 0).await.unwrap();
        let data_len = pg["data"].as_str().map(|s| s.len()).unwrap_or(0);
        println!("comic_page bytes_b64={} mime={:?}", data_len, pg["mime"]);
        assert!(data_len > 1000);
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_hosts_detail() {
        let hosts = [
            "https://api5-normal-sinfonlinea.fqnovel.com",
            "https://api5-normal-lf.fqnovel.com",
            "https://api5-normal-hl.fqnovel.com",
            "https://api3-normal.fqnovel.com",
            "https://api5-normal.fqnovel.com",
            "https://api5-normal-sinfonlinec.fqnovel.com",
        ];
        let extra = vec![("book_id".to_string(), "7350116188430552126".to_string())];
        for host in hosts {
            match signed_get_full(host, "/bookapi/comic_tab/comic_detail/v", &extra).await {
                Ok((st, v)) => {
                    let ch = v.pointer("/data/chapter_list").or_else(|| v.pointer("/data/chapters"))
                        .and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0);
                    println!("CD {} st={st} code={:?} msg={:?} title={:?} chapters={ch}",
                        host.trim_start_matches("https://"), v.get("code"), v.get("message"),
                        v.pointer("/data/comic/title").or_else(|| v.pointer("/data/title")));
                    if ch > 0 { return; }
                }
                Err(e) => println!("CD {} ERR {e}", host.trim_start_matches("https://")),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_reading_prefix() {
        let cases: Vec<(&str, Vec<(String,String)>)> = vec![
            ("/reading/bookapi/comic_tab/comic_detail/v", vec![("book_id".into(),"7350116188430552126".into())]),
            ("/reading/reader/full/v", vec![("item_id".into(),"7350117066260614185".into())]),
            ("/reading/reader/multi_full_image/v", vec![("book_id".into(),"7350116188430552126".into())]),
            ("/reading/api/novel/book/reader/content/v1", vec![("item_id".into(),"7350117066260614185".into())]),
        ];
        for (path, extra) in cases {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let flat: String = s.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
                    println!("RP {path} st={st} code={:?} len={} img={} title={:?} head={}",
                        v.get("code"), s.len(),
                        s.contains(".image") || s.contains("byteimg"),
                        v.pointer("/data/comic/title").or_else(|| v.pointer("/data/title")),
                        flat.chars().take(200).collect::<String>());
                }
                Err(e) => println!("RP {path} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_dump_pua_chapter() {
        let rows = fetch_chapters("6707112755507235848", &["6707197312789119502".to_string()]).await.unwrap();
        if let Some((id, title, text)) = rows.first() {
            let pua: Vec<char> = text.chars().filter(|c| (0xE000..=0xF8FF).contains(&( *c as u32))).collect();
            println!("PUA id={id} title={title:?} chars={} pua={} uniq={}",
                text.chars().count(), pua.len(), pua.iter().collect::<std::collections::HashSet<_>>().len());
            std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/../../refs/ui_verify/pua_chapter.txt"), &text).unwrap();
            let sample: String = text.chars().take(120).collect();
            println!("PUA_HEAD {}", sample.chars().map(|c| if (0xE000..=0xF8FF).contains(&(c as u32)) { '?' } else { c }).collect::<String>().replace(char::from(10), " "));
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_rank_v1() {
        let v = fetch_drama_rank(0).await.unwrap();
        let items = v["items"].as_array().cloned().unwrap_or_default();
        println!("RANK n={} title={:?} first={:?}", items.len(), v["title"],
            items.first().map(|x| (&x["drama_id"], &x["title"], &x["vid"])));
        assert!(items.len() > 50);
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_related_plan() {
        let extra = vec![
            ("scene".to_string(), "10".to_string()),
            ("from".to_string(), "series_short_play_info".to_string()),
            ("book_id".to_string(), "7709878700820417598".to_string()),
            ("filter_ids".to_string(), "7709878700820417598".to_string()),
            ("offset".to_string(), "0".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/plan/v", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("PLAN st={st} code={:?} len={} drama={} video={} head={}",
                    v.get("code"), s.len(), s.contains("drama_id"), s.contains("vid"),
                    s.chars().take(300).collect::<String>());
                if let Some(data) = v.get("data") {
                    println!("PLAN data_keys={:?}", data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                }
            }
            Err(e) => println!("PLAN ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_audio_book_combo() {
        let v = fetch_audio_book("6707112755507235848").await.unwrap();
        let tones = v["tones"]["tts_tones"].as_array().map(|a| a.len()).unwrap_or(0);
        let chapters = v["chapters"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("audio_book tones={} chapters={} count={:?}", tones, chapters, v["chapter_count"]);
        assert!(tones > 0);
        assert!(chapters > 10);
    }

    #[tokio::test]
    #[ignore]
    async fn live_book_replies_official() {
        let v = fetch_comment_replies("6812209545499262976", "6707112755507235848", Some(2), 20, "")
            .await
            .unwrap();
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("book_replies n={} cursor={:?} has_more={:?} first={:?}",
            n, v["cursor"], v["has_more"], v["items"].as_array().and_then(|a| a.first().map(|x| &x["reply_id"])));
        assert!(n > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_book_reply_sample() {
        let v = fetch_book_comments("6707112755507235848", 0, 20).await.unwrap();
        let items = v["items"].as_array().cloned().unwrap_or_default();
        for it in &items {
            let rc = it.get("reply_count").and_then(|x| x.as_u64()).unwrap_or(0);
            if rc > 0 {
                println!("book_reply_sample id={:?} rc={} text={:?}",
                    it.get("comment_id"), rc, it.get("text").and_then(|x| x.as_str()).map(|s| s.chars().take(20).collect::<String>()));
                return;
            }
        }
        println!("book_reply_sample none in first 20 (n={})", items.len());
    }

    #[test]
    fn maps_comic_search_recursively() {
        let v = json!({"data":[[{"cell":{"comic_data":[{
            "comic_id":"7350116188430552126","book_name":"漫画三国演义","author":"李贤世",
            "thumb_url":"https://p3/x~tplv-shrink:240:0.image","chapter_number":173,
            "first_chapter_item_id":"7350117063844695052","genre":"文学经典"
        }]}}]]});
        let items = map_comic_search_items(&v);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["comic_id"], json!("7350116188430552126"));
        assert_eq!(items[0]["title"], json!("漫画三国演义"));
        assert_eq!(items[0]["chapter_count"], json!(173));
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_search_attempt() {
        let v = fetch_comic_search("漫画", 0, 20).await.unwrap();
        println!("comic_search n={} blocked={:?} err={:?} first={:?}",
            v["items"].as_array().map(|a| a.len()).unwrap_or(0), v["blocked"], v["error"],
            v["items"].as_array().and_then(|a| a.first()));
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_comments_real() {
        let v = fetch_comic_comments("7350116188430552126", 20, "", 1).await.unwrap();
        let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("comic_comments n={} total={:?} cursor={:?} first={:?}",
            n, v["total"], v["cursor"], v["items"].as_array().and_then(|a| a.first()));
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_last_page_mapped() {
        let v = fetch_comic_last_page("7350116188430552126").await.unwrap();
        let n = v["rec_comic_data"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("comic_last_page title={:?} n={} first={:?}", v["rec_comic_title"], n,
            v["rec_comic_data"].as_array().and_then(|a| a.first()));
        assert!(n > 0);
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_search_page_title() {
        let extra = vec![
            ("query".to_string(), "漫画三国演义".to_string()),
            ("tab_type".to_string(), "3".to_string()),
            ("bookstore_tab".to_string(), "2".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/search/page/v", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("SPT st={st} code={:?} len={} comic={} comic_data={} head={}",
                    v.get("code"), s.len(), s.contains("comic_id"), s.contains("comic_data"),
                    s.chars().take(300).collect::<String>());
            }
            Err(e) => println!("SPT ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_search_app_profile() {
        let c = client().unwrap();
        let cookie = cookie_for("472107778575508");
        let ms = now_ms();
        let ts = ms / 1000;
        let p: Vec<(String,String)> = vec![
            ("iid".into(),"472107778575508".into()),("device_id".into(),"472107779374212".into()),
            ("ac".into(),"wifi".into()),("channel".into(),"43536163a".into()),
            ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
            ("version_code".into(),"74532".into()),("version_name".into(),"7.4.5.32".into()),
            ("device_platform".into(),"android".into()),("os".into(),"android".into()),
            ("ssmix".into(),"a".into()),("device_type".into(),"Pixel 6".into()),
            ("device_brand".into(),"realme".into()),("language".into(),"zh".into()),
            ("os_api".into(),"33".into()),("os_version".into(),"12".into()),
            ("manifest_version_code".into(),"74532".into()),("resolution".into(),"720*1280".into()),
            ("dpi".into(),"240".into()),("update_version_code".into(),"74532".into()),
            ("_rticket".into(),ms.to_string()),("host_abi".into(),"arm64-v8a".into()),
            ("dragon_device_type".into(),"0".into()),("pv_player".into(),"74532".into()),
            ("compliance_status".into(),"0".into()),("need_personal_recommend".into(),"1".into()),
            ("player_so_load".into(),"1".into()),("is_android_pad_screen".into(),"0".into()),
            ("rom_version".into(),"coloros__25BF.720899.17560974+release-keys".into()),
            ("cdid".into(),"59cbec3f-c25b-4076-b707-f6dfb6d35dff".into()),
            ("query".into(),"漫画".into()),("tab_type".into(),"3".into()),("bookstore_tab".into(),"2".into()),
            ("count".into(),"20".into()),("offset".into(),"0".into()),("search_source".into(),"1".into()),
            ("tab_name".into(),"store".into()),("use_correct".into(),"true".into()),
            ("is_first_enter_search".into(),"true".into()),("passback".into(),"0".into()),
            ("from_rs".into(),"false".into()),("user_is_login".into(),"0".into()),
            ("bookshelf_search_plan".into(),"4".into()),("use_lynx".into(),"false".into()),
            ("line_words_num".into(),"0".into()),("last_search_page_interval".into(),"0".into()),
            ("last_consume_interval".into(),"0".into()),("pad_column_cover".into(),"0".into()),
            ("normal_session_id".into(),"f9dd67fc-6150-4f44-8b92-aee2babf74e5".into()),
            ("cold_start_session_id".into(),"2b7d66c2-9fc6-4c50-bc85-d0f60f1d3c6e".into()),
            ("client_ab_info".into(),"{}".into()),("screen_brightness".into(),"72".into()),
            ("battery_pct".into(),"78".into()),("down_speed".into(),"89121".into()),
            ("charging".into(),"1".into()),("sys_dark_mode".into(),"0".into()),
            ("app_dark_mode".into(),"0".into()),("font_scale".into(),"100".into()),
            ("network_type".into(),"4".into()),("current_volume".into(),"75".into()),
        ];
        let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let _ = &cookie;
        let resp = c.get(&url)
            .timeout(Duration::from_secs(8))
            .header("User-Agent","com.dragon.read/74532 (Linux; U; Android 12; zh_CN; Pixel 6; Build/coloros__25BF.720899.17560974 release-keys)")
            .header("Accept","application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-ladon", &h.ladon)
            .send().await.unwrap();
        let st = resp.status().as_u16();
        let t = resp.text().await.unwrap_or_default();
        println!("SAP st={st} len={} comic={} head={}", t.len(), t.contains("comic_id"),
            t.chars().take(200).collect::<String>());
    }

    #[test]
    fn maps_comic_search_book_contract() {
        let b = json!({"book_id":"7644782308041444414","book_name":"漫画三国全传·风云初聚",
            "author":"某","thumb_url":"https://p3/x~tplv-shrink:240:0.image","abstract":"简介",
            "serial_count":4,"first_chapter_item_id":"7350117063844695052","genre":"热血/冒险"});
        let m = map_comic_search_book(&b).unwrap();
        assert_eq!(m["comic_id"], json!("7644782308041444414"));
        assert_eq!(m["title"], json!("漫画三国全传·风云初聚"));
        assert_eq!(m["chapter_count"], json!(4));
        assert!(m["cover_url"].as_str().unwrap_or("").starts_with("https://"));
        assert!(map_comic_search_book(&json!({"book_name":"x"})).is_none());
    }

    #[tokio::test]
    #[ignore]
    async fn live_drama_search_real() {
        let v = fetch_drama_search("霸总", 0, 20).await.unwrap();
        let items = v["items"].as_array().cloned().unwrap_or_default();
        println!("drama_search n={} has_more={:?} first={:?}",
            items.len(), v["has_more"], items.first().map(|x| (&x["drama_id"], &x["title"])));
        assert!(!items.is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_search_real() {
        let v = fetch_comic_search("漫画三国演义", 0, 20).await.unwrap();
        let items = v["items"].as_array().cloned().unwrap_or_default();
        println!("comic_search n={} has_more={:?} first={:?}",
            items.len(), v["has_more"], items.first().map(|x| (&x["comic_id"], &x["title"])));
        assert!(!items.is_empty());
        let cid = items[0]["comic_id"].as_str().unwrap().to_string();
        let d = fetch_comic_detail(&cid).await.unwrap();
        println!("comic_search->detail title={:?} chapters={}",
            d["comic"]["title"], d["chapters"].as_array().map(|a| a.len()).unwrap_or(0));
        assert!(!d["chapters"].as_array().unwrap().is_empty());
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_tab8_markers() {
        let v = search_tab("漫画", "3", 0, 20).await.unwrap();
        let (cells, _, _) = search_tab_entries(&v, "3");
        let mut n=0;
        for cell in &cells {
            if let Some(bd) = cell.get("book_data").and_then(|a| a.as_array()) {
                for b in bd {
                    n+=1;
                    if n<=8 || b.get("book_id").and_then(|x|x.as_str())==Some("7350116188430552126") {
                        println!("T3 id={:?} name={:?} book_type={:?} media_id={:?} platform={:?} poster={:?}",
                            b.get("book_id"), b.get("book_name"), b.get("book_type"), b.get("media_id"), b.get("platform"), b.get("poster_id"));
                    }
                }
            }
        }
        println!("T3 total books={n}");
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_chapters_7644() {
        let d = fetch_comic_detail("7644782308041444414").await.unwrap();
        let chs = d["chapters"].as_array().cloned().unwrap_or_default();
        for ch in chs.iter().take(6) {
            let id = ch["id"].as_str().unwrap_or("").to_string();
            match fetch_comic_chapter("7644782308041444414", &id).await {
                Ok(v) => println!("CH7644 id={id} title={:?} pages={}",
                    ch["title"], v["pages"].as_array().map(|a| a.len()).unwrap_or(0)),
                Err(e) => println!("CH7644 id={id} title={:?} ERR {e}", ch["title"]),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_id_from_search() {
        match fetch_comic_detail("7644782308041444414").await {
            Ok(v) => println!("CID title={:?} chapters={} id={:?}",
                v["comic"]["title"], v["chapters"].as_array().map(|a| a.len()).unwrap_or(0), v["comic"]["comic_id"]),
            Err(e) => println!("CID ERR {e}"),
        }
    }

    #[test]
    fn font_row_mapping_contract() {
        assert_eq!(parse_font_size("3MB"), 3 * 1024 * 1024);
        assert_eq!(parse_font_size("512KB"), 512 * 1024);
        assert_eq!(parse_font_size("1.5GB"), (1.5 * 1024.0 * 1024.0 * 1024.0) as u64);
        let row = json!({"reader_font_id":9,"font_title":"方正悠黑","file_url":"http://x/f.zip",
            "regular_file_name":"a.ttf","file_size":"3MB","font_pic":"http://x/p.png"});
        let m = map_font_row(&row).unwrap();
        assert_eq!(m["id"], json!("9"));
        assert_eq!(m["name"], json!("方正悠黑"));
        assert_eq!(m["font_size"], json!(3 * 1024 * 1024));
        assert!(map_font_row(&json!({"font_title":"x"})).is_none());
    }

    #[tokio::test]
    #[ignore]
    async fn live_font_types_official() {
        let v = fetch_font_types().await.unwrap();
        let items = v["items"].as_array().cloned().unwrap_or_default();
        println!("FONTS n={} first={:?}", items.len(), items.first());
        assert!(items.len() > 10);
        assert!(items[0]["id"].as_str().unwrap().chars().all(|c| c.is_ascii_digit()));
    }

    #[tokio::test]
    #[ignore]
    async fn live_font_types_endpoint() {
        for path in ["/reading/reader/font/get_font_types/v1",
                     "/reading/reader/font/get_font_types/v",
                     "/reading/reader/font/get_font_types/v:version"] {
            match signed_get_full(API_HOST, path, &[]).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let n = v.get("data").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0);
                    println!("FONT {path} st={st} code={:?} len={} n={} head={}",
                        v.get("code"), s.len(), n, s.chars().take(220).collect::<String>());
                    if n > 0 {
                        if let Some(row0) = v.pointer("/data/0") {
                            println!("FONT keys={:?}", row0.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                            println!("FONT row0={}", serde_json::to_string(row0).unwrap_or_default().chars().take(700).collect::<String>());
                        }
                        return;
                    }
                }
                Err(e) => println!("FONT {path} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_search_structure() {
        let c = client().unwrap();
        let d = Device { install_id: "2583171596026896".into(), device_id: "1633193549663804".into(),
            cdid: "d2219c65-d85b-493f-887b-e622206a6332".into() };
        for (tab, q) in [("8","漫画三国演义")] {
            let ms = now_ms(); let ts = ms/1000;
            let p: Vec<(String,String)> = vec![
                ("iid".into(), d.install_id.clone()), ("device_id".into(), d.device_id.clone()),
                ("cdid".into(), d.cdid.clone()),
                ("version_code".into(),"74132".into()),("version_name".into(),"7.4.1.32".into()),
                ("manifest_version_code".into(),"74132".into()),("update_version_code".into(),"74132".into()),
                ("device_type".into(),"MI 9".into()),("device_brand".into(),"Xiaomi".into()),
                ("os_api".into(),"29".into()),("os_version".into(),"11".into()),
                ("resolution".into(),"1280*720".into()),("dpi".into(),"240".into()),
                ("host_abi".into(),"armeabi-v7a".into()),("dragon_device_type".into(),"pad".into()),
                ("is_android_pad_screen".into(),"1".into()),
                ("rom_version".into(),"L8E1.226024.33956602+release-keys".into()),
                ("channel".into(),"43536163a".into()),("language".into(),"zh".into()),
                ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
                ("device_platform".into(),"android".into()),("os".into(),"android".into()),
                ("ssmix".into(),"a".into()),("ac".into(),"wifi".into()),
                ("pv_player".into(),"74132".into()),("compliance_status".into(),"0".into()),
                ("need_personal_recommend".into(),"1".into()),("player_so_load".into(),"1".into()),
                ("_rticket".into(),ms.to_string()),("query".into(),q.to_string()),
                ("tab_type".into(),tab.to_string()),("bookstore_tab".into(),"2".into()),
                ("offset".into(),"0".into()),("count".into(),"20".into()),
                ("search_source".into(),"1".into()),("tab_name".into(),"store".into()),
                ("use_correct".into(),"true".into()),("is_first_enter_search".into(),"true".into()),
                ("passback".into(),"0".into()),("from_rs".into(),"false".into()),
                ("user_is_login".into(),"0".into()),("bookshelf_search_plan".into(),"4".into()),
                ("use_lynx".into(),"false".into()),
            ];
            let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
            let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
            let resp = c.get(&url).timeout(Duration::from_secs(8))
                .header("User-Agent","com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)")
                .header("Accept","application/json").header("x-ss-req-ticket", ms.to_string())
                .header("x-argus", &h.argus).header("x-khronos", &h.khronos).header("x-ladon", &h.ladon)
                .send().await.unwrap();
            let t=resp.text().await.unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&t).unwrap_or(serde_json::Value::Null);
            let tabs = v.get("search_tabs").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            println!("STRUCT tab={tab} tabs={} types={:?}", tabs.len(),
                tabs.iter().map(|x| x.get("tab_type").cloned()).collect::<Vec<_>>());
            for tbi in &tabs {
                let mut cid=0usize; let mut cdata=0usize; let mut vids=0usize;
                fn walk2(v:&serde_json::Value, cid:&mut usize, cdata:&mut usize, vids:&mut usize){
                    match v {
                        serde_json::Value::Object(m)=>{
                            if m.contains_key("comic_id") {*cid+=1;}
                            if m.contains_key("comic_data") {*cdata+=1;}
                            if let Some(a)=m.get("video_data").and_then(|x|x.as_array()) {*vids+=a.len();}
                            for x in m.values(){walk2(x,cid,cdata,vids);}
                        }
                        serde_json::Value::Array(a)=>{for x in a {walk2(x,cid,cdata,vids);}}
                        _=>{}
                    }
                }
                walk2(tbi,&mut cid,&mut cdata,&mut vids);
                println!("TABS q={q} type={:?} title={:?} cid={} cdata={} vids={}",
                    tbi.get("tab_type"), tbi.get("title"), cid, cdata, vids);
            }
            let tb = tabs.iter().find(|x| x.get("tab_type").and_then(|n| n.as_u64()) == tab.parse::<u64>().ok());
            if let Some(tb) = tb {
                println!("STRUCT tab={tab} keys={:?} data_type={:?}",
                    tb.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                    tb.get("data").map(|d| if d.is_array() { format!("array{}", d.as_array().unwrap().len()) } else if d.is_null() { "null".into() } else { "obj".into() }));
                if let Some(arr) = tb.get("data").and_then(|d| d.as_array()) {
                    if let Some(it0) = arr.first() {
                        if let Some(bd) = it0.get("book_data").and_then(|x| x.as_array()) {
                            println!("STRUCT tab={tab} book_data n={}", bd.len());
                            if let Some(b0) = bd.first() {
                                println!("STRUCT book0 keys={:?}", b0.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                                for k in ["book_id","book_name","book_type","content_type","media_id","platform_book_id","category","is_comic","comic_type"] {
                                    if let Some(val)=b0.get(k) { println!("STRUCT book0 {k}={:?}", val); }
                                }
                            }
                        }
                    }
                    let mut cid=0usize; let mut cdata=0usize; let mut vids=0usize;
                    fn walk(v:&serde_json::Value, cid:&mut usize, cdata:&mut usize, vids:&mut usize){
                        match v {
                            serde_json::Value::Object(m)=>{
                                if m.contains_key("comic_id") {*cid+=1;}
                                if m.contains_key("comic_data") {*cdata+=1;}
                                if let Some(a)=m.get("video_data").and_then(|x|x.as_array()) {*vids+=a.len();}
                                for x in m.values(){walk(x,cid,cdata,vids);}
                            }
                            serde_json::Value::Array(a)=>{for x in a {walk(x,cid,cdata,vids);}}
                            _=>{}
                        }
                    }
                    walk(tb,&mut cid,&mut cdata,&mut vids);
                    println!("STRUCT tab={tab} comic_id_objs={cid} comic_data_objs={cdata} video_items={vids}");
                    if let Some(it0) = arr.first() {
                        println!("STRUCT tab={tab} item0_keys={:?}", it0.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        if let Some(vd)=it0.get("video_data").and_then(|x|x.as_array()).and_then(|a|a.first()) {
                            println!("STRUCT tab={tab} vd0={}", serde_json::to_string(vd).unwrap_or_default().chars().take(400).collect::<String>());
                        }
                    }
                }
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_search_registered_mi9() {
        let c = client().unwrap();
        let d = register_search_device(&c).await.unwrap();
        println!("REG iid={} did={} cdid={}", d.install_id, d.device_id, d.cdid);
        for tab in ["11", "3"] {
            let ms = now_ms();
            let ts = ms / 1000;
            let p: Vec<(String,String)> = vec![
                ("iid".into(), d.install_id.clone()), ("device_id".into(), d.device_id.clone()),
                ("cdid".into(), d.cdid.clone()),
                ("version_code".into(),"74132".into()),("version_name".into(),"7.4.1.32".into()),
                ("manifest_version_code".into(),"74132".into()),("update_version_code".into(),"74132".into()),
                ("device_type".into(),"MI 9".into()),("device_brand".into(),"Xiaomi".into()),
                ("os_api".into(),"29".into()),("os_version".into(),"11".into()),
                ("resolution".into(),"1280*720".into()),("dpi".into(),"240".into()),
                ("host_abi".into(),"armeabi-v7a".into()),("dragon_device_type".into(),"pad".into()),
                ("is_android_pad_screen".into(),"1".into()),
                ("rom_version".into(),"L8E1.226024.33956602+release-keys".into()),
                ("channel".into(),"43536163a".into()),("language".into(),"zh".into()),
                ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
                ("device_platform".into(),"android".into()),("os".into(),"android".into()),
                ("ssmix".into(),"a".into()),("ac".into(),"wifi".into()),
                ("pv_player".into(),"74132".into()),("compliance_status".into(),"0".into()),
                ("need_personal_recommend".into(),"1".into()),("player_so_load".into(),"1".into()),
                ("_rticket".into(),ms.to_string()),
                ("query".into(), if tab=="11" {"霸总".to_string()} else {"漫画".to_string()}),
                ("tab_type".into(), tab.to_string()),
                ("bookstore_tab".into(),"2".into()),("offset".into(),"0".into()),("count".into(),"20".into()),
                ("search_source".into(),"1".into()),("tab_name".into(),"store".into()),
                ("use_correct".into(),"true".into()),("is_first_enter_search".into(),"true".into()),
                ("passback".into(),"0".into()),("from_rs".into(),"false".into()),
                ("user_is_login".into(),"0".into()),("bookshelf_search_plan".into(),"4".into()),
                ("use_lynx".into(),"false".into()),
            ];
            let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
            let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
            let resp = c.get(&url)
                .timeout(Duration::from_secs(8))
                .header("User-Agent","com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)")
                .header("Accept","application/json")
                .header("x-ss-req-ticket", ms.to_string())
                .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
                .header("x-ladon", &h.ladon)
                .send().await.unwrap();
            let st=resp.status().as_u16();
            let t=resp.text().await.unwrap_or_default();
            println!("REG tab={tab} st={st} len={} tabs={} drama={} comic={} head={}",
                t.len(), t.contains("search_tabs"), t.contains("drama_id"), t.contains("comic_id"),
                t.chars().take(160).collect::<String>());
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_search_profile_mix() {
        let c = client().unwrap();
        let dev = ensure_device(&c).await.unwrap();
        let ms = now_ms();
        let ts = ms / 1000;
        let p: Vec<(String,String)> = vec![
            ("iid".into(), dev.install_id.clone()), ("device_id".into(), dev.device_id.clone()),
            ("cdid".into(), dev.cdid.clone()),
            ("version_code".into(),"74132".into()),("version_name".into(),"7.4.1.32".into()),
            ("manifest_version_code".into(),"74132".into()),("update_version_code".into(),"74132".into()),
            ("device_type".into(),"MI 9".into()),("device_brand".into(),"Xiaomi".into()),
            ("os_api".into(),"29".into()),("os_version".into(),"11".into()),
            ("resolution".into(),"1280*720".into()),("dpi".into(),"240".into()),
            ("host_abi".into(),"armeabi-v7a".into()),("dragon_device_type".into(),"pad".into()),
            ("is_android_pad_screen".into(),"1".into()),
            ("rom_version".into(),"L8E1.226024.33956602+release-keys".into()),
            ("channel".into(),"43536163a".into()),("language".into(),"zh".into()),
            ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
            ("device_platform".into(),"android".into()),("os".into(),"android".into()),
            ("ssmix".into(),"a".into()),("ac".into(),"wifi".into()),
            ("pv_player".into(),"74132".into()),("compliance_status".into(),"0".into()),
            ("need_personal_recommend".into(),"1".into()),("player_so_load".into(),"1".into()),
            ("_rticket".into(),ms.to_string()),
            ("query".into(),"霸总".into()),("tab_type".into(),"11".into()),
            ("bookstore_tab".into(),"2".into()),("offset".into(),"0".into()),("count".into(),"20".into()),
            ("search_source".into(),"1".into()),("tab_name".into(),"store".into()),
            ("use_correct".into(),"true".into()),("is_first_enter_search".into(),"true".into()),
            ("passback".into(),"0".into()),("from_rs".into(),"false".into()),
            ("user_is_login".into(),"0".into()),("bookshelf_search_plan".into(),"4".into()),
            ("use_lynx".into(),"false".into()),
        ];
        let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = c.get(&url)
            .timeout(Duration::from_secs(8))
            .header("User-Agent","com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)")
            .header("Accept","application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-ladon", &h.ladon)
            .send().await.unwrap();
        let st = resp.status().as_u16();
        let t = resp.text().await.unwrap_or_default();
        println!("MIX iid={} st={st} len={} tabs={}", dev.install_id, t.len(), t.contains("search_tabs"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_search_mi9() {
        let c = client().unwrap();
        let ms = now_ms();
        let ts = ms / 1000;
        let p: Vec<(String,String)> = vec![
            ("iid".into(),"2354467739054954".into()),("device_id".into(),"2354467739050858".into()),
            ("cdid".into(),"4c10bbb5-623d-4028-8f50-48d0467fbfb1".into()),
            ("version_code".into(),"74132".into()),("version_name".into(),"7.4.1.32".into()),
            ("manifest_version_code".into(),"74132".into()),("update_version_code".into(),"74132".into()),
            ("device_type".into(),"MI 9".into()),("device_brand".into(),"Xiaomi".into()),
            ("os_api".into(),"29".into()),("os_version".into(),"11".into()),
            ("resolution".into(),"1280*720".into()),("dpi".into(),"240".into()),
            ("host_abi".into(),"armeabi-v7a".into()),("dragon_device_type".into(),"pad".into()),
            ("is_android_pad_screen".into(),"1".into()),
            ("rom_version".into(),"L8E1.226024.33956602+release-keys".into()),
            ("channel".into(),"43536163a".into()),("language".into(),"zh".into()),
            ("aid".into(),"1967".into()),("app_name".into(),"novelapp".into()),
            ("device_platform".into(),"android".into()),("os".into(),"android".into()),
            ("ssmix".into(),"a".into()),("ac".into(),"wifi".into()),
            ("pv_player".into(),"74132".into()),("compliance_status".into(),"0".into()),
            ("need_personal_recommend".into(),"1".into()),("player_so_load".into(),"1".into()),
            ("_rticket".into(),ms.to_string()),
            ("query".into(),"霸总".into()),("tab_type".into(),"11".into()),
            ("bookstore_tab".into(),"2".into()),("offset".into(),"0".into()),("count".into(),"20".into()),
            ("search_source".into(),"1".into()),("tab_name".into(),"store".into()),
            ("use_correct".into(),"true".into()),("is_first_enter_search".into(),"true".into()),
            ("passback".into(),"0".into()),("from_rs".into(),"false".into()),
            ("user_is_login".into(),"0".into()),("bookshelf_search_plan".into(),"4".into()),
            ("use_lynx".into(),"false".into()),
        ];
        let url = format!("{}{}?{}", API_HOST, "/reading/bookapi/search/tab/v", encode_query(&p));
        let h = build_official_headers(&url, ts, 1, TailCode::sample(&mut rand::thread_rng()), None);
        let resp = c.get(&url)
            .timeout(Duration::from_secs(8))
            .header("User-Agent","com.dragon.read/74132 (Linux; U; Android 11; zh_CN; MI 9; Build/L8E1.226024.33956602+release-keys)")
            .header("Accept","application/json")
            .header("x-ss-req-ticket", ms.to_string())
            .header("x-argus", &h.argus).header("x-khronos", &h.khronos)
            .header("x-ladon", &h.ladon)
            .send().await.unwrap();
        let st = resp.status().as_u16();
        let t = resp.text().await.unwrap_or_default();
        println!("MI9 st={st} len={} drama={} head={}", t.len(), t.contains("drama_id"),
            t.chars().take(180).collect::<String>());
    }

    #[tokio::test]
    #[ignore]
    async fn live_search_tab_hosts() {
        let hosts = [
            "https://api5-normal-sinfonlinea.fqnovel.com",
            "https://api5-normal-lf.fqnovel.com",
            "https://api5-normal-hl.fqnovel.com",
            "https://api5-normal-sinfonlinec.fqnovel.com",
            "https://api5-normal.fqnovel.com",
            "https://api3-normal.fqnovel.com",
        ];
        let mut extra: Vec<(String,String)> = vec![
            ("query".into(),"霸总".into()),("tab_type".into(),"11".into()),
            ("bookstore_tab".into(),"2".into()),("offset".into(),"0".into()),("count".into(),"20".into()),
            ("search_source".into(),"1".into()),("tab_name".into(),"store".into()),
            ("use_correct".into(),"true".into()),("is_first_enter_search".into(),"true".into()),
            ("passback".into(),"0".into()),("from_rs".into(),"false".into()),
            ("user_is_login".into(),"0".into()),("bookshelf_search_plan".into(),"4".into()),
            ("use_lynx".into(),"false".into()),
        ];
        for host in hosts {
            match signed_get_full(host, "/reading/bookapi/search/tab/v", &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    println!("ST {} st={st} code={:?} len={} drama={} comic={}",
                        host.trim_start_matches("https://"), v.get("code"), s.len(),
                        s.contains("drama_id"), s.contains("comic_id"));
                    if s.len() > 10000 { return; }
                }
                Err(e) => println!("ST {} ERR {e}", host.trim_start_matches("https://")),
            }
        }
        extra.retain(|(k,_)| k != "tab_type");
        extra.push(("tab_type".into(),"3".into()));
        match signed_get_full("https://api5-normal-sinfonlinec.fqnovel.com", "/reading/bookapi/search/tab/v", &extra).await {
            Ok((st, v)) => println!("ST c comic st={st} code={:?} len={}",
                v.get("code"), serde_json::to_string(&v).unwrap_or_default().len()),
            Err(e) => println!("ST c comic ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_search_probe() {
        // A) search/page/v + tab_type=3（官方分页搜索）
        let extra = vec![
            ("query".to_string(), "漫画".to_string()),
            ("tab_type".to_string(), "3".to_string()),
            ("bookstore_tab".to_string(), "2".to_string()),
            ("offset".to_string(), "0".to_string()),
            ("count".to_string(), "10".to_string()),
            ("search_source".to_string(), "1".to_string()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/search/page/v", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("SP page st={st} code={:?} len={} comic={} head={}",
                    v.get("code"), s.len(), s.contains("comic_id"),
                    s.chars().take(220).collect::<String>());
            }
            Err(e) => println!("SP page ERR {e}"),
        }
        // B) search/tab/v 带会话/设备完整参数
        let extra: Vec<(String,String)> = vec![
            ("query".into(), "漫画".into()), ("tab_type".into(), "3".into()),
            ("bookstore_tab".into(), "2".into()), ("count".into(), "20".into()),
            ("offset".into(), "0".into()), ("search_source".into(), "1".into()),
            ("clicked_content".into(), "search_history".into()),
            ("search_source_id".into(), "his###".into()), ("tab_name".into(), "store".into()),
            ("use_correct".into(), "true".into()), ("is_first_enter_search".into(), "true".into()),
            ("passback".into(), "0".into()), ("from_rs".into(), "false".into()),
            ("user_is_login".into(), "0".into()), ("bookshelf_search_plan".into(), "4".into()),
            ("use_lynx".into(), "false".into()), ("charging".into(), "1".into()),
            ("screen_brightness".into(), "72".into()), ("battery_pct".into(), "78".into()),
            ("down_speed".into(), "89121".into()), ("sys_dark_mode".into(), "0".into()),
            ("app_dark_mode".into(), "0".into()), ("font_scale".into(), "100".into()),
            ("network_type".into(), "4".into()), ("current_volume".into(), "75".into()),
            ("client_ab_info".into(), "{}".into()),
            ("normal_session_id".into(), "f9dd67fc-6150-4f44-8b92-aee2babf74e5".into()),
            ("cold_start_session_id".into(), "2b7d66c2-9fc6-4c50-bc85-d0f60f1d3c6e".into()),
            ("line_words_num".into(), "0".into()), ("last_search_page_interval".into(), "0".into()),
            ("last_consume_interval".into(), "0".into()), ("pad_column_cover".into(), "0".into()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/search/tab/v", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("SP tab st={st} code={:?} len={} comic={} head={}",
                    v.get("code"), s.len(), s.contains("comic_id"),
                    s.chars().take(220).collect::<String>());
            }
            Err(e) => println!("SP tab ERR {e}"),
        }
        // C) 尾页推荐（带/不带 v1）
        for path in ["/reading/reader/comic/last_page/recommend/v",
                     "/reading/reader/comic/last_page/recommend/v1/"] {
            match signed_get_full(API_HOST, path, &[("book_id".to_string(), "7350116188430552126".to_string())]).await {
                Ok((st, v)) => println!("SP last {path} st={st} code={:?} len={}",
                    v.get("code"), serde_json::to_string(&v).unwrap_or_default().len()),
                Err(e) => println!("SP last {path} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_dir_search() {
        match fetch_directory("7350116188430552126").await {
            Ok(v) => println!("DIR official chapters={} first={:?}",
                v.get("chapters").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0),
                v.get("chapters").and_then(|a| a.as_array()).and_then(|a| a.first())),
            Err(e) => println!("DIR official ERR {e}"),
        }
        let extra: Vec<(String,String)> = vec![
            ("query".into(), "漫画".into()), ("tab_type".into(), "3".into()),
            ("bookstore_tab".into(), "2".into()), ("count".into(), "20".into()),
            ("offset".into(), "0".into()), ("search_source".into(), "1".into()),
            ("clicked_content".into(), "search_history".into()),
            ("search_source_id".into(), "his###".into()), ("tab_name".into(), "store".into()),
            ("use_correct".into(), "true".into()), ("is_first_enter_search".into(), "true".into()),
            ("passback".into(), "0".into()), ("from_rs".into(), "false".into()),
            ("user_is_login".into(), "0".into()), ("bookshelf_search_plan".into(), "4".into()),
            ("use_lynx".into(), "false".into()), ("charging".into(), "1".into()),
            ("screen_brightness".into(), "72".into()), ("battery_pct".into(), "78".into()),
            ("down_speed".into(), "89121".into()), ("sys_dark_mode".into(), "0".into()),
            ("app_dark_mode".into(), "0".into()), ("font_scale".into(), "100".into()),
            ("network_type".into(), "4".into()), ("current_volume".into(), "75".into()),
            ("client_ab_info".into(), "{}".into()),
        ];
        match signed_get_full(API_HOST, "/reading/bookapi/search/tab/v", &extra).await {
            Ok((st, v)) => {
                let s = serde_json::to_string(&v).unwrap_or_default();
                println!("SR st={st} code={:?} len={} comic={} head={}",
                    v.get("code"), s.len(), s.contains("comic_id"),
                    s.chars().take(160).collect::<String>());
                if let Some(data) = v.get("data") {
                    println!("SR data_keys={:?}", data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
                }
            }
            Err(e) => println!("SR ERR {e}"),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_raw_shapes() {
        let book = "7350116188430552126";
        if let Ok((_, v)) = signed_get_full(API_HOST, "/reading/bookapi/comic_tab/comic_detail/v",
            &[("book_id".to_string(), book.to_string())]).await {
            let data = v.get("data").cloned().unwrap_or(serde_json::Value::Null);
            println!("RD data_keys={:?}", data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()));
            if let Some(cd) = data.get("comic_data").and_then(|x| x.as_object()) {
                println!("RD comic_data_keys={:?}", cd.keys().cloned().collect::<Vec<_>>());
                println!("RD title={:?} author={:?} chapter_count={:?}",
                    cd.get("comic_title").or_else(|| cd.get("title")), cd.get("author"), cd.get("chapter_count"));
            }
            for (k, val) in data.as_object().map(|m| m.iter().map(|(k,v)|(k.clone(),v.clone())).collect::<Vec<_>>()).unwrap_or_default() {
                if let Some(arr) = val.as_array() {
                    println!("RD array {k} n={} item0={:?}", arr.len(),
                        arr.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                }
            }
        }
        let extra: Vec<(String,String)> = vec![
            ("query".into(), "漫画".into()),
            ("tab_type".into(), "3".into()),
            ("bookstore_tab".into(), "2".into()),
            ("count".into(), "20".into()),
            ("offset".into(), "0".into()),
            ("search_source".into(), "1".into()),
            ("clicked_content".into(), "search_history".into()),
            ("search_source_id".into(), "his###".into()),
            ("tab_name".into(), "store".into()),
            ("use_correct".into(), "true".into()),
            ("last_search_page_interval".into(), "0".into()),
            ("line_words_num".into(), "0".into()),
            ("is_first_enter_search".into(), "true".into()),
            ("passback".into(), "0".into()),
            ("from_rs".into(), "false".into()),
            ("user_is_login".into(), "0".into()),
            ("bookshelf_search_plan".into(), "4".into()),
            ("use_lynx".into(), "false".into()),
            ("last_consume_interval".into(), "0".into()),
            ("pad_column_cover".into(), "0".into()),
        ];
        if let Ok((st, v)) = signed_get_full(API_HOST, "/reading/bookapi/search/tab/v", &extra).await {
            let s = serde_json::to_string(&v).unwrap_or_default();
            println!("RS st={st} code={:?} len={} data_keys={:?} has_comic={}",
                v.get("code"), s.len(),
                v.get("data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()),
                s.contains("comic_id"));
            if let Some(data) = v.get("data") {
                for (k, val) in data.as_object().map(|m| m.iter().map(|(k,v)|(k.clone(),v.clone())).collect::<Vec<_>>()).unwrap_or_default() {
                    if let Some(arr) = val.as_array() {
                        println!("RS array {k} n={} item0_keys={:?}", arr.len(),
                            arr.first().and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>()));
                        if let Some(it0) = arr.first() { println!("RS item0={}", serde_json::to_string(it0).unwrap_or_default().chars().take(400).collect::<String>()); }
                    }
                }
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_chapter_exact() {
        let item = "7350117066260614185";
        let book = "7350116188430552126";
        let cases: Vec<(&str, Vec<(String,String)>)> = vec![
            ("/reading/reader/full/v", vec![("item_id".into(), item.into()), ("req_type".into(), "1".into())]),
            ("/reading/reader/multi_full_image/v", vec![("book_id".into(), book.into()), ("item_id_list".into(), item.into())]),
            ("/reading/api/novel/book/reader/content/v1", vec![("item_id".into(), item.into()), ("support_image".into(), "1".into())]),
        ];
        for (path, extra) in cases {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let flat: String = s.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
                    println!("CE {path} st={st} code={:?} len={} img={} head={}",
                        v.get("code"), s.len(), s.contains(".image") || s.contains("byteimg"),
                        flat.chars().take(260).collect::<String>());
                }
                Err(e) => println!("CE {path} ERR {e}"),
            }
        }
    }

    #[tokio::test]
    #[ignore]
    async fn live_comic_chapter_probe() {
        let item = "7350117066260614185";
        let book = "7350116188430552126";
        let cands: Vec<(&str, Vec<(String, String)>)> = vec![
            ("reader-full", vec![("item_id".into(), item.into())]),
            ("multi-full-image", vec![("book_id".into(), book.into())]),
            ("content-v1", vec![("item_id".into(), item.into())]),
            ("item-tail", vec![("item_id".into(), item.into()), ("book_id".into(), book.into())]),
        ];
        for (label, path, extra) in [
            ("reader-full", "/reader/full/v", cands[0].1.clone()),
            ("multi-full-image", "/reader/multi_full_image/v", cands[1].1.clone()),
            ("content-v1", "/api/novel/book/reader/content/v1", cands[2].1.clone()),
            ("item-tail", "/reader/comic/item_tail/recommend/v", cands[3].1.clone()),
        ] {
            match signed_get_full(API_HOST, path, &extra).await {
                Ok((st, v)) => {
                    let s = serde_json::to_string(&v).unwrap_or_default();
                    let flat: String = s.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
                    println!("CHP {label} st={st} code={:?} len={} img={} head={}",
                        v.get("code"), s.len(),
                        s.contains(".image") || s.contains("byteimg") || s.contains("pic"),
                        flat.chars().take(240).collect::<String>());
                }
                Err(e) => println!("CHP {label} ERR {e}"),
            }
        }
    }
}

#[cfg(test)]
mod comic_via_category {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_comic_via_category() {
        let cats = fetch_media_categories("drama").await.unwrap();
        let items = cats["items"].as_array().cloned().unwrap_or_default();
        let mut pick = items.iter().find(|c| c.get("name").and_then(|x| x.as_str()).map(|s| s.contains("漫画")).unwrap_or(false)).cloned();
        if pick.is_none() {
            println!("no 漫画 category; first names={:?}",
                items.iter().take(12).map(|c| c.get("name").cloned()).collect::<Vec<_>>());
            return;
        }
        let c = pick.take().unwrap();
        let cat_id = c.get("id").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
        println!("漫画 category id={} name={:?}", cat_id, c.get("name"));
        let dir = fetch_category_books(&cat_id, 0, 3).await.unwrap();
        let books = dir["books"].as_array().cloned().unwrap_or_default();
        println!("landing books n={}", books.len());
        let b0 = books.first().cloned().unwrap_or(serde_json::Value::Null);
        println!("b0: book_id={:?} media_id={:?} platform_book_id={:?} poster_id={:?} book_type={:?} extra={:?}",
            b0.get("book_id"), b0.get("media_id"), b0.get("platform_book_id"), b0.get("poster_id"), b0.get("book_type"),
            b0.get("extra").map(|e| serde_json::to_string(e).unwrap_or_default().chars().take(80).collect::<String>()));
        let cand = b0.get("platform_book_id").map(|x| x.to_string().trim_matches('"').to_string())
            .filter(|s| !s.is_empty() && s != "0")
            .or_else(|| b0.get("media_id").map(|x| x.to_string().trim_matches('"').to_string()).filter(|s| !s.is_empty() && s != "0"))
            .unwrap_or_default();
        println!("try comic_id={}", cand);
        if cand.is_empty() { return; }
        match signed_get_full(API_HOST, "/reading/bookapi/comic_tab/comic_detail/v", &[("comic_id".to_string(), cand.clone())]).await {
            Ok((st, dv)) => println!("detail status={} code={:?} msg={:?} data_keys={:?}", st, dv.get("code"), dv.get("message"),
                dv.get("data").and_then(|x| x.as_object()).map(|m| m.keys().cloned().collect::<Vec<_>>())),
            Err(e) => println!("detail ERR {}", e),
        }
    }
}
