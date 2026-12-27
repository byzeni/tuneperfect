"""The voice model as in rust/src/voice.rs: change both together, `train.py` checks that they agree."""

import numpy as np
import torch
from torch import nn

from audio import RATE, WINDOW

FFT = 4096
PITCHES = 168
LOWEST_HZ = 50.0
STEPS_PER_OCTAVE = 36
"""Steps from a candidate note to 2, 1, 1/2 and 1/3 of its period."""
PERIODS = [-36, 0, 36, 57]
"""Steps to 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6 and 8 times its frequency."""
OVERTONES = [-36, 0, 21, 36, 48, 57, 72, 84, 93, 108]
BELOW = 36
INPUTS = len(PERIODS) + len(OVERTONES) + 1

WIDTH = 24
DILATIONS = (1, 2, 4, 8, 1)


class Evidence(nn.Module):
    """How well a window repeats at every candidate note, and how strong its overtones are."""

    def __init__(self):
        super().__init__()
        lags = RATE / self.frequencies(PERIODS[-1])
        half_step = 2 ** (0.5 / STEPS_PER_OCTAVE)
        spans = []
        for lag in lags:
            whole = np.arange(np.ceil(lag / half_step), np.floor(lag * half_step) + 1).astype(int)
            spans.append(whole if len(whole) else np.array([round(lag)]))
        widest = max(map(len, spans))
        # Shorter spans repeat their lags to fill the table: only the largest value counts.
        self.register_buffer("spans", torch.tensor(np.stack([np.resize(span, widest) for span in spans])))
        self.register_buffer("whole", torch.tensor(np.floor(lags).astype("int64")))
        self.register_buffer("fraction", torch.tensor((lags % 1).astype("f4")))
        self.register_buffer("lags", torch.arange(int(self.spans.max()) + 2))

        centres = self.frequencies(OVERTONES[-1]) * FFT / RATE
        widths = np.maximum(centres * (2 ** (1 / STEPS_PER_OCTAVE) - 1), 1)
        bands = np.maximum(0, 1 - np.abs(np.arange(FFT // 2 + 1) - centres[:, None]) / widths[:, None])
        self.register_buffer("bands", torch.tensor((bands / bands.sum(1, keepdims=True)).astype("f4")))
        self.register_buffer("hann", torch.tensor(np.hanning(WINDOW + 1)[:WINDOW].astype("f4")))
        self.register_buffer("height", torch.linspace(-1, 1, PITCHES))

    @staticmethod
    def frequencies(furthest: int) -> np.ndarray:
        return LOWEST_HZ * 2 ** (np.arange(-BELOW, PITCHES + furthest) / STEPS_PER_OCTAVE)

    def forward(self, windows: torch.Tensor) -> torch.Tensor:
        """[..., WINDOW] to [..., INPUTS, PITCHES]"""
        windows = windows - windows.mean(-1, keepdim=True)
        spectrum = torch.fft.rfft(windows, FFT)
        correlation = torch.fft.irfft(spectrum.real**2 + spectrum.imag**2, FFT)[..., : len(self.lags)]
        energy = nn.functional.pad(torch.cumsum(windows**2, -1), (1, 0))
        whole_energy = energy[..., -1:]
        overlap = energy[..., WINDOW - self.lags] + whole_energy - energy[..., self.lags]
        similarity = 2 * correlation / (overlap + 1e-6 * whole_energy + 1e-9)
        between = torch.lerp(similarity[..., self.whole], similarity[..., self.whole + 1], self.fraction)
        periods = torch.maximum(between, similarity[..., self.spans].amax(-1))

        spectrum = torch.fft.rfft(windows * self.hann, FFT)
        overtones = (spectrum.real**2 + spectrum.imag**2) @ self.bands.T
        overtones = torch.log(overtones / (overtones.mean(-1, keepdim=True) + 1e-9) + 1e-6)
        overtones = (overtones - overtones.mean(-1, keepdim=True)) * 0.3

        def rows(table, offsets):
            return [table[..., BELOW + offset : BELOW + offset + PITCHES] for offset in offsets]

        height = self.height.expand(*windows.shape[:-1], PITCHES)
        return torch.stack([*rows(periods, PERIODS), *rows(overtones, OVERTONES), height], -2)


class Layer(nn.Module):
    """Looks back over time, then across neighbouring notes, then mixes the channels."""

    def __init__(self, dilation: int):
        super().__init__()
        self.dilation = dilation
        self.time = nn.Conv2d(WIDTH, WIDTH, (3, 1), dilation=(dilation, 1), groups=WIDTH, bias=False)
        self.notes = nn.Conv2d(WIDTH, WIDTH, (1, 7), padding=(0, 3), groups=WIDTH, bias=False)
        self.mix = nn.Conv2d(WIDTH, WIDTH, 1, bias=False)
        self.norm = nn.BatchNorm2d(WIDTH)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        past = nn.functional.pad(x, (0, 0, 2 * self.dilation, 0))
        return x + torch.relu(self.norm(self.mix(self.notes(self.time(past)))))


class Network(nn.Module):
    def __init__(self):
        super().__init__()
        self.input = nn.Conv2d(INPUTS, WIDTH, (1, 3), padding=(0, 1), bias=False)
        self.norm = nn.BatchNorm2d(WIDTH)
        self.layers = nn.ModuleList(Layer(dilation) for dilation in DILATIONS)
        self.note = nn.Conv2d(WIDTH, 1, 1)
        self.silence = nn.Linear(2 * WIDTH, 1)

    def forward(self, evidence: torch.Tensor) -> torch.Tensor:
        """[batch, frames, INPUTS, PITCHES] to [batch, frames, PITCHES + 1], the last one for "nobody sings"."""
        x = torch.relu(self.norm(self.input(evidence.transpose(1, 2))))
        for layer in self.layers:
            x = layer(x)
        silence = self.silence(torch.cat([x.mean(-1), x.amax(-1)], 1).transpose(1, 2))
        return torch.cat([self.note(x)[:, 0], silence], -1)


"""How sure it must be that someone sings, like MIN_CONFIDENCE in voice.rs."""
MIN_CONFIDENCE = 0.4


def decode(scores: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    """The pitch in Hz and how sure it is that someone sings."""
    chances = torch.softmax(scores, -1)
    best = scores[..., :-1].argmax(-1, keepdim=True)
    around = best + torch.arange(-2, 3, device=scores.device)
    exists = (around >= 0) & (around < PITCHES)
    weights = chances.gather(-1, around.clamp(0, PITCHES - 1)) * exists
    centre = (weights * around).sum(-1) / weights.sum(-1).clamp_min(1e-9)
    return LOWEST_HZ * 2 ** (centre / STEPS_PER_OCTAVE), 1 - chances[..., -1]


def weights(network: Network) -> bytes:
    """What voice.rs reads, in its order. The normalization is folded into the weights before it."""

    def folded(weight: torch.Tensor, norm: nn.BatchNorm2d):
        scale = norm.weight / (norm.running_var + norm.eps).sqrt()
        return weight * scale[:, None, None, None], norm.bias - norm.running_mean * scale

    parts = [torch.tensor([WIDTH, len(DILATIONS), *DILATIONS]), *folded(network.input.weight, network.norm)]
    for layer in network.layers:
        parts += [layer.time.weight, layer.notes.weight, *folded(layer.mix.weight, layer.norm)]
    parts += [network.note.weight, network.note.bias, network.silence.weight, network.silence.bias]
    return torch.cat([part.detach().cpu().float().flatten() for part in parts]).numpy().astype("<f4").tobytes()
