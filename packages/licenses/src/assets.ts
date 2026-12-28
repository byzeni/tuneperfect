/** What isn't code. Each app lists the ones it ships. */
import { installed, type License, toLicense } from "@tuneperfect/licenses";

export const lato = (from: string): License =>
  toLicense({ ...installed("@fontsource/lato", from), name: "Lato (font)", url: "https://www.latofonts.com" });

export const phosphor = (from: string): License =>
  toLicense({
    ...installed("@iconify-json/ph", from),
    name: "Phosphor (icons)",
    url: "https://github.com/phosphor-icons/core",
    authors: "Phosphor Icons",
  });

export const circleFlags = (from: string): License =>
  toLicense({
    ...installed("@iconify-json/circle-flags", from),
    name: "Circle Flags (icons)",
    url: "https://github.com/HatScripts/circle-flags",
    authors: "HatScripts",
  });

/** The Google and Discord logos on the login buttons. */
export const logos: License = {
  name: "SVG Logos (icons)",
  license: "CC0-1.0",
  url: "https://github.com/gilbarbara/logos",
  text: "Icons by Gil Barbara (https://github.com/gilbarbara/logos), in the public domain. The logos themselves are trademarks of their owners.",
};

interface TrainingSong {
  artist: string;
  title: string;
  license: string;
  page: string;
}

/** What the voice model learned from, with the songs of `packages/pitch/training/sources.json`. */
export function voiceRecordings(songs: readonly TrainingSong[]): License[] {
  const recording = (name: string, url: string, text: string): License => ({
    name: `${name} (voice recordings)`,
    license: "CC-BY-4.0",
    url,
    text: `${text} The model that finds the sung pitch was trained on them.\n\n${url}\nhttps://creativecommons.org/licenses/by/4.0/`,
  });
  return [
    recording(
      "VocalSet",
      "https://zenodo.org/records/1442513",
      "Recordings of singing by Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo.",
    ),
    recording(
      "LibriSpeech",
      "https://www.openslr.org/12",
      "Recordings of speech by Vassil Panayotov, Guoguo Chen, Daniel Povey and Sanjeev Khudanpur.",
    ),
    {
      name: "Free Music Archive (training music)",
      license: "CC-BY, CC0-1.0",
      url: "https://freemusicarchive.org",
      text: [
        "Songs that were mixed with the voices to train the model that finds the sung pitch. They aren't part of Tune Perfect.",
        ...songs.map(({ artist, title, license, page }) => `${artist}: ${title} (${license})\n${page}`),
      ].join("\n\n"),
    },
  ];
}
