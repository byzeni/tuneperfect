"""Reading recordings and putting them in a room."""

import numpy as np
import scipy.signal
import soundfile
import soxr

RATE = 44_100
"""Samples between two frames: 10 ms."""
HOP = 441
"""Samples one analysis looks at."""
WINDOW = 2048


def read(source, start: float = 0, seconds: float | None = None) -> np.ndarray:
    """Mono at RATE, from a path or a file object."""
    with soundfile.SoundFile(source) as file:
        file.seek(min(int(start * file.samplerate), max(0, file.frames - file.samplerate)))
        samples = file.read(-1 if seconds is None else int(seconds * file.samplerate), "float32", always_2d=True)
        return soxr.resample(samples.mean(1), file.samplerate, RATE)


def rms(samples: np.ndarray) -> float:
    return float(np.sqrt(np.mean(samples**2)) + 1e-9)


def small_room(random: np.random.Generator):
    """A function that plays sound from small speakers in a living room."""
    time = np.arange(int(0.4 * RATE)) / RATE
    echo = random.standard_normal(len(time)) * np.exp(-time * 6.9 / 0.4) * 0.05
    echo[0] = 1
    speakers = scipy.signal.butter(2, [120, 9000], "band", fs=RATE, output="sos")
    return lambda samples: scipy.signal.sosfilt(speakers, scipy.signal.fftconvolve(samples, echo)[: len(samples)])
