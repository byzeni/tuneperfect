"""Compares the game's pitch tracker with others on real singing with hand-checked pitches.

uv run benchmark.py
"""

import io
import subprocess
import zipfile

import numpy as np
import scipy.signal

from audio import HOP, RATE, WINDOW, read, rms, small_room
from sources import DOWNLOADS, HERE, available_songs

SECONDS = 15
LENGTH = SECONDS * RATE
SINGERS = 40
TRACKERS = {"dywa": "dywapitchtrack", "mpm": "MPM", "voice": "This model"}
"""The pitch annotations' step, in samples."""
ANNOTATED = 256
"""A window's pitch is that of its middle."""
LAG = WINDOW // 2


def singer(archive: zipfile.ZipFile, number: int, semitones: float) -> tuple[np.ndarray, np.ndarray]:
    """15 s of a singer from their first note on, moved by `semitones`, and the pitch every HOP samples (0: silence)."""
    voice = read(io.BytesIO(archive.read(f"Audio/vocadito_{number}.wav")))
    pitch = np.loadtxt(io.BytesIO(archive.read(f"Annotations/F0/vocadito_{number}_f0.csv")), delimiter=",")[:, 1]
    speed = 2 ** (semitones / 12)
    if speed > 1:
        voice = scipy.signal.sosfilt(scipy.signal.butter(8, 0.45 * RATE / speed, fs=RATE, output="sos"), voice)
    start = max(0, int(np.argmax(pitch > 0)) * ANNOTATED - RATE // 2)
    positions = start + np.arange(LENGTH) * speed
    samples = np.interp(positions, np.arange(len(voice)), voice, right=0)
    steps = np.round(positions[::HOP] / ANNOTATED).astype(int)
    truth = np.where(steps < len(pitch), pitch[np.minimum(steps, len(pitch) - 1)], 0) * speed
    return samples * 0.4 / np.abs(samples).max(), truth


def pink_noise(random: np.random.Generator) -> np.ndarray:
    """As loud in every octave, from 20 Hz up."""
    frequencies = np.fft.rfftfreq(LENGTH, 1 / RATE)
    spectrum = np.fft.rfft(random.standard_normal(LENGTH))
    spectrum *= np.where(frequencies >= 20, 1 / np.sqrt(np.maximum(frequencies, 20)), 0)
    return np.fft.irfft(spectrum, LENGTH)


def track(tracker: str, clips: np.ndarray) -> np.ndarray:
    """Every clip's pitch in Hz per frame, -1 for none, from the game's own Rust code."""
    path = HERE / "data" / "benchmark.f32"
    path.write_bytes(clips.astype("<f4").tobytes())
    command = [
        "cargo",
        "run",
        "--quiet",
        "--release",
        "--example",
        "track",
        "--",
        tracker,
        str(path),
        str(clips.shape[1]),
    ]
    output = subprocess.run(command, cwd=HERE.parent / "rust", capture_output=True, check=True).stdout
    path.unlink()
    return np.frombuffer(output, "<f4").reshape(len(clips), -1)


def beats_right(tracked: np.ndarray, truths: list[np.ndarray]) -> tuple[float, float]:
    """Share of sung 100 ms beats within a semitone and half of one (medium, hard), octave ignored like in the game."""
    first = -(-WINDOW // HOP) * HOP
    off = []
    for frames, truth in zip(tracked, truths):
        ends = first + np.arange(len(frames)) * HOP
        sung = truth[np.round((ends - LAG) / HOP).astype(int)]
        for beat in range(0, len(frames) - 9, 10):
            # Like the game: the median of the frames in the last two thirds of a beat.
            expected, heard = sung[beat + 3 : beat + 10], frames[beat + 3 : beat + 10]
            if not (expected > 0).all():
                continue
            heard = heard[heard > 0]
            semitones = 12 * np.log2(np.median(heard) / np.median(expected)) if len(heard) else 6
            off.append(abs((semitones + 6) % 12 - 6))
    return float(np.mean(np.array(off) <= 1)), float(np.mean(np.array(off) <= 0.5))


def heard_in_silence(tracked: np.ndarray, truths: list[np.ndarray]) -> float:
    """Share of the frames with a pitch while the singer is silent."""
    first = -(-WINDOW // HOP) * HOP
    heard = []
    for frames, truth in zip(tracked, truths):
        ends = first + np.arange(len(frames)) * HOP
        heard.append(frames[truth[np.round((ends - LAG) / HOP).astype(int)] <= 0] > 0)
    return float(np.concatenate(heard).mean())


def main() -> None:
    random = np.random.default_rng(1)
    room = small_room(random)
    songs = [room(np.resize(read(path, 40, SECONDS), LENGTH)) for path in available_songs("benchmark")]
    if not songs or not (DOWNLOADS / "vocadito.zip").exists():
        raise SystemExit("Run `uv run sources.py` first.")

    with zipfile.ZipFile(DOWNLOADS / "vocadito.zip") as archive:
        sets = {
            name: [singer(archive, number + 1, semitones) for number in range(SINGERS)]
            for name, semitones in {"as sung": 0, "deep": -7, "high": 9}.items()
        }
    voices = [voice for voice, _ in sets["as sung"]]

    def music(i: int) -> np.ndarray:
        return songs[i % len(songs)]

    def others(i: int) -> np.ndarray:
        return room(voices[(i + 7) % SINGERS] + voices[(i + 19) % SINGERS])

    conditions = [
        ("Clean voice", "as sung", None, 0),
        ("Noise 10 dB quieter than the voice", "as sung", lambda _: pink_noise(random), 10),
        ("Other people singing, 10 dB quieter", "as sung", others, 10),
        ("Music 10 dB quieter", "as sung", music, 10),
        ("Music 5 dB quieter", "as sung", music, 5),
        ("Music as loud as the voice", "as sung", music, 0),
        ("Deep voices, music 10 dB quieter", "deep", music, 10),
        ("High voices, music 10 dB quieter", "high", music, 10),
    ]
    print("| | " + " | ".join(TRACKERS.values()) + " |")
    print("| --- |" + " --- |" * len(TRACKERS))
    for name, voices_set, background, quieter in conditions:
        clips = []
        for i, (voice, truth) in enumerate(sets[voices_set]):
            if background:
                noise = background(i)
                loudness = rms(voice[np.repeat(truth > 0, HOP)[:LENGTH]])
                voice = voice + noise * loudness / rms(noise) / 10 ** (quieter / 20)
            clips.append(voice)
        truths = [truth for _, truth in sets[voices_set]]
        tracked = [track(tracker, np.stack(clips)) for tracker in TRACKERS]
        cells = [(*beats_right(frames, truths), heard_in_silence(frames, truths)) for frames in tracked]
        print(f"| {name} | " + " | ".join(f"{a:.1%} / {b:.1%} / {c:.0%}" for a, b, c in cells) + " |", flush=True)


if __name__ == "__main__":
    main()
