---
serenity-now: minor
---

**Breaking, for code that imports the package:** the library API is now Effect-native.
`RepoManager`, `createDefaultDeps` and the `*Port` interfaces are gone. The phases
(`loadConfig`, `discoverWorkspace`, `analyzeSources`, `resolveGraph`, `emitChanges`, and
`analyzeWorkspace` / `syncFiles` to run them in order) are Effects that need the
`FileSystem`, `Logger` and `PackageJsonFinder` services; `nodeLayer()` provides them on
Node. `ConfigurationError` and the new `FileError` are tagged errors in the error
channel instead of thrown exceptions.
