//! Continuous pitch analysis: frames at a fixed rate, for the live pitch stream.

use crate::voice::{VoiceTracker, window_size};

/// Frames per second.
pub const FRAME_RATE: u32 = 100;

/// One analysis of the last 46 ms or so (`window_size`), ending at `end_sample` (counted from the start of
/// the recording).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub end_sample: u64,
    /// Detected pitch in Hz, or -1 without one (silence or no clear pitch).
    pub hz: f32,
    /// Peak amplitude after gain. On phones, short spikes are limited by the window's RMS.
    pub level: f32,
}

/// Turns a stream of samples into frames on a fixed grid: one every `sample_rate / FRAME_RATE`
/// samples, however the samples arrive. Frames line up with the audio, not with when the caller
/// happens to wake up.
pub struct Analyzer {
    hop: u64,
    /// Samples per analysis.
    window: usize,
    /// Peak amplitude a window must exceed to count as sound (the mic's noise threshold).
    threshold: f32,
    /// Samples from `buffer_start` on: everything a pending frame still needs.
    buffer: Vec<f32>,
    buffer_start: u64,
    total: u64,
    next_end: u64,
    tracker: VoiceTracker,
}

impl Analyzer {
    /// `threshold` is in percent of full scale, like the microphone setting.
    pub fn new(sample_rate: u32, threshold: f32) -> Self {
        let hop = u64::from((sample_rate / FRAME_RATE).max(1));
        let window = window_size(sample_rate);

        Self {
            hop,
            window,
            threshold: threshold / 100.0,
            buffer: Vec::with_capacity(window * 2),
            buffer_start: 0,
            total: 0,
            // The first frame needs a full window behind it.
            next_end: (window as u64).div_ceil(hop) * hop,
            tracker: VoiceTracker::new(sample_rate),
        }
    }

    /// Changes the level a window must exceed, in percent of full scale.
    pub fn set_threshold(&mut self, threshold: f32) {
        self.threshold = threshold / 100.0;
    }

    /// Samples seen so far.
    pub fn total(&self) -> u64 {
        self.total
    }

    /// Feeds samples in order and appends every frame they complete to `out`.
    pub fn push(&mut self, samples: &[f32], out: &mut Vec<Frame>) {
        self.buffer.extend_from_slice(samples);
        self.total += samples.len() as u64;

        while self.next_end <= self.total {
            let start = (self.next_end - self.window as u64 - self.buffer_start) as usize;
            out.push(self.analyze(start));
            self.next_end += self.hop;
        }

        // Drop what no pending frame needs, in blocks so it isn't a shift per call.
        let needed_from = self.next_end - self.window as u64;
        let unneeded = (needed_from - self.buffer_start) as usize;
        if unneeded >= self.window {
            self.buffer.drain(..unneeded);
            self.buffer_start = needed_from;
        }
    }

    fn analyze(&mut self, start: usize) -> Frame {
        let window = &self.buffer[start..start + self.window];
        #[cfg(not(target_arch = "wasm32"))]
        let level = window.iter().fold(0.0f32, |peak, &s| peak.max(s.abs()));
        #[cfg(target_arch = "wasm32")]
        let level = phone_level(window);

        let hz = if level > self.threshold {
            self.tracker.pitch(window).unwrap_or(-1.0)
        } else {
            self.tracker.reset();
            -1.0
        };

        Frame {
            end_sample: self.next_end,
            hz,
            level,
        }
    }
}

/// A tap can straddle two adjacent blocks and inflate the RMS of the entire window.
/// Require a peak in at least three blocks and limit sparse peaks to 3x RMS. This keeps
/// the same amplitude scale for a sustained note without delaying it by another frame.
#[cfg(target_arch = "wasm32")]
fn phone_level(window: &[f32]) -> f32 {
    let mut peaks = [0.0_f32; 8];
    let mut energy = 0.0;
    for (block, peak) in window.chunks_exact(window.len() / 8).zip(&mut peaks) {
        for &sample in block {
            *peak = peak.max(sample.abs());
            energy += sample * sample;
        }
    }
    peaks.sort_unstable_by(|a, b| b.total_cmp(a));
    peaks[2].min(3.0 * (energy / window.len() as f32).sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    fn sine(hz: f32, seconds: f32, amplitude: f32) -> Vec<f32> {
        let count = (seconds * RATE as f32) as usize;
        (0..count)
            .map(|i| (i as f32 * hz * std::f32::consts::TAU / RATE as f32).sin() * amplitude)
            .collect()
    }

    fn frames_in_chunks(samples: &[f32], chunk: usize) -> Vec<Frame> {
        let mut analyzer = Analyzer::new(RATE, 1.0);
        let mut frames = Vec::new();
        for part in samples.chunks(chunk) {
            analyzer.push(part, &mut frames);
        }
        frames
    }

    fn cents(a: f32, b: f32) -> f32 {
        1200.0 * (a / b).log2()
    }

    #[test]
    fn detects_a_steady_pitch_in_every_frame() {
        for hz in [165.0, 220.0, 440.0] {
            let frames = frames_in_chunks(&sine(hz, 1.0, 0.5), 256);
            assert!(!frames.is_empty());
            for frame in &frames {
                assert!(
                    // A bare tone is no voice: roughly right is enough.
                    cents(frame.hz, hz).abs() < 40.0,
                    "{} Hz detected as {}",
                    hz,
                    frame.hz
                );
            }
        }
    }

    #[test]
    fn frames_follow_the_sample_grid_however_samples_arrive() {
        let samples = sine(220.0, 2.0, 0.5);
        let reference = frames_in_chunks(&samples, 4096);
        for chunk in [1, 441, 480, 1000] {
            assert_eq!(
                frames_in_chunks(&samples, chunk),
                reference,
                "chunks of {chunk}"
            );
        }

        // One frame per 10 ms once the first window is full.
        let hop = u64::from(RATE / FRAME_RATE);
        assert_eq!(
            reference[0].end_sample,
            (window_size(RATE) as u64).div_ceil(hop) * hop
        );
        for pair in reference.windows(2) {
            assert_eq!(pair[1].end_sample - pair[0].end_sample, hop);
        }
        assert_eq!(reference.last().unwrap().end_sample, samples.len() as u64);
    }

    #[test]
    fn silence_and_quiet_noise_have_no_pitch() {
        let frames = frames_in_chunks(&vec![0.0; RATE as usize], 512);
        assert!(frames.iter().all(|f| f.hz == -1.0 && f.level == 0.0));

        // Below the 1% threshold.
        let frames = frames_in_chunks(&sine(220.0, 0.5, 0.005), 512);
        assert!(frames.iter().all(|f| f.hz == -1.0));
    }

    #[test]
    fn level_is_the_window_peak() {
        let frames = frames_in_chunks(&sine(220.0, 0.5, 0.25), 512);
        for frame in frames {
            assert!((frame.level - 0.25).abs() < 0.01, "level {}", frame.level);
        }
    }

    #[test]
    fn keeps_only_what_it_needs() {
        let mut analyzer = Analyzer::new(RATE, 1.0);
        let mut frames = Vec::new();
        for _ in 0..1000 {
            analyzer.push(&[0.1; 480], &mut frames);
        }
        assert!(analyzer.buffer.len() < window_size(RATE) * 3);
        assert_eq!(analyzer.total(), 480_000);
    }

    /// Reproducible noise between -1 and 1.
    fn noise(seed: &mut u32) -> f32 {
        *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (*seed >> 16) as f32 / 32_768.0 - 1.0
    }

    /// Something like a sung vowel: overtones that get weaker, and a little breath.
    fn voice(rate: u32, hz: f32, seconds: f32) -> Vec<f32> {
        let mut seed = 7;
        (0..(seconds * rate as f32) as usize)
            .map(|i| {
                let phase = i as f32 * hz * std::f32::consts::TAU / rate as f32;
                let tone: f32 = (1..=8).map(|n| (phase * n as f32).sin() / n as f32).sum();
                tone * 0.2 + noise(&mut seed) * 0.05
            })
            .collect()
    }

    #[test]
    fn finds_deep_and_high_voices_at_every_sample_rate() {
        for rate in [16_000, 44_100, 48_000, 96_000] {
            for hz in [80.0, 110.0, 220.0, 440.0, 800.0] {
                let mut analyzer = Analyzer::new(rate, 1.0);
                let mut frames = Vec::new();
                analyzer.push(&voice(rate, hz, 1.0), &mut frames);
                let right = frames
                    .iter()
                    .filter(|f| f.hz > 0.0 && cents(f.hz, hz).abs() < 50.0)
                    .count();
                assert!(
                    right * 10 >= frames.len() * 9,
                    "{hz} Hz at {rate}: {right} of {} frames",
                    frames.len()
                );
            }
        }
    }

    #[test]
    fn noise_is_no_voice() {
        let mut seed = 1;
        let samples: Vec<f32> = (0..RATE).map(|_| noise(&mut seed) * 0.3).collect();
        let frames = frames_in_chunks(&samples, 512);
        let voiced = frames.iter().filter(|f| f.hz > 0.0).count();
        assert!(voiced * 10 <= frames.len(), "{voiced} of {}", frames.len());
    }

    #[test]
    fn silence_forgets_what_was_sung_before() {
        let sung = voice(RATE, 220.0, 0.5);
        let mut samples = voice(RATE, 330.0, 0.5);
        samples.extend(vec![0.0; RATE as usize / 2]);
        let offset = samples.len() as u64;
        samples.extend(&sung);

        let after: Vec<f32> = frames_in_chunks(&samples, 480)
            .iter()
            .filter(|f| f.end_sample >= offset + window_size(RATE) as u64 && f.hz > 0.0)
            .map(|f| f.hz)
            .collect();
        assert!(after.iter().all(|&hz| cents(hz, 220.0).abs() < 50.0));
        assert!(after.len() > 40);
    }
}
