"""Downloads the recordings listed in sources.json and checks that they're the right ones.

uv run sources.py             what the benchmark needs (about 0.3 GB)
uv run sources.py --training  everything (about 4.5 GB)
"""

import hashlib
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
DOWNLOADS = HERE / "data" / "downloads"
SOURCES = json.loads((HERE / "sources.json").read_text())


def song_path(song: dict) -> Path:
    return DOWNLOADS / "songs" / f"{song['id']}.mp3"


def available_songs(use: str) -> list[Path]:
    """Songs can disappear from the web: the rest is enough."""
    return [path for song in SOURCES["songs"][use] if (path := song_path(song)).exists()]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while block := file.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


def download(url: str, path: Path, checksum: str) -> str | None:
    """Returns what went wrong, if anything."""
    if path.exists():
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "voice-model-training/1.0"})
        with urllib.request.urlopen(request, timeout=60) as response, part.open("wb") as file:
            while block := response.read(1 << 20):
                file.write(block)
        if sha256(part) != checksum:
            part.unlink()
            return "is a different file now"
    except OSError as error:
        return f"couldn't be downloaded ({error})"
    part.rename(path)
    return None


def main() -> None:
    uses = ["benchmark", "training"] if "--training" in sys.argv else ["benchmark"]
    failed = False
    for source in SOURCES["voices"]:
        if source["use"] not in uses:
            continue
        print(f"{source['name']} ({source['license']}, {source['page']})", flush=True)
        for file in source["files"]:
            if problem := download(file["url"], DOWNLOADS / file["file"], file["sha256"]):
                print(f"  {file['file']} {problem}")
                failed = True

    songs = [song for use in uses for song in SOURCES["songs"][use]]
    print(f"{len(songs)} songs", flush=True)
    with ThreadPoolExecutor(4) as pool:
        problems = pool.map(lambda song: download(song["url"], song_path(song), song["sha256"]), songs)
        for song, problem in zip(songs, problems):
            if problem:
                print(f"  {song['artist']}, {song['title']} {problem}. Going on without it.")
    if failed:
        sys.exit("Some voices are missing. Run it again, or look for a new address and change sources.json.")


if __name__ == "__main__":
    main()
