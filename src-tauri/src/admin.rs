// Admin keys: the owner signs them on their computer with owner-key.json, and each key only
// works for one Konvert (its id), until a date. No server needed.
// Also: the signed « Owner » badge, and version comparison.
use crate::util::{js_str, now_ms, read_json, write_safe};
use base64::Engine;
use ed25519_dalek::pkcs8::{DecodePrivateKey, DecodePublicKey, EncodePublicKey};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand::Rng;
use serde_json::{json, Value};
use std::path::Path;

const PUBLIC_KEY: &str = "MCowBQYDK2VwAyEAyQi44eB3b8CQFoeRF2h5QuweD04h9hSUawnUVgbOiq0=";
const BADGE_KEY: &str = "MCowBQYDK2VwAyEAdXByR7oGiE0JSHCGX1vLHWVFOtc5csg3ZBALtTtF/7U=";
const DAYS: [i64; 3] = [30, 90, 365];
const DAY: i64 = 24 * 3600 * 1000;
const ALPHABET: &str = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // without characters that look alike
const STD: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
const URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

fn verifying(der_b64: &str) -> Option<VerifyingKey> {
    VerifyingKey::from_public_key_der(&STD.decode(der_b64).ok()?).ok()
}
/// Node's base64url reader also accepts padding and the standard alphabet
fn b64url(s: &str) -> Option<Vec<u8>> {
    let t: String = s.trim_end_matches('=').chars().map(|c| match c { '+' => '-', '/' => '_', c => c }).collect();
    URL.decode(t).ok()
}

pub fn clean_id(v: &str) -> Option<String> {
    let s: String = v.to_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if s.len() == 12 && s.chars().all(|c| ALPHABET.contains(c)) {
        Some(format!("{}-{}-{}", &s[0..4], &s[4..8], &s[8..12]))
    } else {
        None
    }
}
fn message(id: &Value, exp: &Value) -> Vec<u8> {
    // Same bytes as JSON.stringify(['konvert-admin', id, exp])
    let exp_txt = match exp.as_f64() {
        Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
        _ => exp.to_string(),
    };
    format!("[\"konvert-admin\",{},{}]", serde_json::to_string(id).unwrap_or_default(), exp_txt).into_bytes()
}

/// Random id: says nothing about the computer or the person
pub fn device_id(dir: &Path) -> String {
    let file = dir.join("device.json");
    if let Some(id) = read_json(&file).and_then(|v| v["id"].as_str().and_then(clean_id)) {
        return id;
    }
    let chars: Vec<char> = ALPHABET.chars().collect();
    let mut rng = rand::thread_rng();
    let raw: String = (0..12).map(|_| chars[rng.gen_range(0..chars.len())]).collect();
    let id = clean_id(&raw).unwrap();
    let _ = write_safe(&file, json!({ "id": id }).to_string().as_bytes());
    id
}

pub fn owner_key(dir: &Path) -> Option<SigningKey> {
    let v = read_json(&dir.join("owner-key.json"))?;
    let key = SigningKey::from_pkcs8_der(&STD.decode(v["key"].as_str()?).ok()?).ok()?;
    let pub_der = key.verifying_key().to_public_key_der().ok()?;
    (STD.encode(pub_der.as_bytes()) == PUBLIC_KEY).then_some(key)
}

pub fn grant(dir: &Path, id: &str, days: i64) -> Result<Value, String> {
    let key = owner_key(dir).ok_or("La clé owner est absente de cet ordinateur")?;
    let id = clean_id(id).ok_or("Cet identifiant n’est pas valable. Il ressemble à ABCD-EFGH-JKMN.")?;
    let exp = now_ms() + if DAYS.contains(&days) { days } else { 90 } * DAY;
    let sig = URL.encode(key.sign(&message(&json!(id), &json!(exp))).to_bytes());
    let g = json!({ "id": id, "exp": exp, "sig": sig });
    let code = format!("KONVERT-{}", URL.encode(g.to_string()));
    Ok(json!({ "id": id, "exp": exp, "sig": sig, "code": code }))
}

pub fn check(code: &str, id: &str) -> Result<i64, String> {
    let bad = || "Cette clé admin n’est pas valable".to_string();
    let raw: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let raw = raw.strip_prefix("KONVERT-").unwrap_or(&raw);
    let g: Value = b64url(raw).and_then(|b| serde_json::from_slice(&b).ok()).ok_or_else(bad)?;
    let exp = g["exp"].as_f64().filter(|e| e.is_finite()).ok_or_else(bad)?;
    let sig = g["sig"].as_str().and_then(b64url).and_then(|b| Signature::from_slice(&b).ok()).ok_or_else(bad)?;
    let key = verifying(PUBLIC_KEY).ok_or_else(bad)?;
    key.verify(&message(&g["id"], &g["exp"]), &sig).map_err(|_| bad())?;
    if g["id"] != id {
        return Err("Cette clé a été faite pour un autre Konvert".into());
    }
    if (exp as i64) < now_ms() {
        return Err("Cette clé admin a expiré".into());
    }
    Ok(exp as i64)
}

pub fn activate(dir: &Path, code: &str) -> Result<Value, String> {
    let exp = check(code, &device_id(dir))?;
    let clean: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    write_safe(&dir.join("admin.json"), json!({ "code": clean }).to_string().as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!({ "exp": exp }))
}
/// Checked at each reading: an expired key gives nothing any more
pub fn current(dir: &Path) -> Option<i64> {
    let saved = read_json(&dir.join("admin.json"))?;
    check(&js_str(saved.get("code")), &device_id(dir)).ok()
}

pub fn list_admins(dir: &Path) -> Vec<Value> {
    read_json(&dir.join("admins.json")).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}
pub fn save_admins(dir: &Path, list: &[Value]) {
    let _ = write_safe(&dir.join("admins.json"), serde_json::to_string_pretty(list).unwrap_or_default().as_bytes());
}

/// GitHub's public counters, by version and by system
pub fn stats(releases: &Value) -> Value {
    let versions: Vec<Value> = releases
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["draft"] != true)
        .map(|r| {
            let (mut win, mut mac) = (0i64, 0i64);
            for a in r["assets"].as_array().into_iter().flatten() {
                let name = a["name"].as_str().unwrap_or("").to_lowercase();
                let n = a["download_count"].as_i64().unwrap_or(0);
                if name.ends_with(".exe") {
                    win += n;
                } else if name.ends_with(".dmg") {
                    mac += n;
                }
            }
            let date = r["published_at"].as_str().and_then(|d| chrono::DateTime::parse_from_rfc3339(d).ok()).map(|d| d.timestamp_millis()).unwrap_or(0);
            json!({ "version": r["tag_name"].as_str().unwrap_or("").trim_start_matches('v'), "date": date, "win": win, "mac": mac })
        })
        .collect();
    let sum = |k: &str| versions.iter().map(|v| v[k].as_i64().unwrap_or(0)).sum::<i64>();
    json!({ "versions": versions, "win": sum("win"), "mac": sum("mac"), "total": sum("win") + sum("mac") })
}

/* ---------- « Owner » badge: only shown if badge.json carries a valid signature ---------- */

pub fn read_badge(file: &Path) -> Option<&'static str> {
    let b = read_json(file)?;
    if b["role"] != "owner" {
        return None;
    }
    let sig = Signature::from_slice(&STD.decode(b["sig"].as_str()?).ok()?).ok()?;
    verifying(BADGE_KEY)?.verify(b"konvert-badge:owner", &sig).ok()?;
    Some("owner")
}

/* ---------- « 1.10.0 » is newer than « 1.9.2 » ---------- */

fn parts(v: &str) -> [i64; 3] {
    let v = v.trim_start_matches('v');
    let v = v.split('-').next().unwrap_or("");
    let mut out = [0; 3];
    for (i, p) in v.split('.').take(3).enumerate() {
        out[i] = crate::util::js_int(Some(&json!(p))).unwrap_or(0);
    }
    out
}
pub fn is_newer(candidate: &str, current: &str) -> bool {
    parts(candidate) > parts(current)
}
