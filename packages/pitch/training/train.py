"""Trains the voice model and puts it into rust/src/voice-model.bin.

uv run --group train train.py [--minutes 45] [--seed 1]
"""

import argparse
import math
import time
from concurrent.futures import ThreadPoolExecutor
from typing import NamedTuple

import numpy as np
import torch

from audio import HOP, RATE, WINDOW
from benchmark import track
from dataset import Recordings, prepare_all
from model import LOWEST_HZ, MIN_CONFIDENCE, PITCHES, STEPS_PER_OCTAVE, Evidence, Network, decode, weights
from sources import HERE

BATCH = 32
FRAMES = 200
LENGTH = WINDOW + FRAMES * HOP
"""Room for the FFTs that add echo, a power of two."""
PADDED = 2**17
ECHO = int(0.68 * RATE)
NOTHING = 60.0
MODEL = HERE.parent / "rust" / "src" / "voice-model.bin"


class Batch(NamedTuple):
    voices: np.ndarray
    pitches: np.ndarray
    songs: np.ndarray
    """How much quieter than the voice, in dB."""
    songs_below: np.ndarray
    others_below: np.ndarray
    noise_below: np.ndarray
    echo_seconds: np.ndarray
    room_echo: np.ndarray
    voice_echo: np.ndarray
    seed: int


class Mixer:
    """Endless mixes of voices with everything a microphone hears in a living room."""

    def __init__(self, held_out: bool, device: str):
        self.device = device
        self.singing = Recordings("singing", 6, held_out)
        self.speech = Recordings("speech", 6, held_out)
        self.songs = Recordings("songs", 5, held_out)
        self.frequencies = torch.linspace(0, RATE / 2, PADDED // 2 + 1, device=device)

    def voice(self, random: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
        recordings = self.singing if random.random() < 0.62 else self.speech
        samples, pitches = recordings.cut(int(LENGTH * 2.02) // HOP * HOP + HOP, random)
        sung = pitches[pitches > 0]
        middle = np.median(sung) if len(sung) > 10 else 200
        # Played faster or slower, which moves the pitch: a little, or to anywhere between deep men and small children.
        octaves = random.uniform(-0.38, 0.32)
        if random.random() > 0.35:
            octaves = math.log2(math.exp(random.uniform(math.log(70), math.log(700))) / middle)
        speed = 2 ** float(np.clip(octaves, -0.8, 1))

        voice = np.interp(np.arange(LENGTH) * speed, np.arange(len(samples)), samples)
        steps = np.round((np.arange(FRAMES) * HOP + WINDOW / 2) * speed / HOP).astype(int)
        labels = pitches[np.minimum(steps, len(pitches) - 1)]
        labels = np.where(labels > 0, labels * speed, labels)
        if random.random() < 0.35:
            self.pause(voice, labels, random)
        return voice, labels

    @staticmethod
    def pause(voice: np.ndarray, labels: np.ndarray, random: np.random.Generator) -> None:
        """Nobody sings for a moment, but the music plays on."""
        start = int(random.integers(0, FRAMES - 20))
        end = min(FRAMES, start + int(random.integers(15, 90)))
        volume = np.ones(LENGTH)
        volume[start * HOP + WINDOW // 2 : end * HOP + WINDOW // 2] = 0
        voice *= np.convolve(volume, np.ones(HOP) / HOP, "same")
        labels[start:end] = 0
        for edge in (start, end):
            labels[max(0, edge - 1) : edge + 1] = -1

    def draw(self, seed: int) -> Batch:
        random = np.random.default_rng(seed)
        voices, pitches = zip(*(self.voice(random) for _ in range(BATCH)))
        songs = [self.songs.cut(LENGTH, random)[0] for _ in range(BATCH)]

        def sometimes(share: float, low: float, high: float, otherwise) -> np.ndarray:
            return np.where(random.random(BATCH) < share, random.uniform(low, high, BATCH), otherwise)

        songs_below = sometimes(0.75, -3, 20, random.uniform(20, 35, BATCH))
        return Batch(
            np.stack(voices).astype("f4"),
            np.stack(pitches).astype("f4"),
            np.stack(songs),
            np.where(random.random(BATCH) < 0.12, NOTHING, songs_below).astype("f4"),
            sometimes(0.35, 3, 25, NOTHING).astype("f4"),
            sometimes(0.4, 8, 45, 55).astype("f4"),
            random.uniform(0.12, 0.8, BATCH).astype("f4"),
            random.uniform(0, 0.09, BATCH).astype("f4"),
            random.uniform(0, 0.02, BATCH).astype("f4"),
            int(random.integers(1 << 30)),
        )

    def mix(self, batch: Batch) -> tuple[torch.Tensor, torch.Tensor]:
        """The windows a microphone's analysis sees, and their labels."""
        torch.manual_seed(batch.seed)
        voices, pitches, songs, *levels, echo_seconds, room_echo, voice_echo = (
            torch.from_numpy(part).to(self.device) for part in batch[:-1]
        )
        songs_below, others_below, noise_below = levels

        def random(*shape):
            return torch.randn(BATCH, *shape, device=self.device)

        def tone() -> torch.Tensor:
            """What a cheap microphone or speaker does to the sound: bumps, and nothing very low or high."""
            octave = torch.log2(self.frequencies + 20) - math.log2(20)
            position = (octave / octave[-1] * 6.99).clamp(0, 6.99)
            knots = random(8) * 0.45
            bumps = torch.lerp(knots[:, position.long()], knots[:, position.long() + 1], position % 1)
            low = 20 * 2 ** (torch.rand(BATCH, 1, device=self.device) * 3)
            high = 3500 * 2 ** (torch.rand(BATCH, 1, device=self.device) * 2.5)
            cut = (1 + (low / (self.frequencies + 1)) ** 4) * (1 + (self.frequencies / high) ** 6)
            return torch.exp(bumps) / cut.sqrt()

        def in_room(sound: torch.Tensor, echo: torch.Tensor) -> torch.Tensor:
            decay = torch.exp(-torch.arange(ECHO, device=self.device) / RATE * 6.9 / echo_seconds[:, None])
            response = random(ECHO) * decay * echo[:, None]
            response[:, 0] = 1
            spectrum = torch.fft.rfft(sound, PADDED) * torch.fft.rfft(response, PADDED) * tone()
            return torch.fft.irfft(spectrum, PADDED)[:, :LENGTH]

        def loudness(sound: torch.Tensor) -> torch.Tensor:
            return sound.pow(2).mean(-1, keepdim=True).sqrt() + 1e-6

        heard = in_room(voices, voice_echo)
        sung = (pitches > 0).float().repeat_interleave(HOP, 1)
        middle = heard[:, WINDOW // 2 : WINDOW // 2 + FRAMES * HOP]
        voice_loudness = ((middle**2 * sung).sum(-1, keepdim=True) / (sung.sum(-1, keepdim=True) + 1)).sqrt() + 1e-4

        others = torch.roll(voices, 7, 0) + 0.6 * torch.roll(voices, 13, 0)
        colour = (torch.arange(LENGTH // 2 + 1, device=self.device) + 30).float()
        noise = torch.fft.rfft(random(LENGTH)) / colour.pow(torch.rand(BATCH, 1, device=self.device) * 0.7)
        backgrounds = [
            (in_room(songs, room_echo), songs_below),
            (in_room(others, room_echo), others_below),
            (torch.fft.irfft(noise, LENGTH), noise_below),
        ]
        for sound, below in backgrounds:
            heard = heard + sound / loudness(sound) * voice_loudness * 10 ** (-below[:, None] / 20)

        # Some microphones are turned up too far.
        clipped = torch.clamp(heard / heard.abs().amax(-1, keepdim=True) * 2.5, -1, 1)
        heard = torch.where(torch.rand(BATCH, 1, device=self.device) < 0.06, clipped, heard)
        return heard.unfold(1, WINDOW, HOP)[:, :FRAMES], pitches


def loss(scores: torch.Tensor, pitches: torch.Tensor) -> torch.Tensor:
    """Cross entropy with the sung note, spread over its neighbours. Unsure labels don't count."""
    step = torch.log2(pitches.clamp_min(1) / LOWEST_HZ) * STEPS_PER_OCTAVE
    silent = pitches == 0
    counts = silent | ((pitches > 0) & (step > -0.5) & (step < PITCHES - 0.5))
    target = torch.exp(-0.5 * (torch.arange(PITCHES, device=scores.device) - step[..., None]) ** 2)
    target = target / (target.sum(-1, keepdim=True) + 1e-9) * ~silent[..., None]
    target = torch.cat([target, silent[..., None].float()], -1)
    return (-(target * torch.log_softmax(scores, -1)).sum(-1) * counts).sum() / counts.sum()


@torch.no_grad()
def check(network: Network, mixes: list[tuple[torch.Tensor, torch.Tensor]]) -> str:
    """Frames right with voices and songs that aren't trained on, in mixes far harder than a living room."""
    network.eval()
    right = sung = false = silent = 0
    for evidence, pitches in mixes:
        hz, confidence = decode(network(evidence.float()))
        semitones = 12 * torch.log2(hz / pitches.clamp_min(1))
        off = ((semitones + 6) % 12 - 6).abs()
        sung += (pitches > 0).sum().item()
        voiced = confidence >= MIN_CONFIDENCE
        right += ((pitches > 0) & voiced & (off <= 0.5)).sum().item()
        silent += (pitches == 0).sum().item()
        false += ((pitches == 0) & voiced).sum().item()
    network.train()
    return f"{right / sung:.1%} of sung frames right, voice in {false / silent:.1%} of silent ones"


@torch.no_grad()
def sounds_the_same(evidence: Evidence, network: Network, voices: np.ndarray) -> bool:
    """Whether the game hears what was trained. The noise keeps the clips above its silence threshold."""
    clips = voices + 0.03 * np.random.default_rng(1).standard_normal(voices.shape)
    clips = clips.astype("f4")
    first = -WINDOW % HOP
    windows = torch.from_numpy(clips[:, first:]).unfold(1, WINDOW, HOP)
    hz, confidence = decode(network.cpu().eval()(evidence.cpu()(windows)))
    expected = torch.where(confidence >= MIN_CONFIDENCE, hz, -1).numpy()
    return np.isclose(track("voice", clips), expected, rtol=1e-3).mean() >= 0.99


def main() -> None:
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("--minutes", type=float, default=45)
    options.add_argument("--seed", type=int, default=1)
    options = options.parse_args()
    prepare_all()

    device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
    torch.manual_seed(options.seed)
    evidence = Evidence().to(device)
    network = Network().to(device)
    optimizer = torch.optim.AdamW(network.parameters(), weight_decay=1e-3)
    unheard = Mixer(True, device)
    mixes = (unheard.mix(unheard.draw(seed)) for seed in range(8))
    checks = [(evidence(windows).half(), pitches) for windows, pitches in mixes]
    mixer = Mixer(False, device)
    seeds = iter(np.random.default_rng(options.seed).integers(1 << 40, size=10_000_000).tolist())
    print(f"Training for {options.minutes:g} minutes on {device}", flush=True)

    started = time.time()
    reported = 0
    step = 0
    with ThreadPoolExecutor(6) as pool:
        waiting = [pool.submit(mixer.draw, next(seeds)) for _ in range(12)]
        while (progress := (time.time() - started) / 60 / options.minutes) < 1:
            windows, pitches = mixer.mix(waiting.pop(0).result())
            waiting.append(pool.submit(mixer.draw, next(seeds)))
            rate = 4e-3 * min(1, (step + 1) / 200) * (0.5 + 0.5 * math.cos(math.pi * progress)) + 1e-6
            for group in optimizer.param_groups:
                group["lr"] = rate
            with torch.no_grad():
                inputs = evidence(windows)
            error = loss(network(inputs), pitches)
            optimizer.zero_grad()
            error.backward()
            torch.nn.utils.clip_grad_norm_(network.parameters(), 1)
            optimizer.step()
            step += 1
            if progress >= reported + 0.1:
                reported = int(progress * 10) / 10
                print(f"{reported:.0%}, step {step}: {check(network, checks)}", flush=True)
        for batch in waiting:
            batch.cancel()

    print(f"Done after {step} steps: {check(network, checks)}")
    runs = HERE / "runs"
    runs.mkdir(exist_ok=True)
    torch.save(network.state_dict(), runs / f"{time.strftime('%Y-%m-%d-%H%M')}.pt")
    before = MODEL.read_bytes()
    MODEL.write_bytes(weights(network))
    same = False
    try:
        same = sounds_the_same(evidence, network, unheard.draw(0).voices[:4])
    finally:
        # Also when Rust doesn't build or panics: a model that wasn't checked never stays.
        if not same:
            MODEL.write_bytes(before)
    if not same:
        raise SystemExit("voice.rs gives other pitches than the trained network. Does it still match model.py?")
    print(f"Wrote {MODEL}. Now run `uv run benchmark.py`.")


if __name__ == "__main__":
    main()
