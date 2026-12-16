import { relative } from 'node:path';
import { Effect, type Scope } from 'effect';
import type { ConfigurationError } from '../../core/errors.js';
import { isBareSpecifier, packageNameFromSpecifier } from '../../core/package_name.js';
import { Logger } from '../../core/services.js';
import type {
  ExportRecord,
  ProjectInfo,
  ProjectInventory,
  ProjectScan,
  SourceAnalysis,
  SyncConfig,
  WorkspaceImport,
} from '../../core/types.js';
import { createMatcher } from '../glob/patterns.js';
import { resolveSourceEntryPoint } from '../typescript/entry_point.js';
import { collectExports } from '../typescript/exports.js';
import { collectModuleImports } from '../typescript/imports.js';
import {
  openTypeScriptSession,
  type ProjectSources,
  type TypeScriptSources,
} from '../typescript/session.js';

export interface SourceAnalyzerOptions {
  /** Also collect the exports of every shared package's entry point. */
  includeExports: boolean;
}

/**
 * Reads every project's TypeScript sources: imports, entry points and (when
 * asked) exports. The TypeScript session is closed before this returns.
 */
export const analyzeSources = Effect.fnUntraced(function* (
  inventory: ProjectInventory,
  config: SyncConfig,
  options: SourceAnalyzerOptions,
): Effect.fn.Return<SourceAnalysis, ConfigurationError, Logger | Scope.Scope> {
  const logger = yield* Logger;
  const sources = yield* openTypeScriptSession(inventory, config.excludePatterns);
  const isIgnoredImport = createMatcher(config.ignoreImports);
  const analysis: SourceAnalysis = {
    projects: {},
    entryPoints: {},
    composite: {},
  };

  for (const project of Object.values(inventory.projects)) {
    const projectSources = sources.get(project.id);
    analysis.projects[project.id] = scanProject(
      project,
      projectSources,
      inventory,
      isIgnoredImport,
    );
    analysis.entryPoints[project.id] = resolveSourceEntryPoint(
      project,
      projectSources?.units ?? [],
    );
    analysis.composite[project.id] =
      projectSources?.units.find((u) => u.configPath === project.tsconfigPath)?.project
        .compilerOptions.composite === true;
  }

  if (options.includeExports) {
    analysis.exports = scanExports(inventory, analysis, sources);
  }

  for (const [id, scan] of Object.entries(analysis.projects)) {
    if (scan.status !== 'skipped') continue;
    const message = `${id} was not scanned and will not be modified: ${scan.reason}`;
    // Expected for projects configured as non-TypeScript; anything else is a surprise.
    const expected = !sources.has(id) && !inventory.projects[id]?.workspaceConfig.requiresTsconfig;
    yield* expected ? logger.debug(message) : logger.warn(message);
  }
  const scanned = Object.values(analysis.projects).filter((s) => s.status === 'scanned');
  yield* logger.info(
    `→ Scanned ${scanned.reduce((n, s) => n + s.fileCount, 0)} files in ${scanned.length} projects`,
  );
  return analysis;
}, Effect.scoped);

function scanProject(
  project: ProjectInfo,
  sources: ProjectSources | undefined,
  inventory: ProjectInventory,
  isIgnoredImport: (specifier: string) => boolean,
): ProjectScan {
  if (!sources) {
    return { status: 'skipped', reason: 'it has no tsconfig.json files' };
  }
  if (sources.files.size === 0) {
    return {
      status: 'skipped',
      reason: 'its tsconfig files include no source files of its own',
    };
  }

  const imports: WorkspaceImport[] = [];
  for (const [file, unit] of sources.files) {
    const sourceFile = unit.project.program.getSourceFile(file);
    if (!sourceFile) continue;
    for (const imp of collectModuleImports(sourceFile)) {
      if (!isBareSpecifier(imp.specifier) || isIgnoredImport(imp.specifier)) {
        continue;
      }
      const dependencyId = packageNameFromSpecifier(imp.specifier);
      if (!inventory.projects[dependencyId]) continue;
      imports.push({
        dependencyId,
        specifier: imp.specifier,
        sourceFile: relative(project.root, file).replaceAll('\\', '/'),
        isTypeOnly: imp.isTypeOnly,
        bindings: imp.bindings,
      });
    }
  }
  return { status: 'scanned', fileCount: sources.files.size, imports };
}

function scanExports(
  inventory: ProjectInventory,
  analysis: SourceAnalysis,
  sources: TypeScriptSources,
): Record<string, ExportRecord[]> {
  const exports: Record<string, ExportRecord[]> = {};
  for (const project of Object.values(inventory.projects)) {
    const entry = analysis.entryPoints[project.id];
    if (project.workspaceType !== 'shared-package' || entry?.status !== 'resolved') {
      continue;
    }
    const entryFile = `${project.root}/${entry.path}`;
    const unit = sources.get(project.id)?.files.get(entryFile);
    exports[project.id] = unit ? collectExports(unit, entryFile) : [];
  }
  return exports;
}
