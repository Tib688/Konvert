// Links sent by the browser extension: konvert://download?url=…&kind=video|audio
// Any website can try to open such an address, so only plain public web links get through,
// and nothing in it can choose a folder, a file name or an option.
use crate::media::RENDERER_READY;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

static WAITING: Lazy<Mutex<Option<Value>>> = Lazy::new(Default::default);
static LAST: Lazy<Mutex<Option<(String, Instant)>>> = Lazy::new(Default::default);

fn public_host(u: &url::Url) -> bool {
    match u.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_lowercase();
            d.contains('.') && ![".local", ".localhost", ".internal", ".home", ".lan", ".arpa"].iter().any(|s| d.ends_with(s))
        }
        Some(url::Host::Ipv4(ip)) => {
            let [a, b, ..] = ip.octets();
            !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast() || a == 0 || (a == 100 && (64..128).contains(&b)))
        }
        // No video site needs a bare IPv6 address
        Some(url::Host::Ipv6(_)) | None => false,
    }
}

/// The link to download, or None when the address is not a clean request
pub fn parse(s: &str) -> Option<Value> {
    if s.len() > 6000 {
        return None;
    }
    let u = url::Url::parse(s).ok()?;
    if u.scheme() != "konvert" {
        return None;
    }
    let get = |k: &str| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string());
    // A friend's QR code. Only shown: the person still has to say yes.
    if u.host_str() == Some("add") {
        let p = get("u")?;
        let fine = (3..=24).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'_');
        return fine.then(|| json!({ "friend": p }));
    }
    if u.host_str() != Some("download") {
        return None;
    }
    let link = url::Url::parse(get("url")?.trim()).ok()?;
    let clean = ["http", "https"].contains(&link.scheme()) && link.username().is_empty() && link.password().is_none() && public_host(&link) && link.as_str().len() <= 2000;
    let kind = get("kind").filter(|k| k == "video" || k == "audio").unwrap_or_default();
    clean.then(|| json!({ "url": link.as_str(), "kind": kind }))
}

pub fn open(s: &str) {
    let Some(ask) = parse(s) else { return };
    // The same link twice in a row (double click, page insisting): once is enough
    {
        let key = ask.to_string();
        let mut last = LAST.lock().unwrap();
        if last.as_ref().is_some_and(|(k, t)| *k == key && t.elapsed() < Duration::from_secs(3)) {
            return;
        }
        *last = Some((key, Instant::now()));
    }
    if *RENDERER_READY.lock().unwrap() {
        crate::core::emit("tray:download", ask);
        crate::shell::show_window();
    } else {
        *WAITING.lock().unwrap() = Some(ask);
    }
}

/// Konvert was closed when the link arrived: handed over once the interface is ready
pub fn ready() -> Value {
    WAITING.lock().unwrap().take().unwrap_or(Value::Null)
}

/// Single-file Windows version: no installer to declare konvert:// links, so it does it itself
#[cfg(all(windows, feature = "portable"))]
pub fn register(app: &tauri::AppHandle) {
    use tauri_plugin_deep_link::DeepLinkExt;
    if !app.deep_link().is_registered("konvert").unwrap_or(false) {
        let _ = app.deep_link().register("konvert");
    }
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn only_plain_web_links() {
        let ok = parse("konvert://download?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc%26t%3D3&kind=audio").unwrap();
        assert_eq!(ok["url"], "https://www.youtube.com/watch?v=abc&t=3");
        assert_eq!(ok["kind"], "audio");
        assert_eq!(parse("konvert://download/?url=https://example.com/a&kind=--exec").unwrap()["kind"], "");
        assert_eq!(parse("konvert://add?u=lea.b").unwrap()["friend"], "lea.b");
        for bad in [
            "konvert://add?u=<b>",
            "konvert://add",
            "konvert://download",
            "konvert://open?url=https://example.com",
            "https://example.com",
            "konvert://download?url=file:///etc/passwd",
            "konvert://download?url=--exec",
            "konvert://download?url=javascript:alert(1)",
            "konvert://download?url=http://localhost:8080/",
            "konvert://download?url=http://127.0.0.1/",
            "konvert://download?url=http://2130706433/",
            "konvert://download?url=http://192.168.1.1/admin",
            "konvert://download?url=http://[::1]/",
            "konvert://download?url=http://router.home/",
            "konvert://download?url=https://user:pass@example.com/",
        ] {
            assert!(parse(bad).is_none(), "{bad}");
        }
    }
}
