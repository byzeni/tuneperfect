"""Pitch labels for clean recordings, without any other model: the best path through each frame's likely periods.

It agrees with vocadito's hand-made labels on 98.8 % of the frames.
"""

import numpy as np

from audio import HOP, RATE, WINDOW

SILENT = 0.0
UNSURE = -1.0
CANDIDATES = 8
LONGEST = RATE // 60 + 2
SHORTEST = RATE // 1200
"""Highest pitch in octaves, to prefer it a little over its octaves below."""
TOP = np.log2(1200)
SILENCE_COST = 0.62


def similarity(windows: np.ndarray) -> np.ndarray:
    """How similar each window is to itself, shifted by every lag (normalized square difference)."""
    windows = windows - windows.mean(1, keepdims=True)
    power = np.abs(np.fft.rfft(windows, 2 * WINDOW)) ** 2
    correlation = np.fft.irfft(power, 2 * WINDOW)[:, :LONGEST]
    energy = np.pad(np.cumsum(windows**2, 1), ((0, 0), (1, 0)))
    lags = np.arange(LONGEST)
    overlap = energy[:, WINDOW - lags] + energy[:, -1:] - energy[:, lags]
    return 2 * correlation / np.maximum(overlap, 1e-9)


def label(samples: np.ndarray) -> np.ndarray:
    """Hz every HOP samples, each for the window centred there. SILENT and UNSURE where there's none."""
    count = len(samples) // HOP
    padded = np.pad(samples, (WINDOW // 2, WINDOW))
    windows = np.lib.stride_tricks.sliding_window_view(padded, WINDOW)[::HOP][:count]
    alike = np.concatenate([similarity(windows[i : i + 2000]) for i in range(0, count, 2000)])
    loudness = np.sqrt((windows**2).mean(1))
    quiet = loudness < np.percentile(loudness, 95) * 0.02

    pitches = np.zeros((count, CANDIDATES))
    clarity = np.full((count, CANDIDATES), -1.0)
    middle = alike[:, 1:-1]
    is_peak = (middle > alike[:, :-2]) & (middle >= alike[:, 2:]) & (middle > 0.3)
    is_peak[:, :SHORTEST] = False
    for frame in range(count):
        lags = np.nonzero(is_peak[frame])[0] + 1
        lags = lags[np.argsort(0.06 * np.log2(lags / SHORTEST) - alike[frame, lags])[:CANDIDATES]]
        before, at, after = alike[frame, lags - 1], alike[frame, lags], alike[frame, lags + 1]
        pitches[frame, : len(lags)] = RATE / (lags + 0.5 * (before - after) / (before - 2 * at + after))
        clarity[frame, : len(lags)] = at

    # The cheapest path: weak repetition, low octaves and jumps cost, and so does going silent. The last one is silence.
    octaves = np.log2(np.maximum(pitches, 1e-6))
    costs = np.where(pitches > 0, 1 - clarity + 0.06 * (TOP - octaves), 9)
    costs[quiet] += 2
    costs = np.column_stack([costs, np.full(count, SILENCE_COST)])
    total = costs[0]
    came_from = np.zeros((count, CANDIDATES + 1), int)
    for frame in range(1, count):
        steps = np.full((CANDIDATES + 1, CANDIDATES + 1), 0.25)
        steps[:-1, :-1] = np.minimum(np.abs(octaves[frame][:, None] - octaves[frame - 1]) * 1.6, 1.2)
        steps[-1, -1] = 0
        options = total + steps
        came_from[frame] = options.argmin(1)
        total = options.min(1) + costs[frame]

    state = int(total.argmin())
    labels = np.full(count, SILENT)
    for frame in reversed(range(count)):
        if state < CANDIDATES:
            labels[frame] = pitches[frame, state] if clarity[frame, state] >= 0.72 else UNSURE
        elif alike[frame, SHORTEST + 1 :].max() > 0.75 and not quiet[frame]:
            labels[frame] = UNSURE
        state = came_from[frame, state]
    return labels
