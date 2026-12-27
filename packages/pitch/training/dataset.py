"""Turns the downloads into arrays the training can read from anywhere, with a pitch label every 10 ms."""

import io
import json
import re
import tarfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from audio import HOP, RATE, read
from labels import label
from sources import DOWNLOADS, HERE, SOURCES, song_path

PREPARED = HERE / "data" / "prepared"


def sung_files():
    """VocalSet, by singer."""
    import pyarrow.parquet

    for path in sorted(DOWNLOADS.glob("vocalset-*.parquet")):
        for batch in pyarrow.parquet.ParquetFile(path).iter_batches(64, columns=["audio"]):
            for row in batch.to_pylist():
                singer = re.match(r"[fm]\d+(?=_)", row["audio"]["path"])
                # A few files don't say who sings: they can't be held out.
                yield singer.group() if singer else "unknown", row["audio"]["bytes"]


def spoken_files():
    """LibriSpeech, by reader."""
    with tarfile.open(DOWNLOADS / "librispeech-dev-clean.tar.gz") as archive:
        for entry in archive:
            if entry.name.endswith(".flac"):
                yield entry.name.split("/")[-3], archive.extractfile(entry).read()


def songs():
    for song in SOURCES["songs"]["training"]:
        if (path := song_path(song)).exists():
            yield song["artist"], path


def as_int16(samples: np.ndarray) -> np.ndarray:
    return (samples / np.abs(samples).max() * 0.8 * 32767).astype("<i2")


def prepare_voice(item):
    who, data = item
    samples = read(io.BytesIO(data))
    if len(samples) < RATE or np.abs(samples).max() < 0.01:
        return None
    pitches = label(samples / np.abs(samples).max())
    if (pitches > 0).mean() < 0.15:
        return None
    return who, as_int16(samples[: len(pitches) * HOP]), pitches.astype("<f4")


def prepare_song(item):
    who, path = item
    samples = read(path, 20, 100)
    if len(samples) < 20 * RATE or samples.std() < 1e-3:
        return None
    return who, as_int16(samples), np.zeros(0, "<f4")


def in_chunks(items, size: int):
    chunk = []
    for item in items:
        chunk.append(item)
        if len(chunk) == size:
            yield chunk
            chunk = []
    yield chunk


def prepare(name: str, items, work) -> None:
    """Writes `name`'s samples and labels one after another, and an index of who is where."""
    if (PREPARED / f"{name}.json").exists():
        return
    PREPARED.mkdir(parents=True, exist_ok=True)
    index = []
    position = 0
    with (
        (PREPARED / f"{name}.samples").open("wb") as samples_file,
        (PREPARED / f"{name}.pitches").open("wb") as pitches_file,
        ProcessPoolExecutor() as pool,
    ):
        # A few at a time: the recordings don't fit in memory together.
        for chunk in in_chunks(items, 256):
            for result in pool.map(work, chunk, chunksize=4):
                if result is None:
                    continue
                who, samples, pitches = result
                samples_file.write(samples.tobytes())
                pitches_file.write(pitches.tobytes())
                index.append([who, position, len(samples)])
                position += len(samples)
    (PREPARED / f"{name}.json").write_text(json.dumps(index))
    print(f"{name}: {len(index)} recordings, {position / RATE / 3600:.1f} hours", flush=True)


def prepare_all() -> None:
    prepare("singing", sung_files(), prepare_voice)
    prepare("speech", spoken_files(), prepare_voice)
    prepare("songs", songs(), prepare_song)


class Recordings:
    """One prepared set. Every few people or artists are held out, to check on ones the model never heard."""

    def __init__(self, name: str, hold_out_every: int, held_out: bool):
        index = json.loads(Path(PREPARED / f"{name}.json").read_text())
        people = sorted({who for who, _, _ in index})
        checked = set(people[::hold_out_every]) - {"unknown"}
        self.parts = [(start, length) for who, start, length in index if (who in checked) == held_out]
        self.ends = np.cumsum([length for _, length in self.parts])
        self.samples = np.memmap(PREPARED / f"{name}.samples", "<i2", "r")
        self.pitches = np.fromfile(PREPARED / f"{name}.pitches", "<f4")

    def cut(self, length: int, random: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
        """`length` samples from anywhere (shorter recordings end in silence), and their labels."""
        start, available = self.parts[np.searchsorted(self.ends, random.integers(self.ends[-1]), side="right")]
        start += int(random.integers(0, max(1, (available - length) // HOP + 1))) * HOP
        count = min(length, available)
        samples = np.zeros(length, "f4")
        samples[:count] = self.samples[start : start + count] / 32768
        pitches = np.zeros(length // HOP + 1, "f4")
        if len(self.pitches):
            found = self.pitches[start // HOP : (start + count) // HOP]
            pitches[: len(found)] = found
        return samples, pitches
