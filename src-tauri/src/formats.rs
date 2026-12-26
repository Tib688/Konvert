// Format catalogue, exported from src/renderer/formats.js (build/formats-json.js)
use crate::util::{js_int, js_str};
use once_cell::sync::Lazy;
use serde_json::{Map, Value};

static CATALOGUE: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../formats.json")).expect("formats.json"));

pub fn get(fmt: &str) -> Option<&'static Value> {
    CATALOGUE.get(fmt)
}
pub fn kind(fmt: &str) -> Option<&'static str> {
    get(fmt).and_then(|f| f["kind"].as_str())
}
pub fn cv_only(fmt: &str) -> bool {
    get(fmt).map(|f| f["cvOnly"].as_bool().unwrap_or(false)).unwrap_or(false)
}

/// Keeps only known values: what comes from the interface or a backup is checked here
pub fn clean(fmt: &str, ctx: &str, given: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(f) = get(fmt) else { return out };
    for field in f["fields"].as_array().into_iter().flatten() {
        if let Some(on) = field["on"].as_str() {
            if on != ctx {
                continue;
            }
        }
        let id = field["id"].as_str().unwrap_or_default();
        let v = given.and_then(|g| g.get(id));
        let def = field["def"].clone();
        let value = match field["type"].as_str() {
            Some("switch") => match v {
                Some(Value::Bool(b)) => Value::Bool(*b),
                _ => def,
            },
            Some("number") => {
                if matches!(v, Some(Value::String(s)) if s.is_empty()) {
                    Value::String(String::new())
                } else {
                    let min = field["min"].as_i64().unwrap_or(0);
                    let max = field["max"].as_i64().unwrap_or(i64::MAX);
                    match js_int(v) {
                        Some(n) if n >= min => Value::String(n.min(max).to_string()),
                        _ => def,
                    }
                }
            }
            _ => {
                let sv = if v.is_none() { "undefined".to_string() } else { js_str(v) };
                let ok = field["options"].as_array().map(|o| o.iter().any(|x| x.as_str() == Some(sv.as_str()))).unwrap_or(false);
                if ok { Value::String(sv) } else { def }
            }
        };
        out.insert(id.to_string(), value);
    }
    out
}
