//! Texts the engine shows itself (menu bar icon, notifications, browser page).
//! The interface translates its own texts; this covers the rest.

use crate::core::setting_str;

pub fn lang() -> &'static str {
    match setting_str("lang").as_str() {
        "fr" => "fr",
        "de" => "de",
        _ => "en",
    }
}

const TEXTS: &[(&str, &str, &str)] = &[
    ("Ouvrir Konvert", "Open Konvert", "Konvert öffnen"),
    ("Ouvrir le dossier Konvert", "Open the Konvert folder", "Konvert-Ordner öffnen"),
    ("Enregistrer l’écran", "Record the screen", "Bildschirm aufnehmen"),
    ("Arrêter l’enregistrement", "Stop recording", "Aufnahme beenden"),
    ("Enregistrement", "Recording", "Aufnahme"),
    ("Quitter Konvert", "Quit Konvert", "Konvert beenden"),
    ("Télécharger le lien copié", "Download the copied link", "Kopierten Link herunterladen"),
    ("Télécharger le lien copié (aucun lien copié)", "Download the copied link (no link copied)", "Kopierten Link herunterladen (kein Link kopiert)"),
    ("Rien en cours", "Nothing in progress", "Nichts läuft gerade"),
    ("Téléchargement terminé", "Download finished", "Download abgeschlossen"),
    ("Conversion terminée", "Conversion finished", "Umwandlung abgeschlossen"),
    ("Nouvelle mise à jour disponible", "New update available", "Neues Update verfügbar"),
    ("C’est bon !", "All set!", "Alles klar!"),
    ("Tu es connecté. Tu peux fermer cet onglet et retourner sur Konvert.", "You’re signed in. You can close this tab and go back to Konvert.", "Du bist angemeldet. Du kannst diesen Tab schließen und zu Konvert zurückkehren."),
    ("Connexion en cours", "Signing in", "Anmeldung läuft"),
    ("Tu es connecté. Retourne sur Konvert.", "You’re signed in. Go back to Konvert.", "Du bist angemeldet. Geh zurück zu Konvert."),
    ("Ouvrir Konvert pour continuer", "Open Konvert to continue", "Konvert öffnen, um fortzufahren"),
    ("Connexion annulée", "Sign-in cancelled", "Anmeldung abgebrochen"),
    ("Retourne sur Konvert pour réessayer.", "Go back to Konvert to try again.", "Geh zurück zu Konvert, um es erneut zu versuchen."),
    ("Vidéos et audios", "Videos and audio", "Videos und Audio"),
    ("Tous les fichiers", "All files", "Alle Dateien"),
    ("Mon Konverto.png", "My Konverto.png", "Mein Konverto.png"),
    ("Sauvegarde Konvert.json", "Konvert backup.json", "Konvert-Sicherung.json"),
];

/// Same as `t`, for places that need a text that lives forever
pub fn ts(fr: &'static str) -> &'static str {
    let l = lang();
    match TEXTS.iter().find(|r| r.0 == fr) {
        Some(row) if l == "en" => row.1,
        Some(row) if l == "de" => row.2,
        _ => fr,
    }
}

/// The text in the chosen language (French is the source)
pub fn t(fr: &str) -> String {
    let l = lang();
    if l != "fr" {
        if let Some(row) = TEXTS.iter().find(|r| r.0 == fr) {
            return if l == "de" { row.2 } else { row.1 }.to_string();
        }
    }
    fr.to_string()
}

/// « 2 tâches en cours · 40 % »
pub fn tasks_line(n: usize, pct: Option<i64>) -> String {
    let p = pct.map(|p| format!(" · {p} %")).unwrap_or_default();
    match (lang(), n > 1) {
        ("fr", true) => format!("{n} tâches en cours{p}"),
        ("fr", false) => format!("{n} tâche en cours{p}"),
        ("de", true) => format!("{n} Aufgaben laufen{p}"),
        ("de", false) => format!("{n} Aufgabe läuft{p}"),
        (_, true) => format!("{n} tasks in progress{p}"),
        (_, false) => format!("{n} task in progress{p}"),
    }
}

/// Body of the notification for a new version
pub fn new_version(v: &str) -> String {
    match lang() {
        "fr" => format!("Konvert {v} est sorti. Ouvre Konvert pour le télécharger."),
        "de" => format!("Konvert {v} ist da. Öffne Konvert, um es herunterzuladen."),
        _ => format!("Konvert {v} is out. Open Konvert to download it."),
    }
}
