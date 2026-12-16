---
serenity-now: patch
---

A `"private": true` package whose workspace type sets `"published": true` is now an error, since npm won't publish it. The README shows how to let a new serenity-now release past Bun's `minimumReleaseAge` with `minimumReleaseAgeExcludes`, and when to take it out again. A new "Common issues" section in the README lists the errors you'll see when something's off, such as Vite, Vitest or Node looking for `dist/` without the source condition, and the fix for each.
