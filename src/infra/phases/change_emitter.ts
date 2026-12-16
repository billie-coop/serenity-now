import { join } from 'node:path';
import { Effect } from 'effect';
import { type ConfigurationError, configurationError, type FileError } from '../../core/errors.js';
import { isJsonObject } from '../../core/json.js';
import { FileSystem, Logger } from '../../core/services.js';
import { type FilePlan, planPackageJson, planTsconfig } from '../../core/sync_plan.js';
import type {
  EmitResult,
  FileChange,
  JsonObject,
  ProjectInventory,
  RepoManagerOptions,
  ResolvedGraph,
  SyncConfig,
} from '../../core/types.js';
import { applyJsonEdits, parseJsonc } from '../json/jsonc.js';

/**
 * Brings each scanned project's package.json and tsconfig.json in line with
 * the graph, or (dryRun) only reports what would change.
 */
export const emitChanges = Effect.fnUntraced(function* (
  graph: ResolvedGraph,
  inventory: ProjectInventory,
  config: SyncConfig,
  options: RepoManagerOptions,
): Effect.fn.Return<EmitResult, ConfigurationError | FileError, FileSystem | Logger> {
  const logger = yield* Logger;
  const result: EmitResult = { fileChanges: [], skippedProjects: [] };

  for (const [projectId, resolved] of Object.entries(graph.projects)) {
    if (!resolved.scanned) {
      result.skippedProjects.push({
        projectId,
        reason: 'its sources were not scanned',
      });
      continue;
    }

    const packageJsonPath = join(resolved.project.root, 'package.json');
    const change = yield* syncFile(
      packageJsonPath,
      (doc) => planPackageJson(resolved, doc, inventory, config),
      options.dryRun ?? false,
    );
    if (change) result.fileChanges.push({ projectId, ...change });

    const tsconfigPath = resolved.project.tsconfigPath;
    if (tsconfigPath) {
      const tsChange = yield* syncFile(
        tsconfigPath,
        (doc) => planTsconfig(resolved, doc, tsconfigPath, inventory),
        options.dryRun ?? false,
      );
      if (tsChange) result.fileChanges.push({ projectId, ...tsChange });
    }
  }

  const count = result.fileChanges.length;
  yield* logger.info(
    count === 0
      ? '→ All files are in sync'
      : options.dryRun
        ? `→ ${count} file(s) need updating`
        : `→ Updated ${count} file(s)`,
  );
  return result;
});

/** Plans and (unless dryRun) writes one file. Returns undefined if it's already in sync. */
const syncFile = Effect.fnUntraced(function* (
  filePath: string,
  plan: (doc: JsonObject) => FilePlan,
  dryRun: boolean,
): Effect.fn.Return<
  Omit<FileChange, 'projectId'> | undefined,
  ConfigurationError | FileError,
  FileSystem
> {
  const fs = yield* FileSystem;
  const text = yield* fs.readText(filePath);
  const doc = yield* parseJsonc(text, filePath);
  if (!isJsonObject(doc)) {
    return yield* configurationError(`${filePath} must contain a JSON object`);
  }

  const { edits, changes } = plan(doc);
  if (edits.length === 0) return undefined;

  if (!dryRun) {
    yield* fs.writeText(filePath, applyJsonEdits(text, edits));
  }
  return { filePath, changes };
});
