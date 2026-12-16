# Publishing: decisions and steps

How serenity-now is published, and the record of its move to the `@billie-coop` npm scope.
Update this file as things are decided or done.

## Decided

- **The npm package is `@billie-coop/serenity-now`** (decided by Stephen 2026-11-03, same as
  `@billie-coop/hereabouts` and `@billie-coop/seaq`). Versions up to 0.3.1 were published as
  the unscoped `serenity-now`, owned by Stephen's personal npm account. That name is
  deprecated with a pointer, not unpublished.
- **The command stays `serenity-now`.** `bin` is a string, so npm names the command after
  the package without its scope; with one bin entry, `npx @billie-coop/serenity-now` runs it.
  (A `{ "serenity-now": ... }` map doesn't stick: `yarn install` rewrites it back to the
  string.) The release workflow checks this by running `serenity-now --help` from the packed
  tarball.
- **Docs say `npx @billie-coop/serenity-now`** wherever they mean fetching from npm, and
  `serenity-now` where they mean the installed command (package.json scripts, `--help`).
  A bare `npx serenity-now` would fetch the deprecated package, so the docs never say it.
  `DOCS.npmPackage` in `packages/serenity-now/src/docs/content.ts` holds the name for the CLI help and the site; a
  test keeps it equal to package.json's `name`.
- **The first version under the new name is 0.4.0.**
- **Releases go through charlotte** (from 2026-12-11, Stephen's ask for every Billie Co-op
  open-source repo), set up the way charlotte releases itself; AGENTS.md's Releasing section
  has the steps. Change files in `.charlotte/changes` set the version and the changelog, and
  the Release workflow (`.github/workflows/release.yml`, still the trusted publisher's file)
  runs `charlotte version`, `commit`, `push` and `release`, then deploys to two targets:
  `npm` (`charlotte-npm publish`) and `docs` (`docs.yml` at the release tag, through
  `charlotte-github run-workflow`). charlotte records both deploys in
  `.charlotte/deploys/serenity-now.json` on main.
  - Since charlotte 0.2.0 (BC-1491) the workflow is charlotte's shared release action, and
    the deploy targets are charlotte's npm and GitHub building blocks instead of the copied
    `.github/scripts/publish-npm.sh` and `deploy-docs.sh`. The GitHub release comes from
    the config's `release.command` (`charlotte-github release`); 0.2.0 no longer reads
    `forge`.
  - Manual only, dry run by default; only a dry run may run off `main`. The dry run cuts
    the release on the runner and goes as far as `npm publish --dry-run`, pushing nothing.
    Since charlotte 0.2.1 it also checks the GitHub release (`release.dryRun: "command"`:
    `charlotte-github release` checks the token, the repository and that the tag has no
    release yet), and with no change file pending it cuts a test patch, labelled as one,
    so a change to the release setup alone can be dry-run.
  - The whole job runs on Node 24 (`MISE_NODE_VERSION`), for npm 11, which trusted
    publishing requires; CI verifies on 22 and 24.
  - The npm target packs with `bun pm pack` (devDependencies stripped, and no
    `workspace:` or `catalog:` version left), installs the tarball in an empty project to
    import the package (ESM only: `exports` has no `require`) and run `serenity-now --help`, and publishes it with `npm publish
    --provenance`, since `bun publish` has no trusted publishing yet. Pre-releases go to
    `next`.
  - The docs deploy with each release instead of on every push to `main`, so the site
    matches what's on npm.
  - The version-bump pull request is gone, and so is the shared `release.yml` from
    [oss](https://github.com/billie-coop/oss) that seaq, hereabouts and space-elevator had
    too. Earlier, `release.yml` replaced `publish.yml`, which bumped the version on a
    `release` branch with the `ADMIN_TOKEN` secret; that branch is left as it was.
- **charlotte picks up at 0.4.0**, the version on npm and the newest tag (`v0.4.0`).
  `package.json` had been bumped to 0.5.0 on `main` by hand for the Effect move, never
  released; it went back to 0.4.0, and the 0.5.0 changelog notes became change files, so
  charlotte's first release is 0.5.0 with those notes.
- **`prepublishOnly` is removed.** It ran `biome check --write`, which could change files
  between the commit and the tarball; the release workflow runs the checks itself.
- **All workflows use actions that run on Node 24** (`checkout@v6`,
  `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`). GitHub deprecates
  Node 20 actions.
- **Docs deploy to GitHub Pages** at `https://billie-coop.github.io/serenity-now/`, unchanged.

## Moving to `@billie-coop/serenity-now` (2026-11-03)

npm only lets a package's trusted publisher be set once the package exists, so the name was
claimed with a prerelease published by hand, and 0.4.0 went through the workflow. All done
2026-11-03 except step 6.

1. Done: renamed on `main` (`11bfcec`): package.json `name`, version 0.4.0, the README, the
   site, the CLI help and the release workflow. CI and the docs deploy passed, and the live
   site says `npx @billie-coop/serenity-now`.
2. Done: claimed the name from Stephen's machine with npm 11, after `yarn build`:
   `npm pkg set version=0.4.0-rc.0`, `npm publish --access public --tag next` (browser 2FA),
   then `git checkout package.json`. npm also created its `0.0.0-stage` placeholder, and
   tagged the rc `latest` until 0.4.0 replaced it.
3. Done: trusted publisher, with browser 2FA:
   `npm trust github @billie-coop/serenity-now --file release.yml --repo billie-coop/serenity-now --allow-publish`.
   npm gave it "publish, stage publish".
4. Done: Release workflow dry run
   ([41762598777](https://github.com/billie-coop/serenity-now/actions/runs/41762598777)), then
   the real run ([41762674680](https://github.com/billie-coop/serenity-now/actions/runs/41762674680)):
   0.4.0 is `latest` with a SLSA v1 provenance attestation, and the GitHub release
   [v0.4.0](https://github.com/billie-coop/serenity-now/releases/tag/v0.4.0) exists. That
   publish also validated the trusted publisher. `npx @billie-coop/serenity-now --help` and a
   `--dry-run` on a copy of `example/` work from a clean directory.
   - npm warns that it "auto-corrected" `bin` while publishing (string to object, and "script
     name dist/cli.js was invalid and removed"). The published manifest is fine:
     `"bin": { "serenity-now": "dist/cli.js" }`, as in 0.3.1.
5. Done: deprecated `@billie-coop/serenity-now@0.0.0-stage` ("npm staging placeholder; use
   0.4.0 or later") and every bare `serenity-now` version, 0.1.1 to 0.3.1 ("Moved to
   @billie-coop/serenity-now: npm install @billie-coop/serenity-now"). Nothing is unpublished.
6. **Open:** Stephen sets "Require two-factor authentication and disallow tokens" on
   `https://www.npmjs.com/package/@billie-coop/serenity-now/access`.

Left as they were: the `next` dist-tag still points to `0.4.0-rc.0`; the old `release`
branch on origin; the `ADMIN_TOKEN` repo secret, which no workflow uses now.

## Repos that use the bare name

These keep working (deprecating removes nothing) but need switching to
`@billie-coop/serenity-now` to get new versions: `billie-coop-monorepo` (and its -2/-3/-4
clones), `billie-tracker-tools`, `billie-coop-test`.
