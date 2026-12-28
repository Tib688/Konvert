// Extras for videos: burnt-in subtitles (cleaned and moved in time) and chapters turned into files
use crate::tools::{self, ffmpeg};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;

static TIMES: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+):(\d\d):(\d\d)[,.](\d{1,3})\s*-->\s*(\d+):(\d\d):(\d\d)[,.](\d{1,3})").unwrap());

struct Cue {
    from: f64,
    to: f64,
    lines: Vec<String>,
}

fn read(text: &str) -> Vec<Cue> {
    let mut out: Vec<Cue> = Vec::new();
    for block in text.trim_start_matches('\u{feff}').replace("\r\n", "\n").replace('\r', "\n").split("\n\n") {
        let mut lines = block.lines();
        let Some(c) = lines.by_ref().find_map(|l| TIMES.captures(l)) else { continue };
        let n = |i: usize| c[i].parse::<f64>().unwrap_or(0.0);
        // "5" after the comma means 500 ms
        let ms = |i: usize| format!("0.{}", &c[i]).parse::<f64>().unwrap_or(0.0);
        out.push(Cue {
            from: n(1) * 3600.0 + n(2) * 60.0 + n(3) + ms(4),
            to: n(5) * 3600.0 + n(6) * 60.0 + n(7) + ms(8),
            lines: lines.map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect(),
        });
    }
    out
}

fn stamp(t: f64) -> String {
    let ms = (t.max(0.0) * 1000.0).round() as i64;
    format!("{:02}:{:02}:{:02},{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// Subtitles ready to be drawn: starts `shift` seconds later in the file, and the captions a site
/// makes by itself, which repeat each line while the next one appears, are shown only once.
pub fn tidy_srt(text: &str, shift: f64) -> String {
    let mut out: Vec<Cue> = Vec::new();
    let mut rolling = false;
    for mut c in read(text) {
        if let Some(p) = out.last_mut() {
            if c.from <= p.to + 0.05 && !c.lines.is_empty() && c.lines[0] == *p.lines.last().unwrap() {
                rolling = true;
                c.lines.remove(0);
                if c.lines.is_empty() {
                    p.to = p.to.max(c.to);
                    continue;
                }
            }
        }
        if !c.lines.is_empty() {
            out.push(c);
        }
    }
    if rolling {
        for i in 1..out.len() {
            let next = out[i].from;
            if out[i - 1].to > next {
                out[i - 1].to = next;
            }
        }
    }
    let mut s = String::new();
    let mut n = 0;
    for c in out {
        let (a, b) = (c.from - shift, c.to - shift);
        if b <= 0.02 || b <= a {
            continue;
        }
        n += 1;
        s.push_str(&format!("{n}\n{} --> {}\n{}\n\n", stamp(a), stamp(b), c.lines.join("\n")));
    }
    s
}

/// A folder with "subs.srt" in it, ready for the subtitles filter; ffmpeg runs from there, so no
/// file name ever has to be written inside the filter. None if there is nothing to show.
/// `from`: a subtitle file, or the video itself for the track it carries.
pub async fn subtitle_folder(from: &Path, own_track: bool, shift: f64) -> Option<PathBuf> {
    let dir = std::env::temp_dir().join(format!("konvert-subs-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).ok()?;
    let raw = dir.join("raw.srt");
    let mut a: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-i"].map(String::from).to_vec();
    a.push(from.to_string_lossy().to_string());
    if own_track {
        a.extend(["-map", "0:s:0"].map(String::from));
    }
    a.push(raw.to_string_lossy().to_string());
    let ok = tools::command(&ffmpeg()).args(&a).stdout(Stdio::null()).stderr(Stdio::null()).status().await.map(|s| s.success()).unwrap_or(false);
    // Old files are not always in UTF-8: read them as they are
    let bytes = if ok { std::fs::read(&raw).ok() } else if own_track { None } else { std::fs::read(from).ok() };
    let text = tidy_srt(&bytes.map(|b| String::from_utf8(b).unwrap_or_else(|e| e.into_bytes().iter().map(|c| *c as char).collect())).unwrap_or_default(), shift);
    if text.is_empty() || std::fs::write(dir.join("subs.srt"), text).is_err() {
        let _ = std::fs::remove_dir_all(&dir);
        return None;
    }
    if cfg!(target_os = "android") {
        let _ = std::fs::copy("/system/fonts/Roboto-Regular.ttf", dir.join("roboto.ttf"));
    }
    Some(dir)
}

/// The filter that draws them: white, bold, outlined, smaller and higher on a vertical video
pub fn subtitle_filter(vertical: bool) -> String {
    let font = if cfg!(target_os = "android") { "Roboto" } else { "Arial" };
    let look = if vertical { "Fontsize=11,Outline=1,MarginV=60" } else { "Fontsize=18,Outline=1.6,MarginV=22" };
    format!("subtitles=subs.srt:fontsdir=.:charenc=UTF-8:force_style='Fontname={font},Bold=1,Shadow=0,{look}'")
}


/* ---------- Chapters and sponsored parts ---------- */
// yt-dlp needs ffprobe for these, which Konvert does not ship: the cuts are made here, by ffmpeg alone.

pub type Range = (f64, f64);

/// What yt-dlp knows about a downloaded video: "Youtube|id|duration|[chapters]"
#[derive(Clone, Debug, Default)]
pub struct Info {
    pub site: String,
    pub id: String,
    pub duration: f64,
    pub chapters: Vec<(f64, f64, String)>,
}

pub fn read_info(line: &str) -> Info {
    let f: Vec<&str> = line.splitn(4, '|').collect();
    let g = |i: usize| f.get(i).copied().unwrap_or("").to_string();
    let list: Value = serde_json::from_str(&g(3)).unwrap_or(Value::Null);
    Info {
        site: g(0),
        id: g(1),
        duration: g(2).parse().unwrap_or(0.0),
        chapters: list
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| Some((c["start_time"].as_f64()?, c["end_time"].as_f64()?, c["title"].as_str().unwrap_or("").to_string())))
            .filter(|c| c.1 > c.0)
            .collect(),
    }
}

/// Sponsored parts of a YouTube video, as marked by the viewers of SponsorBlock.
/// Only the first letters of a fingerprint of the video are sent, never the video itself.
pub async fn sponsors(id: &str) -> Result<Vec<Range>, String> {
    let base = std::env::var("KONVERT_SPONSOR_URL").ok().filter(|_| cfg!(debug_assertions)).unwrap_or_else(|| "https://sponsor.ajay.app".into());
    let mark = hex::encode(Sha256::digest(id.as_bytes()));
    let url = reqwest::Url::parse_with_params(&format!("{base}/api/skipSegments/{}", &mark[..4]), [("service", "YouTube"), ("categories", "[\"sponsor\",\"selfpromo\",\"interaction\"]")]).map_err(|e| e.to_string())?;
    let r = crate::account::client().get(url).timeout(std::time::Duration::from_secs(12)).send().await.map_err(|e| e.to_string())?;
    if r.status().as_u16() == 404 {
        return Ok(vec![]);
    }
    let v: Value = r.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(v.as_array()
        .into_iter()
        .flatten()
        .filter(|x| x["videoID"] == id)
        .flat_map(|x| x["segments"].as_array().cloned().unwrap_or_default())
        .filter(|x| x["actionType"].as_str().unwrap_or("skip") == "skip")
        .filter_map(|x| Some((x["segment"][0].as_f64()?, x["segment"][1].as_f64()?)))
        .collect())
}

/// In order, one after the other, inside [0, end], and long enough to be worth a cut
pub fn tidy_ranges(mut l: Vec<Range>, end: f64) -> Vec<Range> {
    l.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out: Vec<Range> = Vec::new();
    for (a, b) in l {
        let (a, b) = (a.max(0.0), if end > 0.0 { b.min(end) } else { b });
        match out.last_mut() {
            Some(p) if a <= p.1 + 0.5 => p.1 = p.1.max(b),
            _ if b - a >= 0.5 => out.push((a, b)),
            _ => {}
        }
    }
    out
}

/// What is left of [from, to] once the cuts are taken out
pub fn kept(from: f64, to: f64, cuts: &[Range]) -> Vec<Range> {
    let mut out = Vec::new();
    let mut at = from;
    for (a, b) in cuts {
        if *b <= at || *a >= to {
            continue;
        }
        if *a - at > 0.3 {
            out.push((at, *a));
        }
        at = at.max(*b);
    }
    if to - at > 0.3 {
        out.push((at, to));
    }
    out
}

/// Joins the wanted parts of a file, without encoding them again
pub async fn cut(input: &Path, parts: &[Range], out: &Path) -> Result<(), String> {
    // One passage: ffmpeg goes straight to it, and MP4 players start exactly there
    if let [(from, to)] = parts {
        let mut a: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-ss"].map(String::from).to_vec();
        a.extend([format!("{from:.3}"), "-t".into(), format!("{:.3}", to - from), "-i".into(), input.to_string_lossy().to_string()]);
        a.extend(["-map", "0:v:0?", "-map", "0:a?", "-map", "0:s?", "-map_chapters", "-1", "-c", "copy"].map(String::from));
        a.push(out.to_string_lossy().to_string());
        return run(a).await;
    }
    let quoted = input.to_string_lossy().replace('\'', "'\\''");
    let mut list = String::from("ffconcat version 1.0\n");
    for (a, b) in parts {
        list.push_str(&format!("file 'file:{quoted}'\ninpoint {a:.3}\noutpoint {b:.3}\n"));
    }
    let txt = std::env::temp_dir().join(format!("konvert-cut-{}.txt", uuid::Uuid::new_v4()));
    std::fs::write(&txt, list).map_err(|e| e.to_string())?;
    let mut a: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i"].map(String::from).to_vec();
    a.extend([txt.to_string_lossy().to_string(), "-i".into(), input.to_string_lossy().to_string()]);
    a.extend(["-map", "0:v:0?", "-map", "0:a?", "-map", "0:s?", "-map_metadata", "1", "-map_chapters", "-1", "-c", "copy"].map(String::from));
    a.push(out.to_string_lossy().to_string());
    let r = run(a).await;
    let _ = std::fs::remove_file(&txt);
    r
}

async fn run(args: Vec<String>) -> Result<(), String> {
    let r = tools::command(&ffmpeg()).args(&args).stdout(Stdio::null()).stderr(Stdio::piped()).output().await.map_err(|e| e.to_string())?;
    if r.status.success() { Ok(()) } else { Err(crate::util::last_error_line(&String::from_utf8_lossy(&r.stderr))) }
}

/// Subtitles of a video whose parts were taken out: they follow
pub fn follow_cuts(text: &str, cuts: &[Range]) -> String {
    let at = |t: f64| t - cuts.iter().map(|(a, b)| if t > *a { t.min(*b) - a } else { 0.0 }).sum::<f64>();
    let mut s = String::new();
    let mut n = 0;
    for c in read(text) {
        let (a, b) = (at(c.from), at(c.to));
        if b - a < 0.05 || c.lines.is_empty() {
            continue;
        }
        n += 1;
        s.push_str(&format!("{n}\n{} --> {}\n{}\n\n", stamp(a), stamp(b), c.lines.join("\n")));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_leave_the_right_parts() {
        let cuts = tidy_ranges(vec![(9.8, 20.0), (2.0, 5.0), (5.2, 6.0), (30.0, 30.1)], 10.0);
        assert_eq!(cuts, vec![(2.0, 6.0)]);
        assert_eq!(kept(0.0, 10.0, &cuts), vec![(0.0, 2.0), (6.0, 10.0)]);
        assert_eq!(kept(3.0, 5.0, &cuts), vec![]);
        assert_eq!(follow_cuts("1\n00:00:01,000 --> 00:00:03,000\nA\n\n2\n00:00:03,000 --> 00:00:05,000\nB\n\n3\n00:00:07,000 --> 00:00:08,000\nC\n", &cuts), "1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nC\n\n");
        let i = read_info("Youtube|abc|12.5|[{\"start_time\":0.0,\"end_time\":4,\"title\":\"In|tro\"}]");
        assert_eq!((i.id.as_str(), i.duration, i.chapters[0].2.as_str()), ("abc", 12.5, "In|tro"));
        assert!(read_info("Generic|x|NA|NA").chapters.is_empty());
    }

    #[test]
    fn subtitles_move_and_stop_repeating() {
        let s = tidy_srt("1\n00:00:01,000 --> 00:00:03,000\nUn\n\n2\n00:00:04,500 --> 00:00:06,000\nDeux\nlignes\n\n", 4.0);
        assert_eq!(s, "1\n00:00:00,500 --> 00:00:02,000\nDeux\nlignes\n\n");
        // What YouTube's own captions look like
        let y = "1\n00:00:00,000 --> 00:00:02,000\nbonjour à tous\n\n2\n00:00:02,000 --> 00:00:02,010\nbonjour à tous\n\n3\n00:00:02,010 --> 00:00:04,000\nbonjour à tous\net bienvenue\n\n4\n00:00:04,000 --> 00:00:04,010\net bienvenue\n\n5\n00:00:04,010 --> 00:00:06,000\net bienvenue\nici\n";
        assert_eq!(tidy_srt(y, 0.0), "1\n00:00:00,000 --> 00:00:02,010\nbonjour à tous\n\n2\n00:00:02,010 --> 00:00:04,010\net bienvenue\n\n3\n00:00:04,010 --> 00:00:06,000\nici\n\n");
    }

    /// Real run: KONVERT_FFMPEG=… KONVERT_TEST_DIR=folder with a.mp4 and in.srt, cargo test --lib -- --ignored burnt
    #[tokio::test]
    #[ignore]
    async fn burnt_and_steady() {
        use serde_json::json;
        let t = PathBuf::from(std::env::var("KONVERT_TEST_DIR").unwrap());
        let input = t.join("a.mp4");
        let src = tools::probe(&input).await;
        assert_eq!((src.width, src.height), (1200, 660));
        assert!(subtitle_folder(&input, true, 0.0).await.is_none());
        let dir = subtitle_folder(&t.join("in.srt"), false, 3.5).await.unwrap();
        for (name, more) in [("wide", json!({ "steady": true })), ("tall", json!({ "crop": "9:16", "tempo": 2 }))] {
            let mut o = json!({ "input": input, "format": "mp4", "start": "3.5", "burn": true, "title": "Refrain", "track": 2, "options": { "codec": "copy" } });
            for (k, v) in more.as_object().unwrap() {
                o[k] = v.clone();
            }
            let out = t.join(format!("{name}.mp4"));
            let b = crate::convert_args::build_convert_args(&o, &out.to_string_lossy(), &src, false, "cv").unwrap();
            let r = tools::command(&ffmpeg()).args(&b.args).current_dir(&dir).output().await.unwrap();
            assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
