import { bundledPackages, type License, sortedLicenses } from "@tuneperfect/licenses";
import type { Plugin } from "vite";

/** Vite's own list, only there until it's turned into the page. */
const VITE_LIST = "licenses-bundled.json";
const PAGE = "licenses.txt";

function page(licenses: readonly License[]): string {
  const line = "=".repeat(80);
  const entries = licenses.map(({ name, license, url, text }) =>
    [line, `${name}: ${license}`, url, "", text].filter((part) => part !== undefined).join("\n"),
  );
  return ["Tune Perfect uses the following work of others. Thank you!", ...entries].join("\n\n");
}

/** Adds `/licenses.txt` to a build: `others`, then every bundled package. `from` is the Vite config's `import.meta.url`. */
export function licensesPage(from: string, others: () => License[]): Plugin {
  return {
    name: "tuneperfect-licenses",
    apply: "build",
    config: () => ({ build: { license: { fileName: VITE_LIST } } }),
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const list = bundle[VITE_LIST];
        if (list?.type !== "asset") return;
        delete bundle[VITE_LIST];
        // Code that only runs on our server isn't handed to anyone.
        if (this.environment.name !== "client") return;
        const packages = bundledPackages(JSON.parse(String(list.source)), from);
        this.emitFile({ type: "asset", fileName: PAGE, source: page([...others(), ...sortedLicenses(packages)]) });
      },
    },
  };
}
