import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { FileError } from '../../core/errors.js';
import { FileSystem, PackageJsonFinder } from '../../core/services.js';
import { nodeFileSystemLayer, nodePackageJsonFinderLayer } from './node_fs.js';

const fs = <A>(use: (fs: FileSystem['Service']) => Effect.Effect<A, FileError>) =>
  Effect.runPromise(FileSystem.use(use).pipe(Effect.provide(nodeFileSystemLayer)));

describe('node file system', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'node-fs-test-'));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('checks if file exists (true)', async () => {
    const testPath = join(tempDir, 'exists.txt');
    await writeFile(testPath, 'content');
    expect(await fs((f) => f.fileExists(testPath))).toBe(true);
  });

  it('checks if file exists (false)', async () => {
    const testPath = join(tempDir, 'does-not-exist.txt');
    expect(await fs((f) => f.fileExists(testPath))).toBe(false);
  });

  it('fails with a FileError for non-ENOENT file system errors', async () => {
    // A NUL byte makes stat fail with something other than ENOENT.
    await expect(fs((f) => f.fileExists('\0invalid'))).rejects.toBeInstanceOf(FileError);
  });

  it('fails with a FileError carrying the system message', async () => {
    const missing = join(tempDir, 'missing.txt');
    const error = await fs((f) => f.readText(missing)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FileError);
    expect((error as FileError).path).toBe(missing);
    expect((error as FileError).message).toMatch(/^ENOENT/);
  });

  it('reads text files', async () => {
    const testPath = join(tempDir, 'text.txt');
    await writeFile(testPath, 'Hello World');
    expect(await fs((f) => f.readText(testPath))).toBe('Hello World');
  });

  it('writes text files', async () => {
    const testPath = join(tempDir, 'write-text.txt');
    await fs((f) => f.writeText(testPath, 'Test Content'));
    expect(await fs((f) => f.readText(testPath))).toBe('Test Content');
  });
});

describe('node package.json finder', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'finder-test-'));
    for (const dir of [
      'apps/web',
      'apps/legacy',
      'apps/web/node_modules/dep',
      'packages/a/nested',
    ]) {
      await mkdir(join(root, dir), { recursive: true });
      await writeFile(join(root, dir, 'package.json'), '{}');
    }
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const find = (include: string[], exclude: string[]) =>
    Effect.runPromise(
      PackageJsonFinder.use((f) => f.find(root, include, exclude)).pipe(
        Effect.provide(nodePackageJsonFinderLayer),
      ),
    );

  it('finds the package.json files the globs match, minus excludes', async () => {
    const files = await find(
      ['apps/*/package.json', 'packages/*/package.json'],
      ['apps/legacy/package.json'],
    );
    expect([...files].sort()).toEqual(['apps/web/package.json']);
  });

  it('never looks inside node_modules', async () => {
    const files = await find(['**/package.json'], []);
    expect([...files].sort()).toEqual([
      'apps/legacy/package.json',
      'apps/web/package.json',
      'packages/a/nested/package.json',
    ]);
  });
});
