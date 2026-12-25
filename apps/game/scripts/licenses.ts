/**
 * Writes `dist/licenses.json`, which the licenses screen shows: everything in the built game that others made, with
 * its license text. Runs after the renderer's build, which lists the packages it bundled.
 *   bun scripts/licenses.ts [--target <Rust target>]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

import trainingSources from "../../../packages/pitch/training/sources.json";
import type { License, LicenseFile } from "../src/lib/licenses";
import { electronBuildOptions } from "./build-electron";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scripts, "..");
const dist = path.join(root, "dist");
/** What Vite lists, see `build.license` in vite.config.js. */
const rendererList = path.join(dist, "licenses-renderer.json");

const LICENSE_FILE = /^(un)?licen[cs]e|^copying|^notice/i;

interface Package {
  name: string;
  license: string;
  url?: string;
  authors?: string;
  dir: string;
}

/** The files a package brings, or else its license's standard text. */
function licenseText({ name, license, url, authors, dir }: Package): string {
  let files = fs
    .readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file) && fs.statSync(path.join(dir, file)).isFile());
  // Where there's a choice, the MIT license is the short one.
  const mit = files.filter((file) => /mit/i.test(file));
  if (mit.length > 0 && !license.includes("AND")) files = mit;
  if (files.length > 0) return files.map((file) => fs.readFileSync(path.join(dir, file), "utf8").trim()).join("\n\n\n");

  const standard = ["MIT", "MPL-2.0", "BSD-2-Clause"].find((id) => license.split(/[^\w.-]+/).includes(id));
  if (!standard) throw new Error(`${name} (${license}) has no license text. Add one to scripts/license-texts.`);
  const text = fs.readFileSync(path.join(scripts, `license-texts/${standard}.txt`), "utf8").trim();
  return [authors && `Copyright (c) ${authors}`, url, text].filter(Boolean).join("\n\n");
}

const toLicense = (pkg: Package): License => ({
  name: pkg.name,
  license: pkg.license,
  url: pkg.url,
  text: licenseText(pkg),
});

function npmPackage(dir: string): Package {
  const { name, license, author, repository, homepage } = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json"), "utf8"),
  );
  const url: string | undefined = homepage ?? repository?.url ?? repository;
  return { name, license, url, authors: author?.name ?? author, dir };
}

const { resolve: resolvePackage } = createRequire(import.meta.url);
const installed = (name: string) => path.dirname(resolvePackage(`${name}/package.json`));

/** The renderer's packages. Vite only knows modules, so Tailwind's styles are added here and files in `assets`. */
function rendererPackages(): License[] {
  const list: { name: string; identifier: string | null; text: string | null }[] = JSON.parse(
    fs.readFileSync(rendererList, "utf8"),
  );
  const listed = list
    .filter(({ name }) => !name.startsWith("@tuneperfect/"))
    .map(({ name, identifier, text }) => {
      const license = identifier ?? "";
      if (text) return { name, license, text: text.trim() };
      return toLicense({ name, license, dir: scripts });
    });
  return [...listed, toLicense(npmPackage(installed("tailwindcss")))];
}

/** What the main process bundles. */
async function mainProcessPackages(): Promise<License[]> {
  const { metafile } = await esbuild.build({
    ...electronBuildOptions,
    metafile: true,
    write: false,
    logLevel: "error",
  });
  const dirs = new Set<string>();
  for (const input of Object.keys(metafile.inputs)) {
    const dir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1];
    if (dir) dirs.add(path.resolve(dir));
  }
  return [...dirs].map((dir) => toLicense(npmPackage(dir)));
}

/** The crates in the native addon. */
function crates(target: string): License[] {
  const manifest = path.join(root, "native/Cargo.toml");
  const args = [
    "metadata",
    "--format-version",
    "1",
    "--locked",
    "--filter-platform",
    target,
    "--manifest-path",
    manifest,
  ];
  const { packages, resolve } = JSON.parse(execFileSync("cargo", args, { maxBuffer: 1 << 28, encoding: "utf8" }));

  interface Node {
    id: string;
    deps: { pkg: string; dep_kinds: { kind: string | null }[] }[];
  }
  const nodes = new Map<string, Node>(resolve.nodes.map((node: Node) => [node.id, node]));
  const used = new Set<string>();
  const visit = (id: string) => {
    if (used.has(id)) return;
    used.add(id);
    // Not what only builds or tests need.
    for (const dep of nodes.get(id)!.deps) if (dep.dep_kinds.some(({ kind }) => kind === null)) visit(dep.pkg);
  };
  visit(resolve.root);

  interface Crate {
    id: string;
    name: string;
    license: string;
    repository: string | null;
    authors: string[];
    manifest_path: string;
    source: string | null;
  }
  return (packages as Crate[])
    .filter((crate) => used.has(crate.id) && crate.source)
    .map((crate) =>
      toLicense({
        name: crate.name,
        license: crate.license,
        url: crate.repository ?? undefined,
        authors: crate.authors.map((author) => author.replace(/ <.*>/, "")).join(", "),
        dir: path.dirname(crate.manifest_path),
      }),
    );
}

/** What isn't code: fonts, icons, sounds and what the voice model learned from. */
function assets(): License[] {
  const lato = { ...npmPackage(installed("@fontsource/lato")), name: "Lato (font)" };
  const songs = trainingSources.songs.training.map(
    (song) => `${song.artist}: ${song.title} (${song.license})\n${song.page}`,
  );
  return [
    toLicense({ ...lato, url: "https://www.latofonts.com" }),
    toLicense({
      ...npmPackage(installed("@iconify-json/ph")),
      name: "Phosphor (icons)",
      url: "https://github.com/phosphor-icons/core",
      authors: "Phosphor Icons",
    }),
    toLicense({
      ...npmPackage(installed("@iconify-json/circle-flags")),
      name: "Circle Flags (icons)",
      url: "https://github.com/HatScripts/circle-flags",
      authors: "HatScripts",
    }),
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
      text: `Sound effects from Freesound, in the public domain:\n\n${freesounds()}`,
    },
    {
      name: "VocalSet (voice recordings)",
      license: "CC-BY-4.0",
      url: "https://zenodo.org/records/1442513",
      text: "Recordings of singing by Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo. The model that finds the sung pitch was trained on them.\n\nhttps://zenodo.org/records/1442513\nhttps://creativecommons.org/licenses/by/4.0/",
    },
    {
      name: "LibriSpeech (voice recordings)",
      license: "CC-BY-4.0",
      url: "https://www.openslr.org/12",
      text: "Recordings of speech by Vassil Panayotov, Guoguo Chen, Daniel Povey and Sanjeev Khudanpur. The model that finds the sung pitch was trained on them.\n\nhttps://www.openslr.org/12\nhttps://creativecommons.org/licenses/by/4.0/",
    },
    {
      name: "Free Music Archive (training music)",
      license: "CC-BY, CC0-1.0",
      url: "https://freemusicarchive.org",
      text: `Songs that were mixed with the voices to train the model that finds the sung pitch. They aren't part of the game.\n\n${songs.join("\n\n")}`,
    },
  ];
}

/** The sounds listed in SOURCES.md. */
function freesounds(): string {
  const sources = fs.readFileSync(path.join(root, "src/assets/sounds/SOURCES.md"), "utf8");
  return [...new Set(sources.match(/https:\/\/freesound\.org\/s\/\d+\//g))].join("\n");
}

const targetAt = process.argv.indexOf("--target");
const target =
  targetAt >= 0
    ? process.argv[targetAt + 1]!
    : /host: (.*)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))![1]!;

const packages = new Map<string, License>();
for (const entry of [...rendererPackages(), ...(await mainProcessPackages()), ...crates(target)]) {
  // The same package in two versions has the same license, near enough always.
  packages.set(`${entry.name}\n${entry.text}`, entry);
}
const sorted = [...packages.values()].toSorted((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

// Hundreds of packages share a few texts.
const texts: string[] = [];
const indices = new Map<string, number>();
const entries = [...assets(), ...sorted].map(({ text, ...entry }) => {
  if (!indices.has(text)) indices.set(text, texts.push(text) - 1);
  return { ...entry, text: indices.get(text)! };
});
fs.writeFileSync(path.join(dist, "licenses.json"), JSON.stringify({ entries, texts } satisfies LicenseFile));
fs.rmSync(rendererList);
console.log(`Listed ${entries.length} licenses`);
