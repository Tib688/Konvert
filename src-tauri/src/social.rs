// Friends, beyond the list: their profile, friends of friends, blocking and messages.
// cards/{uid}: name, bio and picture, read by friends only
// circles/{uid}: my friends who agreed to be suggested, read by my friends (only when « meet » is on)
// discover/{uid}: pseudo and Konverto of someone who agreed to be suggested
// blocks/{me}_{other}: someone I no longer want to hear from
// chats/{a}_{b}: who has something to read; chats/…/messages/{id}: the messages
use super::*;
use std::collections::HashMap;

use base64::engine::general_purpose::STANDARD as B64;

const MAX_TEXT: usize = 1000;
const LOOKS_FOR: i64 = 5 * 60_000;
const LOOKS_NEAR: i64 = 45_000;

/// What was already sent for this account, so nothing is written twice
static SENT: Lazy<Mutex<HashMap<String, String>>> = Lazy::new(Default::default);
type Looks = HashMap<String, (i64, Option<Map<String, Value>>)>;
static LOOKS: Lazy<Mutex<Looks>> = Lazy::new(Default::default);
/// Friends' profiles, with the date of the version kept
static CARDS: Lazy<Mutex<HashMap<String, (String, Value)>>> = Lazy::new(Default::default);

/// « : » (Discord accounts) would be read as a command at the end of an address
pub(super) fn enc(p: &str) -> String {
    p.replace(':', "%3A")
}

/// A friend's Konverto, asked again every 5 minutes, or 45 seconds when it is on screen
pub(super) async fn look_cached(u: &str, tok: &str, near: bool) -> Option<Map<String, Value>> {
    if let Some((at, d)) = LOOKS.lock().unwrap().get(u) {
        if now_ms() - at < if near { LOOKS_NEAR } else { LOOKS_FOR } {
            return d.clone();
        }
    }
    let d = get_doc(&format!("looks/{u}"), Some(tok)).await.ok()?;
    LOOKS.lock().unwrap().insert(u.into(), (now_ms(), d.clone()));
    d
}

async fn send_once(path: &str, fields: Value, tok: &str) -> R<()> {
    let text = fields.to_string();
    if SENT.lock().unwrap().get(path) == Some(&text) {
        return Ok(());
    }
    commit(json!([{ "update": { "name": doc_path(path), "fields": fields } }]), tok).await?;
    SENT.lock().unwrap().insert(path.into(), text);
    Ok(())
}

/// My name, bio and picture, for my friends
pub(super) async fn publish_card(tok: &str) -> R<()> {
    let p = session_get("profile");
    let g = |k: &str| sv(js_str(p.get(k)));
    if js_str(p.get("pseudo")).is_empty() || !TRUE_PROFILE.load(std::sync::atomic::Ordering::Relaxed) {
        return Ok(());
    }
    send_once(&format!("cards/{}", uid()), json!({ "pseudo": g("pseudo"), "name": g("name"), "bio": g("bio"), "avatar": g("avatar") }), tok).await
}

/// A friend's profile
pub async fn friend_profile(other: &str) -> R<Value> {
    check_id(other)?;
    let tok = token().await?;
    let key = format!("{}/{other}", uid());
    // Its date first: the picture is heavy, and only downloaded again when the profile has changed
    let url = format!("{}/{}", store_url(), doc_path(&format!("cards/{other}")));
    let at = match call(reqwest::Method::GET, &format!("{url}?mask.fieldPaths=pseudo"), Body::None, Some(&tok)).await {
        Ok(d) => js_str(d.get("updateTime")),
        Err(e) if e.code == "404" || e.code == "NOT_FOUND" => String::new(),
        Err(e) => return Err(e),
    };
    if let Some((was, v)) = CARDS.lock().unwrap().get(&key) {
        if *was == at {
            return Ok(v.clone());
        }
    }
    let c = if at.is_empty() { Default::default() } else { get_doc(&format!("cards/{other}"), Some(&tok)).await?.unwrap_or_default() };
    let avatar = js_str(c.get("avatar"));
    let photo = if avatar.starts_with("data:image/") { avatar } else { String::new() };
    let v = json!({ "name": js_str(c.get("name")), "bio": js_str(c.get("bio")), "avatar": photo });
    CARDS.lock().unwrap().insert(key, (at, v.clone()));
    Ok(v)
}

/* ---------- Friends of friends ---------- */

async fn my_friends(me: &str, tok: &str) -> R<Vec<(String, String)>> {
    let (a, b) = tokio::join!(query("friends", "a", me, tok), query("friends", "b", me, tok));
    Ok(a?.into_iter().map(|(_, d)| (js_str(d.get("b")), js_str(d.get("pb")))).chain(b?.into_iter().map(|(_, d)| (js_str(d.get("a")), js_str(d.get("pa"))))).collect())
}
fn circle_of(d: &Map<String, Value>) -> Vec<(String, String)> {
    serde_json::from_str::<Vec<(String, String)>>(&js_str(d.get("list"))).unwrap_or_default().into_iter().filter(|(u, p)| ID.is_match(u) && PSEUDO.is_match(p)).take(100).collect()
}
/// People known by several friends first, never someone already known
fn rank(circles: &[(String, Vec<(String, String)>)], known: &[String]) -> Vec<(String, String, Vec<String>)> {
    let mut found: Vec<(String, String, Vec<String>)> = vec![];
    for (friend, list) in circles {
        for (u, p) in list {
            if known.contains(u) {
                continue;
            }
            match found.iter_mut().find(|f| &f.0 == u) {
                Some(f) if !f.2.contains(friend) => f.2.push(friend.clone()),
                Some(_) => {}
                None => found.push((u.clone(), p.clone(), vec![friend.clone()])),
            }
        }
    }
    found.sort_by(|x, y| y.2.len().cmp(&x.2.len()).then(x.1.cmp(&y.1)));
    found.truncate(12);
    found
}

/// Turns suggestions on or off for me. Off: nothing about me is left for others to find.
pub async fn meet(on: bool) -> R<String> {
    need_pseudo()?;
    let tok = token().await?;
    let me = uid();
    if on {
        publish_circle(&me, &my_friends(&me, &tok).await?, &tok).await?;
        return Ok(me);
    }
    commit(json!([{ "delete": doc_path(&format!("circles/{me}")) }, { "delete": doc_path(&format!("discover/{me}")) }]), &tok).await?;
    let mut s = SENT.lock().unwrap();
    s.remove(&format!("circles/{me}"));
    s.remove(&format!("discover/{me}"));
    Ok(String::new())
}
async fn publish_circle(me: &str, friends: &[(String, String)], tok: &str) -> R<()> {
    let look = get_doc(&format!("looks/{me}"), Some(tok)).await?.unwrap_or_default();
    let mine = look_of(&look);
    send_once(&format!("discover/{me}"), json!({ "pseudo": sv(need_pseudo()?), "look": sv(mine["look"].to_string()), "level": sv(mine["level"].to_string()) }), tok).await?;
    // Only the friends who agreed to be suggested too
    let ok = futures_util::future::join_all(friends.iter().take(100).map(|(u, _)| async move { get_doc(&format!("discover/{u}"), Some(tok)).await.ok().flatten().is_some() })).await;
    let mut list: Vec<&(String, String)> = friends.iter().take(100).zip(ok).filter(|(_, ok)| *ok).map(|(f, _)| f).collect();
    list.sort();
    send_once(&format!("circles/{me}"), json!({ "list": sv(json!(list).to_string()) }), tok).await
}
/// Suggestions, and the people I blocked
/// `agreed`: the account that turned suggestions on, on this device
pub async fn people(agreed: &str) -> R<Value> {
    let tok = token().await?;
    let me = uid();
    let blocked = query("blocks", "from", &me, &tok).await?;
    let blocked_ids: Vec<String> = blocked.iter().map(|(_, d)| js_str(d.get("to"))).collect();
    let blocked: Vec<Value> = blocked.iter().map(|(_, d)| json!({ "uid": js_str(d.get("to")), "pseudo": js_str(d.get("pseudo")) })).collect();
    if agreed != me {
        return Ok(json!({ "on": false, "suggestions": [], "blocked": blocked }));
    }
    let friends = my_friends(&me, &tok).await?;
    publish_circle(&me, &friends, &tok).await?;
    let (inc, out) = tokio::join!(query("requests", "to", &me, &tok), query("requests", "from", &me, &tok));
    let mut known = blocked_ids;
    known.push(me);
    known.extend(friends.iter().map(|f| f.0.clone()));
    known.extend(inc?.iter().map(|(_, d)| js_str(d.get("from"))));
    known.extend(out?.iter().map(|(_, d)| js_str(d.get("to"))));
    let t = &tok;
    let circles: Vec<(String, Vec<(String, String)>)> = futures_util::future::join_all(friends.iter().take(40).map(|(u, p)| async move {
        (p.clone(), get_doc(&format!("circles/{u}"), Some(t)).await.ok().flatten().map(|d| circle_of(&d)).unwrap_or_default())
    }))
    .await;
    let found = rank(&circles, &known);
    let docs = futures_util::future::join_all(found.iter().map(|(u, _, _)| get_doc_owned(format!("discover/{u}"), tok.clone()))).await;
    let list: Vec<Value> = found
        .into_iter()
        .zip(docs)
        .filter_map(|((u, _, via), d)| {
            let d = d.ok().flatten()?; // changed their mind: no longer suggested
            let pseudo = js_str(d.get("pseudo"));
            PSEUDO.is_match(&pseudo).then(|| {
                let mut v = look_of(&d);
                v["uid"] = json!(u);
                v["pseudo"] = json!(pseudo);
                v["via"] = json!(via);
                v
            })
        })
        .collect();
    Ok(json!({ "on": true, "suggestions": list, "blocked": blocked }))
}

/* ---------- Blocking ---------- */

pub async fn block(other: &str, pseudo: &str) -> R<()> {
    check_id(other)?;
    let tok = token().await?;
    let me = uid();
    commit(
        json!([
            { "update": { "name": doc_path(&format!("blocks/{me}_{other}")), "fields": { "from": sv(&me), "to": sv(other), "pseudo": sv(cut(&clean_pseudo(pseudo), 24)) } } },
            { "delete": doc_path(&format!("friends/{}", pair(&me, other))) },
            { "delete": doc_path(&format!("requests/{other}_{me}")) },
            { "delete": doc_path(&format!("requests/{me}_{other}")) },
        ]),
        &tok,
    )
    .await?;
    Ok(())
}
pub async fn unblock(other: &str) -> R<()> {
    check_id(other)?;
    let tok = token().await?;
    commit(json!([{ "delete": doc_path(&format!("blocks/{}_{other}", uid())) }]), &tok).await?;
    Ok(())
}

/* ---------- Messages ---------- */

fn chat(other: &str) -> String {
    format!("chats/{}", pair(&uid(), other))
}
/// Where a conversation lives: a friend, or a group (its id starts with « g- »)
fn room(other: &str) -> String {
    if groups::is(other) { format!("groups/{other}") } else { chat(other) }
}
fn message(id: &str, d: &Map<String, Value>, me: &str) -> Value {
    json!({ "id": id, "from": js_str(d.get("from")), "by": js_str(d.get("by")), "mine": js_str(d.get("from")) == me, "text": js_str(d.get("text")), "at": js_str(d.get("at")), "file": attached(&js_str(d.get("file"))), "more": more_of(&js_str(d.get("more"))), "edited": d.contains_key("edited") })
}
/// What is attached to a message, checked: it was written by someone else
pub(super) fn attached(text: &str) -> Value {
    let Ok(f) = serde_json::from_str::<Value>(text) else { return Value::Null };
    let n = |k: &str| f[k].as_u64().unwrap_or(0);
    let parts = n("p");
    if parts == 0 || parts > MAX_PARTS || n("s") > MAX_FILE as u64 {
        return Value::Null;
    }
    json!({ "name": cut(f["n"].as_str().unwrap_or("Fichier"), 200), "size": n("s"), "image": f["k"] == "image", "voice": f["k"] == "voice", "parts": parts, "w": n("w").min(10000), "h": n("h").min(10000), "d": n("d").min(MAX_VOICE), "l": levels(&f["l"]) })
}
/// What a message carries besides its text, checked: the message it answers, a poll,
/// one of Konverto's emotes, a game, or an invitation to watch a video together
pub(super) fn more_of(text: &str) -> Value {
    let Ok(m) = serde_json::from_str::<Value>(text) else { return Value::Null };
    let st = |v: &Value, n: usize| cut(v.as_str().unwrap_or("").trim(), n);
    let mut out = Map::new();
    let re = &m["re"];
    if ID.is_match(re["i"].as_str().unwrap_or("")) {
        out.insert("re".into(), json!({ "i": re["i"], "u": st(&re["u"], 128), "t": st(&re["t"], 120) }));
    }
    let poll = &m["poll"];
    let choices: Vec<String> = poll["o"].as_array().into_iter().flatten().map(|o| st(o, 60)).filter(|o| !o.is_empty()).take(MAX_CHOICES).collect();
    let q = st(&poll["q"], 140);
    if !q.is_empty() && choices.len() > 1 {
        out.insert("poll".into(), json!({ "q": q, "o": choices }));
    }
    let emote = st(&m["emote"]["e"], 16);
    if !emote.is_empty() && emote.chars().all(|c| c.is_ascii_lowercase()) {
        let look: Map<String, Value> = m["emote"]["l"].as_object().into_iter().flatten().filter(|(k, v)| k.len() <= 12 && v.as_str().is_some_and(|x| x.len() <= 40)).take(12).map(|(k, v)| (k.clone(), v.clone())).collect();
        out.insert("emote".into(), json!({ "e": emote, "l": look }));
    }
    // Who is mentioned: { account: the pseudo as it is written in the text }
    let at: Map<String, Value> = m["at"].as_object().into_iter().flatten().filter(|(u, p)| check_id(u).is_ok() && PSEUDO.is_match(p.as_str().unwrap_or(""))).take(10).map(|(u, p)| (u.clone(), p.clone())).collect();
    if !at.is_empty() {
        out.insert("at".into(), Value::Object(at));
    }
    let party = &m["party"];
    if let (false, Some(d)) = (st(&party["n"], 60).is_empty(), party["d"].as_i64().filter(|d| *d > 0)) {
        out.insert("party".into(), json!({ "n": st(&party["n"], 60), "d": d }));
    }
    let w = &m["watch"];
    if !st(&w["n"], 200).is_empty() {
        out.insert("watch".into(), json!({ "n": st(&w["n"], 200), "s": w["s"].as_u64().unwrap_or(0) }));
    }
    let game = &m["game"];
    if GAMES.contains(&game["g"].as_str().unwrap_or("")) && !st(&game["v"], 128).is_empty() {
        out.insert("game".into(), json!({ "g": game["g"], "v": st(&game["v"], 128) }));
    }
    if out.is_empty() { Value::Null } else { Value::Object(out) }
}
const MAX_CHOICES: usize = 6;
/// Tic-tac-toe, four in a row, rock paper scissors
const GAMES: [&str; 3] = ["ttt", "c4", "rps"];
/// The shape of a voice message: one digit per bar
fn levels(v: &Value) -> String {
    v.as_str().unwrap_or("").chars().filter(char::is_ascii_digit).take(40).collect()
}
/// Friends who wrote something not read yet
pub(super) async fn unread(me: &str, tok: &str) -> Vec<String> {
    let list = query("chats", "unreadFor", me, tok).await.unwrap_or_default();
    list.iter().map(|(_, d)| if js_str(d.get("a")) == me { js_str(d.get("b")) } else { js_str(d.get("a")) }).collect()
}
/// The last messages, or only those after `after` (the exact time of the last one known),
/// and everybody's reactions when they changed since `mark`.
/// Read through the list address: the query one refuses Discord accounts, whose id has a « : ».
pub async fn chat_list(other: &str, after: &str, mark: &str, fixed: &str) -> R<Value> {
    check_id(other)?;
    let tok = token().await?;
    let me = uid();
    let known = chrono::DateTime::parse_from_rfc3339(after).ok();
    let info = get_doc(&enc(&room(other)), Some(&tok)).await?;
    if groups::is(other) && info.is_none() {
        return Err(fail("Ce groupe n’existe plus", "GONE"));
    }
    let info = info.unwrap_or_default();
    let waiting = js_str(info.get("unreadFor")) == me || groups::has(info.get("unread"), &me);
    let now = js_str(info.get("mark"));
    let marks = if known.is_none() || now != mark { marks(other, &tok).await } else { Value::Null };
    // A message was corrected: the last ones are read again, and replace those already shown
    let again = known.is_some() && js_str(info.get("fixed")) != fixed;
    let answer = |list: Vec<Value>| {
        let mut r = room_view(&info);
        r["list"] = json!(list);
        r["mark"] = json!(now);
        r["marks"] = marks.clone();
        r["again"] = json!(again);
        r
    };
    if waiting {
        // Marked as read before reading: a message that comes in meanwhile is flagged again
        mark_read(other, &tok).await?;
    } else if known.is_some() && !again {
        return Ok(answer(vec![]));
    }
    let url = format!("{}/{}/messages?pageSize={}&orderBy=at%20desc", root(), enc(&room(other)), if known.is_some() && !again { 20 } else { 60 });
    let r = call(reqwest::Method::GET, &url, Body::None, Some(&tok)).await?;
    let mut list: Vec<Value> = r["documents"].as_array().into_iter().flatten().filter_map(|d| Some(message(d["name"].as_str()?.rsplit('/').next()?, &from_fields(&d["fields"]), &me))).collect();
    if let Some(k) = known.filter(|_| !again) {
        list.retain(|m| chrono::DateTime::parse_from_rfc3339(m["at"].as_str().unwrap_or("")).map(|t| t > k).unwrap_or(false));
    }
    list.reverse();
    Ok(answer(list))
}

/// Everything around the messages: who read up to when, who is writing, the video or the music shared,
/// the pinned messages, and the house of a group. The interface checks the texts written by others.
fn room_view(info: &Map<String, Value>) -> Value {
    let dates = |k: &str| info.get(k).filter(|v| v.is_object()).cloned().unwrap_or(json!({}));
    let text = |k: &str| js_str(info.get(k));
    let live = if shy() { json!({}) } else { json!({ "seen": dates("seen"), "typing": dates("typing") }) };
    json!({
        "live": live,
        "watch": { "what": watch_of(&text("watch")), "at": text("watchAt"), "here": dates("here") },
        "tune": { "text": text("tune"), "at": text("tuneAt"), "ears": dates("ears") },
        "fixed": text("fixed"), "pins": text("pins"),
        "home": text("home"), "talk": text("talk").parse::<u64>().unwrap_or(0), "looks": dates("looks"),
    })
}
/// The same without reading any message: the music goes on when the chat is closed
pub async fn chat_peek(other: &str) -> R<Value> {
    check_id(other)?;
    let tok = token().await?;
    match get_doc(&enc(&room(other)), Some(&tok)).await {
        Ok(Some(info)) => Ok(room_view(&info)),
        // Out of the group, or not friends any more
        Ok(None) => Ok(json!({ "gone": true })),
        Err(e) if e.code == "PERMISSION_DENIED" || e.code == "403" => Ok(json!({ "gone": true })),
        Err(e) => Err(e),
    }
}
/// Writes a shared text only if it still is `was`: two people changing it at once never erase each other.
/// Otherwise gives back what it is now, and the interface starts again from there.
pub async fn chat_swap(other: &str, field: &str, was: &str, text: &str) -> R<Value> {
    check_id(other)?;
    if !["pins", "tune"].contains(&field) && !(field == "home" && groups::is(other)) {
        return Err(fail("Champ inconnu", "BAD_FIELD"));
    }
    let tok = token().await?;
    let url = format!("{}/{}", root(), enc(&room(other)));
    for _ in 0..5 {
        let d = call(reqwest::Method::GET, &url, Body::None, Some(&tok)).await?;
        let now = js_str(from_fields(&d["fields"]).get(field));
        if now != was {
            return Ok(json!({ "text": now }));
        }
        let up = if field == "tune" { vec![json!({ "fieldPath": "tuneAt", "setToServerValue": "REQUEST_TIME" }), stamp("ears")] } else { vec![] };
        let w = json!([{ "update": { "name": doc_path(&room(other)), "fields": { field: sv(text) } }, "updateMask": { "fieldPaths": [field] }, "updateTransforms": up, "currentDocument": { "updateTime": d["updateTime"] } }]);
        match commit(w, &tok).await {
            // Someone typed or read at the same time: only the text matters
            Err(e) if ["FAILED_PRECONDITION", "ABORTED"].contains(&e.code.as_str()) => continue,
            Err(e) => return Err(e),
            Ok(r) => return Ok(json!({ "ok": true, "now": js_str(r.get("commitTime")), "at": js_str(r["writeResults"][0]["transformResults"][0].get("timestampValue")) })),
        }
    }
    Err(fail("La discussion vient de changer, réessaie", "BUSY"))
}
/// Corrects one of my messages; the open chats read it again
pub async fn chat_edit(other: &str, id: &str, text: &str) -> R<Value> {
    check_id(other)?;
    check_id(id)?;
    let t = cut(text.trim(), MAX_TEXT);
    if t.is_empty() {
        return Err(fail("Écris un message", "EMPTY"));
    }
    let tok = token().await?;
    let now = |f: &str| json!([{ "fieldPath": f, "setToServerValue": "REQUEST_TIME" }]);
    commit(
        json!([
            { "update": { "name": doc_path(&format!("{}/messages/{id}", room(other))), "fields": { "text": sv(&t) } }, "updateMask": { "fieldPaths": ["text"] }, "updateTransforms": now("edited"), "currentDocument": { "exists": true } },
            { "update": { "name": doc_path(&room(other)), "fields": {} }, "updateMask": {}, "updateTransforms": now("fixed"), "currentDocument": { "exists": true } },
        ]),
        &tok,
    )
    .await?;
    Ok(json!({ "text": t }))
}

/* ---------- Seen, writing, watching together ---------- */
// Kept in the document of the conversation, which every open chat already reads:
// seen/typing/here: { person: when }, dated by the server; watch: the video and where it is.

/// The person chose not to say (and so not to see) who has read and who is writing
pub(super) fn shy() -> bool {
    crate::core::setting("chatSeen") == false
}
pub(super) fn stamp(what: &str) -> Value {
    json!({ "fieldPath": format!("{what}.`{}`", uid()), "setToServerValue": "REQUEST_TIME" })
}
/// `what`: typing, here (watching) or ears (listening). Gives back the time of the server, to play in step.
pub async fn chat_alive(other: &str, what: &str) -> R<Value> {
    check_id(other)?;
    if !["typing", "here", "ears"].contains(&what) || (what == "typing" && shy()) {
        return Ok(Value::Null);
    }
    let tok = token().await?;
    let r = commit(json!([{ "update": { "name": doc_path(&room(other)), "fields": {} }, "updateMask": {}, "updateTransforms": [stamp(what)], "currentDocument": { "exists": true } }]), &tok).await?;
    Ok(json!({ "now": js_str(r.get("commitTime")) }))
}
fn watch_of(text: &str) -> Value {
    let Ok(w) = serde_json::from_str::<Value>(text) else { return Value::Null };
    let n = |k: &str| w[k].as_f64().unwrap_or(0.0).clamp(0.0, 360_000.0);
    let name = cut(w["n"].as_str().unwrap_or("").trim(), 200);
    if name.is_empty() {
        return Value::Null;
    }
    json!({ "n": name, "s": w["s"].as_u64().unwrap_or(0), "d": n("d"), "play": w["play"] == true, "pos": n("pos"), "by": cut(w["by"].as_str().unwrap_or(""), 128) })
}
/// Starts, pauses or moves the video for everybody; nothing to stop watching
pub async fn chat_watch(other: &str, what: &Value) -> R<Value> {
    check_id(other)?;
    let tok = token().await?;
    let mut w = watch_of(&what.to_string());
    if !w.is_null() {
        w["by"] = json!(uid());
    }
    let text = if w.is_null() { String::new() } else { w.to_string() };
    let r = commit(
        json!([{ "update": { "name": doc_path(&room(other)), "fields": { "watch": sv(text) } }, "updateMask": { "fieldPaths": ["watch"] }, "updateTransforms": [{ "fieldPath": "watchAt", "setToServerValue": "REQUEST_TIME" }, stamp("here")], "currentDocument": { "exists": true } }]),
        &tok,
    )
    .await?;
    Ok(json!({ "now": js_str(r.get("commitTime")), "at": js_str(r["writeResults"][0]["transformResults"][0].get("timestampValue")) }))
}

/* Reactions: {chat}/marks/{uid} holds one person's, as a list of [message, reaction] */
const REACTIONS: [&str; 6] = ["love", "haha", "wow", "cool", "party", "sad"];
/// The answer to a poll is kept like a reaction: « v0 » is its first choice
const VOTES: [&str; MAX_CHOICES] = ["v0", "v1", "v2", "v3", "v4", "v5"];
fn known(r: &str) -> bool {
    REACTIONS.contains(&r) || VOTES.contains(&r) || moves(r)
}
/// My moves in a game, one digit each: « g04 ». The game is played again from both players' moves.
fn moves(r: &str) -> bool {
    r.len() <= 30 && r.strip_prefix('g').is_some_and(|m| m.bytes().all(|b| b.is_ascii_digit()))
}
const MAX_MARKS: usize = 60;
fn marks_of(d: &Map<String, Value>) -> Vec<(String, String)> {
    let l: Vec<(String, String)> = serde_json::from_str(&js_str(d.get("list"))).unwrap_or_default();
    l.into_iter().filter(|(m, r)| ID.is_match(m) && known(r)).take(MAX_MARKS).collect()
}
/// { person: { message: reaction } }
async fn marks(other: &str, tok: &str) -> Value {
    let url = format!("{}/{}/marks?pageSize=30", root(), enc(&room(other)));
    let Ok(r) = call(reqwest::Method::GET, &url, Body::None, Some(tok)).await else { return Value::Null };
    let mut out = Map::new();
    for d in r["documents"].as_array().into_iter().flatten() {
        let Some(who) = d["name"].as_str().and_then(|n| n.rsplit('/').next()) else { continue };
        out.insert(who.into(), Value::Object(marks_of(&from_fields(&d["fields"])).into_iter().map(|(m, r)| (m, json!(r))).collect()));
    }
    Value::Object(out)
}
/// `what`: one of the reactions, or nothing to take it back
pub async fn chat_react(other: &str, id: &str, what: &str) -> R<()> {
    check_id(other)?;
    check_id(id)?;
    if !what.is_empty() && !known(what) {
        return Err(fail("Réaction inconnue", "BAD_MARK"));
    }
    let tok = token().await?;
    let path = format!("{}/marks/{}", room(other), uid());
    let mut l = get_doc(&enc(&path), Some(&tok)).await?.map(|d| marks_of(&d)).unwrap_or_default();
    l.retain(|(m, _)| m != id);
    if !what.is_empty() {
        l.push((id.into(), what.into()));
    }
    let old = l.len().saturating_sub(MAX_MARKS);
    l.drain(..old);
    commit(
        json!([
            { "update": { "name": doc_path(&path), "fields": { "list": sv(json!(l).to_string()) } } },
            // The others see that something changed
            { "update": { "name": doc_path(&room(other)), "fields": {} }, "updateMask": {}, "updateTransforms": [{ "fieldPath": "mark", "setToServerValue": "REQUEST_TIME" }], "currentDocument": { "exists": true } },
        ]),
        &tok,
    )
    .await?;
    // The other player has something to see
    if moves(what) && !groups::is(other) {
        commit(json!([chat_doc(other, other)]), &tok).await?;
    }
    Ok(())
}
fn chat_doc(other: &str, unread_for: &str) -> Value {
    let me = uid();
    let (a, b) = if me.as_str() < other { (me.as_str(), other) } else { (other, me.as_str()) };
    json!({ "update": { "name": doc_path(&chat(other)), "fields": { "a": sv(a), "b": sv(b), "unreadFor": sv(unread_for) } }, "updateMask": { "fieldPaths": ["a", "b", "unreadFor"] } })
}
/// `more`: see more_of
pub async fn chat_send(other: &str, text: &str, more: &Value) -> R<Value> {
    check_id(other)?;
    let t = cut(text.trim(), MAX_TEXT);
    if t.is_empty() {
        return Err(fail("Écris un message", "EMPTY"));
    }
    let mut fields = json!({ "from": sv(uid()), "text": sv(&t) });
    let more = more_of(&more.to_string());
    if !more.is_null() {
        fields["more"] = sv(more.to_string());
    }
    let mut r = write_message(other, &uuid::Uuid::new_v4().simple().to_string(), fields).await?;
    r["more"] = more;
    Ok(r)
}
async fn write_message(other: &str, id: &str, fields: Value) -> R<Value> {
    if groups::is(other) {
        return groups::write(other, id, fields).await;
    }
    let tok = token().await?;
    let r = commit(
        json!([
            { "update": { "name": doc_path(&format!("{}/messages/{id}", chat(other))), "fields": fields }, "currentDocument": { "exists": false }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] },
            chat_doc(other, other),
        ]),
        &tok,
    )
    .await
    .map_err(|e| if e.code == "PERMISSION_DENIED" { fail("Vous n’êtes plus amis : ton message n’est pas parti", "NOT_FRIENDS") } else { e })?;
    ring(json!({ "kind": "message", "to": other }));
    Ok(json!({ "id": id, "at": js_str(r["writeResults"][0]["transformResults"][0].get("timestampValue")) }))
}

/// Asks the server to notify the iPhone of a friend (or mine). Nothing waits for it.
pub(super) fn ring(mut what: Value) {
    if crate::util::dev_env("KONVERT_STORE_URL").is_some() {
        return; // tests
    }
    tokio::spawn(async move {
        if let Ok(tok) = token().await {
            what["idToken"] = json!(tok);
            let _ = post(&format!("{}/api/push", CONFIG.auth_server), &what, None).await;
        }
    });
}

/* ---------- Pictures and small files in a chat ---------- */
// The message says what is attached; the bytes are in parts/{message}-{0, 1, …}, readable by the
// two friends. The server deletes them later. Bigger files go straight from one device to the other.

pub const MAX_FILE: usize = 10_000_000;
const PART: usize = 600_000;
const MAX_PARTS: u64 = 17;

fn part_path(id: &str, i: u64) -> String {
    format!("parts/{id}-{i}")
}
async fn drop_parts(id: &str, n: u64, tok: &str) {
    let writes: Vec<Value> = (0..n).map(|i| json!({ "delete": doc_path(&part_path(id, i)) })).collect();
    let _ = commit(json!(writes), tok).await;
}
const MAX_VOICE: u64 = 180;
/// What the microphone recorded, as a small file every device can play
async fn voice(raw: &[u8]) -> R<Vec<u8>> {
    let t = std::env::temp_dir().join(format!("konvert-voice-{}", uuid::Uuid::new_v4().simple()));
    let out = t.with_extension("m4a");
    let bad = || fail("Ce message vocal n’a pas pu être préparé", "BAD_VOICE");
    std::fs::write(&t, raw).map_err(|_| bad())?;
    let max = MAX_VOICE.to_string();
    let run = crate::tools::command(&crate::tools::ffmpeg())
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(&t)
        .args(["-vn", "-map_metadata", "-1", "-t", &max, "-ac", "1", "-ar", "44100", "-c:a", "aac", "-b:a", "56k", "-movflags", "+faststart"])
        .arg(&out)
        .output();
    let ok = matches!(tokio::time::timeout(std::time::Duration::from_secs(60), run).await, Ok(Ok(o)) if o.status.success());
    let bytes = std::fs::read(&out);
    let _ = std::fs::remove_file(&t);
    let _ = std::fs::remove_file(&out);
    bytes.ok().filter(|b| ok && !b.is_empty()).ok_or_else(bad)
}
/// `f`: { name, image, w, h } or { name, voice, d, l }, and either `data` (base64, a picture made smaller) or `path` (a file the person picked)
pub async fn chat_file(other: &str, f: &Value) -> R<Value> {
    check_id(other)?;
    let bytes = match f["data"].as_str() {
        Some(d) => B64.decode(d).map_err(|_| fail("Le fichier n’a pas pu être lu", "BAD_DATA"))?,
        None => {
            let p = std::path::PathBuf::from(f["path"].as_str().unwrap_or_default());
            if !crate::transfer::sendable(&p) || std::fs::metadata(&p).map(|m| m.len() > MAX_FILE as u64).unwrap_or(true) {
                return Err(fail("Le fichier n’a pas pu être lu", "BAD_FILE"));
            }
            std::fs::read(&p).map_err(|_| fail("Le fichier n’a pas pu être lu", "BAD_FILE"))?
        }
    };
    if bytes.is_empty() || bytes.len() > MAX_FILE {
        return Err(fail("Le fichier est vide ou trop gros", "SIZE"));
    }
    let image = f["image"] == true;
    let spoken = f["voice"] == true;
    let bytes = if spoken { voice(&bytes).await? } else { bytes };
    let name = cut(f["name"].as_str().unwrap_or("Fichier"), 120);
    let id = uuid::Uuid::new_v4().simple().to_string();
    let until = (chrono::Utc::now() + chrono::Duration::days(if image || spoken { 30 } else { 7 })).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let n = bytes.len().div_ceil(PART) as u64;
    let me = uid();
    for (i, part) in bytes.chunks(PART).enumerate() {
        let tok = token().await?;
        let w = json!({ "writes": [{ "update": { "name": doc_path(&part_path(&id, i as u64)), "fields": { "chat": sv(if groups::is(other) { other.to_string() } else { pair(&me, other) }), "from": sv(&me), "data": { "bytesValue": B64.encode(part) }, "until": { "timestampValue": until } } }, "currentDocument": { "exists": false } }] });
        if let Err(e) = call_for(90, reqwest::Method::POST, &format!("{}:commit", root()), Body::Json(&w), Some(&tok)).await {
            drop_parts(&id, i as u64, &tok).await;
            return Err(if e.code == "PERMISSION_DENIED" { fail("Vous n’êtes plus amis : ton message n’est pas parti", "NOT_FRIENDS") } else { e });
        }
    }
    let mut what = json!({ "n": name, "s": bytes.len(), "k": if image { "image" } else if spoken { "voice" } else { "file" }, "p": n, "w": f["w"].as_u64().unwrap_or(0), "h": f["h"].as_u64().unwrap_or(0) });
    if spoken {
        what["d"] = json!(f["d"].as_f64().unwrap_or(1.0).round().clamp(1.0, MAX_VOICE as f64) as u64);
        what["l"] = json!(levels(&f["l"]));
    }
    // The text is for older versions of Konvert, which only know messages
    match write_message(other, &id, json!({ "from": sv(&me), "text": sv(if spoken { "🎤 Message vocal".to_string() } else { format!("📎 {name}") }), "file": sv(what.to_string()) })).await {
        Ok(mut r) => {
            r["file"] = attached(&what.to_string());
            Ok(r)
        }
        Err(e) => {
            drop_parts(&id, n, &token().await?).await;
            Err(e)
        }
    }
}
/// The bytes attached to a message. `save`: into the downloads folder, otherwise to be shown.
pub async fn chat_get(id: &str, name: &str, size: u64, parts: u64, save: bool) -> R<Value> {
    check_id(id)?;
    if parts == 0 || parts > MAX_PARTS || size > MAX_FILE as u64 {
        return Err(fail("Ce fichier n’est plus disponible", "GONE"));
    }
    let mut all = Vec::with_capacity(size as usize);
    for i in 0..parts {
        let tok = token().await?;
        let d = call_for(90, reqwest::Method::GET, &format!("{}/{}", root(), part_path(id, i)), Body::None, Some(&tok)).await;
        let d = d.map_err(|e| if e.code == "404" || e.code == "NOT_FOUND" { fail("Ce fichier n’est plus disponible", "GONE") } else { e })?;
        all.extend(B64.decode(d["fields"]["data"]["bytesValue"].as_str().unwrap_or_default()).unwrap_or_default());
        if all.len() as u64 > size {
            break;
        }
    }
    if all.len() as u64 != size {
        return Err(fail("Le fichier est arrivé incomplet", "SIZE"));
    }
    if !save {
        return Ok(json!({ "data": B64.encode(&all) }));
    }
    let b = crate::transfer::begin(id, name, size, false);
    if b.get("error").is_some() {
        return Ok(b);
    }
    let ok = crate::transfer::push(id, &all).is_ok();
    Ok(crate::transfer::end(id, ok))
}
async fn mark_read(other: &str, tok: &str) -> R<()> {
    if groups::is(other) {
        return groups::mark_read(other, tok).await;
    }
    let mut w = chat_doc(other, "");
    if !shy() {
        w["updateTransforms"] = json!([stamp("seen")]);
    }
    commit(json!([w]), tok).await?;
    Ok(())
}
/// `parts`: how many pieces are attached to it
pub async fn chat_delete(other: &str, id: &str, parts: u64) -> R<()> {
    check_id(other)?;
    check_id(id)?;
    let tok = token().await?;
    if parts > 0 {
        drop_parts(id, parts.min(MAX_PARTS), &tok).await;
    }
    commit(json!([{ "delete": doc_path(&format!("{}/messages/{id}", room(other))) }]), &tok).await?;
    Ok(())
}

/* ---------- My iPhone ---------- */
// The web app on the phone leaves links in remote/{id}; this computer downloads them,
// then the file goes straight to the phone (the direct connection is agreed on in the same document).

/// Short code to type on the phone, good for 10 minutes and one use
pub async fn phone_code() -> R<Value> {
    need_pseudo()?;
    let tok = token().await?;
    let r = post(&format!("{}/api/link", CONFIG.auth_server), &json!({ "idToken": tok }), None).await?;
    Ok(json!({ "code": js_str(r.get("code")), "uid": uid() }))
}
fn remote_view(id: &str, d: &Map<String, Value>) -> Value {
    let mut v = json!({ "id": id });
    for k in ["url", "format", "state", "offer", "kind", "opts", "name", "size"] {
        v[k] = json!(js_str(d.get(k)));
    }
    v
}
/// `agreed`: the account that linked a phone, on this device
pub async fn remote_list(agreed: &str) -> R<Value> {
    let me = uid();
    let mut list = vec![];
    if me.is_empty() || agreed != me {
        return Ok(json!({ "on": false, "list": list }));
    }
    let tok = token().await?;
    let tok = tok.as_str();
    for (id, d) in query("remote", "uid", &me, tok).await? {
        if now_ms() - js_str(d.get("at")).parse::<i64>().unwrap_or(0) > 24 * 3_600_000 {
            let _ = commit(json!([{ "delete": doc_path(&format!("remote/{id}")) }]), tok).await;
            continue;
        }
        list.push(remote_view(&id, &d));
    }
    Ok(json!({ "on": true, "list": list }))
}
pub async fn remote_get(id: &str) -> R<Value> {
    check_id(id)?;
    let tok = token().await?;
    Ok(get_doc(&format!("remote/{id}"), Some(&tok)).await?.map(|d| remote_view(id, &d)).unwrap_or(Value::Null))
}
pub async fn remote_set(id: &str, patch: &Value) -> R<()> {
    check_id(id)?;
    let tok = token().await?;
    let mut fields = Map::new();
    for (k, max) in [("state", 12), ("name", 300), ("size", 20), ("percent", 5), ("error", 500), ("answer", 20000)] {
        if let Some(v) = patch.get(k) {
            fields.insert(k.into(), sv(cut(&js_str(Some(v)), max)));
        }
    }
    let mask: Vec<String> = fields.keys().cloned().collect();
    let ready = patch["state"] == "done";
    commit(json!([{ "update": { "name": doc_path(&format!("remote/{id}")), "fields": fields }, "updateMask": { "fieldPaths": mask }, "currentDocument": { "exists": true } }]), &tok).await?;
    if ready {
        ring(json!({ "kind": "ready", "id": id }));
    }
    Ok(())
}

/* ---------- Progress shared by my devices ---------- */
// Achievements, chests and wardrobe, in saves/{uid}: only I can read it. The interface merges, this file reads and writes.

fn first_uid(owner: &str) -> R<String> {
    let me = uid();
    if me.is_empty() || (!owner.is_empty() && owner != me) {
        return Err(fail("Un autre compte utilise déjà la progression de cet ordinateur", "OTHER"));
    }
    Ok(me)
}
/// `owner`: the account this device's progress belongs to
pub async fn save_get(owner: &str) -> R<Value> {
    let me = first_uid(owner)?;
    let tok = token().await?;
    let path = format!("{}/{}", root(), enc(&format!("saves/{me}")));
    match call(reqwest::Method::GET, &path, Body::None, Some(&tok)).await {
        Ok(d) => Ok(json!({ "uid": me, "data": js_str(d["fields"]["data"].get("stringValue")), "pc": js_str(d["fields"]["pc"].get("stringValue")), "time": d["updateTime"] })),
        Err(e) if e.code == "404" || e.code == "NOT_FOUND" => Ok(json!({ "uid": me, "data": "", "pc": "", "time": null })),
        Err(e) => Err(e),
    }
}
/// False when another device wrote meanwhile
pub async fn save_put(owner: &str, data: &str, pc: &str, time: Option<&str>) -> R<bool> {
    let me = first_uid(owner)?;
    if data.len() > 30000 || pc.len() > 600 {
        return Err(fail("Progression illisible", "SIZE"));
    }
    let tok = token().await?;
    let when = time.map(|t| json!({ "updateTime": t })).unwrap_or(json!({ "exists": false }));
    let w = json!([{ "update": { "name": doc_path(&format!("saves/{me}")), "fields": { "data": sv(data), "pc": sv(pc) } }, "currentDocument": when }]);
    match commit(w, &tok).await {
        Ok(_) => Ok(true),
        Err(e) if ["FAILED_PRECONDITION", "ALREADY_EXISTS", "ABORTED"].contains(&e.code.as_str()) => Ok(false),
        Err(e) => Err(e),
    }
}

/* ---------- News on Discord ---------- */

/// My Konverto for the /konverto command on Discord. Without an image: only asks whether this
/// account is linked to a Discord account, so that nothing is sent otherwise.
pub async fn face(image: Option<&str>) -> R<Value> {
    load();
    if uid().is_empty() {
        return Ok(json!({ "linked": false }));
    }
    let mut body = json!({ "idToken": token().await? });
    if let Some(image) = image {
        body["image"] = json!(image);
    }
    crate::oauth::ask_server(&format!("{}/api/face", CONFIG.auth_server), body, "Konvert").await
}

/// Does the Konvert bot write to me on Discord at each new version? On until turned off.
/// `on`: the new choice, or None to read it. Null for accounts that did not come from Discord.
pub async fn discord_news(on: Option<bool>) -> R<Value> {
    load();
    let me = uid();
    if !me.starts_with("discord:") {
        return Ok(Value::Null);
    }
    let tok = token().await?;
    let path = format!("prefs/{me}");
    if let Some(on) = on {
        commit(json!([{ "update": { "name": doc_path(&path), "fields": { "discordNews": sv(if on { "1" } else { "0" }) } } }]), &tok).await?;
        return Ok(json!(on));
    }
    Ok(json!(get_doc(&path, Some(&tok)).await?.map(|d| js_str(d.get("discordNews")) != "0").unwrap_or(true)))
}

/// The same news for accounts that did not come from Discord: « on » opens the browser to link a
/// Discord account, « off » unlinks it, anything else reads the choice. Null when it does not apply.
pub async fn discord_link(what: &str) -> R<Value> {
    load();
    let me = uid();
    if me.is_empty() || me.starts_with("discord:") {
        return Ok(Value::Null);
    }
    let tok = token().await?;
    let server = &CONFIG.auth_server;
    if what == "on" {
        let _awake = crate::shell::SignIn::start().await;
        return crate::oauth::discord_link(&CONFIG.discord_client_id, server, &tok).await;
    }
    let mut body = json!({ "idToken": tok });
    if what == "off" {
        body["off"] = json!(true);
    }
    crate::oauth::ask_server(&format!("{server}/api/discord"), body, "Discord").await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Signs in as someone on the local Firestore emulator (unsigned token, accepted there only)
    fn be(u: &str, pseudo: &str) {
        let b = |v: Value| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string());
        let now = now_ms() / 1000;
        let tok = format!("{}.{}.", b(json!({ "alg": "none", "typ": "JWT" })), b(json!({ "sub": u, "user_id": u, "iat": now, "exp": now + 3600, "aud": CONFIG.project_id, "iss": format!("https://securetoken.google.com/{}", CONFIG.project_id) })));
        let mut st = ST.lock().unwrap();
        st.loaded = true;
        st.session = json!({ "uid": u, "refreshToken": "x", "profile": { "pseudo": pseudo, "name": pseudo, "bio": "salut", "avatar": "" } }).as_object().cloned();
        st.id_token = Some(tok);
        st.id_expires = now_ms() + 3_000_000;
        TRUE_PROFILE.store(true, std::sync::atomic::Ordering::Relaxed);
        LOOKS.lock().unwrap().clear();
    }
    async fn join(u: &str, pseudo: &str) {
        be(u, pseudo);
        let t = token().await.unwrap();
        let me = json!({ "pseudo": sv(pseudo), "name": sv(pseudo), "bio": sv("salut"), "avatar": sv(""), "birthdate": sv("2000-01-01") });
        commit(json!([
            { "update": { "name": doc_path(&format!("usernames/{pseudo}")), "fields": { "uid": sv(u) } }, "currentDocument": { "exists": false } },
            { "update": { "name": doc_path(&format!("users/{u}")), "fields": me }, "currentDocument": { "exists": false }, "updateTransforms": [{ "fieldPath": "createdAt", "setToServerValue": "REQUEST_TIME" }] }
        ]), &t).await.unwrap();
        publish_look(&json!({ "look": { "skin": "tiger" }, "level": 4, "trophies": 2 })).await.unwrap();
    }
    async fn befriend(a: (&str, &str), b: (&str, &str)) {
        be(a.0, a.1);
        friend_add(b.1).await.unwrap();
        be(b.0, b.1);
        friend_accept(a.0).await.unwrap();
    }

    async fn said(other: &str, after: &str) -> Value {
        chat_list(other, after, "", "").await.unwrap()["list"].clone()
    }

    /// Whole path against the real rules: KONVERT_STORE_URL=http://127.0.0.1:8085/v1 cargo test --lib -- --ignored social
    #[tokio::test]
    #[ignore]
    async fn social_with_the_real_rules() {
        assert!(std::env::var("KONVERT_STORE_URL").unwrap().contains("127.0.0.1"));
        let (a, b, c) = (("aaaaaa1", "ana"), ("discord:222222", "ben"), ("cccccc3", "cleo"));
        for x in [a, b, c] {
            join(x.0, x.1).await;
        }
        befriend(a, b).await;
        befriend(b, c).await;

        // Suggestions: nothing until everybody agrees
        be(a.0, a.1);
        let ana = meet(true).await.unwrap();
        assert_eq!(people(&ana).await.unwrap()["suggestions"], json!([]));
        be(c.0, c.1);
        meet(true).await.unwrap();
        be(b.0, b.1);
        meet(true).await.unwrap();
        be(a.0, a.1);
        let r = people(&ana).await.unwrap();
        assert_eq!((r["suggestions"][0]["pseudo"].clone(), r["suggestions"][0]["via"].clone(), r["suggestions"][0]["look"]["skin"].clone()), (json!("cleo"), json!(["ben"]), json!("tiger")));
        assert_eq!(people("someone else").await.unwrap()["on"], false);
        be(c.0, c.1);
        meet(false).await.unwrap();
        be(a.0, a.1);
        assert_eq!(people(&ana).await.unwrap()["suggestions"], json!([]));

        // Profile: friends only
        be(b.0, b.1);
        friends_state(true).await.unwrap();
        be(a.0, a.1);
        assert_eq!(friend_profile(b.0).await.unwrap()["bio"], "salut");
        be(c.0, c.1);
        friends_state(true).await.unwrap();
        be(a.0, a.1);
        assert!(friend_profile(c.0).await.is_err());

        // News on Discord: on by default, for Discord accounts only
        assert_eq!(discord_news(None).await.unwrap(), Value::Null);
        be(b.0, b.1);
        assert_eq!(discord_news(None).await.unwrap(), true);
        discord_news(Some(false)).await.unwrap();
        assert_eq!(discord_news(None).await.unwrap(), false);
        be(a.0, a.1);

        // Links from the phone: one computer takes them, nobody else sees them
        let t = token().await.unwrap();
        let link = |u: &str| json!([{ "update": { "name": doc_path("remote/lien0001"), "fields": { "uid": sv(a.0), "url": sv(u), "format": sv("mp4"), "state": sv("new"), "at": sv(now_ms().to_string()) } } }]);
        assert!(commit(link("file:///etc/passwd"), &t).await.is_err());
        commit(link("https://example.invalid/v"), &t).await.unwrap();
        assert_eq!(remote_list(a.0).await.unwrap()["list"][0]["state"], "new");
        remote_set("lien0001", &json!({ "state": "taken" })).await.unwrap();
        assert!(remote_set("lien0001", &json!({ "state": "taken" })).await.is_err(), "already taken");
        remote_set("lien0001", &json!({ "state": "taken", "percent": "40" })).await.unwrap();
        remote_set("lien0001", &json!({ "state": "done", "name": "v.mp4", "size": "12" })).await.unwrap();
        be(c.0, c.1);
        assert!(remote_get("lien0001").await.is_err());
        be(a.0, a.1);

        // A file sent by the phone to be converted, and settings for the computer
        let t = token().await.unwrap();
        let ask = |id: &str, kind: &str, url: &str| json!([{ "update": { "name": doc_path(&format!("remote/{id}")), "fields": { "uid": sv(a.0), "url": sv(url), "format": sv("gif"), "state": sv("new"), "at": sv(now_ms().to_string()), "kind": sv(kind), "opts": sv("{}") } } }]);
        assert!(commit(ask("lien0002", "other", ""), &t).await.is_err());
        assert!(commit(ask("lien0002", "link", ""), &t).await.is_err());
        commit(ask("lien0002", "convert", ""), &t).await.unwrap();
        assert_eq!(remote_get("lien0002").await.unwrap()["kind"], "convert");
        remote_set("lien0002", &json!({ "state": "taken", "percent": "0", "answer": "x" })).await.unwrap();
        commit(ask("lien0003", "set", ""), &t).await.unwrap();

        // Progress: mine only, and one device at a time
        let s = save_get("").await.unwrap();
        assert_eq!((s["data"].clone(), s["time"].clone()), (json!(""), Value::Null));
        assert!(save_put("", "{\"a\":1}", "", None).await.unwrap());
        assert!(!save_put("", "{\"a\":2}", "", None).await.unwrap(), "written meanwhile");
        let s = save_get(a.0).await.unwrap();
        assert!(save_put(a.0, "{\"a\":3}", "{}", s["time"].as_str()).await.unwrap());
        assert!(!save_put(a.0, "{\"a\":4}", "{}", s["time"].as_str()).await.unwrap(), "old time");
        assert!(save_get("someone else").await.is_err());
        be(b.0, b.1);
        let t = token().await.unwrap();
        assert!(call(reqwest::Method::GET, &format!("{}/saves/{}", root(), a.0), Body::None, Some(&t)).await.is_err(), "someone else's");
        be(a.0, a.1);

        // Messages
        assert!(chat_send(b.0, "Coucou !", &Value::Null).await.unwrap()["at"].as_str().unwrap().starts_with("20"));
        chat_send(b.0, "Ça va ?", &Value::Null).await.unwrap();
        assert!(chat_send(c.0, "on se connaît ?", &Value::Null).await.is_err(), "not friends");
        be(b.0, b.1);
        assert_eq!(friends_state(true).await.unwrap()["friends"].as_array().unwrap().iter().filter(|f| f["unread"] == true).count(), 1);
        let l = said(a.0, "").await;
        assert_eq!((l.as_array().unwrap().len(), l[0]["text"].clone(), l[0]["mine"].clone()), (2, json!("Coucou !"), json!(false)));
        be(a.0, a.1);
        chat_send(b.0, "Tu es là ?", &Value::Null).await.unwrap();
        be(b.0, b.1);
        let news = said(a.0, l[1]["at"].as_str().unwrap()).await;
        assert_eq!((news.as_array().unwrap().len(), news[0]["text"].clone()), (1, json!("Tu es là ?")));
        assert_eq!(said(a.0, news[0]["at"].as_str().unwrap()).await, json!([]));
        assert!(chat_delete(a.0, l[0]["id"].as_str().unwrap(), 0).await.is_err(), "not mine");
        assert!(unread(b.0, &token().await.unwrap()).await.is_empty());
        chat_send(a.0, "Oui !", &Value::Null).await.unwrap();
        // The sender cannot clear the other's unread mark, nor a stranger read the chat
        assert!(mark_read(a.0, &token().await.unwrap()).await.is_err());
        be(c.0, c.1);
        let t = token().await.unwrap();
        let spy = call(reqwest::Method::GET, &format!("{}/{}/messages", root(), enc(&format!("chats/{}", pair(a.0, b.0)))), Body::None, Some(&t)).await;
        assert!(spy.is_err(), "stranger");
        let forged = commit(json!([{ "update": { "name": doc_path(&format!("chats/{}/messages/{}", pair(b.0, c.0), "f".repeat(32))), "fields": { "from": sv(b.0), "text": sv("faux") } }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] }]), &t).await;
        assert!(forged.is_err(), "in someone else's name");
        be(a.0, a.1);
        let mine = said(b.0, "").await;
        chat_delete(b.0, mine[0]["id"].as_str().unwrap(), 0).await.unwrap();
        assert_eq!(said(b.0, "").await.as_array().unwrap().len(), 3);

        // A picture and a file in the chat: both friends read them, nobody else
        let bytes: Vec<u8> = (0..1_500_000u32).map(|i| (i * 31 + (i >> 9)) as u8).collect();
        let sent = chat_file(b.0, &json!({ "name": "vidéo.mp4", "data": B64.encode(&bytes) })).await.unwrap();
        let fid = sent["id"].as_str().unwrap().to_string();
        assert_eq!((sent["file"]["parts"].clone(), sent["file"]["size"].clone()), (json!(3), json!(1_500_000)));
        assert!(chat_file(c.0, &json!({ "name": "x", "data": "AAAA" })).await.is_err(), "not friends");
        assert!(chat_file(b.0, &json!({ "name": "x", "path": "/etc/passwd" })).await.is_err(), "not picked");
        be(b.0, b.1);
        let last = said(a.0, "").await.as_array().unwrap().last().unwrap().clone();
        assert_eq!((last["file"]["name"].clone(), last["file"]["image"].clone(), last["text"].clone()), (json!("vidéo.mp4"), json!(false), json!("📎 vidéo.mp4")));
        assert_eq!(B64.decode(chat_get(&fid, "v", 1_500_000, 3, false).await.unwrap()["data"].as_str().unwrap()).unwrap(), bytes);
        let t = token().await.unwrap();
        assert!(commit(json!([{ "delete": doc_path(&part_path(&fid, 0)) }]), &t).await.is_err(), "not mine");
        be(c.0, c.1);
        assert!(chat_get(&fid, "v", 1_500_000, 3, false).await.is_err(), "stranger");
        be(a.0, a.1);
        chat_delete(b.0, &fid, 3).await.unwrap();
        assert_eq!(chat_get(&fid, "v", 1_500_000, 3, false).await.unwrap_err().code, "GONE");

        // Reactions: one per person and message, seen by the other, taken back
        let m = said(b.0, "").await[0]["id"].as_str().unwrap().to_string();
        chat_react(b.0, &m, "love").await.unwrap();
        chat_react(b.0, &m, "haha").await.unwrap();
        assert!(chat_react(b.0, &m, "nope").await.is_err());
        be(b.0, b.1);
        let r = chat_list(a.0, "", "", "").await.unwrap();
        assert_eq!(r["marks"][a.0][&m], "haha");
        let (at, mark) = (r["list"][0]["at"].as_str().unwrap().to_string(), r["mark"].as_str().unwrap().to_string());
        assert_eq!(chat_list(a.0, &at, &mark, "").await.unwrap()["marks"], Value::Null, "nothing new");
        chat_react(a.0, &m, "sad").await.unwrap();
        chat_send(a.0, "encore", &Value::Null).await.unwrap(); // keeps the mark
        be(a.0, a.1);
        let r = chat_list(b.0, &at, &mark, "").await.unwrap();
        assert_eq!((r["marks"][b.0][&m].clone(), r["marks"][a.0][&m].clone()), (json!("sad"), json!("haha")));
        // Seen, writing, watching together
        let live = chat_list(b.0, "", "", "").await.unwrap();
        assert!(live["live"]["seen"][a.0].is_string(), "{live}");
        let now = chat_alive(b.0, "typing").await.unwrap();
        assert!(now["now"].as_str().unwrap().starts_with("20"));
        let w = chat_watch(b.0, &json!({ "n": "film.mp4", "s": 42, "d": 60, "play": true, "pos": 3.5 })).await.unwrap();
        let r = chat_list(b.0, "", "", "").await.unwrap();
        assert!(r["live"]["typing"][a.0].is_string() && r["watch"]["here"][a.0].is_string(), "{r}");
        assert_eq!((&r["watch"]["at"], &r["watch"]["what"]["pos"], &r["watch"]["what"]["by"]), (&w["at"], &json!(3.5), &json!(a.0)));
        assert!(chat_alive(c.0, "typing").await.is_err(), "not friends");
        // Someone else's date, or a date of my own choice: refused
        for (who, at) in [(b.0, json!("REQUEST_TIME")), (a.0, Value::Null)] {
            let up = if at.is_null() {
                json!({ "update": { "name": doc_path(&chat(b.0)), "fields": { "seen": { "mapValue": { "fields": { who: { "timestampValue": "2020-01-01T00:00:00Z" } } } } } }, "updateMask": { "fieldPaths": [format!("seen.`{who}`")] } })
            } else {
                json!({ "update": { "name": doc_path(&chat(b.0)), "fields": {} }, "updateMask": {}, "updateTransforms": [{ "fieldPath": format!("seen.`{who}`"), "setToServerValue": at }] })
            };
            assert!(commit(json!([up]), &token().await.unwrap()).await.is_err(), "{who}");
        }
        // Corrected by its author only; pinned and music: nobody erases the other
        let mine = chat_send(b.0, "fote", &Value::Null).await.unwrap()["id"].as_str().unwrap().to_string();
        let before = chat_list(b.0, "", "", "").await.unwrap();
        chat_edit(b.0, &mine, "faute").await.unwrap();
        let theirs = before["list"].as_array().unwrap().iter().find(|x| x["mine"] == false).unwrap()["id"].as_str().unwrap();
        assert!(chat_edit(b.0, theirs, "je change ton texte").await.is_err());
        let r = chat_list(b.0, "2100-01-01T00:00:00Z", "", before["fixed"].as_str().unwrap()).await.unwrap();
        let fixed = r["list"].as_array().unwrap().iter().find(|x| x["id"] == json!(mine)).unwrap().clone();
        assert_eq!((&r["again"], &fixed["text"], &fixed["edited"]), (&json!(true), &json!("faute"), &json!(true)));
        assert_eq!(chat_swap(b.0, "pins", "", "[1]").await.unwrap()["ok"], true);
        assert_eq!(chat_swap(b.0, "pins", "", "[2]").await.unwrap()["text"], "[1]");
        assert!(chat_swap(b.0, "home", "", "{}").await.is_err() && chat_swap(b.0, "pins", "[1]", &"x".repeat(1700)).await.is_err());
        assert!(chat_swap(b.0, "tune", "", "{}").await.unwrap()["at"].as_str().unwrap().starts_with("20"));
        let r = chat_peek(b.0).await.unwrap();
        assert!(r["tune"]["ears"][a.0].is_string() && r["tune"]["text"] == "{}" && r["pins"] == "[1]", "{r}");
        chat_react(b.0, &mine, "g048").await.unwrap();
        assert!(chat_react(b.0, &mine, "g04x").await.is_err());
        // An answer to a message, kept with it
        let r = chat_send(b.0, "je réponds", &json!({ "re": { "i": m, "u": b.0, "t": "Oui !" }, "poll": { "q": "?", "o": ["seul"] } })).await.unwrap();
        assert_eq!(r["more"], json!({ "re": { "i": m, "u": b.0, "t": "Oui !" } }));
        assert_eq!(chat_list(b.0, "", "", "").await.unwrap()["list"].as_array().unwrap().last().unwrap()["more"], r["more"]);
        assert!(chat_list(b.0, "", "", "").await.unwrap()["watch"]["what"]["n"] == "film.mp4", "a message keeps the rest");
        chat_watch(b.0, &Value::Null).await.unwrap();
        assert!(chat_list(b.0, "", "", "").await.unwrap()["watch"]["what"].is_null());
        chat_react(b.0, &m, "").await.unwrap();
        assert_eq!(chat_list(b.0, "", "", "").await.unwrap()["marks"][a.0].get(&m), None);
        let t = token().await.unwrap();
        let forged = |who: &str| json!([{ "update": { "name": doc_path(&format!("chats/{}/marks/{who}", pair(a.0, b.0))), "fields": { "list": sv("[]") } } }]);
        assert!(commit(forged(b.0), &t).await.is_err(), "someone else's reactions");
        be(c.0, c.1);
        assert!(commit(forged(c.0), &token().await.unwrap()).await.is_err(), "stranger");
        be(a.0, a.1);

        // Groups: only friends get in, everybody reads, only members do
        let g = groups::create("  Vacances  ", &json!([b.0])).await.unwrap()["id"].as_str().unwrap().to_string();
        assert!(groups::add(&g, c.0).await.is_err(), "not my friend");
        chat_send(&g, "Salut le groupe", &Value::Null).await.unwrap();
        be(c.0, c.1);
        assert!(chat_list(&g, "", "", "").await.is_err(), "not in it");
        assert!(chat_send(&g, "je m'invite", &Value::Null).await.is_err());
        be(b.0, b.1);
        let st = friends_state(true).await.unwrap();
        assert_eq!((st["groups"][0]["name"].clone(), st["groups"][0]["unread"].clone(), st["groups"][0]["members"].as_array().unwrap().len()), (json!("Vacances"), json!(true), 2));
        groups::add(&g, c.0).await.unwrap();
        assert!(groups::rename(&g, "Pirates").await.is_err(), "owner only");
        assert!(groups::remove(&g, a.0).await.is_err(), "owner only");
        be(c.0, c.1);
        let l = said(&g, "").await;
        assert_eq!((l[0]["by"].clone(), l[0]["text"].clone()), (json!("ana"), json!("Salut le groupe")));
        let gm = l[0]["id"].as_str().unwrap().to_string();
        assert_eq!(friends_state(true).await.unwrap()["groups"][0]["unread"], false);
        chat_react(&g, &gm, "party").await.unwrap();
        let p = chat_send(&g, "📊 On regarde quoi ?", &json!({ "poll": { "q": "On regarde quoi ?", "o": ["Film", "Série"] } })).await.unwrap();
        chat_react(&g, p["id"].as_str().unwrap(), "v1").await.unwrap();
        chat_alive(&g, "typing").await.unwrap();
        chat_watch(&g, &json!({ "n": "film.mp4" })).await.unwrap();
        let r = chat_list(&g, "", "", "").await.unwrap();
        assert!(r["list"].as_array().unwrap().iter().any(|m| m["more"]["poll"]["o"][1] == "Série"), "{r}");
        assert_eq!(r["watch"]["what"]["n"], "film.mp4");
        assert!(r["marks"].as_object().unwrap().values().any(|v| v[p["id"].as_str().unwrap()] == "v1"));
        assert!(chat_delete(&g, &gm, 0).await.is_err(), "not mine");
        assert!(chat_edit(&g, &gm, "faux").await.is_err(), "not mine");
        // The house: decorated by all, my own Konverto, and no more than one message every ten seconds
        assert_eq!(chat_swap(&g, "home", "", "{}").await.unwrap()["ok"], true);
        groups::look(&g, "{\"body\":\"mint\"}").await.unwrap();
        assert_eq!(chat_peek(&g).await.unwrap()["looks"][c.0], "{\"body\":\"mint\"}");
        assert_eq!(chat_peek(&g).await.unwrap()["talk"], 0, "too fast to count");
        let t = token().await.unwrap();
        let group = |fields: Value, mask: &str, up: Value| json!([{ "update": { "name": doc_path(&format!("groups/{g}")), "fields": fields }, "updateMask": { "fieldPaths": if mask.is_empty() { vec![] } else { vec![mask] } }, "updateTransforms": up }]);
        let plus = json!([{ "fieldPath": "last", "setToServerValue": "REQUEST_TIME" }, { "fieldPath": "talk", "increment": { "integerValue": "1" } }]);
        assert!(commit(group(json!({}), "", plus.clone()), &t).await.is_err(), "too fast");
        assert!(commit(group(json!({ "talk": { "integerValue": "5000" } }), "talk", json!([])), &t).await.is_err(), "cheating");
        assert!(commit(group(json!({ "looks": { "mapValue": { "fields": { a.0: sv("{}") } } } }), &format!("looks.`{}`", a.0), json!([])), &t).await.is_err(), "someone else's look");
        tokio::time::sleep(std::time::Duration::from_millis(12_500)).await;
        chat_send(&g, "Ça compte", &Value::Null).await.unwrap();
        assert_eq!(chat_peek(&g).await.unwrap()["talk"], 1);
        let pic = chat_file(&g, &json!({ "name": "x.bin", "data": B64.encode([7u8; 900]) })).await.unwrap()["id"].as_str().unwrap().to_string();
        // Nobody writes for someone else, nor makes the others' unread mark disappear
        let t = token().await.unwrap();
        let forged = |by: &str| json!([{ "update": { "name": doc_path(&format!("groups/{g}/messages/{}", "e".repeat(32))), "fields": { "from": sv(c.0), "by": sv(by), "text": sv("faux") } }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] }]);
        assert!(commit(forged("ana"), &t).await.is_err(), "another name");
        assert!(commit(json!([{ "update": { "name": doc_path(&format!("groups/{g}")), "fields": { "unread": { "arrayValue": {} } } }, "updateMask": { "fieldPaths": ["unread"] } }]), &t).await.is_err(), "clearing the others");
        assert!(commit(json!([{ "update": { "name": doc_path(&format!("groups/{g}")), "fields": { "owner": sv(c.0) } }, "updateMask": { "fieldPaths": ["owner"] } }]), &t).await.is_err(), "taking over");
        be(a.0, a.1);
        let r = chat_list(&g, "", "", "").await.unwrap();
        assert_eq!((r["marks"][c.0][&gm].clone(), r["list"].as_array().unwrap().len()), (json!("party"), 4));
        assert_eq!(B64.decode(chat_get(&pic, "x", 900, 1, false).await.unwrap()["data"].as_str().unwrap()).unwrap(), [7u8; 900]);
        groups::rename(&g, "Plage").await.unwrap();
        chat_delete(&g, &pic, 0).await.unwrap(); // the owner cleans up
        groups::remove(&g, c.0).await.unwrap();
        be(c.0, c.1);
        assert!(chat_get(&pic, "x", 900, 1, false).await.is_err(), "no longer in it");
        be(a.0, a.1);
        groups::remove(&g, a.0).await.unwrap(); // the owner leaves
        be(b.0, b.1);
        assert_eq!(friends_state(true).await.unwrap()["groups"][0]["owner"], b.0);
        groups::rename(&g, "Seul").await.unwrap();
        groups::remove(&g, b.0).await.unwrap();
        assert_eq!(friends_state(true).await.unwrap()["groups"], json!([]));
        assert_eq!(chat_list(&g, "", "", "").await.unwrap_err().code, "GONE");
        be(a.0, a.1);

        // Blocking ends the friendship, the messages and new requests
        block(b.0, b.1).await.unwrap();
        assert_eq!(people(&ana).await.unwrap()["blocked"][0]["pseudo"], "ben");
        be(b.0, b.1);
        assert!(chat_send(a.0, "Hé", &Value::Null).await.is_err());
        assert_eq!(friend_add(a.1).await.unwrap_err().code, "BLOCKED");
        be(a.0, a.1);
        unblock(b.0).await.unwrap();
        be(b.0, b.1);
        friend_add(a.1).await.unwrap();
    }

    #[test]
    fn friends_of_friends_are_ranked() {
        let p = |u: &str, n: &str| (u.to_string(), n.to_string());
        let c = [("lea".to_string(), vec![p("u1", "tom"), p("u2", "zoe"), p("me", "me")]), ("max".to_string(), vec![p("u2", "zoe"), p("u3", "ali")])];
        let r = rank(&c, &["me".into(), "u3".into()]);
        assert_eq!(r.iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), ["zoe", "tom"]);
        assert_eq!(r[0].2, ["lea", "max"]);
    }
    #[test]
    fn attachments_are_checked() {
        assert_eq!(attached("{\"n\":\"a.png\",\"s\":12,\"k\":\"image\",\"p\":1,\"w\":4,\"h\":3}")["image"], true);
        for bad in ["", "x", "{}", "{\"p\":99,\"s\":1}", "{\"p\":1,\"s\":99000000}"] {
            assert_eq!(attached(bad), Value::Null);
        }
    }
    #[test]
    fn voice_messages_are_checked() {
        let v = attached("{\"n\":\"a.m4a\",\"s\":12,\"k\":\"voice\",\"p\":1,\"d\":99999,\"l\":\"12<b>3\"}");
        assert_eq!((v["voice"].clone(), v["d"].clone(), v["l"].clone()), (json!(true), json!(180), json!("123")));
    }
    /// KONVERT_FFMPEG=binaries/ffmpeg-… cargo test --lib -- --ignored voice
    #[tokio::test]
    #[ignore]
    async fn social_profiles_follow_everywhere() {
        assert!(std::env::var("KONVERT_STORE_URL").unwrap().contains("127.0.0.1"));
        let (a, b, c) = (("sync01", "dora"), ("discord:777777", "emil"), ("sync03", "fred"));
        for x in [a, b, c] {
            join(x.0, x.1).await;
        }
        befriend(a, b).await;
        befriend(b, c).await;
        // b makes a group with a and c, who are not friends
        be(b.0, b.1);
        friends_state(true).await.unwrap();
        let g = groups::create("Sync", &json!([a.0, c.0])).await.unwrap()["id"].as_str().unwrap().to_string();
        publish_look(&json!({ "look": { "body": "mint" }, "level": 4, "trophies": 2 })).await.unwrap();
        be(c.0, c.1);
        groups::look(&g, "{\"body\":\"pink\"}").await.unwrap();
        be(a.0, a.1);
        let st = friends_state(true).await.unwrap();
        assert_eq!((st["friends"][0]["look"]["body"].clone(), st["friends"][0]["level"].clone()), (json!("mint"), json!(4)));
        assert_eq!(st["groups"][0]["looks"][c.0], "{\"body\":\"pink\"}", "seen without being friends");
        assert_eq!(friend_profile(b.0).await.unwrap()["bio"], "salut");
        // b changes everything on another device: bio, picture, pseudo
        be(b.0, b.1);
        let t = token().await.unwrap();
        let new = json!({ "pseudo": sv("emil2"), "name": sv("Emil"), "bio": sv("neuf"), "avatar": sv("data:image/png;base64,AAAA") });
        let mask = json!({ "fieldPaths": ["pseudo", "name", "bio", "avatar"] });
        commit(json!([
            { "update": { "name": doc_path("usernames/emil2"), "fields": { "uid": sv(b.0) } } },
            { "update": { "name": doc_path(&format!("users/{}", b.0)), "fields": { "pseudo": sv("emil2") } }, "updateMask": { "fieldPaths": ["pseudo"] } }
        ]), &t).await.unwrap();
        commit(json!([{ "update": { "name": doc_path(&format!("cards/{}", b.0)), "fields": new }, "updateMask": mask }]), &t).await.unwrap();
        // This computer still has the old profile on disk: it must not send it back
        TRUE_PROFILE.store(false, std::sync::atomic::Ordering::Relaxed);
        SENT.lock().unwrap().clear();
        friends_state(true).await.unwrap();
        be(a.0, a.1);
        let p = friend_profile(b.0).await.unwrap();
        assert_eq!((p["bio"].clone(), p["avatar"].clone()), (json!("neuf"), json!("data:image/png;base64,AAAA")));
        // Once it knows the new one, friends and groups follow
        be(b.0, "emil2");
        publish_look(&json!({ "look": { "body": "blue" }, "level": 5, "trophies": 2 })).await.unwrap();
        friends_state(true).await.unwrap();
        be(a.0, a.1);
        let st = friends_state(true).await.unwrap();
        assert_eq!((st["friends"][0]["pseudo"].clone(), st["friends"][0]["look"]["body"].clone()), (json!("emil2"), json!("blue")));
        assert!(st["groups"][0]["members"].as_array().unwrap().iter().any(|m| m["pseudo"] == "emil2"), "{st}");
        // Still private: someone who is not a friend cannot read the picture
        assert!(friend_profile(c.0).await.is_err());
    }

    #[tokio::test]
    #[ignore]
    async fn social_mentions_and_album() {
        assert!(std::env::var("KONVERT_STORE_URL").unwrap().contains("127.0.0.1"));
        let (a, b, c) = (("ment01", "gina"), ("discord:888888", "hugo"), ("ment03", "iris"));
        for x in [a, b, c] {
            join(x.0, x.1).await;
        }
        befriend(a, b).await;
        be(a.0, a.1);
        let g = groups::create("Album", &json!([b.0])).await.unwrap()["id"].as_str().unwrap().to_string();
        let r = chat_send(&g, "salut @hugo", &json!({ "at": { "discord:888888": "hugo", "x": "no", "ment01": "Pas Bon" } })).await.unwrap();
        assert_eq!(r["more"], json!({ "at": { "discord:888888": "hugo" } }));
        be(b.0, b.1);
        let called = groups::called(&g, "").await.unwrap();
        assert_eq!((called["by"].clone(), called["id"].clone()), (json!("gina"), r["id"].clone()));
        assert!(groups::called(&g, r["at"].as_str().unwrap()).await.unwrap().is_null(), "already known");
        chat_send(&g, "oui", &json!(null)).await.unwrap();
        assert!(groups::called(&g, "").await.unwrap().is_null(), "answered since");
        // More files than one page holds, one of them bad
        let t = token().await.unwrap();
        assert_eq!(groups::album(&g).await.unwrap(), json!([]));
        for i in 0..203 {
            let id = uuid::Uuid::new_v4().simple().to_string();
            let file = if i == 0 { "{}".to_string() } else { json!({ "n": format!("{i}.jpg"), "s": 10, "k": "image", "p": 1, "w": 4, "h": 3 }).to_string() };
            commit(json!([{ "update": { "name": doc_path(&format!("groups/{g}/messages/{id}")), "fields": { "from": sv(b.0), "by": sv(b.1), "text": sv("x"), "file": sv(file) } }, "currentDocument": { "exists": false }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] }]), &t).await.unwrap();
        }
        let l = groups::album(&g).await.unwrap();
        let ids: std::collections::HashSet<String> = l.as_array().unwrap().iter().map(|m| js_str(m.get("id"))).collect();
        assert_eq!((ids.len(), l.as_array().unwrap().len(), l[0]["file"]["name"].clone()), (202, 202, json!("202.jpg")));
        // Not in the group: nothing to see
        be(c.0, c.1);
        assert!(groups::album(&g).await.is_err());
        assert!(groups::called(&g, "").await.is_err());
    }

    #[tokio::test]
    #[ignore]
    async fn a_voice_becomes_a_small_m4a() {
        let sound: Vec<u8> = (0..48_000u32).flat_map(|i| (((i as f64 * 0.06).sin() * 9000.0) as i16).to_le_bytes()).collect();
        let mut wav = b"RIFF\xff\xff\xff\x7fWAVEfmt \x10\0\0\0\x01\0\x01\0".to_vec();
        wav.extend(48_000u32.to_le_bytes());
        wav.extend(96_000u32.to_le_bytes());
        wav.extend(b"\x02\0\x10\0data");
        wav.extend((sound.len() as u32).to_le_bytes());
        wav.extend(sound);
        let out = voice(&wav).await.unwrap();
        assert_eq!(&out[4..8], b"ftyp");
        assert!(out.len() > 1000 && out.len() < 20_000, "{}", out.len());
        assert_eq!(voice(b"not a sound").await.unwrap_err().code, "BAD_VOICE");
    }
    #[test]
    fn a_circle_is_checked() {
        let d = json!({ "list": "[[\"abcdef1\",\"tom\"],[\"x/../y\",\"tom\"],[\"abcdef2\",\"<b>\"]]" }).as_object().cloned().unwrap();
        assert_eq!(circle_of(&d), [("abcdef1".to_string(), "tom".to_string())]);
    }
}
