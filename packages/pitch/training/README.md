# Training the voice model

Trains and tests the model that finds the sung pitch (`../rust/src/voice.rs`). You only need this to check or improve it: the game builds with the finished `voice-model.bin`.

Needs [uv](https://docs.astral.sh/uv/) and Rust.

## Check it

```bash
uv run sources.py      # downloads 40 singers and 32 songs (0.3 GB)
uv run benchmark.py    # prints the table in ../MODEL.md, about 2 minutes
```

The benchmark runs the game's own Rust code, next to dywapitchtrack (used before) and the McLeod pitch method. The singers' pitches were checked by hand by the makers of vocadito.

## Train it

```bash
uv run sources.py --training          # everything (4.5 GB, prepared another 5.5 GB)
uv run --group train train.py         # about 50 minutes on an M5 Pro
uv run benchmark.py
```

A run replaces `voice-model.bin` once Rust gives the same pitches as the trained network. Runs differ a little, so compare the benchmark before committing a new model.

## How it works

- `sources.json`: every recording with its license, address and checksum
- `labels.py`: measures the pitch of the clean recordings, no other model involved
- `dataset.py`: prepares the recordings. Every sixth voice and every fifth artist is held out for the numbers printed while training
- `train.py`: mixes voices with music, other people, noise and simulated rooms, and trains
- `model.py`: the network, the same as `voice.rs`

Nothing the benchmark uses may be trained on. Its songs are by artists that aren't in the training songs either.

What would help most is hearing it fail: real microphones and phones in real rooms, children, very deep voices. New recordings need a license that allows commercial use.
