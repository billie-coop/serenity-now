---
serenity-now: patch
---

The published package is bundled with tsdown (`vp pack`) instead of compiled file by file
with `tsc`. The exports, types and `serenity-now` command are unchanged; `dist/` no
longer has one file per source file, or source maps.
