/** Something in the game that others made. */
export interface License {
  name: string;
  /** SPDX expression, like `MIT OR Apache-2.0`. */
  license: string;
  url?: string;
  text: string;
}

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
