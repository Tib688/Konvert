// Konvert accounts (Firebase Auth + Firestore, through their web addresses, no SDK).
// You sign in once: the sign-in token is kept encrypted on the device (account.bin), and
// renewed on each launch, even after an update.
use crate::core::data;
use crate::util::{dev_env, js_str, now_ms};
use base64::Engine;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::Mutex;
use std::time::Duration;

pub struct Config {
    pub api_key: String,
    pub project_id: String,
    pub google_client_id: String,
    pub discord_client_id: String,
    pub auth_server: String,
}
pub static CONFIG: Lazy<Config> = Lazy::new(|| {
    // KONVERT_FIREBASE=key:project is for tests with a fake local server
    let (k, p) = dev_env("KONVERT_FIREBASE")
        .and_then(|v| v.split_once(':').map(|(a, b)| (a.to_string(), b.to_string())))
        .unwrap_or(("AIzaSyAmxn3CwAJI51TSnSxEA2w5ZMeD8gaj4bI".into(), "konvert-63c0a".into()));
    Config {
        api_key: k,
        project_id: p,
        google_client_id: "981787634031-48ro0b3adg6f0eqkuc51u00m2ktvl27d.apps.googleusercontent.com".into(),
        discord_client_id: "1583085613790531647".into(),
        auth_server: dev_env("KONVERT_AUTH_SERVER").unwrap_or("https://konvert-auth.vercel.app".into()),
    }
});
fn auth_url() -> String {
    dev_env("KONVERT_AUTH_URL").unwrap_or("https://identitytoolkit.googleapis.com/v1".into())
}
fn token_url() -> String {
    dev_env("KONVERT_TOKEN_URL").unwrap_or("https://securetoken.googleapis.com/v1".into())
}
fn store_url() -> String {
    dev_env("KONVERT_STORE_URL").unwrap_or("https://firestore.googleapis.com/v1".into())
}
const MIN_AGE: i32 = 13;

#[derive(Debug)]
pub struct Fail {
    pub message: String,
    pub code: String,
}
pub fn fail(message: impl Into<String>, code: &str) -> Fail {
    Fail { message: message.into(), code: code.into() }
}
type R<T> = Result<T, Fail>;

#[path = "social.rs"]
pub mod social;
#[path = "groups.rs"]
pub mod groups;

#[derive(Default)]
struct State {
    loaded: bool,
    session: Option<Map<String, Value>>, // { uid, email, refreshToken, profile, provider, hints, role }
    id_token: Option<String>,
    id_expires: i64,
    /// The system's safe refused the session: it only lives in memory, until Konvert closes
    volatile: bool,
}
static ST: Lazy<Mutex<State>> = Lazy::new(Default::default);

fn enabled() -> bool {
    !CONFIG.api_key.is_empty() && !CONFIG.project_id.is_empty()
}
fn doc_path(p: &str) -> String {
    format!("projects/{}/databases/(default)/documents/{p}", CONFIG.project_id)
}

/* ---------- Encrypted storage on the device ---------- */

fn file() -> std::path::PathBuf {
    data("account.bin")
}
fn load() {
    let mut st = ST.lock().unwrap();
    if st.loaded {
        return;
    }
    st.loaded = true;
    let Ok(raw) = std::fs::read(file()) else { return };
    let text = match raw.first() {
        Some(b'K') => crate::secret::open(&raw[1..]),
        Some(b'E') => crate::secret::open_electron(&raw[1..]), // saved by Konvert 1.x
        // Written in clear by Konvert up to 2.6 when the safe did not answer: encrypted now, or erased
        Some(b'P') => String::from_utf8(raw[1..].to_vec()).ok(),
        _ => None,
    };
    let s: Option<Map<String, Value>> = text.and_then(|t| serde_json::from_str(&t).ok());
    if let Some(s) = s.filter(|s| s.get("uid").is_some() && s.get("refreshToken").is_some()) {
        let migrate = raw[0] != b'K';
        st.session = Some(s);
        drop(st);
        if migrate {
            persist();
        }
    } else if raw.first() == Some(&b'P') {
        let _ = std::fs::remove_file(file());
    }
}
/// The session is written encrypted, or not at all
fn persist() {
    let mut st = ST.lock().unwrap();
    let Some(s) = &st.session else {
        let _ = std::fs::remove_file(file());
        st.volatile = false;
        return;
    };
    let text = Value::Object(s.clone()).to_string();
    let kept = crate::secret::seal(text.as_bytes())
        .map(|enc| crate::util::write_private(&file(), &[b"K".as_slice(), &enc].concat()).is_ok())
        .unwrap_or(false);
    if !kept {
        // What was there belongs to an older session, or is in clear
        let _ = std::fs::remove_file(file());
    }
    st.volatile = !kept;
}

/* ---------- Network calls ---------- */

fn message_for(code: &str) -> Option<&'static str> {
    Some(match code {
        "EMAIL_EXISTS" => "Un compte existe déjà avec ce mail. Connecte-toi plutôt.",
        "INVALID_EMAIL" => "Ce mail n’a pas l’air valide",
        "INVALID_LOGIN_CREDENTIALS" | "INVALID_PASSWORD" | "EMAIL_NOT_FOUND" => "Mail ou mot de passe incorrect",
        "USER_DISABLED" => "Ce compte a été désactivé",
        "TOO_MANY_ATTEMPTS_TRY_LATER" => "Trop d’essais. Attends quelques minutes et réessaie.",
        "WEAK_PASSWORD" => "Mot de passe trop faible : au moins 8 caractères",
        "OPERATION_NOT_ALLOWED" => "Les comptes ne sont pas encore ouverts. Réessaie plus tard.",
        _ => return None,
    })
}
static CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Z_]{4,}").unwrap());

pub fn client() -> reqwest::Client {
    reqwest::Client::builder().user_agent("Konvert").build().unwrap_or_default()
}

enum Body<'a> {
    None,
    Json(&'a Value),
    Form(&'a [(&'a str, &'a str)]),
}
async fn call(method: reqwest::Method, url: &str, body: Body<'_>, token: Option<&str>) -> R<Value> {
    call_for(12, method, url, body, token).await
}
/// `secs`: how long to wait, for the big requests
async fn call_for(secs: u64, method: reqwest::Method, url: &str, body: Body<'_>, token: Option<&str>) -> R<Value> {
    let mut req = client().request(method, url).timeout(Duration::from_secs(secs));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    req = match body {
        Body::None => req,
        Body::Json(v) => req.json(v),
        Body::Form(f) => req.form(f),
    };
    let res = req.send().await.map_err(|_| fail("Pas de connexion Internet. Vérifie ta connexion et réessaie.", "OFFLINE"))?;
    let status = res.status();
    let data: Value = res.json().await.unwrap_or(json!({}));
    if status.is_success() {
        return Ok(data);
    }
    // Firebase Auth puts the code in the message (« EMAIL_EXISTS »), Firestore in the status
    let err = if data["error"].is_object() { data["error"].clone() } else { json!({ "message": data["error"] }) };
    let msg = js_str(err.get("message"));
    let code = CODE.find(&msg).map(|m| m.as_str().to_string()).or_else(|| err["status"].as_str().map(String::from)).unwrap_or_else(|| status.as_u16().to_string());
    Err(fail(message_for(&code).unwrap_or("Le serveur des comptes ne répond pas. Réessaie dans un moment."), &code))
}
async fn post(url: &str, body: &Value, token: Option<&str>) -> R<Value> {
    call(reqwest::Method::POST, url, Body::Json(body), token).await
}
async fn auth(action: &str, body: Value) -> R<Value> {
    post(&format!("{}/accounts:{action}?key={}", auth_url(), CONFIG.api_key), &body, None).await
}

fn use_tokens(r: &Value) {
    let mut st = ST.lock().unwrap();
    st.id_token = r["idToken"].as_str().or(r["id_token"].as_str()).map(String::from);
    let exp = js_str(r.get("expiresIn").or(r.get("expires_in"))).parse::<i64>().unwrap_or(3600);
    st.id_expires = now_ms() + (exp - 60) * 1000;
    if let Some(rt) = r["refreshToken"].as_str().or(r["refresh_token"].as_str()) {
        if let Some(s) = st.session.as_mut() {
            s.insert("refreshToken".into(), json!(rt));
        }
    }
}
fn session_get(key: &str) -> Value {
    ST.lock().unwrap().session.as_ref().and_then(|s| s.get(key).cloned()).unwrap_or(Value::Null)
}
/// Whether the profile comes from the server since the launch. The one kept on disk may be older than a change made on the phone.
static TRUE_PROFILE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn session_set(key: &str, v: Value) {
    if key == "profile" {
        TRUE_PROFILE.store(!v.is_null(), std::sync::atomic::Ordering::Relaxed);
    }
    if let Some(s) = ST.lock().unwrap().session.as_mut() {
        s.insert(key.into(), v);
    }
}
fn uid() -> String {
    js_str(Some(&session_get("uid")))
}

/// Token valid for one hour, asked again with the device's token
async fn token() -> R<String> {
    let (cached, refresh) = {
        let st = ST.lock().unwrap();
        let cached = st.id_token.clone().filter(|_| now_ms() < st.id_expires);
        (cached, st.session.as_ref().map(|s| js_str(s.get("refreshToken"))))
    };
    if let Some(t) = cached {
        return Ok(t);
    }
    let Some(refresh) = refresh else { return Err(fail("Tu n’es pas connecté", "SIGNED_OUT")) };
    let url = format!("{}/token?key={}", token_url(), CONFIG.api_key);
    match call(reqwest::Method::POST, &url, Body::Form(&[("grant_type", "refresh_token"), ("refresh_token", &refresh)]), None).await {
        Ok(r) => use_tokens(&r),
        Err(e) => {
            // Password changed or account deleted: sign in again
            if ["TOKEN_EXPIRED", "INVALID_REFRESH_TOKEN", "USER_NOT_FOUND", "USER_DISABLED"].contains(&e.code.as_str()) {
                sign_out();
            }
            return Err(e);
        }
    }
    persist();
    ST.lock().unwrap().id_token.clone().ok_or_else(|| fail("Tu n’es pas connecté", "SIGNED_OUT"))
}

/* ---------- Firestore documents ---------- */

fn to_fields(o: &[(&str, Value)]) -> Value {
    let mut m = Map::new();
    for (k, v) in o {
        let s = match v {
            Value::Null => String::new(),
            Value::String(s) => s.clone(),
            other => js_str(Some(other)),
        };
        m.insert(k.to_string(), if *k == "createdAt" { json!({ "timestampValue": s }) } else { json!({ "stringValue": s }) });
    }
    Value::Object(m)
}
fn from_fields(f: &Value) -> Map<String, Value> {
    f.as_object()
        .into_iter()
        .flatten()
        .map(|(k, v)| {
            let v = if let Some(l) = v.get("arrayValue") {
                Value::Array(l["values"].as_array().into_iter().flatten().filter_map(|x| x.get("stringValue").cloned()).collect())
            } else if let Some(m) = v.get("mapValue") {
                Value::Object(from_fields(&m["fields"]))
            } else {
                v.get("stringValue").or(v.get("timestampValue")).or(v.get("integerValue")).cloned().unwrap_or(json!(""))
            };
            (k.clone(), v)
        })
        .collect()
}
async fn get_doc(p: &str, tok: Option<&str>) -> R<Option<Map<String, Value>>> {
    match call(reqwest::Method::GET, &format!("{}/{}", store_url(), doc_path(p)), Body::None, tok).await {
        Ok(d) => Ok(Some(from_fields(&d["fields"]))),
        Err(e) if e.code == "404" || e.code == "NOT_FOUND" => Ok(None),
        Err(e) => Err(e),
    }
}
fn root() -> String {
    format!("{}/{}", store_url(), doc_path("")).trim_end_matches('/').to_string()
}
async fn commit(writes: Value, tok: &str) -> R<Value> {
    post(&format!("{}:commit", root()), &json!({ "writes": writes }), Some(tok)).await
}

/* ---------- Checks ---------- */

fn clean_pseudo(v: &str) -> String {
    v.trim().to_lowercase()
}
static PSEUDO: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-z0-9._]{3,24}$").unwrap());
fn check_pseudo(p: &str) -> R<()> {
    if PSEUDO.is_match(p) { Ok(()) } else { Err(fail("Pseudo : 3 à 24 caractères, lettres, chiffres, points et tirets bas", "BAD_PSEUDO")) }
}
pub fn age_of(birthdate: &str) -> i32 {
    use chrono::Datelike;
    let Ok(d) = chrono::NaiveDate::parse_from_str(birthdate, "%Y-%m-%d") else { return -1 };
    if birthdate.len() != 10 || d.year() < 1900 {
        return -1;
    }
    let now = chrono::Utc::now().date_naive();
    let mut age = now.year() - d.year();
    if (now.month(), now.day()) < (d.month(), d.day()) {
        age -= 1;
    }
    age
}
fn check_age(birthdate: &str) -> R<()> {
    let age = age_of(birthdate);
    if !(0..=120).contains(&age) {
        return Err(fail("Date de naissance invalide", "BAD_BIRTHDATE"));
    }
    if age < MIN_AGE {
        return Err(fail(format!("Il faut avoir au moins {MIN_AGE} ans pour créer un compte"), "TOO_YOUNG"));
    }
    Ok(())
}
async fn pseudo_free(pseudo: &str, uid: Option<&str>) -> R<bool> {
    let owner = get_doc(&format!("usernames/{pseudo}"), None).await?;
    Ok(match owner {
        None => true,
        Some(o) => uid.is_some() && o.get("uid").and_then(|u| u.as_str()) == uid,
    })
}

/* ---------- Actions ---------- */

pub fn status() -> Value {
    load();
    if !enabled() {
        return json!({ "enabled": false, "user": null });
    }
    let st = ST.lock().unwrap();
    let s = st.session.as_ref();
    let user = s.map(|s| {
        let mut u = json!({ "uid": s.get("uid"), "email": s.get("email"), "provider": s.get("provider").cloned().unwrap_or(json!("password")) });
        if let Some(Value::Object(p)) = s.get("profile") {
            for (k, v) in p {
                u[k] = v.clone();
            }
        }
        u
    });
    let needs = s.map(|s| js_str(s.get("profile").and_then(|p| p.get("pseudo"))).is_empty()).unwrap_or(false);
    json!({
        "enabled": true,
        "providers": { "google": true, "discord": true },
        "user": user,
        "needsProfile": needs,
        "volatile": st.volatile,
        "hints": if needs { s.and_then(|s| s.get("hints").cloned()).unwrap_or(json!({})) } else { Value::Null },
    })
}

/// Pseudo and birth date saved together, the creation date given by the server
async fn write_new_profile(pseudo: &str, birthdate: &str, name: &str) -> R<()> {
    let p = clean_pseudo(pseudo);
    check_pseudo(&p)?;
    check_age(birthdate)?;
    if !pseudo_free(&p, None).await? {
        return Err(fail("Ce pseudo est déjà pris", "PSEUDO_TAKEN"));
    }
    let display: String = name.trim().chars().take(30).collect();
    let display = if display.is_empty() { p.clone() } else { display };
    let profile = json!({ "pseudo": p, "name": display, "bio": "", "avatar": "", "birthdate": birthdate });
    let tok = token().await?;
    let uid = uid();
    let writes = json!([
        { "update": { "name": doc_path(&format!("usernames/{p}")), "fields": to_fields(&[("uid", json!(uid))]) }, "currentDocument": { "exists": false } },
        { "update": { "name": doc_path(&format!("users/{uid}")), "fields": to_fields(&[("pseudo", json!(p)), ("name", json!(display)), ("bio", json!("")), ("avatar", json!("")), ("birthdate", json!(birthdate))]) },
          "currentDocument": { "exists": false }, "updateTransforms": [{ "fieldPath": "createdAt", "setToServerValue": "REQUEST_TIME" }] },
    ]);
    if let Err(e) = commit(writes, &tok).await {
        return Err(if e.code == "OFFLINE" { e } else { fail("Ce pseudo vient d’être pris. Choisis-en un autre.", "PSEUDO_TAKEN") });
    }
    let fresh = get_doc(&format!("users/{uid}"), Some(&tok)).await.ok().flatten().map(Value::Object).unwrap_or(profile);
    session_set("profile", fresh);
    if let Some(s) = ST.lock().unwrap().session.as_mut() {
        s.remove("hints");
    }
    persist();
    Ok(())
}

pub async fn check_pseudo_free(pseudo: &str) -> R<Value> {
    load();
    let p = clean_pseudo(pseudo);
    check_pseudo(&p)?;
    let u = uid();
    Ok(json!({ "free": pseudo_free(&p, (!u.is_empty()).then_some(u.as_str())).await? }))
}

/// First sign-in with Google or Discord: the pseudo and birth date are still to choose
pub async fn complete_profile(form: &Value) -> R<Value> {
    load();
    if ST.lock().unwrap().session.is_none() {
        return Err(fail("Tu n’es pas connecté", "SIGNED_OUT"));
    }
    let name = {
        let n = js_str(form.get("name"));
        if n.is_empty() { js_str(session_get("hints").get("name")) } else { n }
    };
    write_new_profile(&js_str(form.get("pseudo")), &js_str(form.get("birthdate")), &name).await?;
    Ok(status())
}

/// Account role (owner, admin): only set from the Firebase console, nobody can give it to themselves
async fn fetch_role(tok: &str) {
    match get_doc(&format!("roles/{}", uid()), Some(tok)).await {
        Err(e) if e.code == "OFFLINE" => {}
        r => {
            let role = r.ok().flatten().and_then(|d| d.get("role").and_then(|r| r.as_str()).map(String::from)).filter(|r| r == "owner" || r == "admin");
            // Team accounts wear every skin: the protected ones come from a document only they can read
            let skins = match &role {
                Some(_) => match get_doc("extras/skins", Some(tok)).await {
                    Err(e) if e.code == "OFFLINE" => session_get("extras"),
                    d => json!(extra_ids(d.ok().flatten().and_then(|d| d.get("ids").and_then(|v| v.as_str()).map(String::from)).as_deref())),
                },
                None => Value::Null,
            };
            session_set("role", json!(role));
            session_set("extras", skins);
        }
    }
}
fn extra_ids(list: Option<&str>) -> Vec<String> {
    list.unwrap_or("").split_whitespace().filter(|id| id.len() == 16 && LOOK_VAL.is_match(id)).take(50).map(String::from).collect()
}
pub fn account_extras() -> Value {
    load();
    if session_get("role").is_string() { session_get("extras") } else { Value::Null }
}
pub fn account_role() -> Option<String> {
    load();
    session_get("role").as_str().map(String::from)
}

async fn after_social(r: Value, provider: &str, hints: Value) -> R<Value> {
    let email = r["email"].as_str().map(String::from).unwrap_or_else(|| js_str(hints.get("email")));
    ST.lock().unwrap().session = Some(
        json!({ "uid": r["localId"], "email": email, "refreshToken": r["refreshToken"], "profile": null, "provider": provider, "hints": hints })
            .as_object()
            .cloned()
            .unwrap(),
    );
    use_tokens(&r);
    let tok = ST.lock().unwrap().id_token.clone().unwrap_or_default();
    let profile = get_doc(&format!("users/{}", uid()), Some(&tok)).await?;
    session_set("profile", profile.map(Value::Object).unwrap_or(Value::Null));
    fetch_role(&tok).await;
    persist();
    Ok(status())
}
pub async fn sign_in_with_google(post_body: String) -> R<Value> {
    load();
    let r = auth("signInWithIdp", json!({ "postBody": post_body, "requestUri": "http://localhost", "returnSecureToken": true, "returnIdpCredential": true })).await?;
    if r["needConfirmation"] == true {
        return Err(fail("Un compte existe déjà avec ce mail. Connecte-toi avec ton mot de passe.", "EMAIL_EXISTS"));
    }
    let email = js_str(r.get("email"));
    let name = r["displayName"].as_str().or(r["fullName"].as_str()).unwrap_or("").to_string();
    let hints = json!({ "name": name, "email": email, "photo": js_str(r.get("photoUrl")), "pseudo": email.split('@').next().unwrap_or("") });
    after_social(r, "google", hints).await
}
pub async fn sign_in_with_discord(d: Value) -> R<Value> {
    load();
    let mut r = auth("signInWithCustomToken", json!({ "token": d["customToken"], "returnSecureToken": true })).await?;
    if r["localId"].is_null() {
        // The answer does not always give the id: it is in the token
        let id = r["idToken"].as_str().and_then(|t| t.split('.').nth(1)).and_then(|p| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(p.trim_end_matches('=')).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|j| j["user_id"].clone());
        if let Some(id) = id {
            r["localId"] = id;
        }
    }
    let p = &d["profile"];
    let user = js_str(p.get("username"));
    let hints = json!({ "name": js_str(p.get("name")), "email": js_str(p.get("email")), "photo": js_str(p.get("avatar")), "pseudo": user, "handle": user });
    after_social(r, "discord", hints).await
}

pub async fn sign_up(form: &Value, name: &str) -> R<Value> {
    load();
    let p = clean_pseudo(&js_str(form.get("pseudo")));
    check_pseudo(&p)?;
    let password = js_str(form.get("password"));
    if password.chars().count() < 8 {
        return Err(fail("Mot de passe trop court : au moins 8 caractères", "WEAK_PASSWORD"));
    }
    let birthdate = js_str(form.get("birthdate"));
    check_age(&birthdate)?;
    if !pseudo_free(&p, None).await? {
        return Err(fail("Ce pseudo est déjà pris", "PSEUDO_TAKEN"));
    }
    let r = auth("signUp", json!({ "email": js_str(form.get("email")).trim(), "password": password, "returnSecureToken": true })).await?;
    ST.lock().unwrap().session = Some(json!({ "uid": r["localId"], "email": r["email"], "refreshToken": r["refreshToken"], "profile": null, "provider": "password" }).as_object().cloned().unwrap());
    use_tokens(&r);
    if let Err(e) = write_new_profile(&p, &birthdate, name).await {
        // Pseudo taken meanwhile: the account is removed so the email stays free
        let tok = ST.lock().unwrap().id_token.clone();
        let _ = auth("delete", json!({ "idToken": tok })).await;
        let mut st = ST.lock().unwrap();
        st.session = None;
        st.id_token = None;
        return Err(e);
    }
    Ok(status())
}

pub async fn sign_in(form: &Value) -> R<Value> {
    load();
    let r = auth("signInWithPassword", json!({ "email": js_str(form.get("email")).trim(), "password": js_str(form.get("password")), "returnSecureToken": true })).await?;
    ST.lock().unwrap().session = Some(json!({ "uid": r["localId"], "email": r["email"], "refreshToken": r["refreshToken"], "profile": null, "provider": "password" }).as_object().cloned().unwrap());
    use_tokens(&r);
    let tok = ST.lock().unwrap().id_token.clone().unwrap_or_default();
    let profile = get_doc(&format!("users/{}", uid()), Some(&tok)).await?;
    session_set("profile", profile.map(Value::Object).unwrap_or(Value::Null));
    fetch_role(&tok).await;
    persist();
    Ok(status())
}

pub async fn reset_password(email: &str) -> R<Value> {
    auth("sendOobCode", json!({ "requestType": "PASSWORD_RESET", "email": email.trim() })).await?;
    Ok(json!(true))
}

pub fn sign_out() -> Value {
    load();
    {
        let mut st = ST.lock().unwrap();
        st.session = None;
        st.id_token = None;
    }
    persist();
    status()
}

/// At launch: renews the sign-in and takes the account's profile.
/// Without Internet, keeps the sign-in and profile from last time.
pub async fn refresh() -> Value {
    load();
    if !enabled() || ST.lock().unwrap().session.is_none() {
        return status();
    }
    let r: R<()> = async {
        let tok = token().await?;
        if let Some(p) = get_doc(&format!("users/{}", uid()), Some(&tok)).await? {
            session_set("profile", Value::Object(p));
        }
        fetch_role(&tok).await;
        persist();
        Ok(())
    }
    .await;
    if let Err(e) = r {
        if e.code != "OFFLINE" {
            eprintln!("compte : {}", e.message);
        }
    }
    status()
}

/// Pseudo, name, bio and picture sent to the account. Changing pseudo frees the old one.
/// avatar: None = unchanged, Some("") = removed
pub async fn save_profile(pseudo: &str, name: &str, bio: &str, avatar: Option<String>) -> R<Value> {
    load();
    if ST.lock().unwrap().session.is_none() {
        return Ok(status());
    }
    let tok = token().await?;
    let before = session_get("profile").as_object().cloned().unwrap_or_default();
    let old = js_str(before.get("pseudo"));
    let p = clean_pseudo(if pseudo.is_empty() { &old } else { pseudo });
    check_pseudo(&p)?;
    let mut next = before.clone();
    next.insert("pseudo".into(), json!(p));
    next.insert("name".into(), json!(name.chars().take(30).collect::<String>()));
    next.insert("bio".into(), json!(bio.chars().take(80).collect::<String>()));
    if let Some(a) = &avatar {
        next.insert("avatar".into(), json!(a));
    }
    let uid = uid();
    let mut writes = vec![];
    if p != old {
        if !pseudo_free(&p, Some(&uid)).await? {
            return Err(fail("Ce pseudo est déjà pris", "PSEUDO_TAKEN"));
        }
        writes.push(json!({ "update": { "name": doc_path(&format!("usernames/{p}")), "fields": to_fields(&[("uid", json!(uid))]) }, "currentDocument": { "exists": false } }));
        if !old.is_empty() {
            writes.push(json!({ "delete": doc_path(&format!("usernames/{old}")) }));
        }
    }
    // Only these fields change: the birth date and creation date stay the server's
    let mut mask = vec!["pseudo", "name", "bio"];
    if avatar.is_some() {
        mask.push("avatar");
    }
    let fields: Vec<(&str, Value)> = mask.iter().map(|k| (*k, next.get(*k).cloned().unwrap_or(json!("")))).collect();
    writes.push(json!({ "update": { "name": doc_path(&format!("users/{uid}")), "fields": to_fields(&fields) }, "updateMask": { "fieldPaths": mask }, "currentDocument": { "exists": true } }));
    if let Err(e) = commit(Value::Array(writes), &tok).await {
        return Err(if e.code == "OFFLINE" {
            fail("Pas de connexion : ton profil sera envoyé à ton compte plus tard.", "OFFLINE")
        } else if ["PERMISSION_DENIED", "ALREADY_EXISTS", "FAILED_PRECONDITION"].contains(&e.code.as_str()) {
            fail("Ce pseudo est déjà pris", "PSEUDO_TAKEN")
        } else {
            e
        });
    }
    session_set("profile", Value::Object(next));
    persist();
    Ok(status())
}

/* ---------- Message to everyone, and reports ---------- */

fn time_of(f: &Value) -> i64 {
    f["timestampValue"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).map(|d| d.timestamp_millis()).unwrap_or(0)
}
fn sv(v: impl Into<String>) -> Value {
    json!({ "stringValue": v.into() })
}
fn cut(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// The owner's message, readable by everyone (even without an account)
pub async fn get_announce() -> Value {
    if !enabled() {
        return Value::Null;
    }
    match call(reqwest::Method::GET, &format!("{}/{}", store_url(), doc_path("config/announce")), Body::None, None).await {
        Ok(d) => {
            let text = d["fields"]["text"]["stringValue"].as_str().unwrap_or("").to_string();
            if text.is_empty() { Value::Null } else { json!({ "text": text, "at": time_of(&d["fields"]["at"]) }) }
        }
        Err(_) => Value::Null,
    }
}
pub async fn set_announce(text: &str) -> R<Value> {
    let t = cut(text.trim(), 280);
    let tok = token().await?;
    commit(json!([{ "update": { "name": doc_path("config/announce"), "fields": { "text": sv(t), "by": sv(uid()) } }, "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }] }]), &tok).await?;
    Ok(get_announce().await)
}
/// « Ça ne marche pas »: the broken link goes to the owner
pub async fn send_report(url: &str, error: &str, version: &str, os: &str) -> R<()> {
    if ST.lock().unwrap().session.is_none() {
        return Err(fail("Connecte-toi pour envoyer un signalement", "SIGNED_OUT"));
    }
    let tok = token().await?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let pseudo = js_str(session_get("profile").get("pseudo"));
    commit(
        json!([{
            "update": { "name": doc_path(&format!("reports/{id}")), "fields": { "url": sv(cut(url, 2000)), "error": sv(cut(error, 500)), "version": sv(cut(version, 20)), "os": sv(cut(os, 20)), "uid": sv(uid()), "pseudo": sv(pseudo) } },
            "currentDocument": { "exists": false },
            "updateTransforms": [{ "fieldPath": "at", "setToServerValue": "REQUEST_TIME" }],
        }]),
        &tok,
    )
    .await?;
    Ok(())
}
pub async fn list_reports() -> R<Value> {
    let tok = token().await?;
    let body = json!({ "structuredQuery": { "from": [{ "collectionId": "reports" }], "orderBy": [{ "field": { "fieldPath": "at" }, "direction": "DESCENDING" }], "limit": 100 } });
    let rows = post(&format!("{}:runQuery", root()), &body, Some(&tok)).await?;
    let list: Vec<Value> = rows
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| r.get("document"))
        .map(|d| {
            let f = &d["fields"];
            let g = |k: &str| f[k]["stringValue"].as_str().unwrap_or("").to_string();
            json!({ "id": d["name"].as_str().unwrap_or("").rsplit('/').next(), "url": g("url"), "error": g("error"), "version": g("version"), "os": g("os"), "pseudo": g("pseudo"), "at": time_of(&f["at"]) })
        })
        .collect();
    Ok(Value::Array(list))
}
pub async fn delete_report(id: &str) -> R<()> {
    if id.len() != 32 || !id.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) {
        return Err(fail("Signalement inconnu", "BAD_ID"));
    }
    let tok = token().await?;
    call(reqwest::Method::DELETE, &format!("{}/{}", store_url(), doc_path(&format!("reports/{id}"))), Body::None, Some(&tok)).await?;
    Ok(())
}

/* ---------- Konverto visible to others ---------- */

const LOOK_KEYS: [&str; 10] = ["head", "face", "neck", "outfit", "back", "ears", "fx", "body", "accent", "skin"];
static LOOK_VAL: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-z0-9]{0,16}$").unwrap());
fn clean_look(l: &Value) -> Value {
    let mut m = Map::new();
    for k in LOOK_KEYS {
        if let Some(v) = l.get(k).and_then(|v| v.as_str()).filter(|v| LOOK_VAL.is_match(v)) {
            m.insert(k.into(), json!(v));
        }
    }
    Value::Object(m)
}
/// The admin and owner skins are only shown to friends when the account really has the role
fn role_look(l: &Value, role: Option<&str>) -> Value {
    let mut v = clean_look(l);
    let allowed = match v["skin"].as_str() {
        Some("owner") => role == Some("owner"),
        Some("admin") => matches!(role, Some("owner" | "admin")),
        _ => true,
    };
    if !allowed {
        v.as_object_mut().map(|m| m.remove("skin"));
    }
    v
}
pub async fn publish_look(d: &Value) -> R<bool> {
    let pseudo = js_str(session_get("profile").get("pseudo"));
    if pseudo.is_empty() {
        return Ok(false);
    }
    let tok = token().await?;
    let level = crate::util::js_int(d.get("level")).unwrap_or(0).clamp(1, 99);
    let trophies = crate::util::js_int(d.get("trophies")).unwrap_or(0).clamp(0, 99);
    let fields = json!({ "pseudo": sv(pseudo), "look": sv(role_look(&d["look"], account_role().as_deref()).to_string()), "level": sv(level.to_string()), "trophies": sv(trophies.to_string()) });
    commit(json!([{ "update": { "name": doc_path(&format!("looks/{}", uid())), "fields": fields } }]), &tok).await?;
    Ok(true)
}
/* ---------- Google and Discord: the sign-in page opens in the real browser ---------- */

pub async fn google() -> R<Value> {
    let _awake = crate::shell::SignIn::start().await;
    let post_body = crate::oauth::google(&CONFIG.google_client_id, &CONFIG.auth_server).await?;
    sign_in_with_google(post_body).await
}
pub async fn discord() -> R<Value> {
    let _awake = crate::shell::SignIn::start().await;
    let d = crate::oauth::discord(&CONFIG.discord_client_id, &CONFIG.auth_server).await?;
    sign_in_with_discord(d).await
}

/* ---------- Friends ---------- */
// requests/{from}_{to}: a friend request waiting for an answer
// friends/{a}_{b} (a < b): two accounts that are friends
// transfers/{id}: a file one friend offers to another (sent directly, computer to computer)

fn pair(x: &str, y: &str) -> String {
    if x < y { format!("{x}_{y}") } else { format!("{y}_{x}") }
}
fn me_pseudo() -> String {
    js_str(session_get("profile").get("pseudo"))
}
fn need_pseudo() -> R<String> {
    let p = me_pseudo();
    if p.is_empty() {
        return Err(fail("Choisis d’abord un pseudo", "NO_PSEUDO"));
    }
    Ok(p)
}
static ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9:-]{6,64}$").unwrap());
fn check_id(id: &str) -> R<()> {
    if ID.is_match(id) { Ok(()) } else { Err(fail("Compte introuvable", "BAD_ID")) }
}
/// Documents of a collection where one field equals a value
async fn query(collection: &str, field: &str, value: &str, tok: &str) -> R<Vec<(String, Map<String, Value>)>> {
    query_op(collection, field, "EQUAL", value, tok).await
}
async fn query_op(collection: &str, field: &str, op: &str, value: &str, tok: &str) -> R<Vec<(String, Map<String, Value>)>> {
    let body = json!({ "structuredQuery": {
        "from": [{ "collectionId": collection }],
        "where": { "fieldFilter": { "field": { "fieldPath": field }, "op": op, "value": sv(value) } },
        "limit": 200
    }});
    let r = post(&format!("{}:runQuery", root()), &body, Some(tok)).await?;
    Ok(r.as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let d = row.get("document")?;
            let id = d["name"].as_str()?.rsplit('/').next()?.to_string();
            Some((id, from_fields(&d["fields"])))
        })
        .collect())
}
async fn uid_of(pseudo: &str, tok: &str) -> R<(String, String)> {
    let p = clean_pseudo(pseudo.trim_start_matches('@'));
    if !PSEUDO.is_match(&p) {
        return Err(fail("Pseudo invalide", "BAD_PSEUDO"));
    }
    let owner = get_doc(&format!("usernames/{p}"), Some(tok)).await?;
    match owner.and_then(|o| o.get("uid").and_then(|u| u.as_str()).map(String::from)).filter(|u| !u.is_empty()) {
        Some(u) => Ok((u, p)),
        None => Err(fail(format!("Personne ne s’appelle @{p}"), "NOT_FOUND")),
    }
}
fn look_of(d: &Map<String, Value>) -> Value {
    let look = serde_json::from_str::<Value>(&js_str(d.get("look"))).map(|l| clean_look(&l)).unwrap_or(json!({}));
    let num = |k: &str, def: i64| js_str(d.get(k)).parse::<f64>().ok().filter(|n| *n != 0.0).map(|n| n as i64).unwrap_or(def);
    json!({ "look": look, "level": num("level", 1), "trophies": num("trophies", 0) })
}

/// Friends, requests and files waiting, in one go
/// `near`: the friends are on screen, so their Konverto is asked again more often
pub async fn friends_state(near: bool) -> R<Value> {
    let tok = token().await?;
    let me = uid();
    let _ = social::publish_card(&tok).await; // friends see my profile
    let (fa, fb, inc, out, tr, unread, groups) = tokio::join!(
        query("friends", "a", &me, &tok),
        query("friends", "b", &me, &tok),
        query("requests", "to", &me, &tok),
        query("requests", "from", &me, &tok),
        query("transfers", "to", &me, &tok),
        social::unread(&me, &tok),
        groups::mine(&me, &tok),
    );
    groups::rename_me(&groups, &tok).await;
    let mut friends = vec![];
    for (_, d) in fa?.into_iter().chain(fb?) {
        let (other, pseudo) = if js_str(d.get("a")) == me { (js_str(d.get("b")), js_str(d.get("pb"))) } else { (js_str(d.get("a")), js_str(d.get("pa"))) };
        friends.push((other, pseudo, js_str(d.get("at"))));
    }
    // Their Konverto, all at once
    let looks = futures_util::future::join_all(friends.iter().map(|(u, _, _)| social::look_cached(u, &tok, near))).await;
    let friends: Vec<Value> = friends
        .into_iter()
        .zip(looks)
        .map(|((u, p, at), l)| {
            // The pseudo kept with the friendship may be old
            let today = l.as_ref().map(|d| js_str(d.get("pseudo"))).filter(|x| PSEUDO.is_match(x));
            let mut v = l.map(|d| look_of(&d)).unwrap_or(json!({ "look": null, "level": 1, "trophies": 0 }));
            v["uid"] = json!(&u);
            v["pseudo"] = json!(today.unwrap_or(p));
            v["since"] = json!(at.parse::<i64>().unwrap_or(0));
            v["unread"] = json!(unread.contains(&u));
            v
        })
        .collect();
    let person = |(_, d): (String, Map<String, Value>), side: &str| json!({ "uid": js_str(d.get(side)), "pseudo": js_str(d.get(if side == "from" { "fromPseudo" } else { "toPseudo" })) });
    let incoming: Vec<Value> = inc?.into_iter().map(|r| person(r, "from")).collect();
    let outgoing: Vec<Value> = out?.into_iter().map(|r| person(r, "to")).collect();
    let now = now_ms();
    let mut transfers = vec![];
    for (id, d) in tr? {
        let at = js_str(d.get("at")).parse::<i64>().unwrap_or(0);
        if now - at > 15 * 60_000 {
            let _ = commit(json!([{ "delete": doc_path(&format!("transfers/{id}")) }]), &tok).await; // forgotten
            continue;
        }
        if js_str(d.get("status")) != "offer" {
            continue;
        }
        transfers.push(json!({ "id": id, "from": js_str(d.get("from")), "fromPseudo": js_str(d.get("fromPseudo")), "name": js_str(d.get("name")), "size": js_str(d.get("size")).parse::<i64>().unwrap_or(0), "at": at }));
    }
    Ok(json!({ "friends": friends, "incoming": incoming, "outgoing": outgoing, "transfers": transfers, "groups": groups }))
}
async fn get_doc_owned(p: String, tok: String) -> R<Option<Map<String, Value>>> {
    get_doc(&p, Some(&tok)).await
}

/// Ask someone to be friends (or accept straight away if they already asked)
pub async fn friend_add(pseudo: &str) -> R<Value> {
    let mine = need_pseudo()?;
    let tok = token().await?;
    let me = uid();
    let (other, p) = uid_of(pseudo, &tok).await?;
    if other == me {
        return Err(fail("C’est toi ! Ajoute plutôt un ami", "SELF"));
    }
    if get_doc(&format!("friends/{}", pair(&me, &other)), Some(&tok)).await?.is_some() {
        return Err(fail(format!("@{p} est déjà ton ami"), "ALREADY"));
    }
    if get_doc(&format!("requests/{other}_{me}"), Some(&tok)).await?.is_some() {
        friend_accept(&other).await?;
        return Ok(json!({ "accepted": p }));
    }
    let fields = json!({ "from": sv(&me), "to": sv(&other), "fromPseudo": sv(mine), "toPseudo": sv(&p), "at": sv(now_ms().to_string()) });
    match commit(json!([{ "update": { "name": doc_path(&format!("requests/{me}_{other}")), "fields": fields }, "currentDocument": { "exists": false } }]), &tok).await {
        Err(e) if e.code == "FAILED_PRECONDITION" || e.code == "ALREADY_EXISTS" => Err(fail(format!("Tu as déjà demandé @{p} en ami"), "ALREADY")),
        Err(e) if e.code == "PERMISSION_DENIED" => Err(fail(format!("Tu ne peux pas ajouter @{p}"), "BLOCKED")),
        Err(e) => Err(e),
        Ok(_) => {
            social::ring(json!({ "kind": "ask", "to": other }));
            Ok(json!({ "sent": p }))
        }
    }
}
pub async fn friend_accept(other: &str) -> R<()> {
    check_id(other)?;
    let mine = need_pseudo()?;
    let tok = token().await?;
    let me = uid();
    let Some(req) = get_doc(&format!("requests/{other}_{me}"), Some(&tok)).await? else {
        return Err(fail("Cette demande n’existe plus", "NOT_FOUND"));
    };
    let theirs = js_str(req.get("fromPseudo"));
    let (a, b) = if me.as_str() < other { (me.clone(), other.to_string()) } else { (other.to_string(), me.clone()) };
    let (pa, pb) = if a == me { (mine, theirs) } else { (theirs, mine) };
    let fields = json!({ "a": sv(&a), "b": sv(&b), "pa": sv(pa), "pb": sv(pb), "at": sv(now_ms().to_string()) });
    commit(
        json!([
            { "update": { "name": doc_path(&format!("friends/{a}_{b}")), "fields": fields } },
            { "delete": doc_path(&format!("requests/{other}_{me}")) },
        ]),
        &tok,
    )
    .await?;
    Ok(())
}
/// Refuse a request, cancel one, or remove a friend
pub async fn friend_drop(kind: &str, other: &str) -> R<()> {
    check_id(other)?;
    let tok = token().await?;
    let me = uid();
    let path = match kind {
        "decline" => format!("requests/{other}_{me}"),
        "cancel" => format!("requests/{me}_{other}"),
        _ => format!("friends/{}", pair(&me, other)),
    };
    commit(json!([{ "delete": doc_path(&path) }]), &tok).await?;
    Ok(())
}
/* ---------- Files between friends ---------- */

pub async fn transfer_create(to: &str, name: &str, size: i64, offer: &str) -> R<String> {
    check_id(to)?;
    let mine = need_pseudo()?;
    if offer.len() > 18000 {
        return Err(fail("Connexion impossible avec ton ami", "BIG_OFFER"));
    }
    let tok = token().await?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let fields = json!({ "from": sv(uid()), "to": sv(to), "fromPseudo": sv(mine), "name": sv(cut(name, 200)), "size": sv(size.max(0).to_string()), "offer": sv(offer), "answer": sv(""), "status": sv("offer"), "at": sv(now_ms().to_string()) });
    commit(json!([{ "update": { "name": doc_path(&format!("transfers/{id}")), "fields": fields }, "currentDocument": { "exists": false } }]), &tok).await?;
    social::ring(json!({ "kind": "file", "to": to, "id": id }));
    Ok(id)
}
pub async fn transfer_get(id: &str) -> R<Value> {
    check_id(id)?;
    let tok = token().await?;
    match get_doc(&format!("transfers/{id}"), Some(&tok)).await? {
        Some(d) => Ok(json!({ "status": js_str(d.get("status")), "offer": js_str(d.get("offer")), "answer": js_str(d.get("answer")), "name": js_str(d.get("name")), "size": js_str(d.get("size")).parse::<i64>().unwrap_or(0), "fromPseudo": js_str(d.get("fromPseudo")) })),
        None => Ok(json!({ "status": "gone" })),
    }
}
pub async fn transfer_answer(id: &str, answer: &str) -> R<()> {
    check_id(id)?;
    if answer.len() > 18000 {
        return Err(fail("Connexion impossible avec ton ami", "BIG_OFFER"));
    }
    let tok = token().await?;
    commit(
        json!([{ "update": { "name": doc_path(&format!("transfers/{id}")), "fields": { "answer": sv(answer), "status": sv("answer") } }, "updateMask": { "fieldPaths": ["answer", "status"] }, "currentDocument": { "exists": true } }]),
        &tok,
    )
    .await?;
    Ok(())
}
pub async fn transfer_delete(id: &str) -> R<()> {
    check_id(id)?;
    let tok = token().await?;
    commit(json!([{ "delete": doc_path(&format!("transfers/{id}")) }]), &tok).await?;
    Ok(())
}

#[cfg(test)]
mod look_tests {
    use super::*;

    #[test]
    fn role_skins_need_the_role() {
        let skin = |s: &str, role| role_look(&json!({ "skin": s, "head": "cap", "face": "glasses3d", "outfit": "hoodie" }), role);
        assert_eq!(skin("owner", None).get("skin"), None);
        assert_eq!(skin("owner", Some("admin")).get("skin"), None);
        assert_eq!(skin("owner", Some("owner"))["skin"], "owner");
        assert_eq!(skin("admin", Some("admin"))["skin"], "admin");
        assert_eq!(skin("lava", None)["skin"], "lava");
        assert_eq!(skin("lava", None)["face"], "glasses3d");
        assert_eq!(skin("lava", None)["outfit"], "hoodie");
    }
    #[test]
    fn extra_ids_are_checked() {
        assert_eq!(extra_ids(Some("abcdefgh12345678  ../etc/passwd abc\n0123456789abcdef")), ["abcdefgh12345678", "0123456789abcdef"]);
        assert!(extra_ids(None).is_empty());
    }
}
