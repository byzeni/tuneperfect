import type { License } from "@tuneperfect/licenses";

/** `licenses.json`, made by `scripts/licenses.ts` at build time: each entry's `text` is an index into `texts`. */
export interface LicenseFile {
  entries: (Omit<License, "text"> & { text: number })[];
  texts: string[];
}

let licenses: Promise<License[]> | undefined;

/** Everything on the licenses screen: fonts, icons, sounds and recordings, then the packages. Rejects in development, where nothing has been bundled. */
export function loadLicenses(): Promise<License[]> {
  licenses ??= fetch("/licenses.json")
    .then((response) => response.json() as Promise<LicenseFile>)
    .then(({ entries, texts }) => entries.map((entry) => ({ ...entry, text: texts[entry.text] ?? "" })));
  return licenses;
}
