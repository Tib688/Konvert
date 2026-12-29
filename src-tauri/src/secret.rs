// Encryption of the account session on the device.
// The key lives in the system's safe (Keychain on Mac, Credential Manager on Windows).
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::RngCore;

const STD: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

#[cfg(desktop)]
fn entry() -> Option<keyring::Entry> {
    keyring::Entry::new("Konvert", "account-key").ok()
}
/// Android: DeviceKey.kt hands over the key, which it keeps wrapped by the phone's Keystore.
/// Without it, nothing is written: the session stays in memory.
#[cfg(target_os = "android")]
static HANDED: once_cell::sync::OnceCell<Option<[u8; 32]>> = once_cell::sync::OnceCell::new();
/// To call before any other program is started: they would inherit it
#[cfg(target_os = "android")]
pub fn take_key() {
    let k = std::env::var("KONVERT_ANDROID_KEY").ok().and_then(|k| STD.decode(k).ok()).and_then(|b| b.try_into().ok());
    std::env::remove_var("KONVERT_ANDROID_KEY");
    let _ = HANDED.set(k);
}
/// Development only: a key in the test folder
#[cfg(all(debug_assertions, not(target_os = "android")))]
fn file_key(create: bool) -> Option<[u8; 32]> {
    let f = crate::core::DATA_DIR.join("device.key");
    if let Ok(b) = std::fs::read(&f) {
        return b.try_into().ok();
    }
    if !create {
        return None;
    }
    let mut k = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut k);
    crate::util::write_private(&f, &k).ok()?;
    Some(k)
}
#[cfg(target_os = "android")]
fn key(_create: bool) -> Option<[u8; 32]> {
    HANDED.get().copied().flatten()
}
#[cfg(all(mobile, not(target_os = "android")))]
fn key(_create: bool) -> Option<[u8; 32]> {
    None
}
#[cfg(desktop)]
fn key(create: bool) -> Option<[u8; 32]> {
    // Development tests use their own folder, and never the installed app's key
    #[cfg(debug_assertions)]
    if std::env::var("KONVERT_DATA_DIR").is_ok() {
        return file_key(create);
    }
    let e = entry()?;
    match e.get_password() {
        Ok(k) => {
            if let Some(k) = STD.decode(k).ok().and_then(|b| b.try_into().ok()) {
                return Some(k);
            }
            // Unreadable key: a new one takes its place below
        }
        Err(keyring::Error::NoEntry) => {}
        // Safe locked or refused: the key inside is still good, it must not be replaced
        Err(_) => return None,
    }
    if !create {
        return None;
    }
    let mut k = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut k);
    e.set_password(&STD.encode(k)).ok()?;
    Some(k)
}

/// nonce (12 bytes) + encrypted text
pub fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    let k = key(true)?;
    let cipher = Aes256Gcm::new_from_slice(&k).ok()?;
    let mut nonce = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce);
    let enc = cipher.encrypt(Nonce::from_slice(&nonce), plain).ok()?;
    Some([nonce.as_slice(), &enc].concat())
}
pub fn open(data: &[u8]) -> Option<String> {
    if data.len() < 13 {
        return None;
    }
    let k = key(false)?;
    let cipher = Aes256Gcm::new_from_slice(&k).ok()?;
    let plain = cipher.decrypt(Nonce::from_slice(&data[..12]), &data[12..]).ok()?;
    String::from_utf8(plain).ok()
}

/* ---------- Reading the session saved by Konvert 1.x (Electron safeStorage) ---------- */

#[cfg(target_os = "macos")]
pub fn open_electron(data: &[u8]) -> Option<String> {
    let pw = keyring::Entry::new("Konvert Safe Storage", "Konvert Key").ok()?.get_password().ok()?;
    open_v10_mac(&pw, data)
}

/// Chromium: key = PBKDF2-SHA1(Keychain password, "saltysalt", 1003), AES-128-CBC, IV of 16 spaces
#[cfg(target_os = "macos")]
fn open_v10_mac(pw: &str, data: &[u8]) -> Option<String> {
    use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
    let body = data.strip_prefix(b"v10")?;
    let mut k = [0u8; 16];
    pbkdf2::pbkdf2_hmac::<sha1::Sha1>(pw.as_bytes(), b"saltysalt", 1003, &mut k);
    let dec = cbc::Decryptor::<aes::Aes128>::new(&k.into(), &[b' '; 16].into());
    let plain = dec.decrypt_padded_vec_mut::<Pkcs7>(body).ok()?;
    String::from_utf8(plain).ok()
}

#[cfg(windows)]
pub fn open_electron(data: &[u8]) -> Option<String> {
    // Chromium: AES-256-GCM key in « Local State », protected by DPAPI
    let body = data.strip_prefix(b"v10")?;
    let state = crate::util::read_json(&crate::core::data("Local State"))?;
    let enc = STD.decode(state["os_crypt"]["encrypted_key"].as_str()?).ok()?;
    let k = dpapi_unprotect(enc.strip_prefix(b"DPAPI")?)?;
    let cipher = Aes256Gcm::new_from_slice(&k).ok()?;
    if body.len() < 12 {
        return None;
    }
    let plain = cipher.decrypt(Nonce::from_slice(&body[..12]), &body[12..]).ok()?;
    String::from_utf8(plain).ok()
}

#[cfg(windows)]
fn dpapi_unprotect(input: &[u8]) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let mut inp = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe { CryptUnprotectData(&mut inp, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0, &mut out) };
    if ok == 0 {
        return None;
    }
    let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as _) };
    Some(v)
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn open_electron(_data: &[u8]) -> Option<String> {
    None
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    // Made with Node: the same steps as Electron's safeStorage on Mac
    #[test]
    fn electron_mac() {
        let hex = option_env!("KONVERT_V10_HEX").unwrap_or("");
        if hex.is_empty() {
            return;
        }
        let data = hex::decode(hex).unwrap();
        assert_eq!(super::open_v10_mac("motdepasse-test", &data).as_deref(), Some("{\"uid\":\"abc\",\"refreshToken\":\"xyz\"}"));
    }
}
