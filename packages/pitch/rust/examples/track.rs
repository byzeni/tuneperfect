//! Runs a pitch tracker over clips for `training/benchmark.py`: this crate's, or one of the two it's compared with.
//! `track <voice|dywa|mpm> <file of f32 samples at 44.1 kHz> <samples per clip>`, frames in Hz go to stdout.

use std::io::Write;

use dywapitchtrack::DywaPitchTracker;
use microfft::real::rfft_4096;
use tuneperfect_pitch::Analyzer;

const RATE: u32 = 44_100;
const HOP: usize = 441;
const WINDOW: usize = 2048;
/// Percent of full scale, like a microphone's setting.
const THRESHOLD: f32 = 1.0;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, tracker, path, length] = args.as_slice() else {
        panic!("track <voice|dywa|mpm> <file> <samples per clip>");
    };
    let samples: Vec<f32> = std::fs::read(path)
        .expect("the clips")
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let track = match tracker.as_str() {
        "voice" => voice,
        "dywa" => dywa,
        "mpm" => |clip: &[f32]| windows(clip).map(mpm).collect(),
        other => panic!("unknown tracker {other}"),
    };

    let mut out = std::io::stdout().lock();
    for clip in samples.chunks_exact(length.parse().expect("a number of samples")) {
        for hz in track(clip) {
            out.write_all(&hz.to_le_bytes()).expect("stdout");
        }
    }
}

fn voice(clip: &[f32]) -> Vec<f32> {
    let mut frames = Vec::new();
    Analyzer::new(RATE, THRESHOLD).push(clip, &mut frames);
    frames.iter().map(|frame| frame.hz).collect()
}

/// The windows the analyzer looks at, one ending every 10 ms.
fn windows(clip: &[f32]) -> impl Iterator<Item = &[f32]> {
    let first = WINDOW.div_ceil(HOP) * HOP;
    (first..=clip.len())
        .step_by(HOP)
        .map(|end| &clip[end - WINDOW..end])
}

fn is_silent(window: &[f32]) -> bool {
    window.iter().all(|s| s.abs() <= THRESHOLD / 100.0)
}

/// What the game used before.
fn dywa(clip: &[f32]) -> Vec<f32> {
    let mut tracker = DywaPitchTracker::new();
    windows(clip)
        .map(|window| {
            if is_silent(window) {
                tracker.clear_pitch_history();
                return -1.0;
            }
            let hz = tracker.compute_pitch(&window.to_vec(), 0, WINDOW);
            if hz > 0.0 { hz } else { -1.0 }
        })
        .collect()
}

/// The McLeod pitch method: the first peak of the normalized autocorrelation about as high as the highest.
fn mpm(window: &[f32]) -> f32 {
    const LONGEST: usize = RATE as usize / 50;
    const SHORTEST: usize = RATE as usize / 1500;
    const NEAR_HIGHEST: f32 = 0.9;
    const CLEAR: f32 = 0.45;
    if is_silent(window) {
        return -1.0;
    }

    let mean = window.iter().sum::<f32>() / WINDOW as f32;
    let samples: Vec<f32> = window.iter().map(|s| s - mean).collect();
    let mut buffer = [0.0; 2 * WINDOW];
    buffer[..WINDOW].copy_from_slice(&samples);
    let mut power = [0.0; 2 * WINDOW];
    let spectrum = rfft_4096(&mut buffer);
    power[0] = spectrum[0].re.powi(2);
    power[WINDOW] = spectrum[0].im.powi(2);
    for bin in 1..WINDOW {
        power[bin] = spectrum[bin].norm_sqr();
        power[2 * WINDOW - bin] = power[bin];
    }
    let correlation = rfft_4096(&mut power);
    let mut overlap = 2.0 * samples.iter().map(|s| s * s).sum::<f32>();
    let similarity: Vec<f32> = (0..=LONGEST + 1)
        .map(|lag| {
            if lag > 0 {
                overlap -= samples[lag - 1].powi(2) + samples[WINDOW - lag].powi(2);
            }
            2.0 * correlation[lag].re / (2 * WINDOW) as f32 / overlap.max(1e-9)
        })
        .collect();

    // The highest point of every stretch above zero, after the one around lag 0.
    let mut peaks: Vec<usize> = Vec::new();
    let mut lag = similarity.iter().position(|&s| s <= 0.0).unwrap_or(LONGEST);
    while lag <= LONGEST {
        let is_peak =
            similarity[lag] > similarity[lag - 1] && similarity[lag] >= similarity[lag + 1];
        if similarity[lag] > 0.0 && is_peak {
            match peaks.last_mut() {
                Some(last) if similarity[*last..lag].iter().all(|&s| s > 0.0) => {
                    if similarity[lag] > similarity[*last] {
                        *last = lag;
                    }
                }
                _ => peaks.push(lag),
            }
        }
        lag += 1;
    }
    let highest = peaks.iter().map(|&p| similarity[p]).fold(0.0, f32::max);
    if highest < CLEAR {
        return -1.0;
    }
    peaks
        .into_iter()
        .find(|&p| p >= SHORTEST && similarity[p] >= NEAR_HIGHEST * highest)
        .map_or(-1.0, |p| {
            let (before, at, after) = (similarity[p - 1], similarity[p], similarity[p + 1]);
            let curve = before - 2.0 * at + after;
            let shift = if curve.abs() > 1e-9 {
                0.5 * (before - after) / curve
            } else {
                0.0
            };
            RATE as f32 / (p as f32 + shift)
        })
}
