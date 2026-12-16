---
serenity-now: minor
---

Published packages now name their sources in package.json with the `@billie-coop/source` export condition, first beside each export (`sourceCondition` to rename it), instead of the workspace type's `build` option, which is removed: mapping `dist/` back to `src/` broke when a bundler renamed an entry. serenity-now checks every export of a published package names an existing source, and adds the condition to `compilerOptions.customConditions` in the tsconfig of each project that imports one, in place of `paths`. A published package that depends on a private workspace package is now an error. Sync writes references on one line (`{ "path": "../lib" }`), says when it ran `formatCommand`, and prints one progress line instead of six section headers; the starter config has trailing commas, extends `tsconfig.options.json` and explains `subType`.
