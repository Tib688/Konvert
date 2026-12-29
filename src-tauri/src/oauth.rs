// Sign-in with Google or Discord: the sign-in page opens in the real browser, then comes back
// to Konvert on a local address (127.0.0.1) that only this computer sees.
use crate::account::{client, fail, Fail};
use base64::Engine;
use once_cell::sync::Lazy;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

const DISCORD_PORT: u16 = 53134; // declared as is in the Discord app
const URL: base64::engine::GeneralPurpose = base64::engine::general_purpose::URL_SAFE_NO_PAD;

/// Only one sign-in at a time
static PENDING: Lazy<Mutex<Option<oneshot::Sender<()>>>> = Lazy::new(Default::default);

fn random_b64(n: usize) -> String {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    URL.encode(b)
}

fn page(title: &str, text: &str) -> String {
    // On a phone, straight back to the app; the button is for browsers that wait for a tap
    let back = if cfg!(target_os = "android") {
        format!("<a href=\"konvert://open\">{}</a><script>location.href='konvert://open'</script>", crate::i18n::t("Ouvrir Konvert pour continuer"))
    } else {
        String::new()
    };
    format!(
        "<!doctype html><html lang=\"{}\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{title}</title>\
<style>body{{margin:0;height:100vh;display:grid;place-items:center;background:#141414;color:#f2f2f2;font:15px/1.5 -apple-system,system-ui,\"Segoe UI\",sans-serif}}\
main{{text-align:center;max-width:360px;padding:24px}}h1{{font-size:22px;margin:0 0 8px}}p{{margin:0;color:#a3a3a3}}a{{display:inline-block;margin-top:24px;padding:12px 20px;border-radius:12px;background:#c6f45c;color:#0c0e13;font-weight:600;text-decoration:none}}</style>\
<main><h1>{title}</h1><p>{text}</p>{back}</main></html>",
        crate::i18n::lang()
    )
}

pub fn cancel() -> bool {
    match PENDING.lock().unwrap().take() {
        Some(tx) => {
            let _ = tx.send(());
            true
        }
        None => false,
    }
}

/// Reads one request. None when it is not the sign-in coming back (icon, empty connection…)
async fn read_return(mut sock: TcpStream, path: &str) -> Option<(TcpStream, url::Url)> {
    let (mut req, mut buf) = (Vec::new(), [0u8; 4096]);
    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = sock.read(&mut buf).await.ok()?;
        if n == 0 || req.len() > 64 * 1024 {
            return None;
        }
        req.extend_from_slice(&buf[..n]);
    }
    let req = String::from_utf8_lossy(&req).to_string();
    let target = req.split_whitespace().nth(1).unwrap_or("/");
    match url::Url::parse(&format!("http://127.0.0.1{target}")).ok().filter(|u| u.path() == path) {
        Some(u) => Some((sock, u)),
        None => {
            let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            None
        }
    }
}

/// Opens the sign-in page and waits for the return with the code
async fn wait_for_code(port: u16, path: &str, build: impl FnOnce(&str, &str) -> String) -> Result<(String, String), Fail> {
    cancel();
    let listener = TcpListener::bind(("127.0.0.1", port)).await.map_err(|_| {
        fail(
            if port != 0 { "Konvert n’arrive pas à ouvrir la connexion (le port est déjà utilisé). Ferme les autres applis et réessaie." } else { "Konvert n’arrive pas à ouvrir la connexion." },
            "PORT",
        )
    })?;
    let real_port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let redirect = format!("http://127.0.0.1:{real_port}{path}");
    let state = random_b64(16);
    let (tx, mut cancelled) = oneshot::channel();
    *PENDING.lock().unwrap() = Some(tx);
    let url = build(&redirect, &state);
    if crate::util::dev_env("KONVERT_OAUTH_FAKE").is_some() {
        // Tests: the browser's return is simulated instead of opening it
        let fake = format!("{redirect}?code=faux-code&state={state}");
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(600)).await;
            let _ = reqwest::get(fake).await;
        });
    } else {
        crate::shell::open_link(&url);
    }
    let deadline = tokio::time::sleep(Duration::from_secs(5 * 60));
    tokio::pin!(deadline);
    let (answer, mut answers) = tokio::sync::mpsc::channel::<(TcpStream, url::Url)>(4);
    loop {
        tokio::select! {
            _ = &mut cancelled => return Err(fail("Connexion annulée", "CANCELLED")),
            _ = &mut deadline => {
                PENDING.lock().unwrap().take();
                return Err(fail("Connexion trop longue. Réessaie.", "TIMEOUT"));
            }
            conn = listener.accept() => {
                let Ok((sock, _)) = conn else { continue };
                // Each connection on its own: browsers also open empty ones in advance,
                // and waiting for those would hold up the real answer
                let (tx, path) = (answer.clone(), path.to_string());
                tokio::spawn(async move {
                    if let Ok(Some(found)) = tokio::time::timeout(Duration::from_secs(15), read_return(sock, &path)).await {
                        let _ = tx.send(found).await;
                    }
                });
            }
            Some((mut sock, u)) = answers.recv() => {
                let q = |k: &str| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string());
                let code = q("code").filter(|_| q("state").as_deref() == Some(state.as_str()));
                let html = if code.is_some() {
                    page(&crate::i18n::t("C’est bon !"), &crate::i18n::t(if cfg!(target_os = "android") { "Tu es connecté. Retourne sur Konvert." } else { "Tu es connecté. Tu peux fermer cet onglet et retourner sur Konvert." }))
                } else {
                    page(&crate::i18n::t("Connexion annulée"), &crate::i18n::t("Retourne sur Konvert pour réessayer."))
                };
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", html.len());
                let _ = sock.write_all(head.as_bytes()).await;
                let _ = sock.write_all(html.as_bytes()).await;
                let _ = sock.shutdown().await;
                PENDING.lock().unwrap().take();
                return match code {
                    Some(c) => Ok((c, redirect)),
                    None => Err(fail(if q("error").as_deref() == Some("access_denied") { "Connexion annulée" } else { "La connexion n’a pas abouti. Réessaie." }, "CANCELLED")),
                };
            }
        }
    }
}

pub(crate) async fn ask_server(url: &str, body: Value, who: &str) -> Result<Value, Fail> {
    let res = client()
        .post(url)
        .json(&body)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| fail("Pas de connexion Internet. Vérifie ta connexion et réessaie.", "OFFLINE"))?;
    let ok = res.status().is_success();
    let data: Value = res.json().await.unwrap_or(json!({}));
    if !ok {
        let msg = data["error"].as_str().map(String::from).unwrap_or_else(|| format!("{who} ne répond pas pour le moment. Réessaie dans un moment."));
        return Err(fail(msg, "SERVER"));
    }
    Ok(data)
}

fn query(pairs: &[(&str, &str)]) -> String {
    url::form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs).finish()
}

/// Google: code with PKCE, exchanged by Konvert's server (which keeps the Google secret)
pub async fn google(client_id: &str, server: &str) -> Result<String, Fail> {
    let verifier = random_b64(32);
    let challenge = URL.encode(Sha256::digest(verifier.as_bytes()));
    let (code, redirect) = wait_for_code(0, "/", |redirect, state| {
        format!(
            "https://accounts.google.com/o/oauth2/v2/auth?{}",
            query(&[
                ("client_id", client_id), ("redirect_uri", redirect), ("response_type", "code"), ("scope", "openid email profile"),
                ("code_challenge", &challenge), ("code_challenge_method", "S256"), ("state", state), ("prompt", "select_account"),
            ])
        )
    })
    .await?;
    let t = ask_server(&format!("{server}/api/google"), json!({ "code": code, "verifier": verifier, "redirectUri": redirect }), "Google").await?;
    let enc = |v: &Value| percent_encoding::utf8_percent_encode(v.as_str().unwrap_or(""), percent_encoding::NON_ALPHANUMERIC).to_string();
    Ok(format!("id_token={}&access_token={}&providerId=google.com", enc(&t["id_token"]), enc(&t["access_token"])))
}

/// Discord: the code is exchanged by Konvert's server, which alone knows the Discord secret
pub async fn discord(client_id: &str, server: &str) -> Result<Value, Fail> {
    let (code, redirect) = wait_for_code(DISCORD_PORT, "/discord", |redirect, state| {
        format!(
            "https://discord.com/oauth2/authorize?{}",
            query(&[("client_id", client_id), ("redirect_uri", redirect), ("response_type", "code"), ("scope", "identify email"), ("state", state), ("prompt", "none")])
        )
    })
    .await?;
    let data = ask_server(&format!("{server}/api/discord"), json!({ "code": code, "redirectUri": redirect }), "Discord").await?;
    if data["customToken"].as_str().unwrap_or("").is_empty() {
        return Err(fail("Discord ne répond pas pour le moment. Réessaie dans un moment.", "DISCORD"));
    }
    Ok(data) // { customToken, profile: { username, name, email, avatar } }
}

/// Discord, only to receive the news: the same page also adds the Konvert bot, so it can write.
/// The server ties this Discord account to the signed-in Konvert account.
pub async fn discord_link(client_id: &str, server: &str, id_token: &str) -> Result<Value, Fail> {
    let (code, redirect) = wait_for_code(DISCORD_PORT, "/discord", |redirect, state| {
        format!(
            "https://discord.com/oauth2/authorize?{}",
            query(&[("client_id", client_id), ("redirect_uri", redirect), ("response_type", "code"), ("scope", "identify applications.commands"), ("integration_type", "1"), ("state", state)])
        )
    })
    .await?;
    ask_server(&format!("{server}/api/discord"), json!({ "idToken": id_token, "code": code, "redirectUri": redirect, "lang": crate::i18n::lang() }), "Discord").await
}
