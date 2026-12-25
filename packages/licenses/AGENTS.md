# Licenses: Agent Guide

- What the game, the phone app and the website ship and others made, with every license text. Collected at build time, never by hand
- Packages: Vite lists what it bundled (`build.license`), `crates` asks Cargo. The game turns it into its licenses screen (`apps/game/scripts/licenses.ts`), the other two into `/licenses.txt` (`src/vite.ts`)
- New fonts, icons, sounds and recordings go into `src/assets.ts` and the place that lists them
- A package without a license file gets its license's standard text from `texts/`. The build fails when there's none
