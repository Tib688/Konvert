// Builds the ffmpeg command line for each output format (port of src/convert-args.js)
use crate::formats::clean;
use crate::util::{js_float, js_int, js_str, truthy};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default)]
pub struct Probe {
    pub vcodec: Option<String>,
    pub acodec: Option<String>,
    pub rate: i64,
    pub channels: i64,
    pub duration: f64,
    pub still: bool,
    /// Size of the picture, 0 if unknown
    pub width: i64,
    pub height: i64,
}

pub struct Built {
    pub args: Vec<String>,
    pub start: Option<f64>,
    pub end: Option<f64>,
    pub tempo: f64,
}

pub fn parse_time(t: Option<&Value>) -> Option<f64> {
    let s = js_str(t);
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let s = s.replacen(',', ".", 1);
    let mut acc = 0.0;
    for part in s.split(':') {
        let p = part.trim();
        let v = if p.is_empty() { 0.0 } else { p.parse::<f64>().ok()? };
        acc = acc * 60.0 + v;
    }
    Some(acc)
}

static DURATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)").unwrap());
static STILL: Lazy<Regex> = Lazy::new(|| Regex::new(r"Input #0, (png_pipe|jpeg_pipe|webp_pipe|bmp_pipe|tiff_pipe|image2)").unwrap());
static VIDEO: Lazy<Regex> = Lazy::new(|| Regex::new(r"Stream #\S+.*?: Video: (\w+)").unwrap());
static DIMS: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ ,](\d{2,5})x(\d{2,5})[ ,\[]").unwrap());
static AUDIO: Lazy<Regex> = Lazy::new(|| Regex::new(r"Stream #\S+.*?: Audio: (\w+).*?, (\d+) Hz, ([^,]+)").unwrap());
static CHAN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d+) chan").unwrap());

pub fn duration_of(text: &str) -> Option<f64> {
    DURATION.captures(text).map(|d| {
        d[1].parse::<f64>().unwrap_or(0.0) * 3600.0 + d[2].parse::<f64>().unwrap_or(0.0) * 60.0 + d[3].parse::<f64>().unwrap_or(0.0)
    })
}

/// Reads what ffmpeg says about a file ("ffmpeg -i"): codecs, sample rate, channels
pub fn parse_probe(text: &str) -> Probe {
    let mut info = Probe { duration: duration_of(text).unwrap_or(0.0), still: STILL.is_match(text), ..Default::default() };
    for line in text.lines() {
        if let Some(v) = VIDEO.captures(line) {
            if info.vcodec.is_none() && !line.contains("attached pic") {
                info.vcodec = Some(v[1].to_string());
                if let Some(d) = DIMS.captures(&format!("{line} ")) {
                    (info.width, info.height) = (d[1].parse().unwrap_or(0), d[2].parse().unwrap_or(0));
                }
            }
        }
        if let Some(a) = AUDIO.captures(line) {
            if info.acodec.is_none() {
                info.acodec = Some(a[1].to_string());
                info.rate = a[2].parse().unwrap_or(0);
                let lay = a[3].trim();
                info.channels = if lay.starts_with("mono") {
                    1
                } else if lay.starts_with("stereo") || lay.starts_with("2 chan") {
                    2
                } else if let Some(c) = CHAN.captures(lay) {
                    c[1].parse().unwrap_or(6)
                } else {
                    6
                };
            }
        }
    }
    info
}

fn crf(codec: &str, q: &str) -> i64 {
    let row: [i64; 4] = match codec {
        "h265" => [18, 22, 27, 33],
        "vp9" => [20, 28, 33, 39],
        "av1" => [20, 28, 35, 43],
        _ => [16, 20, 25, 31],
    };
    match q {
        "max" => row[0],
        "medium" => row[2],
        "low" => row[3],
        _ => row[1],
    }
}
fn preset(speed: &str) -> &'static str {
    match speed {
        "balanced" => "medium",
        "slow" => "slow",
        _ => "veryfast",
    }
}

fn g(o: &Map<String, Value>, k: &str) -> String {
    js_str(o.get(k))
}
fn v(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/* ---------- Sound ---------- */

fn audio_args(fmt: &str, o: &Map<String, Value>, tempo: f64, src: &Probe) -> Vec<String> {
    let mut a: Vec<String> = Vec::new();
    let mut filters: Vec<String> = Vec::new();
    let channels = g(o, "channels");
    let mut ch: i64 = if channels == "auto" || channels.is_empty() { 0 } else { channels.parse().unwrap_or(0) };
    let rate = g(o, "rate");
    let mut hz: i64 = if rate.is_empty() || rate == "auto" { 0 } else { rate.parse().unwrap_or(0) };
    let normalize = truthy(o.get("normalize"));
    let untouched = ch == 0 && hz == 0 && !normalize && tempo == 0.0;
    let mut bitrate = g(o, "bitrate");

    // Keep the original sound: a plain copy if the codec is already right
    if bitrate == "source" {
        let want = match fmt {
            "m4a" => Some("aac"),
            "opus" => Some("opus"),
            _ => None,
        };
        if untouched && want.is_some() && src.acodec.as_deref() == want {
            return v(&["-c:a", "copy"]);
        }
        bitrate = if fmt == "opus" { "256".into() } else { "320".into() };
    }

    if tempo != 0.0 {
        filters.push(format!("atempo={tempo}"));
    }
    // loudnorm works at 192 kHz: go back to a normal rate afterwards
    if normalize {
        filters.push("loudnorm=I=-14:TP=-1.5:LRA=11".into());
        if hz == 0 {
            hz = if src.rate > 0 { src.rate } else { 48000 };
        }
    }

    let lossy = ["mp3", "m4a", "opus", "ogg"].contains(&fmt) && bitrate != "alac";
    if ch == 0 && lossy && src.channels > 2 {
        ch = 2;
    }
    if lossy && hz > 48000 {
        hz = 48000;
    }
    if lossy && hz == 0 && src.rate > 48000 {
        hz = 48000;
    }
    let n = js_int(Some(&Value::String(bitrate.clone()))).unwrap_or(0);
    let src_rate = |hz: i64| if hz != 0 { hz } else if src.rate != 0 { src.rate } else { 48000 };

    match fmt {
        "mp3" => {
            a.extend(v(&["-c:a", "libmp3lame"]));
            if bitrate == "v0" {
                a.extend(v(&["-q:a", "0"]));
            } else {
                a.extend(["-b:a".to_string(), format!("{n}k")]);
                // Below 32 kHz, MP3 is limited to 160 kbps
                if n > 160 && src_rate(hz) < 32000 {
                    hz = 44100;
                }
            }
        }
        "m4a" => {
            if bitrate == "alac" {
                a.extend(v(&["-c:a", "alac"]));
            } else {
                a.extend(["-c:a".to_string(), "aac".into(), "-b:a".into(), format!("{n}k")]);
                // AAC limits the bitrate per channel and per sample rate
                if n > 256 && ch == 0 && src.channels == 1 {
                    ch = 2;
                }
                if n > 256 && src_rate(hz) < 44100 {
                    hz = 48000;
                }
            }
        }
        "opus" => {
            if n > 256 && ch == 0 && src.channels == 1 {
                ch = 2;
            }
            a.extend(["-c:a".to_string(), "libopus".into(), "-b:a".into(), format!("{}k", if ch == 1 { n.min(256) } else { n })]);
            if n >= 448 && ch != 1 {
                a.extend(v(&["-vbr", "off"]));
            }
            hz = 48000;
        }
        "ogg" => a.extend(["-c:a".to_string(), "libvorbis".into(), "-q:a".into(), bitrate.clone()]),
        "flac" => {
            a.extend(v(&["-c:a", "flac", "-compression_level", "8"]));
            if g(o, "depth") == "24" {
                a.extend(v(&["-sample_fmt", "s32", "-bits_per_raw_sample", "24"]));
            } else {
                a.extend(v(&["-sample_fmt", "s16"]));
            }
        }
        "wav" => {
            let c = match g(o, "depth").as_str() {
                "24" => "pcm_s24le",
                "32" => "pcm_f32le",
                _ => "pcm_s16le",
            };
            a.extend(["-c:a".to_string(), c.into()]);
        }
        _ => {}
    }
    if !filters.is_empty() {
        a.extend(["-af".to_string(), filters.join(",")]);
    }
    if hz != 0 {
        a.extend(["-ar".to_string(), hz.to_string()]);
    }
    if ch != 0 {
        a.extend(["-ac".to_string(), ch.to_string()]);
    }
    a
}

/* ---------- Picture ---------- */

fn video_args(codec: &str, o: &Map<String, Value>, svtav1: bool) -> Vec<String> {
    let q = { let q = g(o, "quality"); if q.is_empty() { "high".to_string() } else { q } };
    let sp = preset(&g(o, "speed"));
    match codec {
        "copy" => v(&["-c:v", "copy"]),
        "h265" => vec!["-c:v".into(), "libx265".into(), "-preset".into(), sp.into(), "-crf".into(), crf("h265", &q).to_string(), "-pix_fmt".into(), "yuv420p".into(), "-x265-params".into(), "log-level=error".into()],
        "prores" | "prores_hq" => vec!["-c:v".into(), "prores_ks".into(), "-profile:v".into(), if codec == "prores" { "2".into() } else { "3".into() }, "-vendor".into(), "apl0".into(), "-pix_fmt".into(), "yuv422p10le".into()],
        "vp9" => vec!["-c:v".into(), "libvpx-vp9".into(), "-b:v".into(), "0".into(), "-crf".into(), crf("vp9", &q).to_string(), "-row-mt".into(), "1".into(), "-deadline".into(), "good".into(), "-cpu-used".into(), "4".into(), "-pix_fmt".into(), "yuv420p".into()],
        "av1" => {
            if !svtav1 {
                vec!["-c:v".into(), "libaom-av1".into(), "-b:v".into(), "0".into(), "-crf".into(), crf("av1", &q).to_string(), "-cpu-used".into(), "8".into(), "-row-mt".into(), "1".into(), "-pix_fmt".into(), "yuv420p".into()]
            } else {
                vec!["-c:v".into(), "libsvtav1".into(), "-preset".into(), "8".into(), "-crf".into(), crf("av1", &q).to_string(), "-pix_fmt".into(), "yuv420p".into()]
            }
        }
        _ => vec!["-c:v".into(), "libx264".into(), "-preset".into(), sp.into(), "-crf".into(), crf("h264", &q).to_string(), "-pix_fmt".into(), "yuv420p".into()],
    }
}

fn ffname(codec: &str) -> Option<&'static str> {
    match codec {
        "h264" => Some("h264"),
        "h265" => Some("hevc"),
        "vp9" => Some("vp9"),
        "av1" => Some("av1"),
        _ => None,
    }
}

fn join(parts: &[Option<String>]) -> String {
    parts.iter().flatten().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(",")
}

/// o: { input, format, start, end, options, cover, tempo, rotate, crop, targetMB, mute }
/// ctx: "cv" (conversion) or "dl" (formatting a download)
pub fn build_convert_args(o: &Value, output: &str, src: &Probe, svtav1: bool, ctx: &str) -> Result<Built, String> {
    let format = js_str(o.get("format"));
    let opt = clean(&format, ctx, o.get("options"));
    let start = parse_time(o.get("start"));
    let end = parse_time(o.get("end"));
    let mut args = v(&["-hide_banner", "-y", "-nostats", "-progress", "pipe:1"]);
    let st = start.unwrap_or(0.0);
    if st != 0.0 {
        args.extend(["-ss".into(), format!("{st}")]);
    }
    // The clip length counts in the source file, before any speed change
    if let Some(e) = end {
        if e != 0.0 && e > st {
            args.extend(["-t".into(), format!("{}", e - st)]);
        }
    }
    args.extend(["-i".into(), js_str(o.get("input"))]);
    let cover = js_str(o.get("cover"));
    if !cover.is_empty() {
        args.extend(["-i".into(), cover.clone()]);
    }
    // Speed: 0.5 (slow motion) to 2 (twice as fast)
    let tempo = js_float(o.get("tempo")).filter(|t| *t != 0.0 && !t.is_nan()).unwrap_or(1.0).clamp(0.5, 2.0);
    let sped = tempo != 1.0;
    let setpts = if sped { Some(format!("setpts=PTS/{tempo}")) } else { None };
    // Rotation and mirror, before cropping
    let turn = match js_str(o.get("rotate")).as_str() {
        "cw" => Some("transpose=1"),
        "ccw" => Some("transpose=2"),
        "180" => Some("hflip,vflip"),
        "hflip" => Some("hflip"),
        "vflip" => Some("vflip"),
        _ => None,
    };
    // Framing: keep the centre of the picture at the chosen ratio
    let crop_ratio = match js_str(o.get("crop")).as_str() {
        "1:1" => Some("crop='min(iw,ih)':'min(iw,ih)'"),
        "9:16" => Some("crop='min(iw,trunc(ih*9/16))':'min(ih,trunc(iw*16/9))'"),
        "16:9" => Some("crop='min(iw,trunc(ih*16/9))':'min(ih,trunc(iw*9/16))'"),
        "4:5" => Some("crop='min(iw,trunc(ih*4/5))':'min(ih,trunc(iw*5/4))'"),
        // Upright without losing anything: the whole picture over itself, enlarged and blurred
        "9:16b" => Some("split[bk][ft];[bk]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=14,eq=brightness=-0.08,scale=1080:1920,setsar=1[bl];[ft]scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[sh];[bl][sh]overlay=(W-w)/2:(H-h)/2"),
        _ => None,
    };
    // A shaky video: held still, and slightly zoomed in to hide the moving edges
    let steady = if truthy(o.get("steady")) && !src.still { Some("deshake=rx=32:ry=32:edge=mirror,crop=trunc(iw*0.94/2)*2:trunc(ih*0.94/2)*2") } else { None };
    // Subtitles are drawn last, on the picture as it will be seen
    let burn = if truthy(o.get("burn")) {
        let sideways = matches!(js_str(o.get("rotate")).as_str(), "cw" | "ccw");
        let vertical = match js_str(o.get("crop")).as_str() {
            "9:16" | "9:16b" | "4:5" => true,
            "1:1" | "16:9" => false,
            _ => src.width > 0 && (src.height > src.width) != sideways,
        };
        Some(crate::extras::subtitle_filter(vertical))
    } else {
        None
    };
    let crop = { let c = join(&[steady.map(String::from), turn.map(String::from), crop_ratio.map(String::from)]); if c.is_empty() { None } else { Some(c) } };
    let width = js_int(opt.get("width")).unwrap_or(0);
    let by_width = if width > 0 { Some(format!("scale={width}:-2:flags=lanczos")) } else { None };
    let height = g(&opt, "height");
    let by_height = if !height.is_empty() && height != "auto" { Some(format!("scale=-2:'min(ih,{height})':flags=lanczos")) } else { None };
    // Some encoders refuse odd picture sizes
    let even = Some("scale=trunc(iw/2)*2:trunc(ih/2)*2".to_string());
    let anim_fps = { let f = g(&opt, "cvfps"); if f.is_empty() { "15".to_string() } else { f } };

    match format.as_str() {
        "gif" => {
            let chain = join(&[setpts.clone(), Some(format!("fps={anim_fps}")), crop.clone(), by_width.clone()]);
            let dither = match g(&opt, "dither").as_str() {
                "bayer" => "bayer:bayer_scale=5".to_string(),
                d => d.to_string(),
            };
            args.extend([
                "-filter_complex".into(),
                format!("[0:v]{chain},split[a][b];[a]palettegen=max_colors={}:stats_mode=diff[p];[b][p]paletteuse=dither={dither}:diff_mode=rectangle", g(&opt, "colors")),
                "-loop".into(),
                if g(&opt, "loop") == "once" { "-1".into() } else { "0".into() },
                "-an".into(),
            ]);
        }
        "webp" => {
            let imgq = g(&opt, "imgq");
            if src.still {
                // A photo: a single .webp picture, not an animation
                args.extend(v(&["-frames:v", "1"]));
                // 480 px is the width meant for animations: a photo keeps its size
                let f = join(&[crop.clone(), if width != 0 && width != 480 { by_width.clone() } else { None }]);
                if !f.is_empty() {
                    args.extend(["-vf".into(), f]);
                }
                args.extend(v(&["-c:v", "libwebp"]));
                if imgq == "lossless" { args.extend(v(&["-lossless", "1"])) } else { args.extend(["-q:v".into(), imgq]) }
            } else {
                args.extend(["-vf".into(), join(&[setpts.clone(), Some(format!("fps={anim_fps}")), crop.clone(), by_width.clone()]), "-c:v".into(), "libwebp_anim".into()]);
                if imgq == "lossless" { args.extend(v(&["-lossless", "1"])) } else { args.extend(["-q:v".into(), imgq]) }
                args.extend(["-loop".into(), if g(&opt, "loop") == "once" { "1".into() } else { "0".into() }, "-an".into()]);
            }
        }
        "mp4" | "mov" | "mkv" | "webm" | "avi" => {
            let target = match js_float(o.get("targetMB")) {
                Some(t) if t > 0.0 && src.duration > 0.0 => t,
                _ => 0.0,
            };
            // A size limit or a crop means the picture has to be re-encoded
            let mute = truthy(o.get("mute")) || g(&opt, "sound") == "none";
            let opt_codec = g(&opt, "codec");
            let codec = if format == "avi" {
                "mpeg4".to_string()
            } else if (target > 0.0 || crop.is_some() || sped || burn.is_some()) && (opt_codec == "copy" || opt_codec.starts_with("prores")) {
                "h264".to_string()
            } else {
                opt_codec.clone()
            };
            // A download already in the right codec: copy the picture instead of re-encoding it
            let copy_video = crop.is_none()
                && burn.is_none()
                && target == 0.0
                && !sped
                && (codec == "copy" || (ctx == "dl" && src.vcodec.is_some() && ffname(&codec) == src.vcodec.as_deref()));
            args.extend(v(&["-map", "0:v:0", "-map", "0:a:0?"]));
            let mut force_audio_kb = 0;
            if copy_video {
                args.extend(v(&["-c:v", "copy"]));
            } else if codec == "mpeg4" {
                let q = match g(&opt, "quality").as_str() { "max" => "2", "medium" => "5", "low" => "9", _ => "3" };
                args.extend(["-c:v".into(), "mpeg4".into(), "-q:v".into(), q.into(), "-pix_fmt".into(), "yuv420p".into()]);
            } else if target > 0.0 {
                // Bitrate computed to fit the chosen size (with a small margin)
                let audio_kb: i64 = if mute { 0 } else { 96 };
                let video_kb = 80.max(((target * 8192.0 * 0.92) / src.duration - audio_kb as f64).floor() as i64);
                let mut va = video_args(&codec, &opt, svtav1);
                for flag in ["-crf", "-b:v"] {
                    if let Some(i) = va.iter().position(|x| x == flag) {
                        va.drain(i..(i + 2).min(va.len()));
                    }
                }
                args.extend(va);
                args.extend(["-b:v".into(), format!("{video_kb}k"), "-maxrate".into(), format!("{}k", (video_kb as f64 * 1.3).round() as i64), "-bufsize".into(), format!("{}k", video_kb * 2)]);
                force_audio_kb = audio_kb;
            } else {
                args.extend(video_args(&codec, &opt, svtav1));
            }
            if (codec == "h265" || (copy_video && src.vcodec.as_deref() == Some("hevc"))) && format != "mkv" {
                args.extend(v(&["-tag:v", "hvc1"]));
            }
            if !copy_video {
                let cvfps = g(&opt, "cvfps");
                let fps = if !cvfps.is_empty() && cvfps != "auto" { Some(format!("fps={cvfps}")) } else { None };
                let fps2 = fps.clone();
                args.extend(["-vf".into(), join(&[setpts.clone(), fps, crop.clone(), by_height.clone(), even.clone()])]);
                if let Some(b) = &burn {
                    let last = args.len() - 1;
                    args[last] = join(&[crop.clone(), Some(b.clone()), setpts.clone(), fps2, by_height.clone(), even.clone()]);
                }
            }
            let ok_audio: &[&str] = match format.as_str() {
                "webm" => &["opus", "vorbis"],
                "mov" => &["aac", "alac", "mp3"],
                _ => &[],
            };
            let kb = format!("{}k", if force_audio_kb != 0 { force_audio_kb } else { js_int(opt.get("sound")).filter(|n| *n != 0).unwrap_or(192) });
            if mute {
                args.push("-an".into());
            } else if codec == "copy" && !sped {
                args.extend(v(&["-c:a", "copy"]));
            } else if ctx == "dl" && !sped && src.acodec.as_deref().map(|a| ok_audio.contains(&a)).unwrap_or(false) {
                args.extend(v(&["-c:a", "copy"]));
            } else if codec.starts_with("prores") {
                args.extend(v(&["-c:a", "pcm_s16le"]));
            } else if format == "webm" {
                args.extend(["-c:a".into(), "libopus".into(), "-b:a".into(), kb, "-ac".into(), "2".into()]);
            } else if format == "avi" {
                args.extend(["-c:a".into(), "libmp3lame".into(), "-b:a".into(), kb, "-ac".into(), "2".into()]);
            } else {
                args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), kb]);
            }
            if sped && !mute {
                args.extend(["-af".into(), format!("atempo={tempo}")]);
            }
            if format == "mp4" || format == "mov" {
                args.extend(v(&["-movflags", "+faststart"]));
            }
        }
        "mp3" | "m4a" | "opus" | "ogg" | "flac" | "wav" => {
            args.extend(v(&["-map", "0:a:0"]));
            if !cover.is_empty() && ["mp3", "m4a", "flac"].contains(&format.as_str()) {
                args.extend(v(&["-map", "1:v:0", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"]));
            }
            args.extend(audio_args(&format, &opt, if sped { tempo } else { 0.0 }, src));
            if format == "mp3" {
                args.extend(v(&["-id3v2_version", "3"]));
            }
        }
        "jpg" | "png" => {
            args.extend(v(&["-frames:v", "1", "-update", "1"]));
            if crop.is_some() || by_width.is_some() {
                args.extend(["-vf".into(), join(&[crop.clone(), by_width.clone()])]);
            }
            if format == "jpg" {
                args.extend(["-q:v".into(), g(&opt, "imgq"), "-qmin".into(), "1".into()]);
            }
        }
        _ => return Err(format!("Format non pris en charge : {format}")),
    }
    // A chapter has its own title and its place in the album
    let title = js_str(o.get("title"));
    if !title.is_empty() {
        args.extend(["-metadata".into(), format!("title={title}"), "-metadata".into(), format!("track={}", js_int(o.get("track")).unwrap_or(0))]);
    }
    args.push(output.to_string());
    Ok(Built { args, start, end, tempo })
}

/// Same results as the JavaScript of Konvert 1.x, on random cases it produced
/// (tests/args-cases.json, or KONVERT_ARGS_CASES for another file): cargo test parity
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parity() {
        let file = std::env::var("KONVERT_ARGS_CASES").unwrap_or(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/args-cases.json").into());
        let all: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let mut bad = 0;
        for c in all["cases"].as_array().unwrap() {
            // AVI is conversion-only: 1.x gave « -q:v undefined » there, never reached
            if c["expected"].to_string().contains("undefined") {
                continue;
            }
            let s = &c["src"];
            let src = Probe {
                vcodec: s["vcodec"].as_str().map(String::from),
                acodec: s["acodec"].as_str().map(String::from),
                rate: s["rate"].as_i64().unwrap_or(0),
                channels: s["channels"].as_i64().unwrap_or(0),
                duration: s["duration"].as_f64().unwrap_or(0.0),
                still: s["still"].as_bool().unwrap_or(false),
                ..Default::default()
            };
            let fmt = c["o"]["format"].as_str().unwrap();
            let got = build_convert_args(&c["o"], &format!("/out/x.{fmt}"), &src, c["svt"].as_bool().unwrap(), c["ctx"].as_str().unwrap());
            let exp = &c["expected"];
            let ok = match &got {
                Ok(b) => {
                    let args: Vec<Value> = b.args.iter().map(|a| json!(a)).collect();
                    let num = |v: Option<f64>| v.map(|x| json!(x)).unwrap_or(Value::Null);
                    let same_num = |a: Value, b: &Value| a.as_f64() == b.as_f64() && a.is_null() == b.is_null();
                    Value::Array(args) == exp["args"] && same_num(num(b.start), &exp["start"]) && same_num(num(b.end), &exp["end"]) && json!(b.tempo).as_f64() == exp["tempo"].as_f64()
                }
                Err(e) => exp["error"].as_str() == Some(e.as_str()),
            };
            if !ok {
                bad += 1;
                if bad <= 5 {
                    eprintln!("CASE {}\n  js:   {}\n  rust: {:?}", c["o"], exp, got.as_ref().map(|b| &b.args));
                }
            }
        }
        for t in all["times"].as_array().unwrap() {
            assert_eq!(parse_time(Some(&t["t"])).map(|x| json!(x)).unwrap_or(Value::Null).as_f64(), t["v"].as_f64(), "time {}", t["t"]);
        }
        for p in all["probes"].as_array().unwrap() {
            let r = parse_probe(p["p"].as_str().unwrap());
            let v = &p["v"];
            assert_eq!(r.vcodec.as_deref(), v["vcodec"].as_str());
            assert_eq!(r.acodec.as_deref(), v["acodec"].as_str());
            assert_eq!(r.rate, v["rate"].as_i64().unwrap());
            assert_eq!(r.channels, v["channels"].as_i64().unwrap());
            assert_eq!(r.duration, v["duration"].as_f64().unwrap());
            assert_eq!(r.still, v["still"].as_bool().unwrap());
        }
        assert_eq!(bad, 0, "{bad} cases differ");
    }
}
