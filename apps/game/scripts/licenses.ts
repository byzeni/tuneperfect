/**
 * Writes `dist/licenses.json`, which the licenses screen shows: everything in the built game that others made, with
 * its license text. Runs after the renderer's build, which lists the packages it bundled.
 *   bun scripts/licenses.ts [--target <Rust target>]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  bundledPackages,
  crates,
  installed,
  type License,
  npmPackage,
  sortedLicenses,
  toLicense,
} from "@tuneperfect/licenses";
import { circleFlags, lato, phosphor, voiceRecordings } from "@tuneperfect/licenses/assets";
import * as esbuild from "esbuild";

import trainingSources from "../../../packages/pitch/training/sources.json";
import type { LicenseFile } from "../src/lib/licenses";
import { electronBuildOptions } from "./build-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
/** What Vite lists, see `build.license` in vite.config.js. */
const rendererList = path.join(dist, "licenses-renderer.json");

/** The packages `files` are from. */
function packagesOf(files: string[]): License[] {
  const dirs = new Set<string>();
  for (const file of files) {
    const dir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file.replaceAll("\\", "/"))?.[1];
    if (dir) dirs.add(path.resolve(dir));
  }
  return [...dirs].map((dir) => toLicense(npmPackage(dir)));
}

/** What the renderer's workers bundle: they're builds of their own, which Vite leaves out of its list. */
function workerPackages(): License[] {
  const assets = path.join(dist, "assets");
  const maps = fs.readdirSync(assets).filter((file) => /\.worker-.*\.js\.map$/.test(file));
  if (maps.length === 0) throw new Error("Found no source maps of the workers to list their packages from");
  return packagesOf(
    maps.flatMap((file) => {
      const { sources }: { sources: string[] } = JSON.parse(fs.readFileSync(path.join(assets, file), "utf8"));
      return sources.map((source) => path.resolve(assets, source));
    }),
  );
}

/** What the main process bundles. */
async function mainProcessPackages(): Promise<License[]> {
  const { metafile } = await esbuild.build({
    ...electronBuildOptions,
    metafile: true,
    write: false,
    logLevel: "error",
  });
  return packagesOf(Object.keys(metafile.inputs));
}

/** What the game runs in. The notices of everything in it are 20 MB, electron-builder puts them next to the game. */
function electron(): License {
  const license = toLicense(installed("electron", import.meta.url));
  const notices =
    "Electron contains Chromium, Node.js and many other open source projects. Their licenses are in the file LICENSES.chromium.html in the game's folder, on macOS inside the app under Contents/Resources.";
  return { ...license, name: "Electron", url: "https://www.electronjs.org", text: `${notices}\n\n${license.text}` };
}

/** What isn't code: fonts, icons, sounds and what the voice model learned from. */
function assets(): License[] {
  const soundSources = fs.readFileSync(path.join(root, "src/assets/sounds/SOURCES.md"), "utf8");
  const freesounds = new Set(soundSources.match(/https:\/\/freesound\.org\/s\/\d+\//g));
  return [
    lato(import.meta.url),
    phosphor(import.meta.url),
    circleFlags(import.meta.url),
    {
      name: "Kenney (sounds)",
      license: "CC0-1.0",
      url: "https://kenney.nl",
      text: "Sound effects by Kenney (https://kenney.nl), in the public domain.",
    },
    {
      name: "Freesound (sounds)",
      license: "CC0-1.0",
      url: "https://freesound.org",
      text: `Sound effects from Freesound, in the public domain:\n\n${[...freesounds].join("\n")}`,
    },
    ...voiceRecordings(trainingSources.songs.training),
  ];
}

const targetAt = process.argv.indexOf("--target");
const target =
  targetAt >= 0
    ? process.argv[targetAt + 1]!
    : /host: (.*)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))![1]!;

const packages = sortedLicenses([
  ...bundledPackages(JSON.parse(fs.readFileSync(rendererList, "utf8")), import.meta.url),
  ...workerPackages(),
  ...(await mainProcessPackages()),
  ...crates(path.join(root, "native/Cargo.toml"), target),
]);

// Hundreds of packages share a few texts.
const texts: string[] = [];
const indices = new Map<string, number>();
const entries = [electron(), ...assets(), ...packages].map(({ text, ...entry }) => {
  if (!indices.has(text)) indices.set(text, texts.push(text) - 1);
  return { ...entry, text: indices.get(text)! };
});
fs.writeFileSync(path.join(dist, "licenses.json"), JSON.stringify({ entries, texts } satisfies LicenseFile));
fs.rmSync(rendererList);
console.log(`Listed ${entries.length} licenses`);
