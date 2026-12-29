// Group chats: groups/{g-…} with its name, owner, members, their pseudos and who has something to read.
// The messages and reactions are under it, as in a chat between two friends.
// People are added one at a time: the rules check that each one is a friend of whoever adds them.
use super::*;
use social::ring;

const MAX_PEOPLE: usize = 20;
const MAX_NAME: usize = 40;
const MAX_PHOTO: usize = 40_000;

pub fn is(id: &str) -> bool {
    id.starts_with("g-")
}
pub fn has(list: Option<&Value>, who: &str) -> bool {
    list.and_then(|l| l.as_array()).is_some_and(|l| l.iter().any(|x| x == who))
}
fn path(id: &str) -> String {
    doc_path(&format!("groups/{id}"))
}
fn check(id: &str) -> R<()> {
    check_id(id)?;
    if is(id) { Ok(()) } else { Err(gone()) }
}
fn gone() -> Fail {
    fail("Ce groupe n’existe plus", "GONE")
}
fn people(d: &Map<String, Value>) -> Vec<String> {
    d.get("members").and_then(|m| m.as_array()).into_iter().flatten().map(|x| js_str(Some(x))).collect()
}
fn list(l: &[String]) -> Value {
    json!({ "arrayValue": { "values": l.iter().map(sv).collect::<Vec<_>>() } })
}
fn names(d: &Map<String, Value>, keep: &[String]) -> Map<String, Value> {
    keep.iter().map(|u| (u.clone(), sv(js_str(d.get("names").and_then(|n| n.get(u)))))).collect()
}
fn named(m: Map<String, Value>) -> Value {
    json!({ "mapValue": { "fields": m } })
}

/// The groups I am in, the most recent first. None until the database knows about groups.
pub(super) async fn mine(me: &str, tok: &str) -> Vec<Value> {
    let mut l: Vec<Value> = query_op("groups", "members", "ARRAY_CONTAINS", me, tok)
        .await
        .unwrap_or_default()
        .iter()
        .map(|(id, d)| {
            let who: Vec<Value> = people(d).iter().map(|u| json!({ "uid": u, "pseudo": js_str(d.get("names").and_then(|n| n.get(u))) })).collect();
            json!({ "id": id, "name": js_str(d.get("name")), "owner": js_str(d.get("owner")), "members": who, "unread": has(d.get("unread"), me), "last": js_str(d.get("last")), "seen": js_str(d.get("seen").and_then(|s| s.get(me))), "pins": js_str(d.get("pins")), "photo": picture(d.get("photo")), "looks": d.get("looks").cloned().unwrap_or(json!({})) })
        })
        .collect();
    let when = |g: &Value| chrono::DateTime::parse_from_rfc3339(g["last"].as_str().unwrap_or("")).map(|t| t.timestamp_millis()).unwrap_or(0);
    l.sort_by_key(|g| std::cmp::Reverse(when(g)));
    l
}
/// A picture written by someone else: a real one, or nothing
fn picture(v: Option<&Value>) -> String {
    let s = js_str(v);
    let fine = s.len() <= MAX_PHOTO
        && ["jpeg", "png", "webp"].iter().filter_map(|t| s.strip_prefix(&format!("data:image/{t};base64,"))).any(|b| !b.is_empty() && b.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c)));
    if fine { s } else { String::new() }
}
fn clean_name(name: &str) -> R<String> {
    let n = cut(name.split_whitespace().collect::<Vec<_>>().join(" ").as_str(), MAX_NAME);
    if n.is_empty() { Err(fail("Donne un nom au groupe", "EMPTY")) } else { Ok(n) }
}
/// `who`: the friends to add. Someone who could not be added is reported in « missing ».
pub async fn create(name: &str, who: &Value) -> R<Value> {
    let name = clean_name(name)?;
    let pseudo = need_pseudo()?;
    let tok = token().await?;
    let me = uid();
    let id = format!("g-{}", uuid::Uuid::new_v4().simple());
    let fields = json!({ "name": sv(&name), "owner": sv(&me), "members": list(std::slice::from_ref(&me)), "names": named([(me.clone(), sv(pseudo))].into_iter().collect()), "unread": list(&[]) });
    commit(json!([{ "update": { "name": path(&id), "fields": fields }, "updateTransforms": [{ "fieldPath": "last", "setToServerValue": "REQUEST_TIME" }], "currentDocument": { "exists": false } }]), &tok).await?;
    let mut missing = 0;
    for u in who.as_array().into_iter().flatten().filter_map(|u| u.as_str()) {
        if add(&id, u).await.is_err() {
            missing += 1;
        }
    }
    Ok(json!({ "id": id, "missing": missing }))
}

/// Changes the group from what it is right now; starts again when someone changed it meanwhile
async fn change(id: &str, edit: impl Fn(&Map<String, Value>) -> R<Value>) -> R<()> {
    let tok = token().await?;
    let url = format!("{}/groups/{id}", root());
    for _ in 0..4 {
        let d = call(reqwest::Method::GET, &url, Body::None, Some(&tok)).await.map_err(|e| if e.code == "404" || e.code == "NOT_FOUND" || e.code == "PERMISSION_DENIED" { gone() } else { e })?;
        let fields = edit(&from_fields(&d["fields"]))?;
        let mask: Vec<&String> = fields.as_object().into_iter().flatten().map(|(k, _)| k).collect();
        let w = json!([{ "update": { "name": path(id), "fields": fields, }, "updateMask": { "fieldPaths": mask }, "currentDocument": { "updateTime": d["updateTime"] } }]);
        match commit(w, &tok).await {
            Err(e) if ["FAILED_PRECONDITION", "ABORTED"].contains(&e.code.as_str()) => continue,
            r => return r.map(|_| ()),
        }
    }
    Err(fail("Le groupe vient de changer, réessaie", "BUSY"))
}
pub async fn add(id: &str, who: &str) -> R<()> {
    check(id)?;
    check_id(who)?;
    let tok = token().await?;
    // Their pseudo of today: the one kept with the friendship may be old
    let pseudo = match social::look_cached(who, &tok, true).await.map(|d| js_str(d.get("pseudo"))).filter(|p| !p.is_empty()) {
        Some(p) => p,
        None => js_str(get_doc(&format!("cards/{who}"), Some(&tok)).await.ok().flatten().unwrap_or_default().get("pseudo")),
    };
    change(id, |d| {
        let mut l = people(d);
        if l.iter().any(|u| u == who) {
            return Err(fail("Cette personne est déjà dans le groupe", "ALREADY"));
        }
        if l.len() >= MAX_PEOPLE {
            return Err(fail("Ce groupe est complet : 20 personnes au maximum", "FULL"));
        }
        let mut n = names(d, &l);
        n.insert(who.into(), sv(&pseudo));
        l.push(who.into());
        let mut unread: Vec<String> = l.iter().filter(|u| has(d.get("unread"), u)).cloned().collect();
        unread.push(who.into());
        Ok(json!({ "members": list(&l), "names": named(n), "unread": list(&unread) }))
    })
    .await
    .map_err(|e| if e.code == "PERMISSION_DENIED" { fail("Tu peux seulement ajouter tes amis", "NOT_FRIENDS") } else { e })
}
/// Takes someone out (owner only), or leaves. The owner who leaves hands the group over; the last one deletes it.
pub async fn remove(id: &str, who: &str) -> R<()> {
    check(id)?;
    let tok = token().await?;
    let d = get_doc(&format!("groups/{id}"), Some(&tok)).await?.ok_or_else(gone)?;
    if people(&d) == [who] {
        for _ in 0..40 {
            let r = call(reqwest::Method::GET, &format!("{}/groups/{id}/messages?pageSize=100&mask.fieldPaths=from", root()), Body::None, Some(&tok)).await?;
            let w: Vec<Value> = r["documents"].as_array().into_iter().flatten().map(|m| json!({ "delete": m["name"] })).collect();
            if w.is_empty() {
                break;
            }
            for some in w.chunks(8) {
                commit(json!(some), &tok).await?;
            }
        }
        commit(json!([{ "delete": path(id) }]), &tok).await?;
        return Ok(());
    }
    change(id, |d| {
        let l: Vec<String> = people(d).into_iter().filter(|u| u != who).collect();
        let first = l.first().ok_or_else(gone)?;
        let owner = js_str(d.get("owner"));
        let unread: Vec<String> = l.iter().filter(|u| has(d.get("unread"), u)).cloned().collect();
        Ok(json!({ "members": list(&l), "names": named(names(d, &l)), "unread": list(&unread), "owner": sv(if owner == who { first.clone() } else { owner }) }))
    })
    .await
}
async fn messages(id: &str, filter: Value, order: &str, from: Option<&Value>, limit: u64, tok: &str) -> R<Vec<Value>> {
    let desc = |f: &str| json!({ "field": { "fieldPath": f }, "direction": "DESCENDING" });
    let mut q = json!({ "from": [{ "collectionId": "messages" }], "where": { "fieldFilter": filter }, "orderBy": [desc(order), desc("__name__")], "limit": limit });
    if let Some(d) = from {
        q["startAt"] = json!({ "before": false, "values": [d["fields"][order], { "referenceValue": d["name"] }] });
    }
    let r = post(&format!("{}/groups/{id}:runQuery", root()), &json!({ "structuredQuery": q }), Some(tok)).await.map_err(|e| if e.code == "PERMISSION_DENIED" { gone() } else { e })?;
    Ok(r.as_array().into_iter().flatten().filter_map(|x| x.get("document").cloned()).collect())
}
/// The last message that mentions me after `since`: { id, from, by }, or null
pub async fn called(id: &str, since: &str) -> R<Value> {
    check(id)?;
    let tok = token().await?;
    let me = uid();
    let since = if chrono::DateTime::parse_from_rfc3339(since).is_ok() { since } else { "1970-01-01T00:00:00Z" };
    let l = messages(id, json!({ "field": { "fieldPath": "at" }, "op": "GREATER_THAN", "value": { "timestampValue": since } }), "at", None, 10, &tok).await?;
    for d in &l {
        let m = from_fields(&d["fields"]);
        if js_str(m.get("from")) == me {
            break; // I was there after that
        }
        if social::more_of(&js_str(m.get("more")))["at"].get(&me).is_some() {
            return Ok(json!({ "id": d["name"].as_str().and_then(|n| n.rsplit('/').next()), "from": js_str(m.get("from")), "by": js_str(m.get("by")) }));
        }
    }
    Ok(Value::Null)
}
/// A watch party is about to start: my answer (« v1 »: not coming), and the phones of the others are told
pub async fn party(id: &str, message: &str) -> R<Value> {
    check(id)?;
    check_id(message)?;
    let tok = token().await?;
    social::ring(json!({ "kind": "party", "to": id, "id": message }));
    let doc = get_doc(&social::enc(&format!("groups/{id}/marks/{}", uid())), Some(&tok)).await?.unwrap_or_default();
    let l: Vec<(String, String)> = serde_json::from_str(&js_str(doc.get("list"))).unwrap_or_default();
    Ok(json!({ "answer": l.iter().find(|(m, _)| m == message).map(|(_, a)| a.as_str()).unwrap_or("") }))
}
/// Every file sent in the group, the newest first
pub async fn album(id: &str) -> R<Value> {
    check(id)?;
    let tok = token().await?;
    let mut docs: Vec<Value> = vec![];
    for _ in 0..10 {
        let l = messages(id, json!({ "field": { "fieldPath": "file" }, "op": "GREATER_THAN", "value": sv("") }), "file", docs.last(), 200, &tok).await?;
        let more = l.len() == 200;
        docs.extend(l);
        if !more {
            break;
        }
    }
    let mut out: Vec<Value> = docs
        .iter()
        .filter_map(|d| {
            let m = from_fields(&d["fields"]);
            let file = social::attached(&js_str(m.get("file")));
            (!file.is_null()).then(|| json!({ "id": d["name"].as_str().and_then(|n| n.rsplit('/').next()), "from": js_str(m.get("from")), "by": js_str(m.get("by")), "at": js_str(m.get("at")), "file": file }))
        })
        .collect();
    let when = |m: &Value| chrono::DateTime::parse_from_rfc3339(m["at"].as_str().unwrap_or("")).map(|t| t.timestamp_millis()).unwrap_or(0);
    out.sort_by_key(|m| std::cmp::Reverse(when(m)));
    Ok(json!(out))
}
/// My new pseudo, in the groups that still show the old one
pub(super) async fn rename_me(groups: &[Value], tok: &str) {
    let (me, pseudo) = (uid(), me_pseudo());
    if pseudo.is_empty() || !TRUE_PROFILE.load(std::sync::atomic::Ordering::Relaxed) {
        return;
    }
    for g in groups {
        if g["members"].as_array().into_iter().flatten().any(|m| m["uid"] == me.as_str() && m["pseudo"] != pseudo.as_str()) {
            let w = json!([{ "update": { "name": path(&js_str(g.get("id"))), "fields": { "names": named([(me.clone(), sv(&pseudo))].into_iter().collect()) } }, "updateMask": { "fieldPaths": [format!("names.`{me}`")] }, "currentDocument": { "exists": true } }]);
            let _ = commit(w, tok).await;
        }
    }
}
pub async fn rename(id: &str, name: &str) -> R<()> {
    check(id)?;
    let name = clean_name(name)?;
    change(id, |_| Ok(json!({ "name": sv(&name) }))).await
}

/// The group's picture; empty takes it off. Owner only, like the name.
pub async fn photo(id: &str, photo: &str) -> R<()> {
    check(id)?;
    if photo.len() > MAX_PHOTO {
        return Err(fail("Cette image ne peut pas être utilisée", "TOO_BIG"));
    }
    change(id, |_| Ok(json!({ "photo": sv(photo) }))).await.map_err(|e| if e.code == "PERMISSION_DENIED" { fail("La photo de groupe n’est pas encore ouverte. Réessaie un peu plus tard.", "NOT_YET") } else { e })
}

/// How my Konverto looks in the house of the group: not everybody in it is my friend
pub async fn look(id: &str, look: &str) -> R<()> {
    check(id)?;
    let me = uid();
    commit(json!([{ "update": { "name": path(id), "fields": { "looks": named([(me.clone(), sv(cut(look, 400)))].into_iter().collect()) } }, "updateMask": { "fieldPaths": [format!("looks.`{me}`")] }, "currentDocument": { "exists": true } }]), &token().await?).await?;
    Ok(())
}
pub(super) async fn mark_read(id: &str, tok: &str) -> R<()> {
    let mut up = vec![json!({ "fieldPath": "unread", "removeAllFromArray": { "values": [sv(uid())] } })];
    if !social::shy() {
        up.push(social::stamp("seen"));
    }
    commit(json!([{ "update": { "name": path(id), "fields": {} }, "updateMask": {}, "updateTransforms": up, "currentDocument": { "exists": true } }]), tok).await?;
    Ok(())
}
pub(super) async fn write(id: &str, mid: &str, mut fields: Value) -> R<Value> {
    check(id)?;
    let tok = token().await?;
    let me = uid();
    let out = || fail("Tu n’es plus dans ce groupe : ton message n’est pas parti", "NOT_FRIENDS");
    for turn in 0..2 {
        let d = get_doc(&format!("groups/{id}"), Some(&tok)).await.map_err(|e| if e.code == "PERMISSION_DENIED" { out() } else { e })?.ok_or_else(gone)?;
        // My pseudo changed since I joined
        let pseudo = need_pseudo()?;
        if js_str(d.get("names").and_then(|n| n.get(&me))) != pseudo {
            change(id, |d| {
                let mut n = names(d, &people(d));
                n.insert(me.clone(), sv(&pseudo));
                Ok(json!({ "names": named(n) }))
            })
            .await?;
        }
        fields["by"] = sv(&pseudo);
        let others: Vec<Value> = people(&d).iter().filter(|u| **u != me).map(sv).collect();
        let mut up = vec![json!({ "fieldPath": "last", "setToServerValue": "REQUEST_TIME" })];
        // The more they talk, the more furniture in their house. Refused when too close to the last one: sent again without.
        let last = chrono::DateTime::parse_from_rfc3339(&js_str(d.get("last"))).map(|t| t.timestamp_millis()).unwrap_or(i64::MAX);
        if turn == 0 && now_ms().saturating_sub(last) > 11_000 {
            up.push(json!({ "fieldPath": "talk", "increment": { "integerValue": "1" } }));
        }
        if !others.is_empty() {
            up.push(json!({ "fieldPath": "unread", "appendMissingElements": { "values": others } }));
        }
        let w = json!([
            { "update": { "name": doc_path(&format!("groups/{id}/messages/{mid}")), "fields": fields }, "currentDocument": { "exists": false }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] },
            { "update": { "name": path(id), "fields": {} }, "updateMask": {}, "updateTransforms": up, "currentDocument": { "exists": true } },
        ]);
        match commit(w, &tok).await {
            Ok(r) => {
                let called: Vec<String> = social::more_of(&js_str(fields["more"].get("stringValue")))["at"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
                ring(if called.is_empty() { json!({ "kind": "group", "to": id }) } else { json!({ "kind": "group", "to": id, "at": called }) });
                return Ok(json!({ "id": mid, "at": js_str(r["writeResults"][0]["transformResults"][0].get("timestampValue")) }));
            }
            // Someone may have left at the same time
            Err(e) if e.code == "PERMISSION_DENIED" && turn == 0 => continue,
            Err(e) => return Err(if e.code == "PERMISSION_DENIED" { out() } else { e }),
        }
    }
    Err(out())
}
