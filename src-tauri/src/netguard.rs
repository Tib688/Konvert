// Keeps downloads on the public Internet. A page can redirect towards the home network, and a
// site's name can suddenly point to it (DNS rebinding): checking the link alone is not enough.
// yt-dlp and ffmpeg therefore go through this small local relay, which resolves each name itself,
// refuses private addresses, and connects to the very address it has just checked.
// Only a private address typed by the person (a NAS, a local server) is let through, for that host.
use once_cell::sync::Lazy;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

pub const REFUSED: &str = "Ce lien n’est pas une adresse Internet publique";

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    // 198.18.0.0/15 stays allowed: some VPN apps give every site an address of that range
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0))
}
fn public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return public_v4(v4);
    }
    let s = ip.segments();
    let last = Ipv4Addr::from(((s[6] as u32) << 16) | s[7] as u32);
    match s[0] {
        // NAT64, used by phone networks: the real address is at the end
        0x64 if s[1] == 0xff9b => s[2..6].iter().all(|x| *x == 0) && public_v4(last),
        // 6to4: the real address is right after the prefix
        0x2002 => public_v4(Ipv4Addr::from(((s[1] as u32) << 16) | s[2] as u32)),
        // Everything public lives in 2000::/3
        x => x & 0xe000 == 0x2000,
    }
}
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => public_v4(v),
        IpAddr::V6(v) => public_v6(v),
    }
}

/// A name that can only mean this computer or the home network
fn local_name(d: &str) -> bool {
    let d = d.trim_end_matches('.').to_lowercase();
    !d.contains('.') || [".local", ".localhost", ".internal", ".home", ".lan", ".arpa"].iter().any(|s| d.ends_with(s))
}
pub fn public_host(u: &url::Url) -> bool {
    match u.host() {
        Some(url::Host::Domain(d)) => !local_name(d),
        Some(url::Host::Ipv4(ip)) => public_v4(ip),
        Some(url::Host::Ipv6(ip)) => public_v6(ip),
        None => false,
    }
}

/// A link to download: plain web address, without a name and password inside.
/// `typed`: written or pasted here by the person, who may name their own network.
pub fn check(link: &str, typed: bool) -> Result<url::Url, String> {
    let bad = || "Lien invalide".to_string();
    let link = link.trim();
    if link.len() > 6000 {
        return Err(bad());
    }
    let u = url::Url::parse(link).map_err(|_| bad())?;
    if !["http", "https"].contains(&u.scheme()) || u.host().is_none() {
        return Err(bad());
    }
    if !typed && (!public_host(&u) || !u.username().is_empty() || u.password().is_some()) {
        return Err(REFUSED.into());
    }
    Ok(u)
}

fn bare(host: &str) -> String {
    host.trim_start_matches('[').trim_end_matches(']').trim_end_matches('.').to_lowercase()
}

/// The computer already goes through a proxy (company, school): it is kept, ours would bypass it
async fn system_proxy() -> bool {
    #[cfg(desktop)]
    if ["http_proxy", "https_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].iter().any(|k| std::env::var(k).is_ok_and(|v| !v.is_empty())) {
        return true;
    }
    #[cfg(target_os = "macos")]
    if let Ok(o) = crate::tools::command(std::path::Path::new("/usr/sbin/scutil")).arg("--proxy").output().await {
        let t = String::from_utf8_lossy(&o.stdout).to_string();
        return ["HTTPEnable : 1", "HTTPSEnable : 1", "SOCKSEnable : 1"].iter().any(|k| t.contains(k));
    }
    #[cfg(windows)]
    {
        let reg = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32\\reg.exe");
        let key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
        if let Ok(o) = crate::tools::command(&reg).args(["query", key, "/v", "ProxyEnable"]).output().await {
            return String::from_utf8_lossy(&o.stdout).contains("0x1");
        }
    }
    false
}

/// The relay, for as long as the download lasts
pub struct Relay {
    task: Option<tokio::task::JoinHandle<()>>,
    port: u16,
}
impl Drop for Relay {
    fn drop(&mut self) {
        if let Some(t) = &self.task {
            t.abort();
        }
    }
}
impl Relay {
    /// `link`: already checked with `check`
    pub async fn start(link: &url::Url) -> Result<Relay, String> {
        // The person's own address: that host, and no other on their network
        let mine = (!public_host(link)).then(|| bare(link.host_str().unwrap_or_default()));
        if system_proxy().await {
            return Ok(Relay { task: None, port: 0 });
        }
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.map_err(|e| e.to_string())?;
        let port = l.local_addr().map_err(|e| e.to_string())?.port();
        let task = tokio::spawn(async move {
            let mut open = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    Ok((c, _)) = l.accept() => {
                        let mine = mine.clone();
                        open.spawn(async move { let _ = serve(c, mine).await; });
                    }
                    Some(_) = open.join_next(), if !open.is_empty() => {}
                    else => break,
                }
            }
        });
        Ok(Relay { task: Some(task), port })
    }
    pub fn args(&self) -> Vec<String> {
        if self.task.is_none() {
            return vec![];
        }
        vec!["--proxy".into(), format!("http://127.0.0.1:{}", self.port)]
    }
}

static WAIT: Lazy<Duration> = Lazy::new(|| Duration::from_secs(12));

/// Resolves the name, keeps only the addresses allowed, and connects to one of them
async fn connect(host: &str, port: u16, mine: &Option<String>) -> Result<TcpStream, &'static str> {
    let host = bare(host);
    let own = mine.as_deref() == Some(host.as_str());
    let found = tokio::time::timeout(*WAIT, tokio::net::lookup_host((host.as_str(), port))).await.map_err(|_| "502 Bad Gateway")?.map_err(|_| "502 Bad Gateway")?;
    let found: Vec<_> = found.collect();
    let good: Vec<_> = found.iter().filter(|a| own || public_ip(a.ip())).collect();
    if good.is_empty() && !found.is_empty() {
        return Err("403 Forbidden");
    }
    for a in good {
        if let Ok(Ok(s)) = tokio::time::timeout(*WAIT, TcpStream::connect(a)).await {
            let _ = s.set_nodelay(true);
            return Ok(s);
        }
    }
    Err("502 Bad Gateway")
}

async fn serve(mut c: TcpStream, mine: Option<String>) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        let mut part = [0u8; 4096];
        let n = tokio::time::timeout(*WAIT, c.read(&mut part)).await.unwrap_or(Ok(0))?;
        if n == 0 || buf.len() > 64 * 1024 {
            return Ok(());
        }
        buf.extend_from_slice(&part[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let mut lines = head.split("\r\n");
    let first: Vec<&str> = lines.next().unwrap_or("").split(' ').collect();
    let [method, target, version] = first[..] else { return refuse(&mut c, "400 Bad Request").await };
    let secure = method == "CONNECT";
    let u = url::Url::parse(&if secure { format!("https://{target}/") } else { target.to_string() });
    // A page of the browser calling this port by itself has no full address in its request
    let Some(u) = u.ok().filter(|u| secure || u.scheme() == "http") else { return refuse(&mut c, "400 Bad Request").await };
    let (Some(host), Some(port)) = (u.host_str(), u.port_or_known_default()) else { return refuse(&mut c, "400 Bad Request").await };
    let mut to = match connect(host, port, &mine).await {
        Ok(s) => s,
        Err(why) => return refuse(&mut c, why).await,
    };
    if secure {
        c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await?;
    } else {
        // One request per connection: the next one is checked again
        let path = &u[url::Position::BeforePath..url::Position::AfterQuery];
        let mut out = format!("{method} {path} {version}\r\n");
        for l in lines.filter(|l| !l.is_empty()) {
            let name = l.split(':').next().unwrap_or("").to_ascii_lowercase();
            if !["connection", "proxy-connection", "proxy-authorization", "keep-alive"].contains(&name.as_str()) {
                out.push_str(l);
                out.push_str("\r\n");
            }
        }
        out.push_str("Connection: close\r\n\r\n");
        to.write_all(out.as_bytes()).await?;
    }
    to.write_all(&buf[end..]).await?;
    tokio::io::copy_bidirectional(&mut c, &mut to).await.map(|_| ())
}
async fn refuse(c: &mut TcpStream, why: &str) -> std::io::Result<()> {
    c.write_all(format!("HTTP/1.1 {why}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses() {
        for bad in ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:192.168.1.1", "64:ff9b::a00:1", "2002:c0a8:101::1", "ff02::1"] {
            assert!(!public_ip(bad.parse().unwrap()), "{bad}");
        }
        for good in ["1.1.1.1", "142.250.1.1", "198.18.0.5", "2606:4700::1111", "::ffff:1.1.1.1", "64:ff9b::101:101"] {
            assert!(public_ip(good.parse().unwrap()), "{good}");
        }
    }

    #[test]
    fn links() {
        for bad in ["file:///etc/passwd", "ftp://a.fr/x", "javascript:alert(1)", "--exec=x", "data:text/html,x", "http://", ""] {
            assert!(check(bad, true).is_err(), "{bad}");
        }
        // Written in another way, it is still this computer
        for bad in ["http://localhost/x", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://nas/", "http://box.lan/", "http://192.168.1.1/", "https://moi:secret@site.fr/", "http://[::ffff:7f00:1]/"] {
            assert!(check(bad, false).is_err(), "{bad}");
        }
        assert!(check("http://192.168.1.10:8096/film.mp4", true).is_ok());
        assert!(check("https://www.youtube.com/watch?v=x", false).is_ok());
    }

    /// A tiny site on this computer: `/loin` redirects to `to`
    async fn site(to: String) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut c, _)) = l.accept().await {
                let to = to.clone();
                tokio::spawn(async move {
                    let mut b = [0u8; 2048];
                    let n = c.read(&mut b).await.unwrap_or(0);
                    let r = if b[..n].starts_with(b"GET /loin ") { format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") } else { "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into() };
                    let _ = c.write_all(r.as_bytes()).await;
                });
            }
        });
        port
    }

    #[tokio::test]
    async fn the_relay_follows_nobody_home() {
        let other = site(String::new()).await;
        let port = site(format!("http://localhost:{other}/secret")).await;
        let through = |relay: u16| reqwest::Client::builder().proxy(reqwest::Proxy::all(format!("http://127.0.0.1:{relay}")).unwrap()).build().unwrap();
        let start = |mine: Option<String>| async move {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let p = l.local_addr().unwrap().port();
            tokio::spawn(async move {
                while let Ok((c, _)) = l.accept().await {
                    let mine = mine.clone();
                    tokio::spawn(async move { let _ = serve(c, mine).await; });
                }
            });
            p
        };
        // A public link: nothing on this computer answers, by address or by name
        let web = through(start(None).await);
        assert_eq!(web.get(format!("http://127.0.0.1:{port}/")).send().await.unwrap().status(), 403);
        assert_eq!(web.get(format!("http://localhost:{port}/")).send().await.unwrap().status(), 403);
        assert!(web.get(format!("https://127.0.0.1:{port}/")).send().await.is_err());
        // An address typed by the person: that host only, even when it redirects elsewhere
        let own = through(start(Some("127.0.0.1".into())).await);
        assert_eq!(own.get(format!("http://127.0.0.1:{port}/")).send().await.unwrap().text().await.unwrap(), "ok");
        assert_eq!(own.get(format!("http://127.0.0.1:{port}/loin")).send().await.unwrap().status(), 403);
    }
}
