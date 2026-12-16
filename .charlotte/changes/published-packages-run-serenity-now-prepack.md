---
serenity-now: minor
---

Published packages run `serenity-now prepack` and `postpack` from their pack scripts, so the packed package.json no longer names source files the tarball doesn't have; sync and `--check` fail until both scripts are there. Sync warns when a project that imports a published package has a Vite or Vitest config that doesn't mention the source condition. Sync output is quieter: no Summary block, one line when nothing changed, and the formatCommand line after the changes.
