# The voice model

`rust/src/voice-model.bin` holds the weights of the network in `rust/src/voice.rs` (5,522 parameters). It was trained on clean voices mixed with music, other voices, noise and simulated rooms.

## How it compares

Share of 100 ms beats within one semitone / half a semitone of the sung pitch, octaves ignored like in the game. 40 solo recordings with hand-checked pitches ([vocadito](https://zenodo.org/records/5578807), CC BY 4.0), none of them used for training. The third number is how often a pitch is heard while the singer is silent, lower is better:

|                                     | dywapitchtrack      | MPM                 | This model          |
| ----------------------------------- | ------------------- | ------------------- | ------------------- |
| Clean voice                         | 98.5% / 95.8% / 36% | 99.5% / 98.4% / 27% | 99.7% / 99.0% / 15% |
| Noise 10 dB quieter than the voice  | 92.9% / 85.6% / 35% | 97.6% / 96.2% / 8%  | 98.9% / 98.0% / 9%  |
| Other people singing, 10 dB quieter | 89.3% / 81.1% / 80% | 93.1% / 88.3% / 81% | 97.8% / 96.0% / 61% |
| Music 10 dB quieter                 | 90.9% / 83.7% / 75% | 94.1% / 90.8% / 74% | 99.3% / 98.2% / 32% |
| Music 5 dB quieter                  | 78.4% / 68.1% / 75% | 82.4% / 76.9% / 77% | 96.7% / 94.4% / 34% |
| Music as loud as the voice          | 60.9% / 49.2% / 76% | 64.2% / 56.0% / 79% | 89.4% / 84.8% / 36% |
| Deep voices, music 10 dB quieter    | 90.5% / 82.7% / 75% | 94.8% / 91.2% / 74% | 98.2% / 96.5% / 32% |
| High voices, music 10 dB quieter    | 88.3% / 80.1% / 75% | 92.1% / 88.8% / 76% | 99.4% / 98.0% / 31% |

`training/benchmark.py` prints this table. What it can't tell:

- The mixes are simulated, in a room much like the ones in training, with songs by three artists. No real microphone or phone is in it
- Deep and high voices are the same adults, shifted. Children and real basses may do worse
- A player who doesn't sing next to loud speakers scores with the song's own singer. This model hears that singer better than the old tracker did, only the microphone's threshold keeps them out
- Deep tones without overtones (below about 150 Hz) don't count as a voice

## What it was trained on

The pitches it learned from were measured on the clean recordings, not taken from another model.

- [VocalSet](https://zenodo.org/records/1442513) by Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo (CC BY 4.0): singing
- [LibriSpeech](https://www.openslr.org/12) `dev-clean` by Vassil Panayotov, Guoguo Chen, Daniel Povey and Sanjeev Khudanpur (CC BY 4.0): speech
- 161 songs from the [Free Music Archive](https://freemusicarchive.org) as background music (CC BY, CC0 or public domain). [`training/sources.json`](training/sources.json) lists each with its artist, license and page
