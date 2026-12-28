/** What others made in the things we ship, and under which license. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface License {
  name: string;
  /** SPDX expression, like `MIT OR Apache-2.0`. */
  license: string;
  url?: string;
  text: string;
}

const standardTexts = path.join(path.dirname(fileURLToPath(import.meta.url)), "../texts");
const LICENSE_FILE = /^(un)?licen[cs]e|^copying|^notice/i;

export interface Package {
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
  if (!standard) throw new Error(`${name} (${license}) has no license text. Add one to packages/licenses/texts.`);
  const text = fs.readFileSync(path.join(standardTexts, `${standard}.txt`), "utf8").trim();
  return [authors && `Copyright (c) ${authors}`, url, text].filter(Boolean).join("\n\n");
}

export const toLicense = (pkg: Package): License => ({
  name: pkg.name,
  license: pkg.license,
  url: pkg.url,
  text: licenseText(pkg),
});

export function npmPackage(dir: string): Package {
  const { name, license, author, repository, homepage } = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json"), "utf8"),
  );
  const url: string | undefined = homepage ?? repository?.url ?? repository;
  return { name, license, url, authors: author?.name ?? author, dir };
}

/** An installed package, as seen from the module at `from`. */
export const installed = (name: string, from: string) =>
  npmPackage(path.dirname(createRequire(from).resolve(`${name}/package.json`)));

/** What `build.license` lists with a `.json` file name. */
export type ViteLicenses = { name: string; identifier: string | null; text: string | null }[];

/** The packages Vite bundled. It only knows modules, so Tailwind's styles are added. */
export function bundledPackages(list: ViteLicenses, from: string): License[] {
  const listed = list
    .filter(({ name }) => !name.startsWith("@tuneperfect/"))
    .map(({ name, identifier, text }): License => {
      const license = identifier ?? "";
      if (text) return { name, license, text: text.trim() };
      return toLicense(installed(name, from));
    });
  return [...listed, toLicense(installed("tailwindcss", from))];
}

/** The crates in what's built from `manifest`, for the Rust `target` or any. */
export function crates(manifest: string, target?: string): License[] {
  const args = ["metadata", "--format-version", "1", "--locked", "--manifest-path", manifest];
  if (target) args.push("--filter-platform", target);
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

/** By name, each only once. */
export function sortedLicenses(licenses: License[]): License[] {
  // The same package in two versions has the same license, near enough always.
  const unique = new Map(licenses.map((entry) => [`${entry.name}\n${entry.text}`, entry]));
  return [...unique.values()].toSorted((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}
