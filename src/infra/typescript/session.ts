import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { Effect, type Scope } from 'effect';
import { API, DiagnosticCategory, type Project } from 'typescript/unstable/sync';
import { type ConfigurationError, configurationError, failIfProblems } from '../../core/errors.js';
import { isJsonObject } from '../../core/json.js';
import type { ProjectInfo, ProjectInventory } from '../../core/types.js';
import { createMatcher } from '../glob/patterns.js';
import { parseJsonc } from '../json/jsonc.js';

/** One tsconfig file of a workspace project, as loaded by the TypeScript API. */
export interface ConfigUnit {
  configPath: string;
  project: Project;
  /** Absolute outDir, if the config sets one. */
  outDir?: string;
  /** Absolute rootDir (TypeScript's default is the tsconfig's directory). */
  rootDir: string;
}

/** The TypeScript view of one workspace project. */
export interface ProjectSources {
  /** tsconfig.json first, then nested tsconfig.json files and configs they reference. */
  units: ConfigUnit[];
  /** Every source file the project's configs include, mapped to the config that includes it. */
  files: Map<string, ConfigUnit>;
}

/** Every workspace project's sources, by project id. */
export type TypeScriptSources = Map<string, ProjectSources>;

/**
 * Loads every tsconfig of every workspace project through the TypeScript API:
 * the root tsconfig.json, any tsconfig.json in a subdirectory (e.g. a
 * standalone convex/tsconfig.json), and the tsconfig files those reference
 * inside the project (e.g. Vite's tsconfig.app.json).
 *
 * Nested configs are only read, never written: their files count as the
 * project's sources. A project owns the files its configs include that live
 * under its root and not under a nested workspace project. Fails with a
 * ConfigurationError if any tsconfig has errors.
 *
 * The session's tsgo process stays open until the scope closes: the projects'
 * programs and checkers are only usable until then.
 */
export const openTypeScriptSession = Effect.fnUntraced(function* (
  inventory: ProjectInventory,
  excludePatterns: string[],
): Effect.fn.Return<TypeScriptSources, ConfigurationError, Scope.Scope> {
  const projects = Object.values(inventory.projects);
  const owner = ownerLookup(projects);
  const isExcluded = createMatcher(excludePatterns);
  const configsByProject = new Map<string, string[]>();
  for (const project of projects) {
    const configs = yield* projectConfigs(project, owner, isExcluded);
    if (configs.length > 0) configsByProject.set(project.id, configs);
  }

  const api = yield* Effect.acquireRelease(
    Effect.sync(() => new API({})),
    (api) => Effect.sync(() => api.close()),
  );
  const snapshot = api.updateSnapshot({
    openProjects: [...configsByProject.values()].flat(),
  });
  const sources = new Map<string, ProjectSources>();
  const problems: string[] = [];

  for (const [projectId, configPaths] of configsByProject) {
    const project = inventory.projects[projectId] as ProjectInfo;
    const units: ConfigUnit[] = [];
    const files = new Map<string, ConfigUnit>();

    for (const configPath of configPaths) {
      const tsProject = snapshot.getProject(configPath);
      if (!tsProject) {
        problems.push(`${configPath}: TypeScript could not load this config`);
        continue;
      }
      // Program diagnostics include compiler options TypeScript 7 removed (baseUrl, ...).
      for (const d of [
        ...tsProject.program.getConfigFileParsingDiagnostics(),
        ...tsProject.program.getProgramDiagnostics(),
      ]) {
        if (d.category === DiagnosticCategory.Error) {
          problems.push(`${d.fileName ?? configPath}: TS${d.code}: ${d.text}`);
        }
      }
      const options = tsProject.compilerOptions;
      const unit: ConfigUnit = {
        configPath,
        project: tsProject,
        outDir: typeof options.outDir === 'string' ? options.outDir : undefined,
        rootDir: typeof options.rootDir === 'string' ? options.rootDir : dirname(configPath),
      };
      units.push(unit);

      for (const file of tsProject.rootFiles) {
        if (
          files.has(file) ||
          /[\\/]node_modules[\\/]/.test(file) ||
          owner(file) !== projectId ||
          isExcluded(relative(project.root, file).replaceAll('\\', '/'))
        ) {
          continue;
        }
        files.set(file, unit);
      }
    }
    sources.set(projectId, { units, files });
  }

  yield* failIfProblems('TypeScript configuration errors', problems);
  return sources;
});

/**
 * The project's tsconfig.json, then every tsconfig.json in its
 * subdirectories, then (transitively) the tsconfig files those reference
 * inside the project. References to other workspace projects are
 * dependencies, not part of this project.
 */
const projectConfigs = Effect.fnUntraced(function* (
  project: ProjectInfo,
  owner: (file: string) => string | undefined,
  isExcluded: (relativePath: string) => boolean,
): Effect.fn.Return<string[], ConfigurationError> {
  const nested = globSync('**/tsconfig.json', {
    cwd: project.root,
    exclude: ['**/node_modules'],
  })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => !isExcluded(path))
    .sort()
    .map((path) => join(project.root, path))
    .filter((path) => owner(path) === project.id);

  const ordered: string[] = [];
  const pending = [...(project.tsconfigPath ? [project.tsconfigPath] : []), ...nested];
  while (pending.length > 0) {
    const configPath = pending.shift() as string;
    if (ordered.includes(configPath)) continue;
    ordered.push(configPath);

    const config = yield* parseJsonc(readFileSync(configPath, 'utf-8'), configPath);
    const references =
      isJsonObject(config) && Array.isArray(config.references) ? config.references : [];
    for (const ref of references) {
      if (!isJsonObject(ref) || typeof ref.path !== 'string') continue;
      const target = resolve(dirname(configPath), ref.path);
      const refConfig =
        existsSync(target) && statSync(target).isDirectory()
          ? join(target, 'tsconfig.json')
          : target;
      if (owner(refConfig) !== project.id) continue;
      if (!existsSync(refConfig)) {
        return yield* configurationError(
          `${configPath} references ${ref.path}, which does not exist`,
        );
      }
      pending.push(refConfig);
    }
  }
  return ordered;
});

/** Maps a file to the workspace project whose root most closely contains it. */
function ownerLookup(projects: ProjectInfo[]): (file: string) => string | undefined {
  const byDepth = [...projects].sort((a, b) => b.root.length - a.root.length);
  return (file) => byDepth.find((p) => file.startsWith(p.root + sep))?.id;
}
