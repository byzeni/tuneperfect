# The voice model

`rust/src/voice-model.bin` holds the weights of the network in `rust/src/voice.rs` (5,522 parameters). It was trained on clean voices mixed with music, other voices, noise and simulated rooms.

## How it compares

Share of 100 ms beats within one semitone / half a semitone of the sung pitch, octaves ignored like in the game. 40 solo recordings with hand-checked pitches ([vocadito](https://zenodo.org/records/5578807), CC BY 4.0), none of them used for training:

|                                     | dywapitchtrack | MPM           | This model    |
| ----------------------------------- | -------------- | ------------- | ------------- |
| Clean voice                         | 98.5% / 95.8%  | 99.5% / 98.4% | 99.7% / 99.1% |
| Noise 10 dB quieter than the voice  | 98.7% / 96.0%  | 99.8% / 98.6% | 99.9% / 99.3% |
| Other people singing, 10 dB quieter | 89.3% / 81.1%  | 93.1% / 88.3% | 97.9% / 96.2% |
| Music 10 dB quieter                 | 90.9% / 83.7%  | 94.1% / 90.8% | 99.3% / 98.2% |
| Music 5 dB quieter                  | 78.4% / 68.1%  | 82.4% / 76.9% | 97.1% / 94.9% |
| Music as loud as the voice          | 60.9% / 49.2%  | 64.2% / 56.0% | 90.8% / 85.8% |
| Deep voices, music 10 dB quieter    | 90.5% / 82.7%  | 94.8% / 91.2% | 98.5% / 97.0% |
| High voices, music 10 dB quieter    | 88.3% / 80.1%  | 92.1% / 88.8% | 99.4% / 98.1% |

`training/benchmark.py` prints this table. The mixes are simulated. Deep tones without overtones (below about 150 Hz) don't count as a voice.

## What it was trained on

The pitches it learned from were measured on the clean recordings, not taken from another model.

- [VocalSet](https://zenodo.org/records/1442513) by Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo (CC BY 4.0): singing
- [LibriSpeech](https://www.openslr.org/12) `dev-clean` by Vassil Panayotov, Guoguo Chen, Daniel Povey and Sanjeev Khudanpur (CC BY 4.0): speech
- 161 songs from the [Free Music Archive](https://freemusicarchive.org) as background music (CC BY, CC0 or public domain). [`training/sources.json`](training/sources.json) lists each with its artist, license and page
