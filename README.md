# serenity-now

[![npm](https://img.shields.io/npm/v/@billie-coop/serenity-now?label=npm)](https://www.npmjs.com/package/@billie-coop/serenity-now)
[![CI](https://github.com/billie-coop/serenity-now/actions/workflows/ci.yml/badge.svg)](https://github.com/billie-coop/serenity-now/actions/workflows/ci.yml)

Keeps your TypeScript monorepo's workspace dependencies, tsconfig `paths` and project `references` in sync with the imports your code actually uses.

```bash
npx @billie-coop/serenity-now
```

Docs: [billie-coop.github.io/serenity-now](https://billie-coop.github.io/serenity-now/). The same docs are in [`packages/serenity-now/README.md`](./packages/serenity-now/README.md), which is also the README on npm.

## Layout

- `packages/serenity-now`: the published `@billie-coop/serenity-now` package, with `example/`, a demo monorepo to run it on.
- `apps/website`: the docs site, deployed to GitHub Pages.
- `.charlotte/`: releases go through [charlotte](https://github.com/billie-coop/charlotte). Pull requests carry change files, and the Release workflow runs charlotte to cut the version, publish to npm and deploy the docs.

## Development

[mise](https://mise.jdx.dev) installs the Node and Bun versions pinned in `mise.toml`.

```sh
mise install
bun install
bun run verify       # lint, format, sync:check, typecheck, test and build: what CI runs
bun run sync         # serenity-now from source, on this repo
bun run cli --help   # the CLI from source
bun run dev          # the docs site on localhost:5418
```

## License

MIT
