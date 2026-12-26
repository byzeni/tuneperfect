//! Finds the pitch of a singing voice with music, noise or other people around it.
//!
//! For each of `PITCHES` candidate notes (three per semitone) it looks at how well the sound
//! repeats at that pitch and how strong its overtones are. A small causal neural network with a
//! memory of about 300 ms weighs that evidence and picks the note. `voice-model.bin` has its
//! weights.

use microfft::{Complex32, real::rfft_4096};

/// Samples per analysis at `MODEL_RATE`.
const WINDOW: usize = 2048;
/// The rate the model was trained at. It works in Hz, so 48 kHz needs no resampling.
const MODEL_RATE: f32 = 44_100.0;
const FFT: usize = 4096;

const PITCHES: usize = 168;
const LOWEST_HZ: f32 = 50.0;
const STEPS_PER_OCTAVE: f32 = 36.0;

/// The evidence reaches an octave below the lowest candidate: tables start this many steps down.
const BELOW: usize = 36;
/// Steps from a candidate to 2, 1, 1/2 and 1/3 of its period.
const PERIODS: [usize; 4] = [BELOW - 36, BELOW, BELOW + 36, BELOW + 57];
/// Steps from a candidate to 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6 and 8 times its frequency.
const OVERTONES: [usize; 10] = [
    BELOW - 36,
    BELOW,
    BELOW + 21,
    BELOW + 36,
    BELOW + 48,
    BELOW + 57,
    BELOW + 72,
    BELOW + 84,
    BELOW + 93,
    BELOW + 108,
];
const PERIOD_STEPS: usize = PERIODS[3] + PITCHES;
const OVERTONE_STEPS: usize = OVERTONES[9] + PITCHES;
/// The periods, the overtones and the candidate's own height.
const INPUTS: usize = PERIODS.len() + OVERTONES.len() + 1;

/// How sure the model must be that someone sings. Higher invents less while nobody does, but loses
/// singers in loud rooms.
const MIN_CONFIDENCE: f32 = 0.4;

/// One value per candidate note.
type Row = [f32; PITCHES];
const EMPTY: Row = [0.0; PITCHES];

/// Samples one analysis takes at `sample_rate`: about 46 ms.
pub fn window_size(sample_rate: u32) -> usize {
    if is_native_rate(sample_rate) {
        WINDOW
    } else {
        (WINDOW as f32 * sample_rate as f32 / MODEL_RATE).round() as usize
    }
}

fn is_native_rate(sample_rate: u32) -> bool {
    (44_100..=48_000).contains(&sample_rate)
}

pub struct VoiceTracker {
    resample: bool,
    evidence: Evidence,
    network: Network,
}

impl VoiceTracker {
    pub fn new(sample_rate: u32) -> Self {
        let resample = !is_native_rate(sample_rate);
        let rate = if resample {
            MODEL_RATE
        } else {
            sample_rate as f32
        };
        Self {
            resample,
            evidence: Evidence::new(rate),
            network: Network::new(include_bytes!("voice-model.bin")),
        }
    }

    /// The pitch in Hz sung in `window` (`window_size` samples), if someone sings. Windows are
    /// expected every 10 ms, in order.
    pub fn pitch(&mut self, window: &[f32]) -> Option<f32> {
        let mut samples = [0.0; WINDOW];
        if self.resample {
            resample(window, &mut samples);
        } else {
            samples.copy_from_slice(window);
        }
        self.evidence.collect(&mut samples);
        let (hz, confidence) = self.network.run(&self.evidence.rows);
        (confidence >= MIN_CONFIDENCE).then_some(hz)
    }

    /// Forgets what was sung before, after silence.
    pub fn reset(&mut self) {
        self.network.reset();
    }
}

/// Stretches or squeezes `from` onto `to`, averaging when samples have to go.
fn resample(from: &[f32], to: &mut [f32]) {
    let step = from.len() as f32 / to.len() as f32;
    for (i, out) in to.iter_mut().enumerate() {
        let at = i as f32 * step;
        let first = at as usize;
        *out = if step > 1.0 {
            let end = ((at + step) as usize).clamp(first + 1, from.len());
            from[first..end].iter().sum::<f32>() / (end - first) as f32
        } else {
            let next = from[(first + 1).min(from.len() - 1)];
            from[first] + (next - from[first]) * at.fract()
        };
    }
}

/// The lags of one step: the fractional one at its centre and the whole ones it spans.
struct Lags {
    whole: usize,
    fraction: f32,
    first: usize,
    last: usize,
}

/// The FFT bins of one step, weighted by a triangle around its frequency.
struct Band {
    first: usize,
    weights: Vec<f32>,
}

struct Evidence {
    lags: Vec<Lags>,
    bands: Vec<Band>,
    hann: Vec<f32>,
    longest_lag: usize,
    similarity: Vec<f32>,
    rows: [Row; INPUTS],
}

impl Evidence {
    fn new(rate: f32) -> Self {
        let hz =
            |step: usize| LOWEST_HZ * 2.0_f32.powf((step as f32 - BELOW as f32) / STEPS_PER_OCTAVE);
        let half_step = 2.0_f32.powf(0.5 / STEPS_PER_OCTAVE);

        let lags: Vec<Lags> = (0..PERIOD_STEPS)
            .map(|step| {
                let lag = rate / hz(step);
                let first = (lag / half_step).ceil() as usize;
                let last = (lag * half_step).floor() as usize;
                let nearest = lag.round() as usize;
                let (first, last) = if last >= first {
                    (first, last)
                } else {
                    (nearest, nearest)
                };
                Lags {
                    whole: lag as usize,
                    fraction: lag.fract(),
                    first,
                    last,
                }
            })
            .collect();
        let longest_lag = lags
            .iter()
            .map(|l| l.last.max(l.whole + 1))
            .max()
            .unwrap_or(0);

        let bands = (0..OVERTONE_STEPS)
            .map(|step| {
                let centre = hz(step) * FFT as f32 / rate;
                let width = (centre * (2.0_f32.powf(1.0 / STEPS_PER_OCTAVE) - 1.0)).max(1.0);
                let first = (centre - width).ceil().max(0.0) as usize;
                let last = (centre + width).floor() as usize;
                let mut weights: Vec<f32> = (first..=last)
                    .map(|bin| (1.0 - (bin as f32 - centre).abs() / width).max(0.0))
                    .collect();
                let sum: f32 = weights.iter().sum();
                weights.iter_mut().for_each(|w| *w /= sum);
                Band { first, weights }
            })
            .collect();

        let mut rows = [EMPTY; INPUTS];
        for (i, height) in rows[INPUTS - 1].iter_mut().enumerate() {
            *height = -1.0 + 2.0 * i as f32 / (PITCHES - 1) as f32;
        }

        Self {
            lags,
            bands,
            hann: (0..WINDOW)
                .map(|i| 0.5 - 0.5 * (i as f32 * std::f32::consts::TAU / WINDOW as f32).cos())
                .collect(),
            longest_lag,
            similarity: vec![0.0; longest_lag + 1],
            rows,
        }
    }

    fn collect(&mut self, samples: &mut [f32; WINDOW]) {
        let mean = samples.iter().sum::<f32>() / WINDOW as f32;
        samples.iter_mut().for_each(|s| *s -= mean);

        self.compare_with_itself(samples);
        let mut periods = [0.0; PERIOD_STEPS];
        for (out, lag) in periods.iter_mut().zip(&self.lags) {
            let centre = self.similarity[lag.whole] * (1.0 - lag.fraction)
                + self.similarity[lag.whole + 1] * lag.fraction;
            *out = self.similarity[lag.first..=lag.last]
                .iter()
                .fold(centre, |best, &s| best.max(s));
        }

        let overtones = self.overtones(samples);

        let (period_rows, rest) = self.rows.split_at_mut(PERIODS.len());
        for (row, from) in period_rows.iter_mut().zip(PERIODS) {
            row.copy_from_slice(&periods[from..from + PITCHES]);
        }
        for (row, from) in rest.iter_mut().zip(OVERTONES) {
            row.copy_from_slice(&overtones[from..from + PITCHES]);
        }
    }

    /// How similar the sound is to itself, shifted by each lag: 1 is a perfect repetition
    /// (the normalized square difference of the McLeod pitch method).
    fn compare_with_itself(&mut self, samples: &[f32; WINDOW]) {
        let mut buffer = [0.0; FFT];
        buffer[..WINDOW].copy_from_slice(samples);
        // The power spectrum is real and symmetric, so a second forward FFT turns it into the
        // autocorrelation.
        let mut power = [0.0; FFT];
        let spectrum = rfft_4096(&mut buffer);
        power[0] = spectrum[0].re * spectrum[0].re;
        power[FFT / 2] = spectrum[0].im * spectrum[0].im;
        for (bin, value) in spectrum.iter().enumerate().skip(1) {
            power[bin] = square(value);
            power[FFT - bin] = power[bin];
        }
        let correlation = rfft_4096(&mut power);

        let energy: f32 = samples.iter().map(|s| s * s).sum();
        let floor = 1e-6 * energy + 1e-9;
        let mut overlap = 2.0 * energy;
        for lag in 0..=self.longest_lag {
            if lag > 0 {
                let (start, end) = (samples[lag - 1], samples[WINDOW - lag]);
                overlap -= start * start + end * end;
            }
            self.similarity[lag] = 2.0 * correlation[lag].re / FFT as f32 / (overlap + floor);
        }
    }

    /// The spectrum on the note scale, relative to its own average so loudness doesn't matter.
    fn overtones(&self, samples: &[f32; WINDOW]) -> [f32; OVERTONE_STEPS] {
        let mut buffer = [0.0; FFT];
        for ((out, sample), hann) in buffer.iter_mut().zip(samples).zip(&self.hann) {
            *out = sample * hann;
        }
        let spectrum = rfft_4096(&mut buffer);
        spectrum[0].im = 0.0;

        let mut steps = [0.0; OVERTONE_STEPS];
        for (out, band) in steps.iter_mut().zip(&self.bands) {
            *out = spectrum[band.first..]
                .iter()
                .zip(&band.weights)
                .map(|(value, weight)| square(value) * weight)
                .sum();
        }
        let average = steps.iter().sum::<f32>() / OVERTONE_STEPS as f32 + 1e-9;
        steps
            .iter_mut()
            .for_each(|s| *s = (*s / average + 1e-6).ln());
        let average = steps.iter().sum::<f32>() / OVERTONE_STEPS as f32;
        steps.iter_mut().for_each(|s| *s = (*s - average) * 0.3);
        steps
    }
}

fn square(value: &Complex32) -> f32 {
    value.re * value.re + value.im * value.im
}

/// Reads the weights in the order the training wrote them.
struct Weights<'a>(std::slice::ChunksExact<'a, u8>);

impl Weights<'_> {
    fn next(&mut self) -> f32 {
        let bytes = self.0.next().expect("voice-model.bin is too short");
        f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
    }

    fn take(&mut self, count: usize) -> Vec<f32> {
        (0..count).map(|_| self.next()).collect()
    }

    fn rows<const N: usize>(&mut self, count: usize) -> Vec<[f32; N]> {
        (0..count)
            .map(|_| std::array::from_fn(|_| self.next()))
            .collect()
    }
}

/// Looks back over time, then across neighbouring notes, then mixes the channels.
struct Layer {
    /// Frames between the three moments it looks at.
    dilation: usize,
    time: Vec<[f32; 3]>,
    notes: Vec<[f32; 7]>,
    mix: Vec<Vec<f32>>,
    bias: Vec<f32>,
    /// The last `2 * dilation` inputs, `oldest` first.
    history: Vec<Vec<Row>>,
    oldest: usize,
}

struct Network {
    input: Vec<[f32; 3]>,
    input_bias: Vec<f32>,
    layers: Vec<Layer>,
    note: Vec<f32>,
    note_bias: f32,
    /// "Nobody sings", from every channel's average and its peak.
    silence_average: Vec<f32>,
    silence_peak: Vec<f32>,
    silence_bias: f32,
    channels: Vec<Row>,
    filtered: Vec<Row>,
    is_reset: bool,
}

impl Network {
    fn new(model: &[u8]) -> Self {
        let mut weights = Weights(model.chunks_exact(4));
        let width = weights.next() as usize;
        let depth = weights.next() as usize;
        let dilations = weights.take(depth);

        let network = Self {
            input: weights.rows(width * INPUTS),
            input_bias: weights.take(width),
            layers: dilations
                .iter()
                .map(|&dilation| Layer {
                    dilation: dilation as usize,
                    time: weights.rows(width),
                    notes: weights.rows(width),
                    mix: (0..width).map(|_| weights.take(width)).collect(),
                    bias: weights.take(width),
                    history: vec![vec![EMPTY; width]; 2 * dilation as usize],
                    oldest: 0,
                })
                .collect(),
            note: weights.take(width),
            note_bias: weights.next(),
            silence_average: weights.take(width),
            silence_peak: weights.take(width),
            silence_bias: weights.next(),
            channels: vec![EMPTY; width],
            filtered: vec![EMPTY; width],
            is_reset: true,
        };
        assert!(weights.0.next().is_none(), "voice-model.bin is too long");
        network
    }

    fn reset(&mut self) {
        if self.is_reset {
            return;
        }
        for layer in &mut self.layers {
            layer.history.iter_mut().for_each(|rows| rows.fill(EMPTY));
        }
        self.is_reset = true;
    }

    /// The most likely note in Hz and how sure it is that someone sings.
    fn run(&mut self, inputs: &[Row; INPUTS]) -> (f32, f32) {
        self.is_reset = false;
        for (channel, out) in self.channels.iter_mut().enumerate() {
            let mut sum = [self.input_bias[channel]; PITCHES];
            for (row, weights) in inputs.iter().zip(&self.input[channel * INPUTS..]) {
                convolve(row, weights, &mut sum);
            }
            for (out, sum) in out.iter_mut().zip(sum) {
                *out = sum.max(0.0);
            }
        }
        for layer in &mut self.layers {
            layer.run(&mut self.channels, &mut self.filtered);
        }
        self.decide()
    }

    fn decide(&self) -> (f32, f32) {
        let mut notes = [self.note_bias; PITCHES];
        let mut silence = self.silence_bias;
        for (channel, row) in self.channels.iter().enumerate() {
            for (note, value) in notes.iter_mut().zip(row) {
                *note += self.note[channel] * value;
            }
            let average = row.iter().sum::<f32>() / PITCHES as f32;
            let peak = row.iter().copied().fold(f32::MIN, f32::max);
            silence += self.silence_average[channel] * average + self.silence_peak[channel] * peak;
        }

        let (best, top) =
            notes
                .iter()
                .copied()
                .enumerate()
                .fold((0, f32::MIN), |best, (i, value)| {
                    if value > best.1 { (i, value) } else { best }
                });
        // Softmax, relative to the largest value so nothing overflows.
        let largest = top.max(silence);
        let singing: f32 = notes.iter().map(|note| (note - largest).exp()).sum();
        let confidence = singing / (singing + (silence - largest).exp());

        // Between the steps: the weighted centre of the best note's neighbourhood.
        let around = best.saturating_sub(2)..(best + 3).min(PITCHES);
        let (mut centre, mut total) = (0.0, 0.0);
        for i in around {
            let weight = (notes[i] - top).exp();
            centre += weight * i as f32;
            total += weight;
        }
        let hz = LOWEST_HZ * 2.0_f32.powf(centre / total / STEPS_PER_OCTAVE);
        (hz, confidence)
    }
}

impl Layer {
    fn run(&mut self, channels: &mut [Row], filtered: &mut [Row]) {
        let middle = (self.oldest + self.dilation) % self.history.len();
        for (channel, out) in filtered.iter_mut().enumerate() {
            let [oldest, middle, now] = [
                &self.history[self.oldest][channel],
                &self.history[middle][channel],
                &channels[channel],
            ];
            let [a, b, c] = self.time[channel];
            // Three empty notes on both sides, for the edges.
            let mut padded = [0.0; PITCHES + 6];
            for i in 0..PITCHES {
                padded[i + 3] = a * oldest[i] + b * middle[i] + c * now[i];
            }
            let w = &self.notes[channel];
            for (i, out) in out.iter_mut().enumerate() {
                let p = &padded[i..i + 7];
                *out = w[0] * p[0]
                    + w[1] * p[1]
                    + w[2] * p[2]
                    + w[3] * p[3]
                    + w[4] * p[4]
                    + w[5] * p[5]
                    + w[6] * p[6];
            }
        }
        self.history[self.oldest].copy_from_slice(channels);
        self.oldest = (self.oldest + 1) % self.history.len();

        for (channel, out) in channels.iter_mut().enumerate() {
            let mut sum = [self.bias[channel]; PITCHES];
            // Four rows at a time: about twice as fast as one by one.
            for (weights, rows) in self.mix[channel].chunks(4).zip(filtered.chunks(4)) {
                if let ([a, b, c, d], [ra, rb, rc, rd]) = (weights, rows) {
                    for i in 0..PITCHES {
                        sum[i] += a * ra[i] + b * rb[i] + c * rc[i] + d * rd[i];
                    }
                } else {
                    for (weight, row) in weights.iter().zip(rows) {
                        for (sum, value) in sum.iter_mut().zip(row) {
                            *sum += weight * value;
                        }
                    }
                }
            }
            for (out, sum) in out.iter_mut().zip(sum) {
                *out += sum.max(0.0);
            }
        }
    }
}

/// Adds `row`, weighted over each note and its two neighbours, to `sum`.
fn convolve(row: &Row, [below, at, above]: &[f32; 3], sum: &mut Row) {
    for i in 1..PITCHES - 1 {
        sum[i] += below * row[i - 1] + at * row[i] + above * row[i + 1];
    }
    sum[0] += at * row[0] + above * row[1];
    sum[PITCHES - 1] += below * row[PITCHES - 2] + at * row[PITCHES - 1];
}
